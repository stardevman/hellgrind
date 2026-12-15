"""Kurgu ekranının ayrıntılı düzenleme uçları: V1 çekiminin kurgu ayarları (geçiş, kırpma, hız, ses), çekimlerin sırası
ve ses dalga biçimi. Hiçbiri görüntü üretmez ya da para harcamaz; değişiklikten sonra yalnızca film yeniden birleşir."""
import json
import os
import subprocess
import tempfile

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app import storage
from app.api.deps import ProjectId, SceneId, project_or_404, scene_or_404
from app.api.sequences import reassemble
from app.config import settings
from app.core.hashing import stable_hash
from app.curation import curated
from app.db import get_session
from app.models import Scene, Sequence
from app.post.edit import MIN_SHOT_S, edit_spec, shot_edit
from app.schemas import OrderIn, ShotEditIn

router = APIRouter(tags=["editing"])
PEAKS_RATE = 40                      # saniyedeki tepe değeri (dalga biçimi çözünürlüğü)
PEAKS_SR = 4000                      # tepe hesabı için örnekleme (yalnızca genlik; ses kalitesi önemsiz)


@router.patch("/scenes/{scene_id}/edit")
@curated("shot_edit")
def edit_shot(scene_id: SceneId, body: ShotEditIn, s: Session = Depends(get_session)):
    """V1 çekiminin kurgu ayarları: giriş geçişi (önceki çekimle), baştan/sondan kırpma, hız, ses düzeyi, sessiz.
    Yalnızca verilen alanlar değişir; transition null geçişi kaldırır. Görüntü üretilmez; film yeniden birleştirilir."""
    sc = scene_or_404(s, scene_id)
    edit = dict(sc.edit or {})
    for key, value in body.model_dump(exclude_unset=True).items():
        if value is None:
            edit.pop(key, None)
        else:
            edit[key] = value
    e = shot_edit(edit)
    if e["trim_in"] + e["trim_out"] > max(0.0, float(sc.duration_s or 0) - MIN_SHOT_S):
        raise HTTPException(422, f"{sc.scene_code}: kırpma çekimin tamamını kapatıyor (en az {MIN_SHOT_S} sn kalmalı).")
    sc.edit = edit_spec(edit)
    project_id = str(sc.project_id)
    s.commit()
    return {"scene_id": scene_id, "project_id": project_id, "edit": e, "stages": reassemble(project_id)}


@router.post("/projects/{project_id}/order")
@curated("shot_reorder")
def reorder_shots(project_id: ProjectId, body: OrderIn, s: Session = Depends(get_session)):
    """Çekimlerin zaman çizelgesindeki sırası (sürükle-bırak). Liste projedeki bütün çekimleri bir kez içerir. Başka bir
    sekansın ortasına taşınan çekim o sekansa katılır (sekanslar bölünmesin). Senaryo yeniden işlenirse senaryodaki
    çekimler senaryonun sırasına döner. Görüntü üretilmez; film yeniden birleştirilir."""
    project_or_404(s, project_id)
    shots = list(s.scalars(select(Scene).where(Scene.project_id == project_id)
                           .order_by(Scene.seq_order, Scene.scene_code)))
    wanted = [str(x) for x in body.scene_ids]
    by_id = {str(x.id): x for x in shots}
    if len(set(wanted)) != len(wanted) or set(wanted) != set(by_id):
        raise HTTPException(422, "Sıra, projedeki bütün çekimleri birer kez içermeli.")
    new = [by_id[i] for i in wanted]
    moved = []
    if body.sequences:                               # geri alma: sekanslar aynen geri yazılır
        own = set(s.scalars(select(Sequence.id).where(Sequence.project_id == project_id)))
        for sid, qid in body.sequences.items():
            sc = by_id.get(str(sid))
            if sc is None or qid not in own:
                raise HTTPException(422, "Sekans ataması bu projeye ait değil.")
            if sc.sequence_id != qid:
                sc.sequence_id = qid
                moved.append(sc.scene_code)
    x = by_id.get(str(body.moved)) if body.moved and not body.sequences else None
    if x is not None:                                # yalnızca sürüklenen çekim sekans değiştirebilir
        i = new.index(x)
        prev, nxt = (new[i - 1] if i > 0 else None), (new[i + 1] if i + 1 < len(new) else None)
        if prev is not None and nxt is not None and prev.sequence_id == nxt.sequence_id != x.sequence_id:
            target = prev.sequence_id                # başka bir sekansın ortasına bırakıldı
        elif not any(n is not None and n.sequence_id == x.sequence_id for n in (prev, nxt)) and \
                any(y is not x and y.sequence_id == x.sequence_id for y in new) and (prev or nxt) is not None:
            target = (prev or nxt).sequence_id       # kendi sekansından koptu: bırakıldığı yerin sekansına
        else:
            target = x.sequence_id
        if target != x.sequence_id:
            x.sequence_id = target
            moved.append(x.scene_code)
    for order, x in enumerate(new, start=1):
        x.seq_order = order
    codes = [x.scene_code for x in new]
    s.commit()
    return {"project_id": project_id, "order": codes, "moved": moved, "stages": reassemble(project_id)}


def _peaks(key: str) -> bytes:
    cache = f"peaks/{stable_hash({'key': key})}.json"
    if storage.exists(cache):
        return storage.read_bytes(cache)
    os.makedirs(settings.work_dir, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        path = storage.download(key, os.path.join(tmp, "src" + os.path.splitext(key)[1]))
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(PEAKS_SR), "-f", "s16le",
                              "-"], capture_output=True).stdout
        samples = np.abs(np.frombuffer(raw, dtype=np.int16).astype(np.int32))
        step = PEAKS_SR // PEAKS_RATE
        n = len(samples) // step
        peaks = (samples[:n * step].reshape(n, step).max(axis=1) * 100 // 32767).astype(int).tolist() if n else []
        data = json.dumps({"rate": PEAKS_RATE, "duration": round(len(samples) / PEAKS_SR, 3), "peaks": peaks},
                          separators=(",", ":")).encode()
        out = os.path.join(tmp, "peaks.json")
        with open(out, "wb") as f:
            f.write(data)
        storage.put_file(out, cache, "application/json")
    return data


@router.get("/peaks")
async def peaks(key: str = Query(min_length=1, max_length=512)):
    """Ses dalga biçimi (zaman çizelgesindeki ses kliplerinde): saniyede 40 tepe değeri (0–100, tam ölçeğe göre).
    Medya anahtarı panelin sunduğu öneklerden olmalı; sonuç depoda önbelleğe alınır."""
    from app.api.panel import MEDIA_PREFIXES
    if not key.startswith(MEDIA_PREFIXES) or any(part in ("", ".", "..") for part in key.split("/")):
        raise HTTPException(400, "Geçersiz medya anahtarı")
    if not await run_in_threadpool(storage.exists, key):
        raise HTTPException(404, "Dosya bulunamadı")
    data = await run_in_threadpool(_peaks, key)
    return Response(data, media_type="application/json", headers={"Cache-Control": "public, max-age=86400"})
