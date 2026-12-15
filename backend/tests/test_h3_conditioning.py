"""Video koşulu: kompozisyon seed'le değil koşulla kontrol edilir (yüklenen ilk kare, karakter referans seti), negatifler
pozitif kısıt olur, gerçek H3 çıktılarından (eski RunPod klipleri) türeyen kararlar eğitim verisine girmez. Karenin videoya
gidişi: tests/test_fal_engines.py.
"""
import json
import uuid
from types import SimpleNamespace

import numpy as np
from PIL import Image
from sqlalchemy import select

from app.core import licensing
from app.db import session_scope
from app.engine.iteration import reference_set
from app.models import CurationEvent, Scene, Variation
from app.style.constraints import constrained_prompt, positive_constraints


# ---------- negatifler -> pozitif kısıtlar ----------

def test_negatives_become_positive_constraints_without_naming_the_unwanted_thing():
    c = positive_constraints("blurry, low quality, watermark, deformed hands, flickering, oversaturated")
    assert c.phrases == ("sharp focus with crisp, clean contours", "pristine, high-detail rendering",
                         "a clean, unmarked image area",
                         "anatomically correct bodies with natural proportions and well-formed hands",
                         "temporally stable lighting and smooth, steady motion", "balanced, natural color saturation")
    assert c.unmapped == () and not any(w in " ".join(c.phrases) for w in ("blur", "watermark", "deform", "flicker"))


def test_the_cast_negative_folds_into_one_constraint_and_unknown_terms_are_reported():
    from app.hermes.lint import CAST_NEGATIVE
    c = positive_constraints(f"{CAST_NEGATIVE}, lens flare, Lens Flare, chromatic aberration")
    assert c.phrases == ("only the listed characters are present and the surroundings are otherwise unpopulated",)
    assert c.unmapped == ("lens flare", "chromatic aberration")


def test_matching_is_by_word_start_so_texture_is_not_text():
    assert positive_constraints("texture seams").unmapped == ("texture seams",)
    assert positive_constraints("text overlay").phrases == ("a clean, unmarked image area",)


def test_turkish_negatives_are_understood_too():
    assert positive_constraints("bulanık, kalabalık, filigran").phrases == (
        "only the listed characters are present and the surroundings are otherwise unpopulated",
        "sharp focus with crisp, clean contours", "a clean, unmarked image area")


def test_no_negative_leaves_the_prompt_untouched():
    assert constrained_prompt("A shot.", "")[0] == "A shot."


# ---------- karakter referans seti ----------

def char(name, keys):
    return SimpleNamespace(name=name, reference_images=keys)


def test_the_reference_set_takes_still_expressions_and_three_turnaround_frames():
    frames = [f"assets/k/frames/x_{i:02d}.jpg" for i in range(8)]
    refs = reference_set([char("Kerem", frames + ["assets/k/still/s.png", "assets/k/expressions/e.png"])])
    assert [r["key"] for r in refs] == ["assets/k/still/s.png", "assets/k/expressions/e.png",
                                        "assets/k/frames/x_00.jpg", "assets/k/frames/x_02.jpg", "assets/k/frames/x_05.jpg"]


def test_the_nine_slots_are_shared_between_characters():
    full = lambda n: char(n, [f"assets/{n}/frames/f_{i:02d}.jpg" for i in range(8)] + [f"assets/{n}/still/s.png",  # noqa: E731
                                                                                        f"assets/{n}/expressions/e.png"])
    refs = reference_set([full("A"), full("B"), char("C", [])])
    assert len(refs) == 9 and [r["name"] for r in refs] == ["A"] * 5 + ["B"] * 4


# ---------- panel ve API ----------

def test_the_keyframe_can_be_uploaded_and_cleared_and_changes_the_fingerprint(api, api_project, tmp_path):
    from app.hermes import rules
    pid = api_project()
    api.post(f"/api/projects/{pid}/script", json={"text": rules.SAMPLE_SCRIPT, "auto_render": False})
    sid = next(s["id"] for s in api.get(f"/api/projects/{pid}/overview").json()["scenes"] if s["scene_code"] == "S001_SH01")
    black = tmp_path / "black.png"
    Image.new("RGB", (320, 180)).save(black)
    r = api.post(f"/api/scenes/{sid}/keyframe?filename=black.png", content=black.read_bytes())
    assert r.status_code == 422 and "kalite kontrolünden" in r.json()["detail"]
    good = tmp_path / "good.png"
    Image.fromarray(np.random.default_rng(2).integers(0, 255, (180, 320, 3), dtype=np.uint8)).save(good)
    r = api.post(f"/api/scenes/{sid}/keyframe?filename=good.png", content=good.read_bytes())
    assert r.status_code == 200 and "yeniden üret" in r.json()["hint"]
    ov = next(s for s in api.get(f"/api/projects/{pid}/overview").json()["scenes"] if s["id"] == sid)
    assert ov["keyframe_source"] == "upload" and ov["keyframe_url"].startswith("/api/media?key=keyframes/")
    assert ov["h3_mode"] == "fl2va" and ov["h3_refs"] == []
    with session_scope() as s:
        assert s.get(Scene, sid).keyframe_hash
    assert api.patch(f"/api/scenes/{sid}", json={"h3_mode": "ref2va"}).status_code == 200
    assert api.patch(f"/api/scenes/{sid}", json={"h3_mode": "t2va"}).status_code == 422
    assert api.delete(f"/api/scenes/{sid}/keyframe").status_code == 200
    with session_scope() as s:
        sc = s.get(Scene, sid)
        assert (sc.keyframe_key, sc.keyframe_hash, sc.h3_mode) == (None, None, "ref2va")
        actions = set(s.scalars(select(CurationEvent.action).where(CurationEvent.scene_id == sid)))
    assert {"keyframe_upload", "keyframe_clear", "scene_edit"} <= actions


def test_only_a_ref2va_choice_or_an_uploaded_frame_change_the_fingerprint():
    from app.core.hashing import visual_fingerprint
    base = dict(prompt_spec={"prompt": "p"}, camera={}, engine="h3", duration_s=5.0, method="generate")
    plain = visual_fingerprint(SimpleNamespace(**base), [])
    assert visual_fingerprint(SimpleNamespace(**base, h3_mode="fl2va"), []) == plain
    assert visual_fingerprint(SimpleNamespace(**base, h3_mode="ref2va"), []) != plain
    assert visual_fingerprint(SimpleNamespace(**base, keyframe_hash="abc"), []) != plain


# ---------- lisans: eğitim verisi ve paket bildirimi ----------

def h3_clip(sid, real=True) -> str:
    vid = uuid.uuid4()
    prov = {"model": "MiniMaxAI/MiniMax-H3", "model_revision": "turbo v4", "task": "fl2va", "backend": "sglang",
            "server_location": "Norway, NO"}
    with session_scope() as s:
        s.add(Variation(id=vid, scene_id=sid, tier="full", engine="h3", seed=1, prompt_revision=0, status="passed",
                        refined_rank=1, external_request_id="video_9" if real else f"local-{vid}",
                        params={"provider_meta": {"provenance": prov}}))
    return str(vid)


def test_training_exports_leave_out_decisions_on_real_h3_clips(api, api_project):
    from app.hermes import rules
    pid = api_project()
    api.post(f"/api/projects/{pid}/script", json={"text": rules.SAMPLE_SCRIPT, "auto_render": False})
    scenes = {s["scene_code"]: s["id"] for s in api.get(f"/api/projects/{pid}/overview").json()["scenes"]}
    real, local = h3_clip(scenes["S001_SH01"]), h3_clip(scenes["S001_SH02"], real=False)
    with session_scope() as s:
        for sid, vid, action in ((scenes["S001_SH01"], real, "promote"), (scenes["S001_SH01"], None, "upgrade_request"),
                                 (scenes["S001_SH02"], local, "promote"), (scenes["S002_SH01"], None, "board_approve")):
            s.add(CurationEvent(project_id=pid, scene_id=sid, variation_id=vid, action=action, payload={}))
    r = api.get(f"/api/projects/{pid}/curation.jsonl")
    lines = [json.loads(x) for x in r.text.splitlines()]
    kept = {(x["scene_code"], x["action"]) for x in lines}
    assert ("S001_SH01", "promote") not in kept and ("S001_SH01", "upgrade_request") not in kept
    assert {("S001_SH02", "promote"), ("S002_SH01", "board_approve")} <= kept     # yerel çizim H3 çıktısı değildir
    assert r.headers["X-Hellgrind-H3-Records"] == "2"
    audit = [json.loads(x) for x in api.get(f"/api/projects/{pid}/curation.jsonl?include_h3=true").text.splitlines()]
    flagged = [x for x in audit if x.get("training_allowed") is False]
    assert {(x["scene_code"], x["action"]) for x in flagged} == {("S001_SH01", "promote"), ("S001_SH01", "upgrade_request")}
    recent = api.get(f"/api/projects/{pid}/curation?limit=50").json()
    assert {x["action"] for x in recent} >= {"promote", "upgrade_request"}         # panel her kararı görür
    with session_scope() as s:
        notice = licensing.notice(licensing.restricted(s, pid))
    assert "S001_SH01: MiniMaxAI/MiniMax-H3 turbo v4 · fl2va · arka uç sglang · sunucu konumu Norway, NO" in notice
    assert "S001_SH02" not in notice and "§V.3" in notice


def test_no_h3_output_means_no_notice(api, api_project):
    pid = api_project()
    with session_scope() as s:
        assert licensing.notice(licensing.restricted(s, pid)) is None
