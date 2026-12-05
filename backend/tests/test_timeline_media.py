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
from tests.media_utils import frame, make_mixed, make_tone, make_video, probe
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


def test_an_added_image_can_be_animated_without_spending_and_keeps_its_place(api, project, tmp_path):
    pid, calls = project
    r = upload(api, f"/api/projects/{pid}/shots?filename=acilis.png&index=0", image(tmp_path / "acilis.png", size=(400, 400)))
    sid = r.json()["scene_id"]
    sc = scene_row(sid)
    assert sc.method == "external" and sc.keyframe_key.startswith(f"keyframes/{sid}/")
    with Image.open(storage.download(sc.keyframe_key, str(tmp_path / "k.jpg"))) as im:
        assert im.size == (400, 400)                                    # kenarsız asıl görsel, film karesi değil
    assert api.post(f"/api/scenes/{sid}/animate", json={"prompt": "  "}).status_code == 422
    r = api.post(f"/api/scenes/{sid}/animate", json={"prompt": "Ponpon gerinir, kamera sabit."})
    assert r.status_code == 200, r.text
    assert r.json()["stages"] == []
    sc = scene_row(sid)
    assert sc.method == "generate" and sc.description == "Ponpon gerinir, kamera sabit."
    assert sc.prompt_spec["prompt"] == "Ponpon gerinir, kamera sabit." and sc.prompt_spec["lang"] == "tr"
    assert ledger(pid) == [] and calls == []
    assert api.post(f"/api/scenes/{sid}/animate", json={"prompt": "x"}).status_code == 409        # artık dış çekim değil
    other = upload(api, f"/api/projects/{pid}/shots?filename=b.png", image(tmp_path / "b.png")).json()["scene_id"]
    api.post(f"/api/scenes/{other}/animate", json={"prompt": "The cat stretches and the camera stays still."})
    assert scene_row(other).prompt_spec["lang"] == "en"
    assert api.post(f"/api/scenes/{ids(pid)['S001_SH01']}/animate", json={"prompt": "x"}).status_code == 409
    api.post(f"/api/projects/{pid}/script", json={"text": rules.SAMPLE_SCRIPT, "auto_render": False})
    assert order(pid)[0][0] == scene_row(sid).scene_code and scene_row(sid).method == "generate"


def test_a_defective_file_opens_no_shot(api, project, tmp_path):
    pid, _ = project
    before = order(pid)
    bad = make_mixed(tmp_path / "bad.mp4", [("black", 2.0), ("moving", 1.0)])
    assert upload(api, f"/api/projects/{pid}/shots?filename=bad.mp4", bad).status_code == 422
    assert upload(api, f"/api/projects/{pid}/shots?filename=not.txt", bad).status_code == 422
    assert order(pid) == before


def test_a_logo_that_ends_still_is_accepted_and_never_colour_matched(api, project, tmp_path):
    """Logo animasyonu sonda birkaç saniye durur: donmuş klip sayılıp reddedilmemeli, rengi de filme uydurulmamalı."""
    from app.engine.finishing import _reset_auto_grade
    from app.quality import consistency
    pid, _ = project
    logo = make_mixed(tmp_path / "logo.mp4", [("moving", 1.0), ("flat", 3.0)])
    r = upload(api, f"/api/projects/{pid}/shots?filename=logo.mp4", logo)
    assert r.status_code == 201, r.text
    sc = scene_row(r.json()["scene_id"])
    _reset_auto_grade(None, sc)
    assert consistency._manual(sc) and not (sc.grade_auto or {}).get("pending")
    assert {"code": sc.scene_code, "reason": "eklenen hazır klip"} in consistency.auto_match_report(pid)["skipped"]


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


# ---------- silme ----------

def test_a_shot_added_on_the_timeline_can_be_deleted(api, project, tmp_path):
    pid, _ = project
    before = order(pid)
    r = upload(api, f"/api/projects/{pid}/shots?filename=a.mp4&index=1", make_video(tmp_path / "a.mp4", seconds=3.0))
    sid = r.json()["scene_id"]
    d = api.delete(f"/api/scenes/{sid}")
    assert d.status_code == 200, d.text
    assert d.json()["scene_code"] == "S001_SH99" and [c for c, _ in order(pid)] == [c for c, _ in before]
    with session_scope() as s:
        assert s.get(Scene, sid) is None
        assert "shot_delete" in s.scalars(text("SELECT action FROM curation_events WHERE project_id = :p"), {"p": pid}).all()
    assert api.delete(f"/api/scenes/{sid}").status_code == 404


def test_a_script_shot_is_not_deleted(api, project):
    pid, _ = project
    sid = ids(pid)["S001_SH01"]
    r = api.delete(f"/api/scenes/{sid}")
    assert r.status_code == 409 and "senaryodan geliyor" in r.text
    assert scene_row(sid) is not None


# ---------- yeni izler ----------

def finished(api, pid, tmp_path):
    """Bütün çekimler dış çekim olarak tamamlanır (üretim yok): film birleştirilebilir."""
    for code, sid in ids(pid).items():
        r = upload(api, f"/api/scenes/{sid}/external?filename={code}.mp4", make_video(tmp_path / f"{code}.mp4", seconds=2.0))
        assert r.status_code == 200, r.text


def film(pid, tmp_path, name):
    with session_scope() as s:
        key = s.execute(text("SELECT timeline_key FROM projects WHERE id = :p"), {"p": pid}).scalar()
    return storage.download(key, str(tmp_path / name))


def sequence_id(pid, code="SEQ01"):
    with session_scope() as s:
        return str(s.execute(text("SELECT id FROM sequences WHERE project_id = :p AND code = :c"), {"p": pid, "c": code}).scalar())


def orange(px) -> bool:
    r, g, b = (int(x) for x in px)
    return abs(r - 200) < 30 and abs(g - 120) < 30 and abs(b - 40) < 30


def test_a_clip_on_a_video_lane_covers_the_picture_and_leaves_when_removed(api, project, tmp_path):
    pid, calls = project
    finished(api, pid, tmp_path)
    q = sequence_id(pid)
    r = upload(api, f"/api/sequences/{q}/overlays?filename=logo.png&lane=2&start_s=1&seconds=1", image(tmp_path / "logo.png"))
    assert r.status_code == 201, r.text
    o = r.json()["overlay"]
    assert (o["lane"], o["start_s"], o["duration_s"], o["media"]) == (2, 1.0, 1.0, "image") and o["thumb_url"]
    assert r.json()["stages"] == ["ASSEMBLE"]
    assert [x["id"] for x in api.get(f"/api/projects/{pid}/overlays").json()] == [o["id"]]
    with_logo = film(pid, tmp_path, "with.mp4")
    h, w, _ = frame(with_logo, 1.5).shape
    assert orange(frame(with_logo, 1.5)[int(h * 0.75), int(w * 0.75)])          # klip görüntüyü örter
    assert not orange(frame(with_logo, 0.5)[int(h * 0.75), int(w * 0.75)])      # öncesinde alttaki çekim
    assert not orange(frame(with_logo, 2.5)[int(h * 0.75), int(w * 0.75)])      # sonrasında da
    d = api.delete(f"/api/timeline-overlays/{o['id']}")
    assert d.status_code == 200 and d.json()["stages"] == ["ASSEMBLE"]
    assert api.get(f"/api/projects/{pid}/overlays").json() == []
    assert not orange(frame(film(pid, tmp_path, "without.mp4"), 1.5)[int(h * 0.75), int(w * 0.75)])
    assert ledger(pid) == [] and calls == []


def test_an_audio_file_can_live_on_its_own_lane(api, project, tmp_path):
    pid, _ = project
    q = sequence_id(pid)
    tone = make_tone(tmp_path / "zil.wav", seconds=1.0)
    r = api.post(f"/api/sequences/{q}/tracks?kind=sfx&filename=zil.wav&start_s=2&lane=4", content=open(tone, "rb").read(),
                 headers={"content-type": "audio/wav"})
    assert r.status_code == 201, r.text
    assert (r.json()["track"]["lane"], r.json()["track"]["kind"]) == (4, "sfx")
    assert api.post(f"/api/sequences/{q}/tracks?kind=sfx&filename=zil.wav&lane=2", content=open(tone, "rb").read(),
                    headers={"content-type": "audio/wav"}).status_code == 422


def test_empty_lanes_are_kept_in_the_project_settings(api, project):
    pid, _ = project
    lanes = {"video": 2, "audio": [{"n": 4, "kind": "music"}]}
    r = api.patch(f"/api/projects/{pid}", json={"settings": {"timeline_lanes": lanes}})
    assert r.status_code == 200, r.text
    assert api.get(f"/api/projects/{pid}/overview").json()["project"]["settings"]["timeline_lanes"] == lanes
    for bad in ({"video": 20}, {"audio": [{"n": 2, "kind": "music"}]}, {"audio": [{"n": 5, "kind": "video"}]}, {"x": 1}):
        assert api.patch(f"/api/projects/{pid}", json={"settings": {"timeline_lanes": bad}}).status_code == 422
