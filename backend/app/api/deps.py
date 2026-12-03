"""Ortak API bağımlılıkları: kimlik biçimi doğrulama, 404 yardımcıları ve Kill-Switch denetimi."""
import re
from contextlib import contextmanager
from typing import Annotated

from fastapi import HTTPException, Path, Request
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.budget import killswitch
from app.config import settings
from app.models import Project, Scene

UUID_PATTERN = r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"

# Biçimi bozuk kimlik veritabanına gitmeden 422 olur (aksi halde sürücü hatası 500 döner).
ProjectId = Annotated[str, Path(pattern=UUID_PATTERN)]
SceneId = Annotated[str, Path(pattern=UUID_PATTERN)]
VariationId = Annotated[str, Path(pattern=UUID_PATTERN)]
AssetId = Annotated[str, Path(pattern=UUID_PATTERN)]
SequenceId = Annotated[str, Path(pattern=UUID_PATTERN)]
TrackId = Annotated[str, Path(pattern=UUID_PATTERN)]
ImageId = Annotated[str, Path(pattern=UUID_PATTERN)]


def project_or_404(s: Session, project_id: str) -> Project:
    p = s.get(Project, project_id)
    if p is None:
        raise HTTPException(404, "Proje bulunamadı")
    return p


def scene_or_404(s: Session, scene_id: str) -> Scene:
    sc = s.get(Scene, scene_id)
    if sc is None:
        raise HTTPException(404, "Sahne bulunamadı")
    return sc


def ensure_not_frozen(project_id: str) -> None:
    """Dondurulmuş projede yeni iş başlatılamaz. Veri DEĞİŞTİRİLMEDEN önce çağrılmalı: 423 dönen istek durumu bozmamalı."""
    if killswitch.is_frozen(project_id):
        raise HTTPException(423, "Proje Kill-Switch ile dondurulmuş. Önce üretime devam ettir.")


@contextmanager
def paid_errors():
    """İstek içinde yapılan ücretli çağrının (Faz 18) hatalarını Türkçe HTTP yanıtlarına çevirir. Her durumda
    rezervasyon iade edilmiş ya da hiç alınmamıştır."""
    from app.engine.providers import H3Disabled, TransientError
    from app.live import PaidCallBlocked                 # yalnızca kilit; ücretli paket yüklenmez
    from app.budget.consent import ConsentRequired
    try:
        yield
    except ConsentRequired:                              # 428: panel izin penceresini açar, izin verilince yineler
        raise
    except killswitch.ProjectFrozen:
        raise HTTPException(423, "Bütçe limiti doldu ya da proje donduruldu")
    except PaidCallBlocked as e:
        raise HTTPException(409, f"Ücretli çağrı engellendi: {e}")
    except H3Disabled as e:                              # kaldırılmış motorun eski klibi
        raise HTTPException(409, str(e))
    except TransientError as e:
        raise HTTPException(503, f"Ücretli servis geçici olarak yanıt vermedi; biraz sonra yeniden dene. ({e})")


def _project_of(params: dict) -> str | None:
    from app.db import session_scope
    from app.models import Asset
    if params.get("project_id"):
        return params["project_id"]
    for key, model in (("scene_id", Scene), ("asset_id", Asset)):
        if params.get(key) and re.match(UUID_PATTERN, params[key]):
            with session_scope() as s:
                row = s.get(model, params[key])
                return str(row.project_id) if row is not None and row.project_id else None
    return None


async def translation_billing(request: Request) -> None:
    """Ücretli modda, değiştiren isteklerde (plan onayı, motor seçimi…) kurulan istemin eksik çevirisi projenin bütçesinden
    yapılır. Salt okunur istekler ve kuru çalıştırma yalnızca saklanan çevirilere bakar. Eşzamansız olması şart: bağlam
    değişkeni uç noktanın iş parçacığına ancak böyle geçer."""
    if settings.dry_run or request.method == "GET" or request.query_params.get("dry_run") == "true":
        return
    project_id = await run_in_threadpool(_project_of, dict(request.path_params))
    if project_id:
        from app.hermes import translate
        translate.begin(project_id, strict=False)
