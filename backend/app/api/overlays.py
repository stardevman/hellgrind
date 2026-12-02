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
from app.core.hashing import stable_hash
from app.curation import curated
from app.db import get_session, session_scope
from app.engine.iteration import make_thumb
from app.models import Sequence
from app.post.overlays import TimelineOverlay

router = APIRouter(tags=["overlays"])
OverlayId = Annotated[str, Path(pattern=UUID_PATTERN)]


def _media(key: str | None) -> str | None:
    return f"/api/media?key={key}" if key else None


def overlay_out(o: TimelineOverlay) -> dict:
    p = o.params or {}
    return {"id": str(o.id), "project_id": str(o.project_id),
            "sequence_id": str(o.sequence_id) if o.sequence_id else None, "lane": o.lane,
            "start_s": o.start_s, "duration_s": o.duration_s, "filename": p.get("filename"),
            "media": p.get("media", "video"), "url": _media(o.file_key), "thumb_url": _media(o.thumb_key)}


@router.get("/projects/{project_id}/overlays")
def list_overlays(project_id: ProjectId, s: Session = Depends(get_session)):
    project_or_404(s, project_id)
    rows = s.scalars(select(TimelineOverlay).where(TimelineOverlay.project_id == project_id, TimelineOverlay.is_active)
                     .order_by(TimelineOverlay.lane, TimelineOverlay.start_s, TimelineOverlay.created_at))
    return [overlay_out(o) for o in rows]


@router.post("/sequences/{sequence_id}/overlays", status_code=201)
@curated("overlay_add")
async def add_overlay(sequence_id: SequenceId, request: Request,
                      filename: str = Query(..., min_length=1, max_length=200),
                      lane: int = Query(2, ge=2, le=9), start_s: float = Query(0.0, ge=0, le=36000),
                      seconds: float = Query(STILL_SECONDS, ge=0.5, le=600)):
    """Üst ize klip (ham gövde): video (kendi süresi) ya da görsel (`seconds` süren sabit klip). `start_s` sekansın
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
            clip, clip_ext, sha, duration = _visual_clip(tmp, path, ext, seconds, "Görüntü izi")
            key = f"external/overlays/{project_id}/{sha}{clip_ext}"
            if not storage.exists(key):
                storage.put_file(clip, key)
            thumb = f"thumbs/overlays/{project_id}/{sha}.jpg"
            if not storage.exists(thumb):
                thumb = make_thumb(clip, thumb)
            with session_scope() as s:
                o = TimelineOverlay(project_id=project_id, sequence_id=sequence_id, lane=lane, file_key=key,
                                    thumb_key=thumb, start_s=start_s, duration_s=duration,
                                    params={"filename": os.path.basename(filename),
                                            "media": "image" if ext in IMAGE_EXTS else "video"},
                                    content_hash=stable_hash({"overlay": sha}))
                s.add(o)
                s.flush()
                out = overlay_out(o)
            return {"overlay": out, "project_id": project_id, "stages": reassemble(project_id)}
        return await run_in_threadpool(store)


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
