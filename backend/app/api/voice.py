"""Ses-önce akışı uç noktaları: Ses sayfasının verisi, geçici ses, ses denetimi, final kayıt yükleme, sekans ses kilidi ve animatik.

Final kayıt iki adımda bağlanır: dosya `POST /projects/{id}/voice/upload` ile içerik-adresli depoya yüklenir, sonra
mevcut `PUT /scenes/{id}/audio` (kind: dialogue, source: upload, replaces: replik) ile repliğin yerine geçer. Adı çekim
kodunu taşımayan kayıtlar için `POST /projects/{id}/voice/match` öneri verir (addan ya da içerikten; app/post/voice_match.py).
Birden çok repliği taşıyan kayıt (sahne kaydı) `POST /projects/{id}/voice/take` ile sessizliklerden bölünür ve parçalar
sırayla repliklerin yerine geçer (app/post/takes.py). Kilitli sekansta replik değiştirilemez; kilit ve kilidin açılması
kürasyon kaydına düşer (voice_lock, voice_unlock).
"""
import os
import tempfile

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app import storage
from app.api.deps import ProjectId, SequenceId, TrackId, ensure_not_frozen, project_or_404
from app.api.plan import dispatch_result, ensure_idle
from app.api.uploads import receive
from app.budget import killswitch
from app.config import settings
from app.curation import curated
from app.db import get_session, session_scope
from app.engine.references import sha_of, streams
from app.models import AudioTrack, Scene, Sequence
from app.post import takes, voice, voice_match
from app.quality.anomaly import probe_duration
from app.schemas import VoiceLockIn, VoiceMatchIn, VoiceTakeIn

router = APIRouter(tags=["voice"])
WORKING = ("probing", "generating", "correcting", "audio", "lipsync", "muxing", "grading", "storyboard")


@router.get("/projects/{project_id}/voice")
def get_voice(project_id: ProjectId, s: Session = Depends(get_session)):
    """Replikler sekans ve çekim başlıkları altında: kaynak (geçici / final), ölçülen süre, çekimdeki yeri, kilit."""
    project_or_404(s, project_id)
    return voice.state(s, project_id)


@router.get("/audio-tracks/{track_id}/peaks")
def track_peaks(track_id: TrackId, s: Session = Depends(get_session)):
    """Repliğin dalga formu (0-1 tepe değerleri). Dosya değişmedikçe önbellekten gelir."""
    t = s.get(AudioTrack, track_id)
    if t is None:
        raise HTTPException(404, "Ses kanalı yok")
    if not t.file_key:
        raise HTTPException(409, "Bu replik henüz seslendirilmedi.")
    return JSONResponse({"peaks": voice.peaks_for(t.file_key), "duration_s": t.duration_s},
                        headers={"Cache-Control": "public, max-age=31536000, immutable"})


@router.post("/projects/{project_id}/voice/temp")
@curated("voice_temp")
def make_temp(project_id: ProjectId, sequence_id: str | None = None, s: Session = Depends(get_session)):
    """Seslendirilmemiş sentez repliklerinin geçici sesini kuyruğa verir (yerel Okur; model yoksa espeak)."""
    project_or_404(s, project_id)
    ensure_not_frozen(project_id)
    from app.worker.tasks import voice_temp
    voice_temp.delay(project_id, sequence_id)
    return {"queued": True}


@router.post("/projects/{project_id}/voice/check")
@curated("voice_check")
def check_lines(project_id: ProjectId, s: Session = Depends(get_session)):
    """Ses denetimini kuyruğa verir: sesi olan ama denetlenmemiş replikler yazıya dökülür ve metinle karşılaştırılır."""
    project_or_404(s, project_id)
    if not voice.checker_on():
        raise HTTPException(409, "Ses denetimi kapalı ya da Duyu-small modeli kurulu değil.")
    from app.worker.tasks import voice_check
    voice_check.delay(project_id)
    return {"queued": True}


@router.post("/projects/{project_id}/voice/upload", status_code=201)
@curated("voice_upload")
async def upload_line(project_id: ProjectId, request: Request, filename: str = Query(..., max_length=200)):
    """Final kayıt (ham gövde): içerik-adresli depolanır; süre ölçülür. Repliğe bağlamak için PUT /scenes/{id}/audio."""
    ext = os.path.splitext(filename)[1].lower()
    if ext not in voice.AUDIO_EXTENSIONS:
        raise HTTPException(422, f"Ses dosyası bekleniyordu ({', '.join(voice.AUDIO_EXTENSIONS)}).")

    def ready():
        with session_scope() as s:
            project_or_404(s, project_id)
    await run_in_threadpool(ready)
    os.makedirs(settings.work_dir, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        path = os.path.join(tmp, "line" + ext)
        await receive(request, path)

        def store():
            if "audio" not in streams(path):
                raise HTTPException(422, "Dosyada ses akışı yok.")
            duration = round(probe_duration(path), 2)
            if duration <= 0:
                raise HTTPException(422, "Dosyanın süresi 0.")
            key = f"uploads/voice/{project_id}/{sha_of(path)}{ext}"
            if not storage.exists(key):
                storage.put_file(path, key, "audio/mpeg" if ext == ".mp3" else "audio/wav" if ext == ".wav" else "audio/mp4")
            return {"key": key, "duration_s": duration, "filename": os.path.basename(filename),
                    "match": dict(zip(("scene_code", "n"), voice.parse_line_file(os.path.basename(filename)) or ())),
                    "take": voice.parse_take_file(os.path.basename(filename))}
        return await run_in_threadpool(store)


def _own_upload(project_id: str, key: str) -> None:
    """Kayıt bu projenin ses yüklemesi olmalı (POST /projects/{id}/voice/upload)."""
    if not key.startswith(f"uploads/voice/{project_id}/") or "/takes/" in key or not storage.exists(key):
        raise HTTPException(422, "Kayıt bulunamadı; önce dosyayı yükleyin.")


@router.post("/projects/{project_id}/voice/match")
def match_files(project_id: ProjectId, body: VoiceMatchIn):
    """Yüklenmiş kayıtları repliklere eşler (yalnızca öneri). Ad çekim kodunu taşımıyorsa kayıt yerelde yazıya dökülür
    (Duyu-small; kurulu değilse yalnızca addan eşlenir) ve tek replikle ya da ardışık replik dizisiyle (sahne kaydı)
    karşılaştırılır. Dönen: {"files": [{key, filename, kind: line|take|none, lines, sure, reason, ...}], "checker"}."""
    with session_scope() as s:
        project_or_404(s, project_id)
        lines = voice_match.lines_of(voice.state(s, project_id))
    for f in body.files:
        _own_upload(project_id, f.key)
    expected = " ".join(ln.text for ln in lines)          # dil seçimi (Türkçe ya da İngilizce senaryo)
    transcribe = (lambda f: voice.heard(f["key"], expected, parts=True)) if voice.checker_on() else None
    files = voice_match.match([f.model_dump() for f in body.files], lines, transcribe)
    return {"files": files, "checker": transcribe is not None}


@router.post("/projects/{project_id}/voice/take")
@curated("voice_take")
def split_take(project_id: ProjectId, body: VoiceTakeIn, s: Session = Depends(get_session)):
    """Sahne kaydını sessizliklerden replik sayısı kadar parçaya böler; parçalar film sırasıyla repliklerin final
    kaydı olur. Kayıttaki gerçek duraklar kilitte çekim süresine geçer. Görüntü yeniden üretilmez."""
    project_or_404(s, project_id)
    ensure_not_frozen(project_id)
    _own_upload(project_id, body.key)
    ids = [str(t) for t in body.track_ids]
    if len(set(ids)) != len(ids):
        raise HTTPException(422, "Aynı replik iki kez verildi.")
    rows = list(s.execute(select(AudioTrack, Scene).join(Scene, Scene.id == AudioTrack.scene_id)
                          .where(AudioTrack.id.in_(ids), Scene.project_id == project_id, AudioTrack.is_active,
                                 AudioTrack.kind == "dialogue")))
    if len(rows) != len(ids):
        raise HTTPException(404, "Repliklerden biri bu projede yok ya da değişmiş; sayfayı yenileyin.")
    rows.sort(key=lambda r: (r[1].seq_order, float(r[0].start_offset_s), r[0].version))
    scenes = {sc.id: sc for _, sc in rows}
    for sc in scenes.values():
        ensure_idle(sc)
        try:
            voice.ensure_editable(s, sc)
        except voice.VoiceLocked as e:
            raise HTTPException(409, str(e))
    os.makedirs(settings.work_dir, exist_ok=True)
    adopted = []
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        path = storage.download(body.key, os.path.join(tmp, "take" + os.path.splitext(body.key)[1]))
        try:
            pieces = takes.split(path, len(rows), tmp)
        except takes.TakeError as e:
            raise HTTPException(422, str(e))
        for i, ((line, sc), piece) in enumerate(zip(rows, pieces), start=1):
            key = f"uploads/voice/{project_id}/takes/{sha_of(piece['path'])}.wav"
            if not storage.exists(key):
                storage.put_file(piece["path"], key, "audio/wav")
            track = voice.adopt(s, line, key, round(probe_duration(piece["path"]), 2),
                                {"filename": f"{body.filename} · {i}",
                                 "take": {"key": body.key, "start": piece["start"], "end": piece["end"]}})
            adopted.append((track, sc))
    s.commit()
    if voice.checker_on():
        from app.worker.tasks import voice_check          # bölme doğru yerden mi: her parça kendi repliğiyle denetlenir
        voice_check.delay(project_id, [str(t.id) for t, _ in adopted])
    stages = {sc.scene_code: dispatch_result(s, sc, post_only=True) for sc in scenes.values()}
    return {"lines": [{"track_id": str(t.id), "scene_code": sc.scene_code, "duration_s": float(t.duration_s)}
                      for t, sc in adopted], "dispatch": stages}


@router.post("/sequences/{sequence_id}/voice-lock")
@curated(lambda kw, r: "voice_lock" if kw["body"].locked else "voice_unlock")
def voice_lock(sequence_id: SequenceId, body: VoiceLockIn, s: Session = Depends(get_session)):
    """Sekansın sesini kilitler ya da kilidi açar. Kilitte görüntüsü üretilmemiş çekimlerin süresi sesten hesaplanır."""
    seq = s.get(Sequence, sequence_id)
    if seq is None:
        raise HTTPException(404, "Sekans yok")
    pid = str(seq.project_id)
    busy = [sc.scene_code for sc in s.scalars(select(Scene).where(Scene.sequence_id == seq.id)) if sc.status in WORKING]
    if body.locked and busy:
        raise HTTPException(409, f"Üretim sürüyor ({', '.join(busy)}); bitince kilitleyin.")
    try:
        result = voice.lock(s, seq) if body.locked else voice.unlock(s, seq)
    except voice.VoiceNotReady as e:
        raise HTTPException(409, str(e))
    s.commit()
    killswitch.event(pid, "voice_locked" if body.locked else "voice_unlocked", sequence_id=sequence_id, code=seq.code,
                     **{k: v for k, v in result.items() if k in ("retimed", "drift")})
    return {"sequence_id": sequence_id, "code": seq.code, **result}


@router.post("/projects/{project_id}/animatic")
@curated("animatic")
def make_animatic(project_id: ProjectId, s: Session = Depends(get_session)):
    """Animatiği kuyruğa verir: onaylı kareler (yoksa çekim kartı) geçici ya da final sesle, sesin süresine göre."""
    project_or_404(s, project_id)
    from app.worker.tasks import assemble_animatic
    assemble_animatic.delay(project_id)
    return {"queued": True}
