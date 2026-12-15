"""Senaryo çevirisi (panelin çeviri simgesi): yönetmen Türkçe metni görür, görüntü modeline Claude'un İngilizcesi gider.
`lookup` hiçbir şey çağırmaz; `translate` eksikleri projenin bütçesinden Claude'a çevirtir (yalnızca ücretli mod)."""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import ProjectId, ensure_not_frozen, paid_errors, project_or_404
from app.db import get_session
from app.hermes import translate as tr

router = APIRouter(tags=["translations"])
Text = Annotated[str, Field(min_length=1, max_length=5000)]
Name = Annotated[str, Field(min_length=1, max_length=200)]


class TranslateIn(BaseModel):
    texts: list[Text] = Field(min_length=1, max_length=400)
    names: list[Name] = Field(default_factory=list, max_length=200)
    lang: Literal["tr", "en"] = "tr"


def _view(body: TranslateIn) -> dict:
    return {"items": tr.lookup(body.texts, body.names, body.lang), "unavailable": tr.unavailable()}


@router.post("/translations/lookup")
def lookup(body: TranslateIn):
    return _view(body)


@router.post("/projects/{project_id}/translations")
def translate(project_id: ProjectId, body: TranslateIn, s: Session = Depends(get_session)):
    project_or_404(s, project_id)
    ensure_not_frozen(project_id)
    s.rollback()                                       # çağrı saniyeler sürer: bağlantı boşta beklemesin
    try:
        with paid_errors():
            tr.fill(project_id, body.texts, body.names, body.lang)
    except tr.TranslationUnavailable as e:
        raise HTTPException(409, str(e))
    return _view(body)
