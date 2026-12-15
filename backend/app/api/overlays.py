"""Kurgu ekranının üst görüntü izleri (V2, V3 …): V1'in üstüne bindirilen video ya da görsel klipler.

Klip ekleyip kaldırmak hiçbir çekimi yeniden üretmez; yalnızca film yeniden birleştirilir (ücretsiz, yerel FFmpeg)."""
import os
import tempfile
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app import storage
from app.api.deps import UUID_PATTERN, ProjectId, SequenceId, project_or_404
from app.api.methods import IMAGE_EXTS, STILL_SECONDS, VISUAL_EXTS, _visual_clip
from app.api.sequences import reassemble
from app.api.uploads import extension, receive
from app.config import settings
from app.core.chain import sha_of
from app.core.hashing import stable_hash
from app.curation import curated
from app.db import get_session, session_scope
from app.engine.iteration import make_thumb
from app.models import Sequence
from app.post.edit import TEXT_DEFAULTS, overlay_props
from app.post.overlays import TimelineOverlay
from app.schemas import OverlayCopyIn, OverlayPatch, TextIn

router = APIRouter(tags=["overlays"])
OverlayId = Annotated[str, Path(pattern=UUID_PATTERN)]


def _media(key: str | None) -> str | None:
    return f"/api/media?key={key}" if key else None


def overlay_out(o: TimelineOverlay) -> dict:
    p = o.params or {}
    kind = "text" if p.get("kind") == "text" else "media"
    return {"id": str(o.id), "project_id": str(o.project_id),
            "sequence_id": str(o.sequence_id) if o.sequence_id else None, "lane": o.lane,
            "start_s": o.start_s, "duration_s": o.duration_s, "filename": p.get("filename"),
            "kind": kind, "media": "text" if kind == "text" else p.get("media", "video"),
            "source_s": p.get("source_s"), "enabled": p.get("enabled") is not False,
            "props": overlay_props(p), "url": _media(o.file_key), "thumb_url": _media(o.thumb_key)}


def _active(s: Session, overlay_id: str) -> TimelineOverlay:
    o = s.get(TimelineOverlay, overlay_id)
    if o is None or not o.is_active:
        raise HTTPException(404, "Aktif klip bulunamadı")
    return o


def _apply(s: Session, o: TimelineOverlay, changes: dict) -> None:
    """Klip alanlarını yazar: zaman, süre, iz, sekans sütunlarda; özellikler params'ta birleştirilir. Video klibin
    süresi kaynağın kalanını aşamaz; metin alanları yalnızca metin klibinde."""
    params = dict(o.params or {})
    text = params.get("kind") == "text"
    for key, value in changes.items():
        if key in ("start_s", "duration_s", "lane"):
            if value is not None:
                setattr(o, key, value)
        elif key == "sequence_id":
            if value is not None:
                q = s.get(Sequence, value)
                if q is None or q.project_id != o.project_id:
                    raise HTTPException(422, "Sekans bu projeye ait değil")
                o.sequence_id = q.id
        elif value is not None:
            if not text and key in TEXT_DEFAULTS and key not in ("opacity", "x", "y", "fade_in_s", "fade_out_s"):
                raise HTTPException(422, f"{key} yalnızca metin klibinde değişir.")
            params[key] = value
    source = params.get("source_s")
    if not text and params.get("media") == "video" and source:
        left = float(source) - float(params.get("in_s") or 0)
        if left < 0.1:
            raise HTTPException(422, "Giriş noktası videonun sonunu aşıyor.")
        o.duration_s = min(o.duration_s, round(left, 3))
    o.params = params


def _result(o: TimelineOverlay, s: Session, **extra) -> dict:
    out = overlay_out(o)
    project_id = str(o.project_id)
    s.commit()
    return {"overlay": out, "project_id": project_id, "stages": reassemble(project_id), **extra}


@router.get("/projects/{project_id}/overlays")
def list_overlays(project_id: ProjectId, s: Session = Depends(get_session)):
    project_or_404(s, project_id)
    rows = s.scalars(select(TimelineOverlay).where(TimelineOverlay.project_id == project_id, TimelineOverlay.is_active)
                     .order_by(TimelineOverlay.lane, TimelineOverlay.start_s, TimelineOverlay.created_at))
    return [overlay_out(o) for o in rows]


def _cutout(tmp: str, path: str) -> str | None:
    """Saydam zeminli görsel (kitap adı, logo): saydamlığı korunmuş PNG; görselde saydam yer yoksa None (sabit klip olur)."""
    from PIL import Image, UnidentifiedImageError
    try:
        with Image.open(path) as im:
            im = im.convert("RGBA")
    except (UnidentifiedImageError, OSError):
        return None                                         # hatayı _visual_clip söyler
    low, high = im.getchannel("A").getextrema()
    if low > 250:
        return None
    if high < 8:
        raise HTTPException(422, "Görüntü izi: görsel bütünüyle saydam, görünecek bir şey yok.")
    im.thumbnail((3840, 3840))
    out = os.path.join(tmp, "cutout.png")
    im.save(out, "PNG")
    return out


def _small(png: str) -> str:
    from PIL import Image
    with Image.open(png) as im:
        im.thumbnail((960, 960))
        out = png[:-4] + "_small.png"
        im.save(out, "PNG")
    return out


@router.post("/sequences/{sequence_id}/overlays", status_code=201)
@curated("overlay_add")
async def add_overlay(sequence_id: SequenceId, request: Request,
                      filename: str = Query(..., min_length=1, max_length=200),
                      lane: int = Query(2, ge=2, le=9), start_s: float = Query(0.0, ge=0, le=36000),
                      seconds: float = Query(STILL_SECONDS, ge=0.5, le=600)):
    """Üst ize klip (ham gövde): video (kendi süresi) ya da görsel (`seconds` süren sabit klip; saydam zeminli görsel saydam kalır). `start_s` sekansın
    başına göredir; `lane` 2 = V2. Klip kalite kontrolünden geçer; kusurluysa hiçbir şey eklenmez."""
    ext = extension(filename, VISUAL_EXTS, "Görüntü izi")

    def scope():
        with session_scope() as s:
            q = s.get(Sequence, sequence_id)
            if q is None:
                raise HTTPException(404, "Sekans bulunamadı")
            return str(q.project_id)
    project_id = await run_in_threadpool(scope)
    os.makedirs(settings.work_dir, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        path = os.path.join(tmp, "overlay" + ext)
        await receive(request, path)

        def store():
            cutout = _cutout(tmp, path) if ext in IMAGE_EXTS else None
            clip, clip_ext, sha, duration = (cutout, ".png", sha_of(cutout), seconds) if cutout else \
                _visual_clip(tmp, path, ext, seconds, "Görüntü izi")
            key = f"external/overlays/{project_id}/{sha}{clip_ext}"
            if not storage.exists(key):
                storage.put_file(clip, key, "image/png" if cutout else "video/mp4")
            thumb = f"thumbs/overlays/{project_id}/{sha}{'.png' if cutout else '.jpg'}"
            if not storage.exists(thumb):
                if cutout:                                  # izleyicideki önizleme de saydam dursun
                    storage.put_file(_small(cutout), thumb, "image/png")
                else:
                    thumb = make_thumb(clip, thumb)
            with session_scope() as s:
                o = TimelineOverlay(project_id=project_id, sequence_id=sequence_id, lane=lane, file_key=key,
                                    thumb_key=thumb, start_s=start_s, duration_s=duration,
                                    params={"filename": os.path.basename(filename),
                                            "media": "image" if ext in IMAGE_EXTS else "video",
                                            **({} if ext in IMAGE_EXTS else {"source_s": duration})},
                                    content_hash=stable_hash({"overlay": sha}))
                s.add(o)
                s.flush()
                out = overlay_out(o)
            return {"overlay": out, "project_id": project_id, "stages": reassemble(project_id)}
        return await run_in_threadpool(store)


@router.patch("/timeline-overlays/{overlay_id}")
@curated("overlay_edit")
def patch_overlay(overlay_id: OverlayId, body: OverlayPatch, s: Session = Depends(get_session)):
    """Klibi değiştirir: zaman, süre, iz, sekans; özellikler (opaklık, ölçek, konum, döndürme, solma, sığdırma, giriş
    noktası, aç/kapat; metinde yazı ve biçimi). Film yeniden birleştirilir."""
    o = _active(s, overlay_id)
    _apply(s, o, body.model_dump(exclude_unset=True))
    return _result(o, s)


@router.post("/timeline-overlays/{overlay_id}/duplicate", status_code=201)
@curated("overlay_add")
def duplicate_overlay(overlay_id: OverlayId, body: OverlayCopyIn, s: Session = Depends(get_session)):
    """Klibin kopyası (çoğaltma, yapıştırma, bölmenin ikinci parçası): aynı dosya ve özellikler, verilen zaman/iz."""
    src = _active(s, overlay_id)
    o = TimelineOverlay(project_id=src.project_id, sequence_id=src.sequence_id, lane=src.lane, file_key=src.file_key,
                        thumb_key=src.thumb_key, start_s=src.start_s, duration_s=src.duration_s,
                        params=dict(src.params or {}), content_hash=src.content_hash)
    _apply(s, o, body.model_dump(exclude_unset=True))
    s.add(o)
    s.flush()
    return _result(o, s)


@router.post("/timeline-overlays/{overlay_id}/restore")
@curated("overlay_add")
def restore_overlay(overlay_id: OverlayId, s: Session = Depends(get_session)):
    """Kaldırılan klibi geri getirir (Kurgu ekranında geri al)."""
    o = s.get(TimelineOverlay, overlay_id)
    if o is None:
        raise HTTPException(404, "Klip bulunamadı")
    o.is_active = True
    return _result(o, s)


@router.post("/sequences/{sequence_id}/texts", status_code=201)
@curated("text_add")
def add_text(sequence_id: SequenceId, body: TextIn, s: Session = Depends(get_session)):
    """Metin klibi (başlık, alt yazı, jenerik): üst görüntü izinde, sekansın başına göre. Dosyası yoktur; yazı ve biçimi
    filmin birleştirilmesinde çizilir (DejaVu Sans)."""
    q = s.get(Sequence, sequence_id)
    if q is None:
        raise HTTPException(404, "Sekans bulunamadı")
    props = body.model_dump(exclude_unset=True, exclude={"lane", "start_s", "duration_s"})
    params = {"kind": "text", **{k: v for k, v in props.items() if v is not None}}
    params.setdefault("text", TEXT_DEFAULTS["text"])
    o = TimelineOverlay(project_id=q.project_id, sequence_id=q.id, lane=body.lane, file_key=None, thumb_key=None,
                        start_s=body.start_s, duration_s=body.duration_s, params=params,
                        content_hash=stable_hash({"text": params["text"]}))
    s.add(o)
    s.flush()
    return _result(o, s)


@router.delete("/timeline-overlays/{overlay_id}")
@curated("overlay_remove")
def delete_overlay(overlay_id: OverlayId, s: Session = Depends(get_session)):
    """Klibi kaldırır (devre dışı bırakır, silmez); film yeniden birleştirilir."""
    o = s.get(TimelineOverlay, overlay_id)
    if o is None or not o.is_active:
        raise HTTPException(404, "Aktif klip bulunamadı")
    o.is_active = False
    project_id = str(o.project_id)
    s.commit()
    return {"ok": True, "project_id": project_id, "stages": reassemble(project_id)}
