"""Happy Wan (Alibaba) Higgsfield'da, MAGI-2'nin yerine: fal.ai motorlarıyla aynı plan, istem, referans ve bütçe yolu; ayrı
anahtar ve kuyruk (app/live/higgsfield_video). Hiçbir test Higgsfield'e gitmez: ücretli testler httpx MockTransport kullanır
ve gönderilen her gövde API referansından aktarılan şemayla (tests/data/higgsfield_happywan.json, 2026-12-07) doğrulanır.
"""
import json
import pathlib
import uuid

import httpx
import pytest

from app.budget import pricing
from app.config import project_settings, settings
from app.db import session_scope
from app.engine import fal_plan, providers
from app.live import PaidCallBlocked
from app.models import Scene
from tests.fal_queue_fake import validate_object
from tests.test_reference_mode import NORA, _still, _winner, nora, plan_for, ref_defaults  # noqa: F401 — fikstür

SCHEMA = json.loads((pathlib.Path(__file__).parent / "data" / "higgsfield_happywan.json").read_text())
I2V, REF = "alibaba/happy-wan/image-to-video", "alibaba/happy-wan/reference-to-video"


def validate(endpoint: str, body: dict) -> list[str]:
    sch = SCHEMA[endpoint]
    errors = validate_object(body, sch, {})
    errors += [f"{k}: {len(v)} > {sch['properties'][k]['maxLength']}" for k, v in body.items()
               if isinstance(v, str) and len(v) > sch["properties"].get(k, {}).get("maxLength", 10 ** 9)]
    errors += [f"{k}: {len(v)} > {sch['properties'][k]['maxItems']}" for k, v in body.items()
               if isinstance(v, list) and len(v) > sch["properties"].get(k, {}).get("maxItems", 10 ** 9)]
    errors += [f"{k}: boş dizi gönderilmez" for k, v in body.items() if isinstance(v, list) and not v]
    if endpoint == I2V and not (body.get("image_url") or body.get("end_image_url")):
        errors.append("image_url ya da end_image_url gerekli")
    return errors


# ---------- gövde, süre, fiyat (veritabanı yok) ----------

def test_image_to_video_body_follows_the_schema_and_sends_no_seed():
    ep, body = fal_plan.body("happywan", "i2v", prompt="p", duration_s=3.2, resolution_="720p", audio_=False, seed=9,
                             image_url="https://x/a.png", end_image_url="https://x/b.png",
                             reference_urls=["https://x/r.png"], audio_urls=["https://x/s.wav"])
    assert ep == settings.higgsfield_happywan_i2v_endpoint == I2V
    assert body == {"prompt": "p", "duration": 4, "resolution": "720p", "aspect_ratio": "16:9", "generate_audio": False,
                    "image_url": "https://x/a.png", "end_image_url": "https://x/b.png"}
    assert validate(ep, body) == []


def test_reference_to_video_body_caps_every_list_and_never_sends_image_url():
    ep, body = fal_plan.body("happywan", "ref", prompt="x" * 30000, duration_s=60, resolution_="1080p", audio_=True,
                             seed=1, image_url="https://x/first.png", reference_urls=[f"https://x/{i}.png" for i in range(55)],
                             audio_urls=[f"https://x/{i}.wav" for i in range(12)],
                             video_urls=[f"https://x/{i}.mp4" for i in range(12)])
    assert ep == REF and "image_url" not in body and "seed" not in body
    assert (len(body["image_urls"]), len(body["video_urls"]), len(body["audio_urls"])) == (50, 10, 10)
    assert body["duration"] == 45 and body["resolution"] == "1080p" and len(body["prompt"]) == 25000
    assert validate(ep, body) == []


def test_duration_resolution_and_platform():
    assert [fal_plan.request_seconds("happywan", d) for d in (1.0, 2.0, 7.2, 60)] == [2, 2, 8, 45]
    assert [fal_plan.norm_resolution("happywan", r) for r in ("480p", "720p", "768P", "1080P", None)] == \
        ["480p", "720p", "720p", "1080p", "480p"]
    assert fal_plan.resolution("happywan") == "480p" and fal_plan.max_references("happywan") == 50
    assert fal_plan.resolution("happywan", cfg={"happywan_resolution": "1080p"}) == "1080p"
    assert fal_plan.platform("happywan") == "higgsfield" and fal_plan.platform("h3max") == "fal"
    assert fal_plan.ref_token("happywan", 2) == "Image 2"
    assert fal_plan.normalize_refs("happywan", "[Image1] and @Image2") == "Image 1 and Image 2"
    assert providers.billed_seconds("happywan", 1.5) == 2.0


def test_price_is_input_video_plus_requested_seconds_and_the_table_validates():
    assert pricing.fal_video_cost("happywan", "480p", 10)["usd"] == pytest.approx(0.50)       # = H3 Max 480P
    # H3 Max 480P liste fiyatı aynı (0,05 $/sn), ama ölçülen fatura %5 fazla (billing_factor 1.05)
    assert pricing.fal_video_cost("h3max", "480P", 10, mode="i2v")["usd"] == pytest.approx(0.525)
    assert pricing.fal_video_cost("happywan", "1080p", 10)["usd"] == pytest.approx(2.00)
    # model sayfasının örneği: 480p, 10 sn referans videosu + 5 sn çıktı = 0,75 $
    assert pricing.fal_video_cost("happywan", "480p", 5, in_video_seconds=10, mode="ref")["usd"] == pytest.approx(0.75)
    assert pricing.fal_video_cost("happywan", "480p", 5, in_video_seconds=10, mode="i2v")["usd"] == pytest.approx(0.25)
    assert pricing.fal_video_cost("kling4", "720p", 5, in_video_seconds=10, mode="ref")["usd"] == pytest.approx(5 * 0.1257)
    assert fal_plan.cost("happywan", "720p", 1.2, video_s=3.0)["usd"] == pytest.approx((2 + 3) * 0.10)
    assert pricing.estimate_video("happywan", "480p", 5.0) == pytest.approx(0.25)
    table = open(settings.pricing_file).read()
    pricing.validate_table(table)
    broken = table.replace('    per_second: {"480p": 0.05, "720p": 0.10, "1080p": 0.20}', "    per_second: {}")
    assert broken != table
    with pytest.raises(pricing.PricingError, match="higgsfield_video.happywan"):
        pricing.validate_table(broken)


def test_the_service_history_names_higgsfield_and_keeps_old_magi2_rows():
    from app.budget import history
    d = history.describe("happywan:480p")
    assert (d.service, d.operation, d.resolution) == ("higgsfield", "video", "480p")
    assert d.models == (I2V, REF)
    assert history.describe("magi2:1080p").models == ("sand/magi-2/image-to-video", "sand/magi-2/reference-to-video")


def test_it_is_never_a_default_engine_but_projects_and_settings_can_pick_it(ref_defaults):
    defaults = type(settings).model_fields
    assert (defaults["video_draft_engine"].default, defaults["video_final_engine"].default) == ("h3max", "seedance25")
    assert providers.default_engine(project_settings({"draft_engine": "happywan"})) == "happywan"
    assert providers.route_engine(type("S", (), {"engine": "happywan"})()) == "happywan"
    from app import runtime_config as rc
    assert "happywan" in rc.BY_ENV["VIDEO_DRAFT_ENGINE"].choices and "happywan" in rc.BY_ENV["VIDEO_FINAL_ENGINE"].choices
    assert rc.BY_ENV["HIGGSFIELD_KEY"].kind == "secret" and rc.BY_ENV["HIGGSFIELD_KEY"].service == "higgsfield"


def test_magi2_is_gone_old_shots_go_to_the_draft_engine(ref_defaults):
    from app import runtime_config as rc
    assert "magi2" not in fal_plan.FAL_ENGINES and "magi2" not in rc.BY_ENV["VIDEO_DRAFT_ENGINE"].choices
    assert "magi2" not in rc.BY_ENV["VIDEO_FINAL_ENGINE"].choices and "HIGGSFIELD_MAGI2_I2V_ENDPOINT" not in rc.BY_ENV
    assert providers.route_engine(type("S", (), {"engine": "magi2"})()) == fal_plan.draft_engine()


def test_project_settings_accept_happywan(api, api_project):
    pid = api_project(draft_engine="happywan", final_engine="happywan", happywan_resolution="720p")
    cfg = api.get(f"/api/projects/{pid}").json()["settings"]
    assert (cfg["draft_engine"], cfg["final_engine"], cfg["happywan_resolution"]) == ("happywan", "happywan", "720p")


# ---------- tüm sahne planı (referans modu) ----------

def test_noras_scene_is_one_happywan_reference_request(ref_defaults, mk_project, s3):
    pid, ids = nora(mk_project)
    plan = plan_for(ids["S001_SH02"], "happywan")
    body = plan["body"]
    assert plan["part"] == ["S001_SH01", "S001_SH02", "S001_SH03"] and plan["endpoint"] == REF
    assert plan["engine_label"] == "Happy Wan (Higgsfield)" and body["duration"] == 10 and body["resolution"] == "480p"
    assert [(r["token"], r["name"]) for r in plan["references"]] == [
        ("Image 1", "Nora"), ("Image 2", "Pip"), ("Image 3", "Hens"), ("Image 4", "Farmyard Behind The Old Red Barn")]
    assert len(body["image_urls"]) == 4 and "image_url" not in body and validate(REF, body) == []
    assert "Nora is Image 1: a slim teenage girl" in body["prompt"] and "@Image" not in body["prompt"]
    assert [u["field"] for u in plan["uploads"]] == [f"image_urls[{i}]" for i in range(4)]
    assert plan["cost"]["usd"] == pytest.approx(10 * 0.05)


def test_a_30_second_scene_stays_one_happywan_part(ref_defaults, mk_project, s3):
    long = [(c, 9.0, cast, props, tr, p) for c, _, cast, props, tr, p in NORA]
    pid, ids = nora(mk_project, shots=long)
    with session_scope() as s:
        for sid in ids.values():
            s.get(Scene, sid).engine = "happywan"
    plan = plan_for(ids["S001_SH03"])
    assert plan["part"] == ["S001_SH01", "S001_SH02", "S001_SH03"] and plan["body"]["duration"] == 27


def test_a_continuous_happywan_part_puts_the_previous_last_frame_first(ref_defaults, mk_project, s3):
    long = [(c, 6.0, cast, props, "continuous" if c == "S001_SH03" else tr, p) for c, _, cast, props, tr, p in NORA]
    pid, ids = nora(mk_project, shots=long)
    winner = _winner(ids["S001_SH02"])
    with session_scope() as s:
        s.get(Scene, ids["S001_SH03"]).engine = "happywan"
    plan = plan_for(ids["S001_SH03"])
    body = plan["body"]
    assert body["image_urls"][0] == f"local:seam/{winner}.jpg" and "image_url" not in body
    assert plan["references"][0]["kind"] == "frame" and plan["references"][0]["token"] == "Image 1"
    assert [(r["token"], r["name"]) for r in plan["references"][1:]] == [
        ("Image 2", "Nora"), ("Image 3", "Pip"), ("Image 4", "Farmyard Behind The Old Red Barn")]
    assert "starts exactly from Image 1" in body["prompt"] and "Nora is Image 2: a slim" in body["prompt"]
    assert plan["uploads"][0]["field"] == "image_urls[0]" and validate(REF, body) == []


# ---------- kilit ----------

def test_free_mode_never_reaches_higgsfield(monkeypatch):
    monkeypatch.setattr(settings, "dry_run", True)
    monkeypatch.setattr(settings, "higgsfield_key", "id:secret")
    assert isinstance(providers.get_provider("happywan"), providers.LocalProvider)
    from app.live import guard
    with pytest.raises(PaidCallBlocked):
        guard("higgsfield_key")


def test_paid_mode_without_a_higgsfield_key_is_blocked_even_with_a_fal_key(paid, monkeypatch):
    monkeypatch.setattr(settings, "higgsfield_key", "")
    with pytest.raises(PaidCallBlocked, match="HIGGSFIELD_KEY"):
        providers.get_provider("happywan")


def test_paid_mode_routes_happywan_to_the_higgsfield_provider(paid):
    from app.live.higgsfield_video import HiggsfieldVideoProvider
    provider = providers.get_provider("happywan")
    assert isinstance(provider, HiggsfieldVideoProvider) and provider.engine == "happywan"
    assert provider.key_name == "higgsfield_key"


# ---------- sahte Higgsfield ----------

class FakeHiggsfield:
    """api.higgsfield.ai + imzalı yükleme adresi (upload.test) + CDN. Her iş `states` sırasıyla ilerler."""

    def __init__(self, states=("queued", "in_progress", "completed")):
        self.states = list(states)
        self.submits, self.uploads, self.puts, self.cancels, self.polls = [], [], [], [], []
        self.submit_errors: list[httpx.Response] = []
        self.status_by_id: dict[str, list[str]] = {}
        self.cancel_status = 202

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.host == "upload.test":
            assert "authorization" not in request.headers          # anahtar yükleme adresine gitmez
            self.puts.append((str(request.url), dict(request.headers), len(request.content)))
            return httpx.Response(200)
        assert request.url.host == "api.higgsfield.ai"
        assert request.headers["authorization"] == f"Key {settings.higgsfield_key}"
        path = request.url.path
        if path == "/files/generate-upload-url":
            ct = json.loads(request.content)["content_type"]
            self.uploads.append(ct)
            n = len(self.uploads)
            return httpx.Response(200, json={"upload_url": f"https://upload.test/{n}", "public_url": f"https://cdn.test/{n}",
                                             "content_type": ct,
                                             "upload_headers": {"Content-Type": ct, "x-amz-tagging": "retention=temporary"}})
        if path.startswith("/requests/") and path.endswith("/status"):
            rid = path.split("/")[2]
            self.polls.append(rid)
            seq = self.status_by_id[rid]
            state = seq.pop(0) if len(seq) > 1 else seq[0]
            body = {"status": state, "request_id": rid}
            if state == "completed":
                body.update(video={"url": f"https://cdn.test/out/{rid}.mp4"}, expires_at="2026-12-09T00:00:00Z")
            if state == "failed":
                body["error"] = "model error"
            return httpx.Response(200, json=body)
        if path.endswith("/cancel"):
            self.cancels.append(path.split("/")[2])
            return httpx.Response(self.cancel_status)
        assert request.method == "POST"
        self.submits.append((path.lstrip("/"), json.loads(request.content), request.headers.get("idempotency-key")))
        if self.submit_errors:
            return self.submit_errors.pop(0)
        rid = f"req-{len(self.submits)}"
        self.status_by_id[rid] = list(self.states)
        return httpx.Response(200, json={"status": "queued", "request_id": rid, "expires_after": 604800,
                                         "status_url": f"https://api.higgsfield.ai/requests/{rid}/status",
                                         "cancel_url": f"https://api.higgsfield.ai/requests/{rid}/cancel"})

    def endpoints(self) -> list[str]:
        return [e for e, _, _ in self.submits]


@pytest.fixture
def hf(paid, monkeypatch):
    from app.budget import killswitch
    from app.live import higgsfield_video
    monkeypatch.setattr(settings, "higgsfield_key", "test-id:test-secret")
    fake = FakeHiggsfield()
    monkeypatch.setattr(higgsfield_video, "_transport", httpx.MockTransport(fake))
    monkeypatch.setattr(higgsfield_video, "_sleep", lambda s: None)
    higgsfield_video._local_uploads.clear()
    for pattern in ("hg:hf:*", "hg:fal:job:*"):
        for key in killswitch.r().scan_iter(pattern):
            killswitch.r().delete(key)
    return fake


def _run(endpoint=REF, args=None, **kw):
    from app.live import higgsfield_video
    args = args or {"prompt": f"p {uuid.uuid4().hex}", "duration": 4, "resolution": "1080p"}
    return higgsfield_video.run(higgsfield_video.client(), endpoint, args, timeout_s=kw.pop("timeout_s", 60), **kw)


def test_a_job_is_submitted_once_and_polled_to_completion(hf):
    out = _run()
    assert out.request_id == "req-1" and out.result["video"]["url"] == "https://cdn.test/out/req-1.mp4"
    assert hf.endpoints() == [REF] and hf.polls == ["req-1"] * 3 and hf.submits[0][2].startswith("hg-")


def test_a_full_queue_waits_and_resubmits_with_the_same_idempotency_key(hf):
    hf.submit_errors = [httpx.Response(429, headers={"Retry-After": "5"}, json={"detail": {
        "code": "account_queue_full", "message": "queue full", "retryable": True, "retry_after_seconds": 5}})]
    out = _run()
    assert out.request_id == "req-2" and len(hf.submits) == 2 and hf.submits[0][2] == hf.submits[1][2]


def test_a_5xx_submit_is_retried_once_then_gives_up(hf):
    from app.live.higgsfield_video import HiggsfieldError
    hf.submit_errors = [httpx.Response(502, text="bad gateway")]
    assert _run().request_id == "req-2"
    hf.submits.clear()
    hf.submit_errors = [httpx.Response(500, text="x"), httpx.Response(500, text="y")]
    with pytest.raises(HiggsfieldError, match="yeniden deneme de başarısız"):
        _run()
    assert len(hf.submits) == 2


@pytest.mark.parametrize("status,body,error,match", [
    (401, {"detail": "Invalid credentials"}, PaidCallBlocked, "anahtarı reddedildi"),
    (402, {"detail": "Insufficient credits"}, PaidCallBlocked, "kredisi yetersiz"),
    (403, {"detail": "model_unavailable"}, PaidCallBlocked, "hesabınıza açık değil"),
    (422, {"detail": [{"loc": ["body", "duration"], "msg": "must be <= 30"}]}, None, "must be <= 30"),
])
def test_account_problems_block_and_validation_errors_are_shown_as_is(hf, status, body, error, match):
    from app.live.higgsfield_video import HiggsfieldRejected
    hf.submit_errors = [httpx.Response(status, json=body)]
    with pytest.raises(error or HiggsfieldRejected, match=match):
        _run()
    assert len(hf.submits) == 1                                    # 4xx yeniden gönderilmez


@pytest.mark.parametrize("state,match", [("failed", "model error"), ("nsfw", "içerik denetimi"),
                                         ("canceled", "iptal edildi")])
def test_a_terminal_failure_is_not_resubmitted(hf, state, match):
    from app.live.higgsfield_video import HiggsfieldError
    hf.states = ["queued", state]
    with pytest.raises(HiggsfieldError, match=match):
        _run()
    assert len(hf.submits) == 1


def test_a_timed_out_job_waits_once_more_then_is_canceled(hf, monkeypatch):
    from app.live import higgsfield_video
    clock = iter(range(0, 10 ** 6, 50))
    monkeypatch.setattr(higgsfield_video, "_now", lambda: next(clock))
    hf.states = ["queued"]
    with pytest.raises(higgsfield_video.HiggsfieldTimeout, match="iptal edildi"):
        _run(timeout_s=100)
    assert hf.cancels == ["req-1"] and len(hf.submits) == 1


def test_a_started_job_that_times_out_is_resumed_by_the_next_try_not_paid_twice(hf, monkeypatch):
    from app.live import higgsfield_video
    args = {"prompt": f"slow {uuid.uuid4().hex}", "duration": 15, "resolution": "720p"}
    clock = iter(range(0, 10 ** 6, 50))
    with monkeypatch.context() as m:
        m.setattr(higgsfield_video, "_now", lambda: next(clock))
        hf.states, hf.cancel_status = ["in_progress"], 400                    # başlamış iş iptal edilemez
        with pytest.raises(higgsfield_video.HiggsfieldTimeout, match="ikinci kez ödenmez"):
            _run(args=args, timeout_s=100)
    hf.states, hf.status_by_id["req-1"] = ["completed"], ["completed"]
    out = _run(args=args)
    assert out.resumed and out.request_id == "req-1" and len(hf.submits) == 1
    assert not _run(args=args).resumed and len(hf.submits) == 2               # biten iş unutulur: yeni istek yeni videodur


def test_a_kill_switch_drops_a_queued_job_but_keeps_a_started_one(hf, monkeypatch):
    from app.budget import killswitch
    args = {"prompt": f"frozen {uuid.uuid4().hex}", "duration": 5, "resolution": "720p"}
    hf.states = ["in_progress", "completed"]
    for cancel_status, submits in ((202, 2), (400, 2)):                       # iptal edildi: yeniden gönderilir; başlamış: sürdürülür
        hf.cancel_status = cancel_status
        with monkeypatch.context() as m:
            m.setattr(killswitch, "is_frozen", lambda pid: True)
            with pytest.raises(killswitch.ProjectFrozen):
                _run(args=args, project_id="p")
        if cancel_status == 400:
            assert _run(args=args).resumed
        assert len(hf.submits) == (1 if cancel_status == 202 else submits)


def test_the_same_file_under_a_new_address_is_the_same_job(hf, tmp_path):
    from app.live import higgsfield_video
    page = tmp_path / "page.png"
    page.write_bytes(b"\x89PNG page")
    sha = higgsfield_video.upload_cached(higgsfield_video.client(), str(page))[1]
    first = higgsfield_video._job(REF, {"prompt": "p", "image_url": higgsfield_video._local_uploads[sha], "duration": 5})
    higgsfield_video._local_uploads[sha] = "https://cdn.test/uploaded-again"
    assert higgsfield_video._job(REF, {"prompt": "p", "image_url": "https://cdn.test/uploaded-again", "duration": 5}) == first
    assert higgsfield_video._job(REF, {"prompt": "q", "image_url": "https://cdn.test/uploaded-again", "duration": 5}) != first


def test_a_pending_job_is_resumed_not_resubmitted(hf):
    from app.live import fal_queue
    args = {"prompt": "resume", "duration": 4, "resolution": "1080p"}
    fal_queue.remember(fal_queue.job_key(REF, args), "req-77", REF, None)
    hf.status_by_id["req-77"] = ["completed"]
    out = _run(args=args)
    assert out.resumed and out.request_id == "req-77" and hf.submits == []


def test_uploads_use_the_signed_url_without_the_key_and_are_cached(hf, tmp_path):
    from app.live import higgsfield_video
    img = tmp_path / "a.png"
    img.write_bytes(b"\x89PNG fake")
    cl = higgsfield_video.client()
    url, _, cached = higgsfield_video.upload_cached(cl, str(img))
    assert (url, cached) == ("https://cdn.test/1", False) and hf.uploads == ["image/png"]
    assert hf.puts[0][1]["x-amz-tagging"] == "retention=temporary"
    assert higgsfield_video.upload_cached(cl, str(img))[2] is True and len(hf.puts) == 1
    with pytest.raises(higgsfield_video.HiggsfieldError, match="dosya türünü almaz"):
        cl.upload_file(str(tmp_path / "x.mov"))


def test_a_paid_happywan_scene_uploads_references_and_sends_one_valid_request(ref_defaults, hf, s3, mk_project,
                                                                          monkeypatch, tmp_path, api, fast):
    from sqlalchemy import text

    from app.engine.iteration import run_tiered_generation
    from app.engine.procedural import render_clip
    from app.live import fal_video
    from app.quality import gate
    monkeypatch.setattr(settings, "quality_scorer", "dry")
    monkeypatch.setattr(gate, "ensure_scorer", lambda: None)
    downloads = []

    def download(url, suffix=".mp4"):
        downloads.append(url)
        path = str(tmp_path / f"{uuid.uuid4().hex}{suffix}")
        render_clip(path, 1, 160, 90, 10.5, 8, emotion="neutral", camera={"shot": "wide"}, characters=["Nora"])
        return path
    monkeypatch.setattr(fal_video, "_download", download)
    pid, ids = nora(mk_project, draft_engine="happywan")
    with session_scope() as s:
        for sid in ids.values():
            s.get(Scene, sid).engine = "happywan"
    plan = api.get(f"/api/scenes/{ids['S001_SH01']}/fal-plan").json()
    assert api.post(f"/api/scenes/{ids['S001_SH01']}/plan/approve",
                    json={"plan_hash": plan["plan_hash"]}).status_code == 200
    for sid in ids.values():
        assert run_tiered_generation(pid, sid) == "refined"
    assert hf.endpoints() == [REF] and downloads == ["https://cdn.test/out/req-1.mp4"]
    body = hf.submits[0][1]
    assert validate(REF, body) == [] and body["duration"] == 10
    urls = body["image_urls"]                          # aynı içerikli görsel bir kez yüklenir (SHA önbelleği)
    assert len(urls) == 4 and all(u.startswith("https://cdn.test/") for u in urls) and len(hf.puts) == len(set(urls))
    with session_scope() as s:
        spent = s.execute(text("SELECT spent_usd FROM projects WHERE id = :p"), {"p": pid}).scalar()
        req = s.get(Scene, ids["S001_SH01"]).fal_request
    assert float(spent) == pytest.approx(10 * 0.05, abs=0.01)
    assert req["platform"] == "higgsfield" and req["status"] == "completed" and req["request_id"] == "req-1"


# ---------- bağlantı sınaması ve Ayarlar ----------

@pytest.mark.parametrize("status,ok", [(404, True), (401, False), (403, False), (500, None)])
def test_the_connection_check_reads_a_missing_request(status, ok):
    from app.live import probe
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(status, json={"detail": "x"})
    r = probe.check("higgsfield", "kid:ksecret", transport=httpx.MockTransport(handler))
    assert r["ok"] is ok and len(seen) == 1 and seen[0].method == "GET"
    assert str(seen[0].url) == f"https://api.higgsfield.ai/requests/{probe.ZERO_REQUEST}/status"
    assert seen[0].headers["authorization"] == "Key kid:ksecret"


def test_a_key_without_its_secret_is_rejected_without_a_request():
    from app.live import probe
    seen = []
    r = probe.check("higgsfield", "only-the-key-id", transport=httpx.MockTransport(lambda q: seen.append(q)))
    assert r["ok"] is False and "KEY_ID:KEY_SECRET" in r["message"] and seen == []


def test_paid_mode_with_happywan_selected_needs_the_higgsfield_key(api, monkeypatch, tmp_path):
    from app import runtime_config as rc
    from app.api import services
    from tests.test_settings_page import ENV, SECRET
    path = tmp_path / ".env"
    base = (ENV.replace("FAL_KEY=", f"FAL_KEY={SECRET}") +
            "VIDEO_DRAFT_ENGINE=happywan\n")
    path.write_text(base)
    for f in rc.FIELDS:
        monkeypatch.setattr(settings, f.attr, getattr(settings, f.attr))
    monkeypatch.setattr(settings, "dry_run", True)
    monkeypatch.setattr(settings, "config_env_file", str(path))
    monkeypatch.setattr(rc, "VERSION_KEY", "hg:test:config:version")
    monkeypatch.setattr(rc, "AUDIT_KEY", "hg:test:config:audit")
    monkeypatch.setattr(rc, "_seen", None)
    from app import live
    monkeypatch.setattr(live, "missing_packages", lambda service: [])
    monkeypatch.setattr(services, "_busy", lambda s: [])
    try:
        rc._redis().incr(rc.VERSION_KEY)
        r = api.post("/api/settings/mode", json={"paid": True, "confirm": rc.PAID_CONFIRMATION})
        assert r.status_code == 422 and "Higgsfield anahtarı tanımlı değil" in r.json()["detail"]
        hf = next(x for x in api.get("/api/settings").json()["services"] if x["id"] == "higgsfield")
        assert hf["needed"] is True and hf["key_set"] is False
        path.write_text(base + "HIGGSFIELD_KEY=kid-123456:secret-abcdef\n")
        rc._redis().incr(rc.VERSION_KEY)
        hf = next(x for x in api.get("/api/settings").json()["services"] if x["id"] == "higgsfield")
        assert hf["key_set"] is True and "secret-abcdef" not in json.dumps(hf)
        assert api.post("/api/settings/mode", json={"paid": True, "confirm": rc.PAID_CONFIRMATION}).status_code == 200
    finally:
        api.post("/api/settings/mode", json={"paid": False})
        rc._redis().delete(rc.AUDIT_KEY, rc.VERSION_KEY)
