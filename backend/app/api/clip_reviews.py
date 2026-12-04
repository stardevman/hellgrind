"""Claude'un klip yorumu uçları (quality/clip_review.py): bir adayı ya da filmde oynayan, yorumu olmayan bütün klipleri kontrol
ettirme. Yorumlar overview'da adayın `claude` alanındadır. Ücretlidir (Claude API) ve filmin bütçesinden gider; yeni adaylar
proje ayarı `clip_review` açıkken kendiliğinden sıraya girer."""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import UUID_PATTERN, ProjectId, SceneId, ensure_not_frozen, project_or_404, scene_or_404
from app.budget import killswitch
from app.config import project_settings
from app.db import get_session
from app.models import Variation
from app.quality import clip_review

router = APIRouter(tags=["clip-review"])


def _ready(project_id: str) -> None:
    if why := clip_review.unavailable():
        raise HTTPException(409, why)
    ensure_not_frozen(project_id)


@router.get("/projects/{project_id}/claude-review")
def state(project_id: ProjectId, s: Session = Depends(get_session)):
    """Kendiliğinden kontrol açık mı, yapılabiliyor mu; yorumu olmayan kaç klip var ve hepsi yaklaşık kaç dolar tutar."""
    p = project_or_404(s, project_id)
    rows = clip_review.unreviewed(s, project_id)
    why = clip_review.unavailable()
    return {"on": bool(project_settings(p.settings).get("clip_review", True)), "available": why is None, "reason": why,
            "pending": len(rows), "estimate_usd": round(sum(clip_review.estimate(float(sc.duration_s or 0)) for _, sc in rows), 4),
            "clip_usd": round(clip_review.estimate(10.0), 4)}


@router.post("/projects/{project_id}/claude-review", status_code=202)
def review_film(project_id: ProjectId, s: Session = Depends(get_session)):
    """Filmde oynayan, güncel yorumu olmayan bütün klipler sıraya girer."""
    project_or_404(s, project_id)
    _ready(project_id)
    ids = [str(v.id) for v, _ in clip_review.unreviewed(s, project_id)]
    return {"queued": clip_review.queue(project_id, ids)}


@router.post("/scenes/{scene_id}/claude-review", status_code=202)
def review_scene(scene_id: SceneId, variation_id: str | None = Query(None, pattern=UUID_PATTERN),
                 s: Session = Depends(get_session)):
    """Bir aday (verilmezse filmde oynayan): yorumu varsa yeniden yazılır."""
    sc = scene_or_404(s, scene_id)
    v = s.get(Variation, variation_id) if variation_id else \
        s.scalar(select(Variation).where(Variation.scene_id == sc.id, Variation.refined_rank == 1))
    if v is None or v.scene_id != sc.id or clip_review.clip_of(s, v) is None:
        raise HTTPException(404, "Bu çekimin izlenebilir böyle bir klibi yok")
    _ready(str(sc.project_id))
    queued = clip_review.queue(str(sc.project_id), [str(v.id)], force=True)
    if not queued:
        raise HTTPException(409, "Bu klip zaten kontrol ediliyor.")
    killswitch.event(str(sc.project_id), "clip_review_started", scene_id=str(sc.id), code=sc.scene_code)
    return {"queued": queued}
