"""Ayarlar: ücretli servislerin bağlantıları (anahtar, model ve uç noktalar), ücretsiz/ücretli mod ve fiyat tablosu.

Her şey `.env` dosyasına (ve fiyatlar `pricing.yaml`'a) yazılır; bkz. app.runtime_config. Anahtarlar yanıtlarda yalnızca
maskeli görünür. Ücretli moda geçiş açık onay ister ve üretim sürerken yapılmaz.
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field as PField
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import runtime_config as rc
from app.admin import require_admin
from app.budget import pricing
from app.config import settings
from app.db import get_session
from app.models import Project, Scene

router = APIRouter(tags=["settings"], dependencies=[Depends(require_admin)])   # yalnızca yönetici modunda

WORKING = ("storyboard", "probing", "generating", "correcting", "audio", "lipsync", "grading", "muxing")

SERVICES = {
    "fal": {"name": "fal.ai", "purpose": "Video: MiniMax H3 Max (taslak) ve Seedance 2.5 (final); kareler Qwen-Image / Qwen-Image-Edit",
            "key": "FAL_KEY", "console": "https://fal.ai/dashboard",
            "used_by": ["Kurgu: taslak H3 Max, \"Seedance 2.5 ile yükselt\" final (fal kuyruğu, request_id'den sürdürme)",
                        "Storyboard ve zincir kareleri: Qwen-Image-2512, Qwen-Image-Edit-2511 (+ açı LoRA'sı)",
                        "Kurgu: yönetmenin Seedance 2.0 fast seçtiği çekimler (ilk kare Flux'tan)",
                        "Varlıklar: mekân ve nesne referans görseli", "Yöntem: previs rehberinden video",
                        "Dudak senkronu (yoksa video senkronsuz kullanılır)"]},
    "higgsfield": {"name": "Higgsfield", "purpose": "Video: Kling 4.0 ve MAGI-2, çekimde ya da taslak / final motoru olarak seçilirse",
                   "key": "HIGGSFIELD_KEY", "console": "https://console.higgsfield.ai",
                   "used_by": ["Kurgu: Kling 4.0 seçilen çekimler (ilk kareden; 3-30 sn, 720p ya da 1080p)",
                               "Kurgu: MAGI-2 seçilen çekimler ve sahneler (image-to-video ya da reference-to-video; "
                               "4-30 sn, 1080p; Higgsfield kuyruğu, request_id'den sürdürme)",
                               "Çekimin ilk karesi, referans görselleri, kukla rehberi ve diyalog karışımı Higgsfield'e yüklenir "
                               "(imzalı adres)",
                               "Hesap başına aynı anda tek MAGI-2 üretimi: fazlası Higgsfield kuyruğunda bekler"]},
    "elevenlabs": {"name": "ElevenLabs", "purpose": "Türkçe diyalog seslendirme", "key": "ELEVENLABS_API_KEY",
                   "console": "https://elevenlabs.io/app",
                   "used_by": ["Ses: diyalog kanalları (konuşma motoru elevenlabs iken)"]},
    "anthropic": {"name": "Anthropic (Claude)", "purpose": "Senaryoyu İngilizceye çevirme, klip yorumu, istem yazma, asistan", "key": "ANTHROPIC_API_KEY",
                  "console": "https://console.anthropic.com",
                  "used_by": ["Senaryo: Türkçe metinler görüntü modellerine İngilizce gider (çeviri)",
                              "Kurgu: sahne istemi yazıcı, panel asistanı", "Senaryo: ayrıştırma (Hermes llm modundayken)"]},
}


def _key(env: str) -> dict:
    """Anahtarın maskeli durumu; değer yalnızca app.live içinden okunur (tembel içe aktarım)."""
    from app.live import key_state
    return key_state(rc.BY_ENV[env].attr)


def _active(service: str) -> bool:
    """Servis ücretli modda gerçekten çağrılır mı (anahtar dolu ve ilgili motor seçili)."""
    has_key = _key(SERVICES[service]["key"])["set"]
    if service == "elevenlabs":
        return settings.tts_engine == "elevenlabs" and has_key
    return has_key


MODE_KEYS = {False: "real", True: "virtual", None: "unknown"}


def _spend(s: Session) -> dict[str, dict[str, float]]:
    """Servis başına işlenen tutar, gerçek ve sanal ayrı (servis geçmişinden; silinmiş projelerin harcaması dahil)."""
    out: dict[str, dict[str, float]] = {}
    for service, dry_run, usd in s.execute(text("""SELECT service, dry_run, SUM(amount_usd) FROM service_calls
                                                   WHERE status = 'succeeded' GROUP BY 1, 2""")).all():
        row = out.setdefault(service, {"real": 0.0, "virtual": 0.0, "unknown": 0.0})
        row[MODE_KEYS[dry_run]] += float(usd or 0)
    return out


def _sum(spend: dict[str, dict[str, float]], services, mode: str) -> float:
    return round(sum(v[mode] for k, v in spend.items() if services is None or k in services), 4)


def _busy(s: Session) -> list[str]:
    rows = s.execute(select(Project.title, Scene.scene_code).join(Project, Project.id == Scene.project_id)
                     .where(Scene.status.in_(WORKING)).order_by(Project.title, Scene.scene_code)).all()
    return [f"{t} {c}" for t, c in rows]


def _missing(service: str) -> list[str]:
    from app.live import missing_packages                    # tembel: app.live yalnızca gerektiğinde yüklenir
    return missing_packages(service)


def higgsfield_selected() -> bool:
    """Ayarlar'daki taslak ya da final motoru Higgsfield'de (Kling 4.0, MAGI-2) mi."""
    from app.engine.fal_plan import HIGGSFIELD_ENGINES
    return settings.video_draft_engine in HIGGSFIELD_ENGINES or settings.video_final_engine in HIGGSFIELD_ENGINES


def _needed(service: str) -> tuple[bool, str]:
    """Servis şu ayarlarla ücretli modda çağrılır mı; çağrılmıyorsa neden."""
    if service == "higgsfield" and not higgsfield_selected() and not _key("HIGGSFIELD_KEY")["set"]:
        return False, ("isteğe bağlı: taslak ve final motoru Higgsfield'de değil; anahtar girilince Kling 4.0 ve MAGI-2 "
                       "projede ya da çekimde seçilebilir")
    if service == "elevenlabs" and settings.tts_engine != "elevenlabs":
        return False, f"konuşma motoru {settings.tts_engine}: ElevenLabs çağrılmaz, anahtar gerekmez"
    return True, ""


def _scorer() -> dict:
    """Ücretli modda kalite kapısı gerçek skorlayıcıyı ister; yoksa üretim başlamaz."""
    from app.quality import scorer
    if settings.quality_scorer == "dry":
        return {"ready": False, "message": "QUALITY_SCORER=dry: ücretli modda üretim başlamaz (auto ya da real olmalı)"}
    reason = scorer.unavailable()
    return {"ready": reason is None, "message": reason or "Gerçek kalite skorlayıcısı hazır (OpenCLIP + SFace, yerel ve ücretsiz)"}


def _translator() -> dict:
    """Ücretli modda Türkçe metinler sağlayıcıya gitmeden Claude ile İngilizceye çevrilir (hermes/translate.py)."""
    from app.hermes import translate
    if not _key("ANTHROPIC_API_KEY")["set"]:
        return {"ready": False, "message": "Anthropic anahtarı yok: Türkçe senaryoyla ücretli üretim başlamaz, İngilizce "
                                           "senaryo çalışır"}
    return {"ready": True, "message": f"Türkçe metinler görüntü modellerine gitmeden Claude ile İngilizceye çevrilir ({translate.model()})"}


def state(s: Session) -> dict:
    rc.refresh_if_changed()
    spend = _spend(s)
    services = []
    for sid, meta in SERVICES.items():
        fields = []
        for f in rc.FIELDS:
            if f.service != sid:
                continue
            item = {"env": f.env, "label": f.label, "kind": f.kind}
            if f.kind == "secret":
                item.update(_key(f.env))
            else:
                value = rc.display(getattr(settings, f.attr))      # seçenekler metin: sayılar ve açık/kapalı da
                default = rc.display(type(settings).model_fields[f.attr].default)
                item.update({"value": value, "default": default, "choices": list(f.choices),
                             "url": f.url.format(value) if f.url else None, "minimum": f.minimum})
            fields.append(item)
        needed, why = _needed(sid)
        services.append({"id": sid, "name": meta["name"], "key_env": meta["key"], "needed": needed, "not_needed_reason": why,
                         "missing_packages": _missing(sid), "purpose": meta["purpose"], "console": meta["console"],
                         "used_by": meta["used_by"], "fields": fields, "active": _active(sid),
                         "key_set": _key(meta["key"])["set"], "spent_usd": _sum(spend, {sid}, "real"),
                         "virtual_usd": _sum(spend, {sid}, "virtual"), "unknown_usd": _sum(spend, {sid}, "unknown")})
    return {
        "dry_run": settings.dry_run, "editable": bool(rc.env_path()), "env_file": rc.env_path(),
        "confirmation": rc.PAID_CONFIRMATION, "busy": _busy(s), "services": services,
        "spent_usd": _sum(spend, None, "real"), "virtual_usd": _sum(spend, None, "virtual"),
        "unknown_usd": _sum(spend, None, "unknown"), "audit": rc.audit(),
        "pricing_file": settings.pricing_file, "scorer": _scorer(), "translator": _translator(),
    }


@router.get("/settings")
def get_settings(s: Session = Depends(get_session)):
    return state(s)


class SettingsIn(BaseModel):
    values: dict[str, str] = PField(min_length=1, max_length=20)


@router.patch("/settings")
def patch_settings(body: SettingsIn, s: Session = Depends(get_session)):
    """Beyaz listedeki ayarları .env'e yazar ve bütün süreçlerde tazeler. Boş anahtar değeri anahtarı siler."""
    try:
        changed = rc.update(body.values)
    except rc.ConfigError as e:
        raise HTTPException(422, str(e))
    return {"changed": [c["field"] for c in changed], **state(s)}


class ModeIn(BaseModel):
    paid: bool
    confirm: str | None = PField(None, max_length=100)


@router.post("/settings/mode")
def set_mode(body: ModeIn, s: Session = Depends(get_session)):
    """Ücretli moda geçiş: onay ifadesi ve üretimin durmuş olması gerekir. Ücretsiz moda dönüş her zaman serbesttir."""
    if body.paid and higgsfield_selected() and not _key("HIGGSFIELD_KEY")["set"]:
        raise HTTPException(422, "Higgsfield anahtarı tanımlı değil: taslak ya da final video motoru Higgsfield'de (Kling 4.0, MAGI-2). "
                                 "Önce Ayarlar › Higgsfield'den anahtarı (KEY_ID:KEY_SECRET) girin ya da motoru değiştirin.")
    if body.paid and not _key("FAL_KEY")["set"]:                # kareler ve video motorları fal.ai'de
        raise HTTPException(422, "fal.ai anahtarı tanımlı değil: video (H3 Max taslak, Seedance 2.5 final) ve kareler "
                                 "fal.ai'de üretilir. Önce Ayarlar › fal.ai'den anahtarı girin.")
    if body.paid:
        missing = [m for sid in SERVICES if _needed(sid)[0] for m in _missing(sid)]
        if missing:
            raise HTTPException(422, f"Ücretli paketler kurulu değil ({', '.join(missing)}): imajı yeniden derleyin "
                                     "(docker compose up -d --build).")
    try:
        result = rc.set_mode(body.paid, body.confirm, _busy(s) if body.paid else [])
    except rc.ConfigError as e:
        raise HTTPException(409 if "Üretim sürerken" in str(e) else 422, str(e))
    return {**result, **state(s)}


@router.get("/settings/pricing")
def get_pricing():
    rc.refresh_if_changed()
    with open(settings.pricing_file, encoding="utf-8") as f:
        raw = f.read()
    return {"path": settings.pricing_file, "text": raw, "table": pricing.validate_table(raw)}


class PricingIn(BaseModel):
    text: str = PField(min_length=10, max_length=20000)


@router.put("/settings/pricing")
def put_pricing(body: PricingIn):
    """Doğrulanmış fiyat tablosunu yazar; bütçe rezervasyonları hemen yeni fiyatlarla yapılır."""
    try:
        data = pricing.save_table(body.text)
    except pricing.PricingError as e:
        raise HTTPException(422, str(e))
    try:
        rc.bump([{"field": "pricing.yaml", "action": "set", "detail": "fiyat tablosu güncellendi"}])
    except Exception:                                          # Redis yoksa yalnızca bu süreç güncel
        pass
    return {"path": settings.pricing_file, "text": body.text, "table": data}


@router.post("/settings/test/{service}")
def test_connection(service: str):
    """Anahtarın sağlayıcı tarafından kabul edilip edilmediği (ücretsiz doğrulama ucu; üretim yapmaz)."""
    if service not in SERVICES:
        raise HTTPException(404, "Bilinmeyen servis")
    rc.refresh_if_changed()
    from app.live import probe, probe_key                    # ağ kodu yalnızca app/live altında, tembel yüklenir
    return probe.check(service, probe_key(rc.BY_ENV[SERVICES[service]["key"]].attr))

