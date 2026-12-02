"""Ücretli kare çizimi (ağ yok; ücretli modüller yalnızca fonksiyon içinde yüklenir).

Qwen-Image-2512 ve Qwen-Image-Edit-2511 fal.ai'de (app/live/fal_qwen.py). Çağıranlar (storyboard, referans görselleri) ve
kalite kapıları buradan geçer.
"""
from app.budget import pricing
from app.engine import paid


def key_name() -> str:
    return "fal_key"


def ready(kind: str = "keyframe") -> bool:
    """Bu tür kare (keyframe: metinden; edit_keyframe: referanstan) ücretli modda çizilebilir mi."""
    return paid.available("fal_key")


def estimate(model: str = "qwen", edit_mode: str = "full", angles: bool = False, width: int | None = None,
             height: int | None = None) -> float:
    """Tek karenin rezervasyonu: megapiksel başına (boy verilirse ona göre; kalite modu fiyatı değiştirmez)."""
    name = "qwen_image" if model == "qwen" else "qwen_edit_lora" if angles else "qwen_edit"
    return pricing.estimate_fal_image(name, width or 1280, height or 704)


def keyframe_image(prompt: str, seed: int, project_id: str | None = None, width: int | None = None,
                   height: int | None = None):
    from app.live import fal_qwen               # ücretli modül: yalnızca fonksiyon içinde
    return fal_qwen.keyframe_image(prompt, seed, project_id, width=width, height=height)


def edit_keyframe_image(prompt: str, seed: int, references: list[dict], negative: str = "",
                        project_id: str | None = None, mode: str | None = None, angles: dict | None = None,
                        noted: dict | None = None):
    from app.live import fal_qwen               # ücretli modül: yalnızca fonksiyon içinde
    return fal_qwen.edit_keyframe_image(prompt, seed, references, negative, project_id, mode, angles=angles,
                                        noted=noted)
