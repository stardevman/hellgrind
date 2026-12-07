"""Kling 4.0 Higgsfield'da: yalnızca image-to-video (çekimin ilk karesi, ör. kitap sayfası). Plan, istem, bütçe ve kalite
kapısı fal.ai motorlarıyla, kuyruk Happy Wan ile ortaktır (app/live/higgsfield_video). Hiçbir test Higgsfield'e gitmez;
gönderilen her gövde API referansından aktarılan şemayla (tests/data/higgsfield_kling4.json, 2026-12-04) doğrulanır.
"""
import json
import pathlib
import subprocess
import uuid
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import select, text

from app.budget import pricing
from app.config import project_settings, settings
from app.db import session_scope
from app.engine import fal_plan, providers
from app.live import PaidCallBlocked
from app.models import Scene, Variation
from tests.fal_queue_fake import validate_object
from tests.test_fal_engines import fal_defaults  # noqa: F401 — fikstür
from tests.test_happywan import hf  # noqa: F401 — fikstür
from tests.test_reference_mode import _still, nora, plan_for, ref_defaults  # noqa: F401 — fikstür

I2V = "kling-video/v4.0/image-to-video"
SCHEMA = json.loads((pathlib.Path(__file__).parent / "data" / "higgsfield_kling4.json").read_text())[I2V]


def validate(body: dict) -> list[str]:
    return validate_object(body, SCHEMA, {})


def _with_page(mk_project, **cfg):
    """Kling seçilmiş tek çekim, ilk karesi yönetmenin yüklediği sayfa: (proje, çekim, kare anahtarı)."""
    pid, ids = nora(mk_project, **{"candidate_mode": "single", "chain_end_frame": False, **cfg})
    sid, page = ids["S001_SH01"], _still(f"keyframes/{pid}/page.png")
    with session_scope() as s:
        sc = s.get(Scene, sid)
        sc.engine, sc.keyframe_key, sc.keyframe_hash, sc.duration_s = "kling4", page, "page-1", 6.0
        sc.video_opts = {"audio": False}
    return pid, sid, page


# ---------- gövde, süre, fiyat (veritabanı yok) ----------

def test_the_body_is_the_first_frame_and_the_text_and_follows_the_schema():
    ep, body = fal_plan.body("kling4", "ref", prompt="p", duration_s=5.2, resolution_="1080p", audio_=True, seed=9,
                             image_url="https://x/a.png", end_image_url="https://x/b.png",
                             reference_urls=["https://x/r.png"], audio_urls=["https://x/s.wav"], video_urls=["https://x/v.mp4"])
    assert ep == settings.higgsfield_kling4_i2v_endpoint == I2V
    assert body == {"prompt": "p", "duration": 6, "resolution": "1080p", "image_url": "https://x/a.png",
                    "end_image_url": "https://x/b.png"}
    assert validate(body) == []
    assert "end_image_url" not in fal_plan.body("kling4", "i2v", prompt="p", duration_s=5, resolution_="720p", audio_=False,
                                                seed=1, image_url="https://x/a.png")[1]          # null kabul edilmez


def test_duration_resolution_and_platform():
    assert [fal_plan.request_seconds("kling4", d) for d in (2.0, 6.0, 6.2, 40)] == [3, 6, 7, 30]
    assert [fal_plan.norm_resolution("kling4", r) for r in ("480p", "768P", "720p", "1080P", None)] == \
        ["720p", "720p", "720p", "1080p", "720p"]
    assert fal_plan.resolution("kling4") == "720p"
    assert fal_plan.resolution("kling4", None, {"kling4_resolution": "1080p"}) == "1080p"
    shot = SimpleNamespace(video_opts={"resolution": "1080p"})
    assert fal_plan.resolution("kling4", shot, {"kling4_resolution": "720p"}) == "1080p"
    assert fal_plan.resolution("kling4", SimpleNamespace(video_opts={"resolution": "480P"})) == "720p"   # H3 Max'ten kalan
    assert fal_plan.platform("kling4") == "higgsfield" and providers.billed_seconds("kling4", 6.2) == 7.0


def test_the_price_is_per_requested_second_and_resolution():
    assert pricing.fal_video_cost("kling4", "720p", 10)["usd"] == pytest.approx(1.257)
    assert pricing.fal_video_cost("kling4", "1080p", 10)["usd"] == pytest.approx(1.879)
    assert fal_plan.cost("kling4", "720p", 2.0)["usd"] == pytest.approx(3 * 0.1257, abs=1e-4)       # en kısa 3 sn faturalanır
    table = open(settings.pricing_file).read()
    pricing.validate_table(table)
    broken = table.replace('    per_second: {"720p": 0.1257, "1080p": 0.1879}', "    per_second: {}")
    assert broken != table
    with pytest.raises(pricing.PricingError, match="higgsfield_video.kling4"):
        pricing.validate_table(broken)


def test_the_service_history_names_higgsfield():
    from app.budget import history
    d = history.describe("kling4:720p")
    assert (d.service, d.operation, d.resolution, d.models) == ("higgsfield", "video", "720p", (I2V,))


def test_a_video_never_waits_for_the_extra_call_consent():
    from app.budget.consent import kind_of
    assert kind_of("kling4:720p") is None and kind_of("kling4:1080p") is None


# ---------- seçim ----------

def test_it_is_never_a_default_but_can_be_picked(fal_defaults, api, api_project):
    defaults = type(settings).model_fields
    assert (defaults["video_draft_engine"].default, defaults["video_final_engine"].default) == ("h3max", "seedance25")
    assert providers.default_engine(project_settings({"draft_engine": "kling4"})) == "kling4"
    assert providers.route_engine(SimpleNamespace(engine="kling4")) == "kling4"
    from app import runtime_config as rc
    assert "kling4" in rc.BY_ENV["VIDEO_DRAFT_ENGINE"].choices and "kling4" in rc.BY_ENV["VIDEO_FINAL_ENGINE"].choices
    assert rc.BY_ENV["HIGGSFIELD_KLING4_I2V_ENDPOINT"].service == "higgsfield"
    assert {"id": "kling4", "label": "Kling 4.0 (Higgsfield)"} in api.get("/api/meta").json()["video"]["engines"]
    pid = api_project(draft_engine="kling4", final_engine="kling4", kling4_resolution="1080p")
    cfg = api.get(f"/api/projects/{pid}").json()["settings"]
    assert (cfg["draft_engine"], cfg["final_engine"], cfg["kling4_resolution"]) == ("kling4", "kling4", "1080p")
    assert api.patch(f"/api/projects/{pid}", json={"settings": {"kling4_resolution": "4k"}}).status_code == 422


def test_the_dry_run_shows_the_page_the_price_and_no_references(fal_defaults, mk_project, s3, api):
    pid, sid, page = _with_page(mk_project)
    assert api.patch(f"/api/scenes/{sid}", json={"engine": "kling4", "h3_mode": "ref2va"}).status_code == 200
    plan = api.post(f"/api/scenes/{sid}/render?dry_run=true").json()
    assert (plan["engine_label"], plan["mode"], plan["endpoint"]) == ("Kling 4.0 (Higgsfield)", "i2v", I2V)   # ref2va'ya rağmen
    assert "yalnızca image-to-video" in plan["reason"]
    body = plan["body"]
    assert validate(body) == [] and body["image_url"] == f"local:{page}" and (body["duration"], body["resolution"]) == (6, "720p")
    assert [u["field"] for u in plan["uploads"]] == ["image_url"] and plan["cost"]["usd"] == pytest.approx(6 * 0.1257, abs=1e-4)
    assert api.patch(f"/api/scenes/{sid}", json={"video_resolution": "1080p"}).status_code == 200
    assert api.post(f"/api/scenes/{sid}/render?dry_run=true").json()["cost"]["usd"] == pytest.approx(6 * 0.1879, abs=1e-4)


def test_in_reference_mode_a_scene_starts_from_the_uploaded_frame(ref_defaults, mk_project, s3):
    pid, ids = nora(mk_project)
    assert plan_for(ids["S001_SH01"], "kling4")["missing"][-1]["kind"] == "frame"                 # kare olmadan engelli
    frame = _still(f"keyframes/{pid}/S001.png")
    with session_scope() as s:
        s.get(Scene, ids["S001_SH01"]).keyframe_key = frame
    plan = plan_for(ids["S001_SH01"], "kling4")
    assert plan["mode"] == "i2v" and not plan["blocked"] and plan["body"]["image_url"] == f"local:{frame}"
    assert validate(plan["body"]) == [] and "Nora: a slim teenage girl" in plan["body"]["prompt"]


# ---------- kilit ve üretim (sahte Higgsfield) ----------

def test_free_mode_draws_locally_and_a_paid_mode_without_the_key_is_blocked(paid, monkeypatch):
    from app.live.higgsfield_video import HiggsfieldVideoProvider
    provider = providers.get_provider("kling4")
    assert isinstance(provider, HiggsfieldVideoProvider) and provider.engine == "kling4"
    monkeypatch.setattr(settings, "higgsfield_key", "")
    with pytest.raises(PaidCallBlocked, match="HIGGSFIELD_KEY"):
        providers.get_provider("kling4")
    monkeypatch.setattr(settings, "dry_run", True)
    assert isinstance(providers.get_provider("kling4"), providers.LocalProvider)


@pytest.fixture
def produced(monkeypatch, tmp_path):
    """İndirilen çıktı: sesli kısa klip (Kling her zaman ses üretir)."""
    from app.engine.procedural import render_clip
    from app.live import fal_video
    from app.quality import gate
    monkeypatch.setattr(settings, "quality_scorer", "dry")
    monkeypatch.setattr(gate, "ensure_scorer", lambda: None)

    def download(url, suffix=".mp4"):
        silent, path = str(tmp_path / f"{uuid.uuid4().hex}.mp4"), str(tmp_path / f"{uuid.uuid4().hex}{suffix}")
        render_clip(silent, 1, 160, 90, 6.0, 8, emotion="neutral", camera={"shot": "wide"}, characters=["Nora"])
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", silent, "-f", "lavfi", "-i", "sine=440", "-shortest", "-c:v", "copy",
                        path], check=True)
        return path
    monkeypatch.setattr(fal_video, "_download", download)


def test_a_paid_shot_uploads_its_page_sends_one_valid_request_and_drops_the_sound(fal_defaults, hf, s3, mk_project, produced,
                                                                                 fast, tmp_path):
    from app import storage
    from app.engine.iteration import current_conditioning, run_tiered_generation
    pid, sid, page = _with_page(mk_project)
    with session_scope() as s:
        s.get(Scene, sid).h3_mode = "ref2va"                        # çekimde kalan eski seçim motoru etkilemez
    assert run_tiered_generation(pid, sid) == "refined"
    assert hf.endpoints() == [I2V] and len(hf.puts) == 1
    body = hf.submits[0][1]
    assert validate(body) == [] and body["image_url"] == "https://cdn.test/1" and (body["duration"], body["resolution"]) == (6, "720p")
    with session_scope() as s:
        spent = s.execute(text("SELECT spent_usd FROM projects WHERE id = :p"), {"p": pid}).scalar()
        sc = s.get(Scene, sid)
        clip = s.scalar(select(Variation).where(Variation.scene_id == sid, Variation.refined_rank == 1))
        assert (clip.engine, clip.status, float(clip.cost_usd)) == ("kling4", "refined", pytest.approx(0.7542, abs=1e-3))
        assert clip.params["cond"] == current_conditioning(s, sc)    # aday güncel sayılır: yönetmen seçebilir
        assert sc.fal_request["platform"] == "higgsfield" and sc.fal_request["status"] == "completed"
        key = clip.video_key
    assert float(spent) == pytest.approx(0.7542, abs=1e-3)
    from tests.media_utils import probe
    out = probe(storage.download(key, str(tmp_path / "out.mp4")))
    assert len(out["video"]) == 1 and out["audio"] == []             # Kling'in sesi filme girmez


def test_without_a_first_frame_nothing_is_sent_and_the_director_is_told(fal_defaults, hf, s3, mk_project, monkeypatch):
    from app.engine import storyboard
    from app.engine.iteration import run_tiered_generation
    from app.quality import gate
    monkeypatch.setattr(gate, "ensure_scorer", lambda: None)
    monkeypatch.setattr(storyboard, "make_board", lambda *a, **k: None)          # kare çizilemedi
    pid, sid, _ = _with_page(mk_project)
    with session_scope() as s:
        s.get(Scene, sid).keyframe_key = None
    assert run_tiered_generation(pid, sid) == "board_review"
    with session_scope() as s:
        assert "Kling 4.0 (Higgsfield) başlangıç karesi ister" in s.get(Scene, sid).last_error
    assert hf.submits == [] and hf.puts == []


@pytest.mark.parametrize("detail,match", [("model_unavailable", "hesabınıza açık değil"),
                                          ("Insufficient balance", "kredisi yetersiz.*Insufficient balance")])
def test_a_403_says_whether_the_model_or_the_balance_is_the_problem(hf, detail, match):
    from app.live import higgsfield_video
    hf.submit_errors = [httpx.Response(403, json={"detail": detail})]
    with pytest.raises(PaidCallBlocked, match=match):
        higgsfield_video.run(higgsfield_video.client(), I2V, {"prompt": uuid.uuid4().hex}, timeout_s=60)
    assert len(hf.submits) == 1
