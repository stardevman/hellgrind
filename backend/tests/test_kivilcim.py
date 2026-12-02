""""Kıvılcım (20 sn test)" projesinden çıkan düzeltmeler: robot karakter yüzsüz kareyle geçer; kontrolü geçemeyen kare
elle onaylanıp videoya gider; karakter ve mekân referansı fal.ai'de Qwen-Image-2512 ile yüksek çözünürlüklü durağan
görsel olarak üretilir, eskisi geçmişte kalır. Sahte fal.ai kare çizimi (ağ yok)."""

import pytest
from PIL import Image
from sqlalchemy import select, text

from app.budget import killswitch
from app.core.state import load_characters
from app.db import session_scope
from app.models import Asset, Character, Project, Scene
from app.quality import gate, scorer
from tests.test_qwen_edit import character_shot, edit, edit_runs, identity, qwen_runs  # noqa: F401


def robots(pid, *names) -> None:
    with session_scope() as s:
        for ch in s.scalars(select(Character).where(Character.project_id == pid, Character.name.in_(names))):
            ch.kind = "non_human"


# ---------- kimlik ----------

def test_a_robot_frame_without_a_face_passes_on_likeness(edit, sample_scene, tmp_path, monkeypatch):  # noqa: F811
    from app.engine.iteration import keyframe_blocks

    def score(path, target):            # robotun yüzü yok; görsel benzerlik referansa yüksek
        return scorer.Result(clip=0.95, face=None, composite=0.95,
                             detail={"faces_seen": 0, "faces_measured": 0, "identity": {},
                                     "look": {name: 0.84 for name, _ in target.looks}})
    monkeypatch.setattr(gate, "scorer_mode", lambda: "real")
    monkeypatch.setattr(gate, "detect_frame_anomalies", lambda path: [])
    monkeypatch.setattr(scorer, "score_image", score)
    pid, codes = sample_scene()
    sid = character_shot(pid, "S002_SH01", tmp_path)
    robots(pid, "Ayşe", "Kerem")                                   # bu çekimin iki karakteri de "robot"
    assert keyframe_blocks(pid, sid) is False and len(edit_runs(edit)) == 1      # tek kare, yeniden deneme yok
    with session_scope() as s:
        assert s.get(Scene, sid).board_status == "pending"


def test_a_frame_accepted_by_hand_goes_on_to_the_video(edit, sample_scene, identity, tmp_path, api):  # noqa: F811
    from app.engine.iteration import keyframe_blocks
    identity([0.41, 0.43, 0.45])
    pid, codes = sample_scene()
    sid = character_shot(pid, "S002_SH01", tmp_path)
    assert keyframe_blocks(pid, sid) is True                        # 3 deneme, kimlik kapısı geçilemedi
    killswitch.freeze(pid, "test")
    r = api.post(f"/api/scenes/{sid}/board/accept").json()
    assert r["board_status"] == "approved" and r["frozen"] is True and r["stages"] == []   # donmuşken yalnızca onay
    with session_scope() as s:
        sc = s.get(Scene, sid)
        assert sc.board_note.startswith("Elle onaylandı (kontrol: Kare inceleme gerekiyor")
    killswitch.resume(pid)
    assert keyframe_blocks(pid, sid) is False and len(edit_runs(edit)) == 3       # yeniden çizilmedi, video üretilebilir
    with session_scope() as s:
        actions = s.execute(text("SELECT action FROM curation_events WHERE scene_id = :s"), {"s": sid}).scalars().all()
    assert "board_approve" in actions


def test_accepting_a_frame_dispatches_the_video(api, sample_scene, dispatched):
    pid, codes = sample_scene()
    sid = codes["S001_SH01"]
    with session_scope() as s:
        p = s.get(Project, pid)
        p.settings = {**(p.settings or {}), "lint_strictness": "off"}
        sc = s.get(Scene, sid)
        sc.board_key, sc.board_status, sc.board_note = "storyboard/x/y.jpg", "changes_requested", "Kare inceleme gerekiyor: x"
    r = api.post(f"/api/scenes/{sid}/board/accept").json()
    assert r["frozen"] is False and "VISUAL" in r["stages"]
    assert api.post(f"/api/scenes/{codes['S001_SH02']}/board/accept").status_code == 409           # karesi yok


def test_the_character_kind_is_set_on_the_assets_page(api, sample_scene):
    pid, _ = sample_scene()
    assets = {a["name"]: a for a in api.get(f"/api/projects/{pid}/assets").json()}
    kerem = assets["Kerem"]
    assert kerem["character"]["kind"] == "human"
    r = api.patch(f"/api/assets/{kerem['id']}", json={"character_kind": "non_human"}).json()
    assert r["character"]["kind"] == "non_human" and r["version"] == kerem["version"]           # görüntü değişmez
    place = next(a for a in assets.values() if a["type"] == "location")
    assert api.patch(f"/api/assets/{place['id']}", json={"character_kind": "non_human"}).status_code == 422


# ---------- referans: Qwen-Image-2512 durağan görsel ----------

@pytest.fixture
def stills(frames):
    """Sahte fal.ai Qwen-Image-2512 (referans 1328x1328 / 1664x928 boyu gövdede)."""
    return frames


def test_a_paid_character_reference_is_a_qwen_image_still_and_the_old_one_is_kept(api, sample_scene, stills):
    pid, _ = sample_scene()
    kerem = next(a for a in api.get(f"/api/projects/{pid}/assets").json() if a["name"] == "Kerem")
    r = api.post(f"/api/assets/{kerem['id']}/references/placeholder")
    assert r.status_code == 201, r.text
    (job,) = stills.calls
    assert job["model"] == "qwen_image" and job["args"]["image_size"] == {"width": 1328, "height": 1328}
    prompt = job["args"]["prompt"]
    assert "full body" in prompt and "face clearly visible" in prompt and "plain neutral light grey" in prompt
    first = r.json()["references"]["still"]
    with session_scope() as s:
        commits = s.execute(text("SELECT provider FROM cost_ledger WHERE project_id = :p AND kind = 'commit'"),
                            {"p": pid}).scalars().all()
        a = s.get(Asset, kerem["id"])
        a.version += 1                                             # yeni seed: farklı bir kare
    assert commits == ["h3:reference:qwen"]
    stills.image = _png((40, 120, 200))
    again = api.post(f"/api/assets/{kerem['id']}/references/placeholder").json()
    assert again["references"]["still"]["sha"] != first["sha"]
    assert [h["kind"] for h in again["reference_history"]] == ["still"]           # eskisi silinmedi, geçmişte
    assert again["reference_history"][0]["entry"]["sha"] == first["sha"]


def test_a_paid_location_reference_is_a_wide_qwen_image_still(api, sample_scene, stills):
    pid, _ = sample_scene()
    place = next(a for a in api.get(f"/api/projects/{pid}/assets").json() if a["type"] == "location")
    assert api.post(f"/api/assets/{place['id']}/references/placeholder").status_code == 201
    args = stills.calls[0]["args"]
    assert args["image_size"] == {"width": 1664, "height": 928} and "no people" in args["prompt"]


def _png(color) -> bytes:
    import io
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(buf, "PNG")
    return buf.getvalue()


def test_qwen_edit_gets_the_still_not_a_turnaround_frame(sample_scene):
    from app.core.h3mode import edit_references
    pid, codes = sample_scene()
    with session_scope() as s:
        ch = load_characters(s, codes["S001_SH01"])[0]
        ch.reference_images = [f"assets/{ch.id}/turnaround/frames/0.jpg", f"assets/{ch.id}/still/s.png"]
        refs = edit_references(s.get(Scene, codes["S001_SH01"]), [ch], [], strict=False)
    assert refs[0]["key"].endswith("/still/s.png")
