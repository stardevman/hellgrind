"""ÜCRETLİ: Kling 4.0 ve Happy Wan (Alibaba) Higgsfield kuyruğunda (https://api.higgsfield.ai). Bu modül testlerde yalnızca
sahte httpx taşıyıcısıyla çalışır; canlı üretim yönetmenin ayrıca onayıyla yapılır. Her giriş noktası önce
`guard("higgsfield_key")` çağırır: ücretsiz modda ya da anahtar boşken hiçbir istek gitmez.

İstek gövdesi, kuru çalıştırmanın gösterdiğiyle aynı fonksiyondan gelir (app/engine/fal_plan.body); istem, referanslar ve
bütçe fal.ai motorlarıyla ortaktır, yalnızca kuyruk farklıdır:

- **Kimlik:** `Authorization: Key KEY_ID:KEY_SECRET` (HIGGSFIELD_KEY iki parçayı iki nokta üst üsteyle birlikte tutar).
  Anahtar yalnızca BASE_URL'e gider; yükleme adresine (S3) ve çıktı CDN'ine gönderilmez. Adres ayarlanamaz.
- **Yükleme:** yerel dosya önce `POST /files/generate-upload-url` ile imzalı adres alır, sonra baytlar o adrese PUT edilir;
  istekte `public_url` kullanılır. Desteklenen türler: JPEG, PNG, WebP, GIF, MP4, WAV (başka ses türleri WAV'a çevrilir).
  Aynı içerik bir saat içinde yeniden yüklenmez (SHA-256 -> adres, Redis).
- **Kuyruk:** `POST /{uç nokta}` (Idempotency-Key ile) -> `GET /requests/{id}/status` (2 sn'den 10 sn'ye artan aralık).
  Bitiş durumları: completed (video.url), failed, nsfw (içerik denetimi), canceled. Hesap kuyruğu doluysa (429 account_queue_full) Retry-After kadar beklenip yeniden
  gönderilir.
- **Sürdürme:** gönderilen işin kimliği fal.ai yolundaki gibi Redis'e ve çekime (`scenes.fal_request`) yazılır
  (app/live/fal_queue: iş kaydı ortak). Görev yeniden teslim edilirse aynı gövde yeniden gönderilmez.
- **Hatalar:** 401 (anahtar), 402/403 (bakiye) ve 403 model_unavailable (model hesaba açık değil) -> PaidCallBlocked;
  diğer 4xx -> HiggsfieldRejected (yeniden denenmez, mesaj denetçide); 5xx ve ağ -> iş en çok bir kez yeniden gönderilir
  (aynı Idempotency-Key). Zaman aşımında aynı iş bir süre daha beklenir, yine bitmezse iptal edilir. İptal yalnızca
  kuyruktaki işte çalışır; başlamış iş biter ve ücretlenir: kaydı silinmez, çekim aynı istekle yeniden üretilince yeni iş
  gönderilmez, o iş sürdürülür. Kill-Switch dondurursa da öyle: kuyruktaki iş iptal edilir, başlamış iş sürdürülür.
- **Bedel:** istenen video saniyesi × çözünürlüğün saniye ücreti (pricing.yaml › higgsfield_video); Happy Wan
  reference-to-video'da referans videolarının saniyesi de eklenir.
  Higgsfield yanıtı fatura tutarı döndürmez: kesin tutar Higgsfield konsolundadır.
- **Çıktı:** CDN adresi 7 gün sonra silinir: sonuç gelir gelmez indirilir (çağıran nesne deposuna yazar).
"""
import json
import logging
import os
import random
import subprocess
import tempfile
import threading
import time
import uuid
from dataclasses import dataclass

import httpx

from app.budget import history, killswitch
from app.config import settings
from app.engine import fal_plan
from app.engine.providers import GenRequest, GenResult, ProviderError, TransientError
from app.live import PaidCallBlocked, guard
from app.live import fal_queue
from app.live.fal_engines import FalVideoProvider, probe, strip_audio

log = logging.getLogger("hellgrind.live.higgsfield_video")

BASE_URL = "https://api.higgsfield.ai"          # sabit: anahtar yalnızca buraya gider
HTTP_TIMEOUT = 60.0
POLL_FIRST_S, POLL_MAX_S = 2.0, 10.0
QUEUE_FULL_WAIT_S = 60.0                        # 429 account_queue_full: Retry-After en çok bu kadar beklenir
SUBMIT_RETRIES = 1                              # yalnızca 5xx / ağ: en çok bir yeniden gönderim
UPLOAD = "hg:hf:upload:{}"                      # sha256 -> Higgsfield public_url (fal.ai önbelleğinden ayrı)
UPLOAD_TTL_S = 3600
CONTENT_TYPES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
                 ".gif": "image/gif", ".mp4": "video/mp4", ".wav": "audio/wav"}
AUDIO_TO_WAV = (".m4a", ".mp3", ".aac", ".ogg", ".opus", ".flac")
CHARGE_NOTE = ("Yalnızca reddedilen bu çağrı ücretlendirilmedi; bu çekimde daha önce tamamlanan çağrılar ücretlendi ve "
               "harcamaya yazıldı (kesin tutar Higgsfield konsolundadır).")

_transport: httpx.BaseTransport | None = None   # testler sahte taşıyıcı verir; canlıda None (gerçek ağ)
_sleep = time.sleep
_now = time.monotonic


class HiggsfieldError(ProviderError):
    """Higgsfield işi tamamlanamadı (yeniden denenmez; iterasyonun genel yeniden deneme döngüsüne girmez)."""


class HiggsfieldRejected(HiggsfieldError):
    """4xx ya da içerik denetimi: istek reddedildi. Mesaj Higgsfield'in döndürdüğü gibidir."""

    def __init__(self, status: int | str, message: str, endpoint: str):
        super().__init__(f"Higgsfield isteği reddetti ({status}, {endpoint}): {message}")
        self.status, self.detail, self.endpoint = status, message, endpoint


class HiggsfieldTimeout(HiggsfieldError):
    """İş, zaman aşımı ve bir bekleme penceresi daha geçtiği hâlde bitmedi; iptal denendi."""


class FrozenButRunning(killswitch.ProjectFrozen):
    """Kill-Switch dondurdu ama iş başlamıştı, iptal edilemedi: kaydı durur, üretime devam edilince sürdürülür."""


class HTTPFailure(Exception):
    """Higgsfield'in 4xx/5xx yanıtı (sınıflandırılmadan önce)."""

    def __init__(self, status_code: int, detail: str, retry_after: float | None = None, code: str | None = None):
        super().__init__(f"HTTP {status_code}: {detail}")
        self.status_code, self.detail, self.retry_after, self.code = status_code, detail, retry_after, code


def _failure(r: httpx.Response) -> HTTPFailure:
    detail, code, retry = r.text.strip()[:600], None, None
    try:
        body = r.json()
        d = body.get("detail", body) if isinstance(body, dict) else body
        if isinstance(d, dict):
            code = d.get("code")
            retry = d.get("retry_after_seconds")
            detail = d.get("message") or json.dumps(d, ensure_ascii=False)
        elif d is not None:
            detail = d if isinstance(d, str) else json.dumps(d, ensure_ascii=False)
    except ValueError:
        pass
    header = r.headers.get("Retry-After")
    if header and header.strip().isdigit():
        retry = float(header)
    return HTTPFailure(r.status_code, detail or f"HTTP {r.status_code}", float(retry) if retry is not None else None, code)


class Client:
    """Higgsfield REST istemcisi (httpx). Yalnızca guard() geçildikten sonra kurulur."""

    def __init__(self, key: str, transport: httpx.BaseTransport | None = None):
        self.transport = transport
        self.http = httpx.Client(base_url=BASE_URL, timeout=HTTP_TIMEOUT, transport=transport,
                                 headers={"Authorization": f"Key {key}", "Accept": "application/json"})

    def _json(self, r: httpx.Response) -> dict:
        if r.status_code >= 400:
            raise _failure(r)
        return r.json() if r.content else {}

    def upload_file(self, path: str) -> str:
        """Dosyayı imzalı adrese yükler; istekte kullanılacak public_url'i döndürür."""
        content_type = CONTENT_TYPES.get(os.path.splitext(path)[1].lower())
        if content_type is None:
            raise HiggsfieldError(f"Higgsfield bu dosya türünü almaz: {os.path.basename(path)} (JPEG, PNG, WebP, GIF, "
                                  "MP4, WAV)")
        slot = self._json(self.http.post("/files/generate-upload-url", json={"content_type": content_type}))
        if not slot.get("upload_url") or not slot.get("public_url"):
            raise HiggsfieldError(f"Higgsfield yükleme adresi vermedi: {sorted(slot)}")
        headers = {str(k): str(v) for k, v in (slot.get("upload_headers") or {"Content-Type": content_type}).items()}
        with open(path, "rb") as f, httpx.Client(timeout=300.0, transport=self.transport) as plain:   # kimlik gitmez
            r = plain.put(slot["upload_url"], content=f.read(), headers=headers)
        if r.status_code >= 400:
            raise _failure(r)
        return slot["public_url"]

    def submit(self, endpoint: str, args: dict, idempotency_key: str) -> str:
        body = self._json(self.http.post(f"/{endpoint.strip('/')}", json=args,
                                         headers={"Idempotency-Key": idempotency_key}))
        if not body.get("request_id"):
            raise HiggsfieldError(f"Higgsfield yanıtında request_id yok ({endpoint}): {sorted(body)}")
        return str(body["request_id"])

    def status(self, request_id: str) -> dict:
        return self._json(self.http.get(f"/requests/{request_id}/status"))

    def cancel(self, request_id: str) -> bool:
        """Yalnızca kuyruktaki iş iptal edilir (202); başlamış iş için 400 döner (iş biter ve ücretlenir)."""
        r = self.http.post(f"/requests/{request_id}/cancel")
        return r.status_code in (200, 202)


def client() -> Client:
    return Client(guard("higgsfield_key"), _transport)


# ---------- sınıflandırma ----------

def account_problem(exc: BaseException) -> str | None:
    """Hesap kaynaklı, yeniden denemeyle düzelmeyen hatalar için yönetmene Türkçe açıklama (model erişimi, bakiye, anahtar).
    Higgsfield'de 401 kimlik, 403 bakiye hatasıdır; hesaba açık olmayan model de 403 döner (model_unavailable)."""
    status = getattr(exc, "status_code", None)
    text = str(exc).lower()
    if "model_unavailable" in text:
        return ("Bu video modeli Higgsfield hesabınıza açık değil (model_unavailable); anahtarınızda sorun yok. Çekime başka "
                f"bir motor seçin ya da Higgsfield'den modele erişim isteyin. {CHARGE_NOTE}")
    if status in (402, 403) or "insufficient" in text or "credit" in text or "balance" in text:
        return ("Higgsfield kredisi yetersiz: Higgsfield konsolundan (console.higgsfield.ai) kredi yükleyin, sonra çekimi "
                f"yeniden üretin. Higgsfield'in yanıtı: {getattr(exc, 'detail', exc)}. {CHARGE_NOTE}")
    if status == 401:
        return ("Higgsfield anahtarı reddedildi: Ayarlar › Higgsfield'da anahtarın KEY_ID:KEY_SECRET biçiminde girildiğini ve "
                f"\"Bağlantıyı sına\" sonucunu kontrol edin. {CHARGE_NOTE}")
    return None


def is_transient(exc: BaseException) -> bool:
    status = getattr(exc, "status_code", None)
    if isinstance(status, int) and (status == 429 or status >= 500):
        return True
    return isinstance(exc, (TimeoutError, httpx.TransportError))


def classify(exc: BaseException, endpoint: str) -> BaseException:
    if isinstance(exc, (HiggsfieldError, PaidCallBlocked, TransientError, killswitch.ProjectFrozen)):
        return exc
    if (reason := account_problem(exc)) is not None:
        return PaidCallBlocked(reason)
    if is_transient(exc):
        return TransientError(f"{type(exc).__name__}: {exc}")
    if isinstance(exc, HTTPFailure):
        return HiggsfieldRejected(f"HTTP {exc.status_code}", exc.detail, endpoint)
    return exc


# ---------- yükleme önbelleği ----------

_local_uploads: dict[str, str] = {}
_upload_lock = threading.Lock()


def _as_wav(path: str, tmp: str) -> str:
    out = os.path.join(tmp, "audio.wav")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", path, "-ac", "2", "-ar", "48000", out], check=True,
                   capture_output=True)
    return out


def upload_cached(cl: Client, path: str) -> tuple[str, str, bool]:
    """(public_url, sha256, önbellekten mi). Aynı içerik bir saat içinde bir kez yüklenir."""
    sha = fal_plan.sha256_of(path)
    with _upload_lock:
        url = _local_uploads.get(sha)
        if url is None:
            raw = killswitch.r().get(UPLOAD.format(sha))
            url = raw.decode() if isinstance(raw, bytes) else raw
        if url:
            _local_uploads[sha] = url
            return url, sha, True
        with tempfile.TemporaryDirectory(dir=_work_dir()) as tmp:
            src = _as_wav(path, tmp) if os.path.splitext(path)[1].lower() in AUDIO_TO_WAV else path
            url = cl.upload_file(src)
        _local_uploads[sha] = url
        killswitch.r().set(UPLOAD.format(sha), url, ex=UPLOAD_TTL_S)
        return url, sha, False


def _work_dir() -> str:
    os.makedirs(settings.work_dir, exist_ok=True)
    return settings.work_dir


def upload_key(cl: Client, key: str) -> str:
    """Nesne deposundaki dosyayı (anahtar) Higgsfield'e yükler (SHA önbellekli)."""
    from app import storage
    with tempfile.TemporaryDirectory(dir=_work_dir()) as tmp:
        path = storage.download(key, os.path.join(tmp, "upload" + (os.path.splitext(key)[1] or ".bin")))
        url, _, _ = upload_cached(cl, path)
    return url


# ---------- kuyruk ----------

@dataclass
class Outcome:
    result: dict
    request_id: str
    endpoint: str
    resumed: bool
    elapsed_s: float


def _submit(cl: Client, endpoint: str, args: dict, idempotency_key: str, deadline: float) -> str:
    """Kuyruk doluysa (429) ya da kabul denetimi geçici kapalıysa (503) Retry-After kadar bekleyip yeniden dener."""
    while True:
        try:
            return cl.submit(endpoint, args, idempotency_key)
        except HTTPFailure as e:
            busy = e.status_code == 429 or (e.status_code == 503 and e.code == "admission_control_unavailable")
            if not busy or _now() >= deadline:
                raise
            wait = min(QUEUE_FULL_WAIT_S, e.retry_after or 30.0)
            log.warning("Higgsfield kuyruğu dolu (%s), %.0f sn sonra yeniden gönderilecek", e.code or e.status_code, wait)
            _sleep(wait)


def _wait(cl: Client, endpoint: str, request_id: str, timeout_s: float, project_id: str | None) -> dict:
    """Bitmiş işin durumu (completed). Durum sorgusundaki ağ ya da 5xx hatası işi yeniden göndermez."""
    deadline = _now() + timeout_s
    delay = POLL_FIRST_S
    while True:
        try:
            st = cl.status(request_id)
        except Exception as e:                           # noqa: BLE001
            if not is_transient(e):
                raise
            if _now() >= deadline:
                raise TimeoutError(f"{endpoint} {request_id}: durum okunamadı ({e})") from e
            log.warning("Higgsfield durum sorgusu hatası (iş yeniden gönderilmez): %s", e)
            st = {}
        state = st.get("status")
        if state == "completed":
            return st
        if state == "failed":
            raise HiggsfieldError(f"Higgsfield üretimi başarısız oldu ({request_id}): "
                                  f"{st.get('error') or 'neden bildirilmedi'}")
        if state == "nsfw":
            raise HiggsfieldRejected("nsfw", "içerik denetimi üretimi durdurdu; istemi ya da referansları değiştirin",
                                     endpoint)
        if state == "canceled":
            raise HiggsfieldError(f"Higgsfield işi iptal edildi ({request_id})")
        if project_id and killswitch.is_frozen(project_id):
            if not _cancel(cl, request_id):
                log.warning("Higgsfield işi başlamış, iptal edilemedi (biter ve ücretlenir; devam edince sürdürülür): %s", request_id)
                raise FrozenButRunning(project_id)
            raise killswitch.ProjectFrozen(project_id)
        if _now() >= deadline:
            raise TimeoutError(f"{endpoint} {request_id}: {timeout_s:.0f} sn içinde bitmedi")
        _sleep(delay + random.uniform(0, 0.5))
        delay = min(delay * 1.5, POLL_MAX_S)


def _cancel(cl: Client, request_id: str) -> bool:
    try:
        return cl.cancel(request_id)
    except Exception as e:                               # noqa: BLE001 — iş zaten bitmiş olabilir
        log.warning("Higgsfield işi iptal edilemedi (%s): %s", request_id, e)
        return False


def _job(endpoint: str, args: dict) -> str:
    """İş kimliği dosyaların içeriğinden: aynı kare bir saat sonra yeniden yüklenip yeni adres alsa da aynı iş sayılır."""
    sha_of = {url: sha for sha, url in _local_uploads.items()}

    def content(v):
        return [content(x) for x in v] if isinstance(v, list) else sha_of.get(v, v) if isinstance(v, str) else v
    return fal_queue.job_key(endpoint, {k: content(v) for k, v in args.items()})


def run(cl: Client, endpoint: str, args: dict, *, timeout_s: float, scene_id: str | None = None,
        project_id: str | None = None, info: dict | None = None) -> Outcome:
    """İşi gönderir (ya da bekleyen aynı işi sürdürür), bitmesini bekler ve son durumu döndürür."""
    job = _job(endpoint, args)
    started = _now()
    entry = fal_queue.pending(job, scene_id)
    resumed = entry is not None
    submits = 1 if resumed else 0
    request_id = entry["request_id"] if entry else None
    idempotency_key = f"hg-{job}-{uuid.uuid4().hex[:12]}"     # bu çağrının yeniden gönderimleri aynı anahtarla
    noted = fal_queue._noted(args)
    if resumed:
        history.step(endpoint, request_id, resumed=True, platform="higgsfield", **noted)
        log.info("Higgsfield işi sürdürülüyor: %s %s", endpoint, request_id)
    while True:
        try:
            if request_id is None:
                submits += 1
                request_id = _submit(cl, endpoint, args, idempotency_key, _now() + timeout_s)
                fal_queue.remember(job, request_id, endpoint, scene_id, platform="higgsfield", **(info or {}))
                history.step(endpoint, request_id, platform="higgsfield", **noted)
            try:
                result = _wait(cl, endpoint, request_id, timeout_s, project_id)
            except TimeoutError:                         # zaman aşımı: aynı iş bir pencere daha beklenir
                log.warning("Higgsfield işi zaman aşımı, bir kez daha bekleniyor: %s %s", endpoint, request_id)
                try:
                    result = _wait(cl, endpoint, request_id, timeout_s, project_id)
                except TimeoutError as e:
                    if _cancel(cl, request_id):
                        fal_queue.forget(job)
                        fal_queue._scene_request(scene_id, status="failed", error=str(e))
                        raise HiggsfieldTimeout(f"Higgsfield işi zaman aşımına uğradı ({request_id}): {e}. "
                                                "Kuyruktaki iş iptal edildi.") from e
                    raise HiggsfieldTimeout(          # iş kaydı durur (status submitted): yeniden üretim aynı işi sürdürür
                        f"Video Higgsfield'de hâlâ üretiliyor ({request_id}), {2 * timeout_s / 60:.0f} dakikada bitmedi. Bir süre "
                        "sonra \"Bu sahneyi baştan üret\"e basın: aynı video beklenir, ikinci kez ödenmez.") from e
        except (HiggsfieldTimeout, FrozenButRunning):    # başlamış iş: kaydı durur; iptal edilenin kaydı yukarıda silindi
            raise
        except killswitch.ProjectFrozen:
            fal_queue.forget(job)
            fal_queue._scene_request(scene_id, status="failed", error="Kill-Switch: Higgsfield işi durduruldu")
            raise
        except (HiggsfieldError, PaidCallBlocked) as e:
            fal_queue.forget(job)
            fal_queue._scene_request(scene_id, status="failed", error=str(e))
            raise
        except Exception as e:                           # noqa: BLE001 — sınıflandırılır
            err = classify(e, endpoint)
            if isinstance(err, TransientError) and submits <= SUBMIT_RETRIES:
                log.warning("Higgsfield 5xx/ağ hatası, iş bir kez yeniden gönderiliyor: %s", e)
                fal_queue.forget(job)
                request_id = None
                continue
            fal_queue.forget(job)
            fal_queue._scene_request(scene_id, status="failed", error=str(err))
            if isinstance(err, TransientError):
                raise HiggsfieldError(f"Higgsfield işi tamamlanamadı (yeniden deneme de başarısız): {err}") from e
            raise err from e
        fal_queue.forget(job)
        fal_queue._scene_request(scene_id, status="completed", completed_at=time.time())
        return Outcome(result=result, request_id=request_id, endpoint=endpoint, resumed=resumed,
                       elapsed_s=round(_now() - started, 1))


# ---------- sağlayıcı ----------

class HiggsfieldVideoProvider(FalVideoProvider):
    """fal.ai sağlayıcısıyla aynı arayüz ve plan (mod, görsel sayısı, tahmin); yükleme, kuyruk ve bedel Higgsfield'in."""

    key_name = "higgsfield_key"

    def __init__(self, engine: str):
        if engine not in fal_plan.HIGGSFIELD_ENGINES:
            raise ValueError(f"{engine} bir Higgsfield video motoru değil")
        super().__init__(engine)

    def client(self) -> Client:
        if self._client is None:
            self._client = client()
        return self._client

    def upload(self, path: str) -> str:
        guard("higgsfield_key")
        url, _, _ = upload_cached(self.client(), path)
        return url

    def arguments(self, req: GenRequest) -> tuple[str, dict]:
        mode = self.mode(req)
        cl = self.client()
        keys = (lambda name: [upload_key(cl, k) for k in req.extra.get(name) or []] if mode == "ref" else [])
        return fal_plan.body(self.engine, mode, prompt=req.prompt, duration_s=req.duration_s,
                             resolution_=self.resolution(req.resolution),
                             audio_=bool(req.extra.get("fal_audio", settings.seedance25_audio)), seed=req.seed,
                             image_url=req.image_url, end_image_url=req.extra.get("last_frame"),
                             reference_urls=keys("fal_refs"), audio_urls=keys("fal_audio_refs"),
                             video_urls=keys("fal_video_refs"))

    def billed(self, req: GenRequest, args: dict, measured: dict) -> dict:
        """İstenen süre faturalanır (model sayfası: "per second of requested video"); Happy Wan'da gönderilen referans
        videolarının saniyesi de (girdi saniyesi; Higgsfield kendisi ölçer, burada rehberin bilinen süresi)."""
        from app.budget import pricing
        video_in = self.video_seconds(req) if args.get("video_urls") else 0.0
        c = pricing.higgsfield_cost(self.engine, self.resolution(req.resolution), float(
            args.get("duration") or fal_plan.billed_seconds(self.engine, req.duration_s)), input_video_s=video_in)
        return {"usd": c["usd"], "seconds": c["duration_s"], "input_video_s": c["input_video_s"],
                "per_second_usd": c["per_second_usd"]}

    def generate(self, req: GenRequest) -> GenResult:
        cl = self.client()
        endpoint, args = self.arguments(req)
        scene_id, project_id = req.extra.get("scene_id"), req.extra.get("project_id")
        out = run(cl, endpoint, args, timeout_s=fal_plan.TIMEOUT_S[self.engine], scene_id=scene_id,
                  project_id=project_id, info={"engine": self.engine, "mode": self.mode(req)})
        video = out.result.get("video") or {}
        if not video.get("url"):
            raise HiggsfieldError(f"Higgsfield yanıtında video yok ({out.request_id}): {sorted(out.result)}")
        path = fal_queue.download(video["url"], ".mp4")
        if not req.extra.get("fal_audio"):              # modelin sesi filmde kullanılmaz
            strip_audio(path)
        measured = probe(path)
        billed = self.billed(req, args, measured)
        meta = {"platform": "higgsfield", "endpoint": endpoint, "mode": self.mode(req), "request_id": out.request_id,
                "resumed": out.resumed, "elapsed_s": out.elapsed_s, "seed": args.get("seed"),
                "seed_sent": args.get("seed"), "expires_at": out.result.get("expires_at"), "billed": billed,
                "output": {**measured, "content_type": video.get("content_type")},
                "resolution": args.get("resolution"), "duration": args.get("duration"),
                "references": req.extra.get("fal_ref_names") or []}
        fal_queue._scene_request(scene_id, result={k: meta[k] for k in ("seed", "billed", "endpoint")},
                                 request_id=out.request_id)
        return GenResult(local_path=path, request_id=out.request_id, cost_usd=billed["usd"], engine=self.engine, meta=meta)


def get_live_provider(engine: str) -> HiggsfieldVideoProvider:
    guard("higgsfield_key")                # sağlayıcı kurulurken: engelliyse hiçbir varyasyon satırı ya da rezervasyon oluşmaz
    return HiggsfieldVideoProvider(engine)
