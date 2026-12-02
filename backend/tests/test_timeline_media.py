"""Kurgu ekranından medya ekleme: çekimin yerine video ya da görsel koymak, zaman çizelgesine tek adımda yeni çekim açmak.
Görüntü üretilmez ve para harcanmaz; eklenen klip ses, renk ve montajdan geçer."""
import pytest
from PIL import Image
from sqlalchemy import select, text

from app import storage
from app.db import session_scope
from app.engine.providers import LocalProvider
from app.hermes import rules
from app.models import Scene
from tests.media_utils import make_mixed, make_video, probe
from tests.scene_utils import scene_row

SMALL = dict(probe_n=2, full_n=2, wave_size=2, refined_k=2, max_correction_rounds=1, max_spend_per_10min=10_000)


@pytest.fixture
def project(api, api_project, fast, eager, monkeypatch):
    calls = []
    monkeypatch.setattr(LocalProvider, "generate", lambda self, req: calls.append(req) or None)
    pid = api_project(1000.0, **SMALL)
    assert api.post(f"/api/projects/{pid}/script", json={"text": rules.SAMPLE_SCRIPT, "auto_render": False}).status_code == 200
    return pid, calls


def order(pid):
    with session_scope() as s:
        return [(sc.scene_code, sc.seq_order) for sc in
                s.scalars(select(Scene).where(Scene.project_id == pid).order_by(Scene.seq_order, Scene.scene_code))]


def ids(pid):
    with session_scope() as s:
        return {sc.scene_code: str(sc.id) for sc in s.scalars(select(Scene).where(Scene.project_id == pid))}


def ledger(pid):
    with session_scope() as s:
        return s.execute(text("SELECT provider FROM cost_ledger WHERE project_id = :p"), {"p": pid}).all()


def image(path, color=(200, 120, 40), size=(320, 240)):
    Image.new("RGB", size, color).save(path)
    # tek renk kare kalite kontrolünden geçmez: ortasına başka renkte bir kutu
    im = Image.open(path)
    im.paste((30, 60, 160), (size[0] // 4, size[1] // 4, size[0] // 2, size[1] // 2))
    im.save(path)
    return path


def upload(api, url, path, content_type="application/octet-stream"):
    return api.post(url, content=open(path, "rb").read(), headers={"content-type": content_type})


def test_an_image_on_a_shot_becomes_a_still_clip_of_the_shot_length(api, project, tmp_path):
    pid, calls = project
    sid = ids(pid)["S001_SH02"]
    seconds = float(scene_row(sid).duration_s)
    r = upload(api, f"/api/scenes/{sid}/external?filename=kart.png", image(tmp_path / "kart.png"))
    assert r.status_code == 200, r.text
    sc = scene_row(sid)
    assert (sc.status, sc.method, float(sc.duration_s)) == ("done", "external", pytest.approx(seconds))
    assert sc.external_key.endswith(".mp4") and storage.exists(sc.final_video_key)
    clip = storage.download(sc.external_key, str(tmp_path / "still.mp4"))
    info = probe(clip)
    assert (info["video"][0]["width"], info["video"][0]["height"]) == (1280, 720)
    assert info["duration"] == pytest.approx(seconds, abs=0.1)
    assert ledger(pid) == [] and calls == []


def test_the_same_image_again_keeps_the_same_key(api, project, tmp_path):
    pid, _ = project
    sid = ids(pid)["S001_SH02"]
    png = image(tmp_path / "kart.png")
    upload(api, f"/api/scenes/{sid}/external?filename=kart.png", png)
    first = scene_row(sid).external_key
    upload(api, f"/api/scenes/{sid}/external?filename=kart.png", png)
    assert scene_row(sid).external_key == first


def test_a_video_on_a_shot_brings_its_own_length(api, project, tmp_path):
    pid, _ = project
    sid = ids(pid)["S001_SH01"]
    r = upload(api, f"/api/scenes/{sid}/external?filename=uzun.mp4", make_video(tmp_path / "uzun.mp4", seconds=7.0))
    assert r.status_code == 200, r.text
    assert float(scene_row(sid).duration_s) == pytest.approx(7.0, abs=0.1)


def test_a_flat_image_is_refused(api, project, tmp_path):
    pid, _ = project
    sid = ids(pid)["S001_SH01"]
    flat = tmp_path / "flat.png"
    Image.new("RGB", (64, 64), (0, 0, 0)).save(flat)
    r = upload(api, f"/api/scenes/{sid}/external?filename=flat.png", flat)
    assert r.status_code == 422 and "kalite kontrolünden geçemedi" in r.text
    assert scene_row(sid).method == "generate"


def test_a_new_shot_is_inserted_where_it_was_dropped_without_spending(api, project, tmp_path):
    pid, calls = project
    before = [c for c, _ in order(pid)]
    r = upload(api, f"/api/projects/{pid}/shots?filename=ara.mp4&index=1", make_video(tmp_path / "ara.mp4", seconds=4.0))
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["scene_code"] == "S001_SH99" and body["stages"] == ["LIPSYNC", "MUX"]
    after = order(pid)
    assert [c for c, _ in after] == [before[0], "S001_SH99", *before[1:]]
    assert [o for _, o in after] == list(range(1, len(after) + 1))
    sc = scene_row(body["scene_id"])
    assert (sc.status, sc.method, sc.cut_tier) == ("done", "external", "final")
    assert float(sc.duration_s) == pytest.approx(4.0, abs=0.1) and sc.description == "Eklenen klip: ara"
    with session_scope() as s:
        first = s.scalar(select(Scene).where(Scene.project_id == pid, Scene.scene_code == before[0]))
        assert sc.sequence_id == first.sequence_id
    assert ledger(pid) == [] and calls == []


def test_without_a_position_an_image_shot_goes_to_the_end_of_the_last_scene(api, project, tmp_path):
    pid, _ = project
    last = order(pid)[-1][0]
    r = upload(api, f"/api/projects/{pid}/shots?filename=son.png&seconds=3", image(tmp_path / "son.png"))
    assert r.status_code == 201, r.text
    code = r.json()["scene_code"]
    assert order(pid)[-1][0] == code and code.split("_SH")[0] == last.split("_SH")[0]
    assert float(scene_row(r.json()["scene_id"]).duration_s) == pytest.approx(3.0)
    again = upload(api, f"/api/projects/{pid}/shots?filename=son2.png&index=0", image(tmp_path / "son2.png", (10, 200, 90)))
    assert again.json()["scene_code"] == "S001_SH99" and order(pid)[0][0] == "S001_SH99"


def test_a_defective_file_opens_no_shot(api, project, tmp_path):
    pid, _ = project
    before = order(pid)
    bad = make_mixed(tmp_path / "bad.mp4", [("black", 2.0), ("moving", 1.0)])
    assert upload(api, f"/api/projects/{pid}/shots?filename=bad.mp4", bad).status_code == 422
    assert upload(api, f"/api/projects/{pid}/shots?filename=not.txt", bad).status_code == 422
    assert order(pid) == before


def test_a_frozen_project_takes_no_new_shot(api, project, tmp_path):
    pid, _ = project
    before = order(pid)
    assert api.post(f"/api/projects/{pid}/killswitch", json={"action": "freeze", "reason": "deneme"}).status_code == 200
    r = upload(api, f"/api/projects/{pid}/shots?filename=a.mp4", make_video(tmp_path / "a.mp4", seconds=3.0))
    assert r.status_code == 423 and order(pid) == before


def test_inserting_a_shot_is_a_curation_event(api, project, tmp_path):
    pid, _ = project
    upload(api, f"/api/projects/{pid}/shots?filename=a.mp4", make_video(tmp_path / "a.mp4", seconds=3.0))
    with session_scope() as s:
        actions = s.scalars(text("SELECT action FROM curation_events WHERE project_id = :p"), {"p": pid}).all()
    assert "shot_insert" in actions
