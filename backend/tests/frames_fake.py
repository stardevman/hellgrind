"""Sahte fal.ai kare çizimi (Qwen-Image-2512, Qwen-Image-Edit-2511): app.live.fal_qwen gövdesini gerçekten kurar, yalnızca
ağ adımı (fal kuyruğu, yükleme, indirme) sahtedir. Her çağrı `calls`'a yazılır: uç nokta, gövde (istem, seed, image_urls,
adım ayarları, loras), model ve kayıt notu. `image` her çağrıda dönen PNG'dir (testler değiştirebilir)."""
import pathlib

from app.engine.providers import GenResult

FAKE_URL = "https://fal.test/"


class FakeFrames:
    def __init__(self, image: bytes, tmp: pathlib.Path):
        self.image, self.tmp = image, tmp
        self.calls: list[dict] = []
        self.failing = 0                       # sıradaki bu kadar çağrı hata verir (geçici)

    def install(self, monkeypatch):
        from app.live import fal_queue, fal_qwen
        monkeypatch.setattr(fal_queue, "client", lambda: object())
        monkeypatch.setattr(fal_queue, "upload_key", lambda client, key: FAKE_URL + key)

        def image(endpoint: str, args: dict, project_id, model: str, noted: dict | None = None) -> GenResult:
            n = len(self.calls)
            self.calls.append({"endpoint": endpoint, "args": args, "model": model, "noted": noted or {},
                               "project_id": project_id})
            if self.failing:
                self.failing -= 1
                raise fal_queue.FalError("sahte fal.ai hatası")
            path = self.tmp / f"fal_frame_{n}.png"
            path.write_bytes(self.image)
            size = args.get("image_size") or {}
            return GenResult(local_path=str(path), request_id=f"fal-req-{n}",
                             cost_usd=fal_qwen.cost(model, size.get("width"), size.get("height")), engine="fal_qwen",
                             meta={"endpoint": endpoint, "seed": args.get("seed"), "model": model, **(noted or {})})
        monkeypatch.setattr(fal_qwen, "_image", image)
        return self

    # ---- okuma yardımcıları
    def edits(self) -> list[dict]:
        """Qwen-Image-Edit çağrıları (referanstan, zincir, kesme, açı LoRA'sı)."""
        return [c for c in self.calls if c["model"] in ("qwen_edit", "qwen_edit_lora")]

    def texts(self) -> list[dict]:
        """Qwen-Image çağrıları (metinden)."""
        return [c for c in self.calls if c["model"] == "qwen_image"]

    @staticmethod
    def keys(call: dict) -> list[str]:
        """Çağrının görsel girdileri (nesne deposu anahtarları), istemdeki image 1..3 sırasıyla."""
        return [u[len(FAKE_URL):] for u in call["args"].get("image_urls") or []]
