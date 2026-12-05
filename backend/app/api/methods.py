"""Çekim üretim yöntemi, dış çekim ve previs rehberi yükleme, elle düzeltme (Faz 15)."""
import os
import subprocess
import tempfile
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app import storage
from app.api.finishing import ensure_not_upscaling
from app.api.deps import ProjectId, SceneId, VariationId, ensure_not_frozen, paid_errors, project_or_404, scene_or_404
from app.api.plan import dispatch_result, ensure_idle
from app.api.uploads import extension, receive
from app.config import project_settings, settings
from app.core.hashing import stable_hash, visual_fingerprint
from app.curation import curated
from app.db import get_session, session_scope
from app.engine import methods
from app.engine.providers import route_engine
from app.engine.references import EXTENSIONS, sha_of, streams
from app.engine.scene_parts import heading_key
from app.models import Project, Revision, Scene, Sequence, Variation
from app.quality import clip_review
from app.quality.anomaly import detect_anomalies, detect_frame_anomalies, probe_duration
from app.schemas import AnimateIn, CameraIn, MethodIn, PromptSpecIn, RevisionActiveIn

router = APIRouter(tags=["methods"])
VIDEO_EXTS, IMAGE_EXTS = EXTENSIONS["video"], EXTENSIONS["image"]
VISUAL_EXTS = VIDEO_EXTS + IMAGE_EXTS                     # dış çekim: video ya da görsel (sabit klibe çevrilir)
METHOD_TR = {"generate": "yapay zekâ üretimi", "previs_guide": "previs rehberi", "external": "dış çekim"}
STILL_SECONDS = 5.0                                     # zaman çizelgesine eklenen görselin varsayılan süresi


def _ready(scene_id: str) -> float:
    """Yüklemeden önce: sahne var, proje dondurulmamış (yükleme sonrası montaj kuyruğa girer), sahne meşgul değil.
    Dönen: çekimin süresi (görsel, bu süre kadar sabit klip olur)."""
    with session_scope() as s:
        sc = scene_or_404(s, scene_id)
        ensure_not_frozen(str(sc.project_id))
        ensure_idle(sc)
        return float(sc.duration_s or STILL_SECONDS)


def _check_video(path: str, what: str, still_ok: bool = False) -> None:
    """still_ok: duran görüntü kusur sayılmaz (logo animasyonunun sonu, kapanış kartı; görsel dosyası da zaten kabul edilir)."""
    if "video" not in streams(path):
        raise HTTPException(422, f"{what}: dosyada görüntü akışı yok.")
    anomalies = [a for a in detect_anomalies(path) if not (still_ok and a["type"] == "freeze")]
    if anomalies:
        found = ", ".join(sorted({a["type"] for a in anomalies}))
        raise HTTPException(422, f"{what} kalite kontrolünden geçemedi ({found}).")


def _still_clip(image: str, seconds: float, out: str) -> None:
    """Görseli filmin karesine (1280x720, 24 fps; oranı korunur, kenarlar siyah) oturan, `seconds` süren sessiz klip yapar."""
    from app.post.timeline import FPS, HEIGHT, WIDTH
    vf = (f"scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=decrease,"
          f"pad={WIDTH}:{HEIGHT}:(ow-iw)/2:(oh-ih)/2,format=yuv420p")
    proc = subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-loop", "1", "-framerate", str(FPS),
                           "-i", image, "-t", f"{seconds:.3f}", "-vf", vf, "-r", str(FPS), "-c:v", "libx264",
                           "-tune", "stillimage", "-preset", "veryfast", "-movflags", "+faststart", out],
                          capture_output=True, text=True)
    if proc.returncode != 0:
        raise HTTPException(422, "Görsel videoya çevrilemedi: " + proc.stderr.strip()[-200:])


def _visual_clip(tmp: str, path: str, ext: str, seconds: float, what: str) -> tuple[str, str, str, float]:
    """Yüklenen video ya da görsel → (klip yolu, uzantı, içerik özeti, süre). Video kalite kontrolünden geçer ve kendi
    süresini taşır; görsel (siyah ya da tek renk değilse) `seconds` süren sabit klibe çevrilir. Kusurluysa 422."""
    if ext not in IMAGE_EXTS:
        _check_video(path, what, still_ok=True)
        return path, ext, sha_of(path), round(probe_duration(path), 3)
    from PIL import Image, UnidentifiedImageError
    png = os.path.join(tmp, "still.png")
    try:
        with Image.open(path) as im:
            im.convert("RGB").save(png, "PNG")
    except (UnidentifiedImageError, OSError):
        raise HTTPException(422, f"{what}: görsel okunamadı; PNG, JPEG ya da WebP yükleyin.")
    anomalies = detect_frame_anomalies(png)
    if anomalies:
        found = ", ".join(sorted({a["type"] for a in anomalies}))
        raise HTTPException(422, f"{what} kalite kontrolünden geçemedi ({found}).")
    seconds = round(float(seconds), 3)
    clip = os.path.join(tmp, "still.mp4")
    _still_clip(png, seconds, clip)
    # içerik-adresli: aynı görsel aynı sürede aynı anahtarı alır (kodlayıcının bayt farkı özeti değiştirmez)
    return clip, ".mp4", stable_hash({"still": sha_of(png), "seconds": seconds}), seconds


def _apply_method(scene_id: str, method: str, **fields) -> dict:
    """Yöntemi (ve dosya alanlarını) yazar; dış çekimi rafine #1 yapar; planı çıkarıp kuyruğa verir."""
    with session_scope() as s:
        sc = s.get(Scene, scene_id)
        sc.method = method
        for key, value in fields.items():
            setattr(sc, key, value)
        fingerprint = visual_fingerprint(sc, [], []) if method == "external" else None
    if method == "external":
        methods.register_external(scene_id, fingerprint)        # görüntü üretilmez, para harcanmaz
    with session_scope() as s:
        result = dispatch_result(s, s.get(Scene, scene_id))
    return {"method": method, **result}


@router.post("/scenes/{scene_id}/keyframe")
@curated("keyframe_upload")
async def upload_keyframe(scene_id: SceneId, request: Request, filename: str = Query(..., min_length=1, max_length=200)):
    """MiniMax H3 ilk karesi (ham gövde, ?filename=kare.png): storyboard karesinin yerine geçer; FL2VA ve Ref2VA videoları
    bu kareden başlar (kompozisyon kareyle kontrol edilir). JPEG'e çevrilir; siyah ya da tek renk kare reddedilir.
    Görsel özet değişir: uygulamak için sahne yeniden üretilir (kendiliğinden üretim başlamaz)."""
    ext = extension(filename, IMAGE_EXTS, "İlk kare")
    await run_in_threadpool(_ready, scene_id)
    os.makedirs(settings.work_dir, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        path = os.path.join(tmp, "upload" + ext)
        await receive(request, path)

        def store():
            from PIL import Image, UnidentifiedImageError
            from app.quality.anomaly import detect_frame_anomalies
            jpg = os.path.join(tmp, "keyframe.jpg")
            try:
                with Image.open(path) as im:
                    im.convert("RGB").save(jpg, "JPEG", quality=95)
            except (UnidentifiedImageError, OSError):
                raise HTTPException(422, "İlk kare okunamadı: PNG, JPEG ya da WebP yükleyin.")
            anomalies = detect_frame_anomalies(jpg)
            if anomalies:
                found = ", ".join(sorted({a["type"] for a in anomalies}))
                raise HTTPException(422, f"İlk kare kalite kontrolünden geçemedi ({found}).")
            sha = sha_of(jpg)
            key = f"keyframes/{scene_id}/{sha}.jpg"
            if not storage.exists(key):
                storage.put_file(jpg, key, "image/jpeg")
            with session_scope() as s:
                sc = s.get(Scene, scene_id)
                sc.keyframe_key, sc.keyframe_hash = key, sha
            return {"scene_id": scene_id, "keyframe_url": f"/api/media?key={key}",
                    "hint": "İlk kare kaydedildi; uygulamak için sahneyi yeniden üret."}
        return await run_in_threadpool(store)


@router.delete("/scenes/{scene_id}/keyframe")
@curated("keyframe_clear")
def clear_keyframe(scene_id: SceneId, s: Session = Depends(get_session)):
    """Yüklenen ilk kareyi kaldırır: video yeniden storyboard karesinden başlar."""
    sc = scene_or_404(s, scene_id)
    sc.keyframe_key = sc.keyframe_hash = None
    s.commit()
    return {"scene_id": scene_id, "hint": "Yüklenen ilk kare kaldırıldı; uygulamak için sahneyi yeniden üret."}


def _not_upscaling(scene_id) -> None:
    with session_scope() as s:
        ensure_not_upscaling(s, scene_id)


def _variation_not_upscaling(variation_id) -> None:
    with session_scope() as s:
        v = s.get(Variation, variation_id)
        if v is not None and v.scene_id is not None:
            ensure_not_upscaling(s, v.scene_id)


@router.post("/scenes/{scene_id}/external")
@curated("external_upload")
async def upload_external(scene_id: SceneId, request: Request, filename: str = Query(..., min_length=1, max_length=200)):
    """Dışarıda bitirilmiş çekim (ham gövde, ?filename=kovalama.mp4) ya da görsel (?filename=kart.png: çekimin süresi
    kadar sabit klip olur). Görüntü üretilmez; klip anomali kontrolünden, sesten ve montajdan geçer. Dosyanın içerik özeti
    görsel özetin yerine geçer; çekimin süresi klibin süresi olur (zaman çizelgesi gerçek klibi gösterir)."""
    ext = extension(filename, VISUAL_EXTS, "Dış çekim")
    await run_in_threadpool(_not_upscaling, scene_id)
    seconds = await run_in_threadpool(_ready, scene_id)
    os.makedirs(settings.work_dir, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        path = os.path.join(tmp, "external" + ext)
        await receive(request, path)

        def store():
            clip, clip_ext, sha, duration = _visual_clip(tmp, path, ext, seconds, "Dış çekim")
            key = f"external/{scene_id}/{sha}{clip_ext}"
            if not storage.exists(key):
                storage.put_file(clip, key)
            return _apply_method(scene_id, "external", external_key=key, external_hash=sha, duration_s=duration)
        return await run_in_threadpool(store)


def _new_shot(project_id: str, scene_id: str, index: int | None, duration: float, filename: str, key: str,
              sha: str) -> str:
    """Zaman çizelgesinde `index`. sıraya (0 = başa, None = sona) dış çekim olarak yeni çekim açar; sonraki çekimler bir
    sıra kayar. Önceki çekimin (başa eklenirse ilk çekimin) sekansına ve sahnesine katılır. Kodu, senaryonun ileride
    üreteceği kodlarla çakışmasın diye sahnenin sonundan (SH99'dan geriye) alınır. Dönen: çekim kodu."""
    from app.api.projects import _sequence_for
    with session_scope() as s:
        project = project_or_404(s, project_id)
        shots = list(s.scalars(select(Scene).where(Scene.project_id == project_id)
                               .order_by(Scene.seq_order, Scene.scene_code)))
        at = len(shots) if index is None else min(index, len(shots))
        anchor = shots[at - 1] if at > 0 else (shots[0] if shots else None)
        seq = (s.get(Sequence, anchor.sequence_id) if anchor is not None and anchor.sequence_id
               else _sequence_for(s, project_id, None))
        head = heading_key(anchor) if anchor is not None else "S001"
        used = {x.scene_code for x in shots}
        code = next((c for c in (f"{head}_SH{n:02d}" for n in range(99, 0, -1)) if c not in used), None)
        if code is None:
            raise HTTPException(409, f"{head} sahnesinde yeni çekim kodu kalmadı (SH01–SH99 dolu).")
        title = os.path.splitext(os.path.basename(filename))[0][:80]
        sc = Scene(id=scene_id, project_id=project_id, sequence_id=seq.id, scene_code=code, seq_order=0,
                   script_text="", description=f"Eklenen klip: {title}", emotion="neutral",
                   camera=CameraIn().model_dump(), prompt_spec=PromptSpecIn().model_dump(), duration_s=duration,
                   method="external", external_key=key, external_hash=sha)   # baştan dış çekim: asla üretime girmez
        sc.engine = route_engine(sc, project_settings(project.settings))
        s.add(sc)
        shots.insert(at, sc)
        for order, x in enumerate(shots, start=1):        # sıra baştan numaralanır: aynı sıralı çekimler de doğru kayar
            x.seq_order = order
        try:
            s.flush()
        except IntegrityError:
            raise HTTPException(409, f"Bu projede '{code}' kodlu bir çekim zaten var; yeniden deneyin.")
    return code


@router.post("/projects/{project_id}/shots", status_code=201)
@curated("shot_insert")
async def insert_shot(project_id: ProjectId, request: Request,
                      filename: str = Query(..., min_length=1, max_length=200),
                      index: int | None = Query(None, ge=0, le=100_000),
                      seconds: float = Query(STILL_SECONDS, ge=1, le=60)):
    """Kurgu ekranından tek adımda yeni çekim (ham gövde): video ya da görsel (görsel `seconds` süren sabit klip olur).
    `index` çekimin zaman çizelgesindeki yeridir (0 = başa; verilmezse sona). Dosya önce denetlenir, çekim ancak sonra
    açılır (kusurlu dosya boş çekim bırakmaz). Görüntü üretilmez, para harcanmaz; ses, renk ve montajdan geçer."""
    ext = extension(filename, VISUAL_EXTS, "Çekim")

    def ready():
        with session_scope() as s:
            project_or_404(s, project_id)
        ensure_not_frozen(project_id)
    await run_in_threadpool(ready)
    os.makedirs(settings.work_dir, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        path = os.path.join(tmp, "insert" + ext)
        await receive(request, path)

        def store():
            clip, clip_ext, sha, duration = _visual_clip(tmp, path, ext, seconds, "Çekim")
            scene_id = str(uuid.uuid4())
            key = f"external/{scene_id}/{sha}{clip_ext}"
            storage.put_file(clip, key)
            code = _new_shot(project_id, scene_id, index, duration, filename, key, sha)
            if ext in IMAGE_EXTS:                         # Canlandır'ın ilk karesi: kenarsız asıl görsel
                frame_key, frame_sha = _store_keyframe(tmp, path, scene_id)
                with session_scope() as s:
                    sc = s.get(Scene, scene_id)
                    sc.keyframe_key, sc.keyframe_hash = frame_key, frame_sha
            return {"scene_id": scene_id, "scene_code": code, "duration_s": duration,
                    **_apply_method(scene_id, "external")}
        return await run_in_threadpool(store)


def _store_keyframe(tmp: str, path: str, scene_id: str) -> tuple[str, str]:
    """Görseli JPEG ilk kare olarak saklar (içerik-adresli). Dış çekimde kullanılmaz; çekim canlandırılınca video bu
    kareden başlar."""
    from PIL import Image
    jpg = os.path.join(tmp, "keyframe.jpg")
    with Image.open(path) as im:
        im.convert("RGB").save(jpg, "JPEG", quality=95)
    sha = sha_of(jpg)
    key = f"keyframes/{scene_id}/{sha}.jpg"
    if not storage.exists(key):
        storage.put_file(jpg, key, "image/jpeg")
    return key, sha


@router.post("/scenes/{scene_id}/animate")
@curated("animate")
def animate(scene_id: SceneId, body: AnimateIn, s: Session = Depends(get_session)):
    """Kurgu'dan eklenen (senaryoda olmayan) dış çekimi üretilebilir yapar: yöntem üretim, tarif yönetmenin yazdığı.
    Ekleme anında saklanan görsel ilk karedir. Hiçbir şey üretilmez ve para harcanmaz: video yönetmen Üret'e basınca
    (fiyatı görerek) başlar. O zamana dek filmde görsel kalır."""
    sc = scene_or_404(s, scene_id)
    ensure_not_frozen(str(sc.project_id))
    ensure_not_upscaling(s, scene_id)
    ensure_idle(sc)
    if sc.method != "external" or (sc.script_text or "").strip():
        raise HTTPException(409, f"{sc.scene_code}: yalnızca Kurgu'dan eklenen görsel ya da klip canlandırılır.")
    from app.hermes.translate import looks_english
    sc.method = "generate"
    sc.description = body.prompt
    sc.prompt_spec = {**(sc.prompt_spec or {}), "prompt": body.prompt, "lang": "en" if looks_english(body.prompt) else "tr"}
    s.commit()
    return {"scene_id": scene_id, "method": "generate", "keyframe": bool(sc.keyframe_key), "stages": []}


@router.delete("/scenes/{shot_id}")
@curated("shot_delete")
def delete_shot(shot_id: SceneId, s: Session = Depends(get_session)):
    """Kurgu ekranından eklenen (senaryoda olmayan) çekimi siler; varyasyonları, sesleri ve bağları onunla gider, harcama
    kayıtları projede kalır. Senaryodan gelen çekim silinmez (senaryo yeniden işlenince geri gelirdi): filmden çıkarılır
    ya da senaryodan silinir. Film yeniden birleştirilir. (Parametre adı scene_id değil: kürasyon kaydı silinen çekime
    bağlanamaz, olay projeye yazılır.)"""
    sc = scene_or_404(s, shot_id)
    if (sc.script_text or "").strip():
        raise HTTPException(409, f"{sc.scene_code} senaryodan geliyor: silinirse senaryo yeniden işlenince geri gelir. "
                                 "Filmden çıkarmak için X'e bas ya da çekimi senaryodan sil.")
    ensure_idle(sc)
    project_id, code = str(sc.project_id), sc.scene_code
    s.execute(delete(Scene).where(Scene.id == shot_id))
    s.commit()
    from app.api.sequences import reassemble
    return {"deleted": True, "project_id": project_id, "scene_code": code, "stages": reassemble(project_id)}


@router.post("/scenes/{scene_id}/guide")
@curated("guide_upload")
async def upload_guide(scene_id: SceneId, request: Request, filename: str = Query(..., min_length=1, max_length=200)):
    """Previs (3D taslak) rehber videosu. Sahne rehberle üretilir: ücretsiz modda rehber, stil kılavuzunun renk diliyle
    doğrudan kullanılır; ücretli modda video-to-video stil aktarımı (Faz 18)."""
    ext = extension(filename, VIDEO_EXTS, "Previs rehberi")
    await run_in_threadpool(_not_upscaling, scene_id)
    await run_in_threadpool(_ready, scene_id)
    os.makedirs(settings.work_dir, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        path = os.path.join(tmp, "guide" + ext)
        await receive(request, path)

        def store():
            _check_video(path, "Previs rehberi")
            sha = sha_of(path)
            key = f"guides/{scene_id}/{sha}{ext}"
            if not storage.exists(key):
                storage.put_file(path, key)
            return _apply_method(scene_id, "previs_guide", guide_key=key, guide_hash=sha)
        return await run_in_threadpool(store)


@router.post("/scenes/{scene_id}/method")
@curated("method_change")
def set_method(scene_id: SceneId, body: MethodIn, s: Session = Depends(get_session)):
    """Yöntem seçimi. Dış çekim ve previs için önce dosyası yüklenmiş olmalı. Üretime dönüş, önceki klipleri yeniden
    kullanır (dış çekime geçerken havuz silinmez)."""
    sc = scene_or_404(s, scene_id)
    ensure_not_frozen(str(sc.project_id))
    ensure_idle(sc)
    if body.method == "external" and not sc.external_key:
        raise HTTPException(422, f"{sc.scene_code}: önce dış çekim videosunu yükle.")
    if body.method == "previs_guide" and not sc.guide_key:
        raise HTTPException(422, f"{sc.scene_code}: önce previs rehber videosunu yükle.")
    s.close()
    return _apply_method(scene_id, body.method)


# ---------- elle düzeltme ----------

def _variation(s: Session, variation_id: str) -> Variation:
    v = s.get(Variation, variation_id)
    if v is None or v.scene_id is None:
        raise HTTPException(404, "Varyasyon bulunamadı")
    return v


@router.get("/variations/{variation_id}/revisions")
def list_revisions(variation_id: VariationId, s: Session = Depends(get_session)):
    v = _variation(s, variation_id)
    rows = s.scalars(select(Revision).where(Revision.variation_id == v.id).order_by(Revision.version.desc())).all()
    return {"variation_id": variation_id, "active": str(v.revision_id) if v.revision_id else None,
            "rank": v.refined_rank, "original_url": f"/api/media?key={v.video_key}" if v.video_key else None,
            "revisions": [methods.revision_out(r) for r in rows]}


@router.post("/variations/{variation_id}/revisions", status_code=201)
@curated("revision_upload")
async def upload_revision(variation_id: VariationId, request: Request,
                          kind: str = Query("video", pattern="^(video|first_frame)$"),
                          filename: str = Query(..., min_length=1, max_length=200),
                          note: str | None = Query(None, max_length=2000)):
    """Elle düzeltilmiş video ya da ilk kare (ham gövde). Yeni sürüm açılır, orijinal korunur; varyasyon rafine #1 ise
    yalnızca dudak senkronu ve montaj yeniden çalışır. Ücretli modda ilk kare, varyasyonun prompt ve seed'iyle videoya
    çevrilir (bedeli bir video üretimidir; Flux çağrılmaz)."""
    ext = extension(filename, VIDEO_EXTS if kind == "video" else IMAGE_EXTS,
                    "Video düzeltmesi" if kind == "video" else "İlk kare düzeltmesi")
    await run_in_threadpool(_variation_not_upscaling, variation_id)

    def ready():
        with session_scope() as s:
            v = _variation(s, variation_id)
            if not v.video_key:
                raise HTTPException(409, "Bu varyasyonun videosu yok (elenmiş ya da üretilememiş); düzeltilemez.")
            return str(v.scene_id)
    scene_id = await run_in_threadpool(ready)
    await run_in_threadpool(_ready, scene_id)
    os.makedirs(settings.work_dir, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=settings.work_dir) as tmp:
        path = os.path.join(tmp, "revision" + ext)
        await receive(request, path)

        def store():
            if kind == "video" and "video" not in streams(path):
                raise HTTPException(422, "Video düzeltmesi: dosyada görüntü akışı yok.")
            if kind == "first_frame":
                from PIL import Image
                try:
                    with Image.open(path) as im:
                        im.verify()
                except Exception:
                    raise HTTPException(422, "İlk kare okunamadı: dosya bozuk ya da görsel değil.")
            try:
                with paid_errors():                    # ücretli modda ilk kare düzeltmesi videoya çevrilir
                    rev, winner = methods.add_revision(variation_id, kind, path, ext, sha_of(path),
                                                       (note or "").strip() or None)
            except ValueError as e:
                raise HTTPException(422, str(e))
            clip_review.changed(variation_id)          # düzeltilmiş klibe de Claude bakar (proje ayarı açıksa)
            return _after_revision(scene_id, rev, winner)
        return await run_in_threadpool(store)


def _after_revision(scene_id: str, rev: dict | None, winner: bool) -> dict:
    if not winner:
        return {"revision": rev, "stages": [], "hint": "Bu varyasyon rafine #1 değil; 'Bunu kullan' ile seçilince geçerli olur."}
    with session_scope() as s:
        return {"revision": rev, **dispatch_result(s, s.get(Scene, scene_id), post_only=True)}


@router.post("/variations/{variation_id}/revisions/active")
@curated("revision_activate")
def set_active_revision(variation_id: VariationId, body: RevisionActiveIn, s: Session = Depends(get_session)):
    """Etkin revizyonu seçer; revision_id null ise orijinale döner."""
    v = _variation(s, variation_id)
    ensure_not_upscaling(s, v.scene_id)
    if body.revision_id is not None:
        rev = s.get(Revision, body.revision_id)
        if rev is None or rev.variation_id != v.id:
            raise HTTPException(404, "Bu varyasyonun böyle bir revizyonu yok")
    sc = s.get(Scene, v.scene_id)
    ensure_not_frozen(str(sc.project_id))
    ensure_idle(sc)
    scene_id = str(v.scene_id)
    s.close()
    rev, winner = methods.activate_revision(variation_id, str(body.revision_id) if body.revision_id else None)
    return _after_revision(scene_id, rev, winner)
