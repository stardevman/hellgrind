"""Kurgu ekranının ayrıntılı düzenlemesi: V1 geçişleri, kırpma, hız ve ses; çekim sırası; ses kanallarını bölme, taşıma,
kapatma ve geri getirme; üst iz özellikleri ve metin; gizlenen/susturulan izler; dalga biçimi. Hiçbiri görüntü üretmez,
para harcamaz; yalnızca film yeniden birleşir."""
import io
import json

import pytest
from PIL import Image
from sqlalchemy import select, text

from app import storage
from app.db import session_scope
from app.engine.providers import LocalProvider
from app.hermes import rules
from app.models import Project, Scene, Sequence
from app.post.edit import (SHOT_DEFAULTS, alpha_expr, atempo, edit_spec, lanes_off, props_spec, shot_edit, shot_window,
                           track_lane, transition_of)
from app.post.timeline import active_tracks, normalize
from app.quality.anomaly import probe_duration
from tests.media_utils import frame, make_av, make_tone, make_video, volume_db
from tests.scene_utils import scene_row

SMALL = dict(probe_n=1, full_n=1, wave_size=1, refined_k=1, max_correction_rounds=1, max_spend_per_10min=10_000)      # tek aday yeter: havuz burada sınanmaz


# ---------- kurallar (veritabanı gerekmez) ----------

def test_shot_edit_fills_defaults_and_clamps():
    assert shot_edit(None) == SHOT_DEFAULTS
    e = shot_edit({"speed": 9, "gain_db": -99, "trim_in": -1, "transition": {"type": "fade", "duration": 9}, "x": 1})
    assert (e["speed"], e["gain_db"], e["trim_in"], e["transition"]) == (4.0, -60.0, 0.0, {"type": "fade", "duration": 3.0})
    assert "x" not in e and shot_edit({"transition": {"type": "spin"}})["transition"] is None
    assert edit_spec({}) == {} and edit_spec({"speed": 1, "muted": False}) == {}     # varsayılan özete girmez
    assert edit_spec({"speed": 2}) == {"speed": 2.0}


def test_speed_trim_and_transition_math():
    assert atempo(4) == "atempo=2.0,atempo=2.000000" and atempo(0.25) == "atempo=0.5,atempo=0.500000"
    assert atempo(1.5) == "atempo=1.500000"
    assert shot_window(shot_edit({"trim_in": 1, "trim_out": 0.5, "speed": 2}), 4.0) == (1.0, 2.5, 1.25)
    assert shot_window(shot_edit({"trim_in": 10}), 4.0)[0] == pytest.approx(3.8)          # en az 0,2 sn kalır
    assert transition_of(shot_edit({"transition": {"type": "wipeleft", "duration": 2}}), 2.0, 4.0) == ("wipeleft", 0.9)
    assert transition_of(shot_edit({}), 2.0, 2.0) is None


def test_lanes_and_overlay_properties():
    assert (track_lane("dialogue", None), track_lane("music", {}), track_lane("ambience", {})) == ("A1", "A2", "A3")
    assert track_lane("sfx", {"lane": 5}) == "A5"
    assert lanes_off({"timeline_lanes": {"hidden": ["V2"], "muted": ["A4"], "locked": ["A1"]}}) == {"V2", "A4"}
    assert props_spec({"filename": "a.png", "media": "image"}) == {}                      # eski klipler: özet aynı
    assert props_spec({"opacity": 0.5, "x": 0.5}) == {"opacity": 0.5}
    assert props_spec({"kind": "text", "text": "Merhaba"}) == {"text": "Merhaba"}
    assert alpha_expr(1, 2, 0, 0, 1) == "1.000"
    assert alpha_expr(1, 2, 0.5, 0.5, 0.8) == "0.800*clip(min(min(1,(t-1.000)/0.500),(3.000-t)/0.500),0,1)"


def test_normalize_trims_speeds_and_mutes(tmp_path):
    src = make_av(tmp_path / "a.mp4", color="0x303030", seconds=4.0)
    out = normalize(src, str(tmp_path / "n.mp4"), (160, 90), 24, {"trim_in": 1, "trim_out": 0.5, "speed": 2})
    assert probe_duration(out) == pytest.approx(1.25, abs=0.1)
    assert normalize(src, str(tmp_path / "same.mp4"), (160, 90), 24, {}) and \
        probe_duration(str(tmp_path / "same.mp4")) == pytest.approx(4.0, abs=0.1)
    assert volume_db(normalize(src, str(tmp_path / "m.mp4"), (160, 90), 24, {"muted": True})) < -80
    assert volume_db(normalize(src, str(tmp_path / "q.mp4"), (160, 90), 24, {"gain_db": -12})) < volume_db(str(tmp_path / "same.mp4")) - 8


# ---------- API ----------

@pytest.fixture
def project(api, api_project, fast, eager, monkeypatch):
    calls = []
    monkeypatch.setattr(LocalProvider, "generate", lambda self, req: calls.append(req) or None)
    pid = api_project(1000.0, **SMALL)
    assert api.post(f"/api/projects/{pid}/script", json={"text": rules.SAMPLE_SCRIPT, "auto_render": False}).status_code == 200
    return pid, calls


def ids(pid):
    with session_scope() as s:
        return {sc.scene_code: str(sc.id) for sc in s.scalars(select(Scene).where(Scene.project_id == pid))}


def sequence_id(pid, code="SEQ01"):
    with session_scope() as s:
        return str(s.execute(text("SELECT id FROM sequences WHERE project_id = :p AND code = :c"), {"p": pid, "c": code}).scalar())


def upload(api, url, path, content_type="application/octet-stream"):
    return api.post(url, content=open(path, "rb").read(), headers={"content-type": content_type})


def finished(api, pid, tmp_path, solid=False, seconds=2.0):
    """Bütün çekimler dış çekim olarak tamamlanır (üretim yok). solid: düz koyu gri (piksel ölçümü için)."""
    for code, sid in ids(pid).items():
        clip = (make_av(tmp_path / f"{code}.mp4", color="0x303030", seconds=1.8) if solid
                else make_video(tmp_path / f"{code}.mp4", seconds=seconds))
        assert upload(api, f"/api/scenes/{sid}/external?filename={code}.mp4", clip).status_code == 200


def cutlist(pid) -> dict:
    with session_scope() as s:
        key = s.get(Project, pid).timeline_key
    return json.loads(storage.read_bytes(key[:-4] + ".json"))


def film(pid, tmp_path, name):
    with session_scope() as s:
        key = s.get(Project, pid).timeline_key
    return storage.download(key, str(tmp_path / name))


def ledger(pid):
    with session_scope() as s:
        return s.execute(text("SELECT provider FROM cost_ledger WHERE project_id = :p"), {"p": pid}).all()


def test_a_transition_and_a_trim_shape_the_film_without_rendering(api, project, tmp_path):
    pid, calls = project
    finished(api, pid, tmp_path)
    api.post(f"/api/projects/{pid}/assemble")
    base = cutlist(pid)["duration_s"]
    sid = ids(pid)["S001_SH02"]
    r = api.patch(f"/api/scenes/{sid}/edit", json={"transition": {"type": "fadeblack", "duration": 0.5}, "trim_in": 0.5})
    assert r.status_code == 200, r.text
    assert r.json()["stages"] == ["ASSEMBLE"] and r.json()["edit"]["transition"] == {"type": "fadeblack", "duration": 0.5}
    cut = cutlist(pid)
    clip = next(c for c in cut["clips"] if c["scene_code"] == "S001_SH02")
    assert clip["transition"] == {"type": "fadeblack", "duration": 0.5}
    assert (clip["source_in_s"], clip["speed"]) == (0.5, 1.0) and "source_in_s" not in cut["clips"][0]       # dışa aktarma için
    assert cut["duration_s"] == pytest.approx(base - 1.0, abs=0.15)          # 0,5 kırpma + 0,5 geçiş bindirmesi
    shot = next(x for x in api.get(f"/api/projects/{pid}/overview").json()["scenes"] if x["id"] == sid)
    assert shot["edit"]["trim_in"] == 0.5
    assert api.patch(f"/api/scenes/{sid}/edit", json={"transition": None, "trim_in": None}).status_code == 200
    assert cutlist(pid)["duration_s"] == pytest.approx(base, abs=0.05) and scene_row(sid).edit == {}
    assert api.patch(f"/api/scenes/{sid}/edit", json={"trim_in": 5, "trim_out": 5}).status_code == 422
    assert ledger(pid) == [] and calls == []


def test_shots_are_reordered_and_a_shot_dropped_inside_another_sequence_joins_it(api, project):
    pid, _ = project
    i = ids(pid)
    r = api.post(f"/api/projects/{pid}/order", json={"scene_ids": [i["S001_SH02"], i["S001_SH01"], i["S002_SH01"], i["S002_SH02"]],
                                                     "moved": i["S001_SH02"]})
    assert r.status_code == 200, r.text
    assert r.json()["order"] == ["S001_SH02", "S001_SH01", "S002_SH01", "S002_SH02"] and r.json()["moved"] == []
    r = api.post(f"/api/projects/{pid}/order", json={"scene_ids": [i["S001_SH02"], i["S002_SH01"], i["S001_SH01"], i["S002_SH02"]],
                                                     "moved": i["S001_SH01"]})
    assert r.json()["moved"] == ["S001_SH01"]
    assert scene_row(i["S001_SH01"]).sequence_id == scene_row(i["S002_SH01"]).sequence_id
    q1 = sequence_id(pid)
    back = api.post(f"/api/projects/{pid}/order", json={"scene_ids": [i["S001_SH02"], i["S001_SH01"], i["S002_SH01"], i["S002_SH02"]],
                                                        "sequences": {i["S001_SH01"]: q1}})                # geri alma
    assert back.status_code == 200 and back.json()["moved"] == ["S001_SH01"] and str(scene_row(i["S001_SH01"]).sequence_id) == q1
    assert api.post(f"/api/projects/{pid}/order", json={"scene_ids": [i["S001_SH02"]]}).status_code == 422
    with session_scope() as s:
        assert "shot_reorder" in s.scalars(text("SELECT action FROM curation_events WHERE project_id = :p"), {"p": pid}).all()


def test_audio_clips_are_split_moved_switched_off_and_restored(api, project, tmp_path):
    pid, _ = project
    q1, q2 = sequence_id(pid), sequence_id(pid, "SEQ02")
    tone = make_tone(tmp_path / "zil.wav", seconds=4.0)
    tid = upload(api, f"/api/sequences/{q1}/tracks?kind=sfx&filename=zil.wav&start_s=1", tone, "audio/wav").json()["track"]["id"]
    a = api.patch(f"/api/timeline-tracks/{tid}", json={"end_s": 2.5}).json()["track"]                  # bölme: ilk parça
    b = api.post(f"/api/timeline-tracks/{tid}/duplicate", json={"start_s": 2.5, "in_s": 1.5, "end_s": 5.0})
    assert b.status_code == 201, b.text
    b = b.json()["track"]
    assert (a["end_s"], b["start_s"], b["end_s"], b["in_s"], b["kind"]) == (2.5, 2.5, 5.0, 1.5, "sfx")
    m = api.patch(f"/api/timeline-tracks/{b['id']}", json={"lane": 4, "sequence_id": q2, "start_s": 0.5, "end_s": 3.0})
    assert m.status_code == 200, m.text
    assert (m.json()["track"]["lane"], m.json()["track"]["sequence_id"]) == (4, q2)
    back = api.patch(f"/api/timeline-tracks/{b['id']}", json={"lane": None, "kind": "music"}).json()["track"]
    assert (back["lane"], back["kind"]) == (None, "music")
    assert api.patch(f"/api/timeline-tracks/{tid}", json={"enabled": False}).json()["track"]["enabled"] is False
    with session_scope() as s:
        seqs = {q.id: q for q in s.scalars(select(Sequence).where(Sequence.project_id == pid))}
        live = {t["id"] for t in active_tracks(s, pid, seqs)}
        assert b["id"] in live and tid not in live                                                # kapalı kanal filme girmez
        assert b["id"] not in {t["id"] for t in active_tracks(s, pid, seqs, {"A2"})}               # susturulan iz
    assert api.delete(f"/api/timeline-tracks/{b['id']}").status_code == 200
    assert api.post(f"/api/timeline-tracks/{b['id']}/restore").json()["track"]["is_active"] is True


def test_overlay_properties_and_text_reach_the_film_and_a_hidden_lane_leaves_it(api, project, tmp_path):
    pid, calls = project
    finished(api, pid, tmp_path, solid=True)
    q = sequence_id(pid)
    logo = tmp_path / "logo.png"
    Image.new("RGB", (320, 180), (200, 120, 40)).save(logo)
    im = Image.open(logo)
    im.paste((30, 60, 160), (10, 10, 60, 60))                     # tek renk olmasın (kalite kontrolü)
    im.save(logo)
    o = upload(api, f"/api/sequences/{q}/overlays?filename=logo.png&lane=2&start_s=0.3&seconds=1.2", logo).json()["overlay"]
    r = api.patch(f"/api/timeline-overlays/{o['id']}", json={"opacity": 0.5, "scale": 0.3, "x": 0.75, "y": 0.75})
    assert r.status_code == 200, r.text
    assert r.json()["overlay"]["props"]["opacity"] == 0.5 and r.json()["stages"] == ["ASSEMBLE"]
    t = api.post(f"/api/sequences/{q}/texts", json={"text": "MERHABA", "start_s": 0.3, "duration_s": 1.2, "size": 22,
                                                     "color": "#ffffff", "y": 0.3, "shadow": False})
    assert t.status_code == 201, t.text
    f = film(pid, tmp_path, "with.mp4")
    img = frame(f, 0.9)
    h, w, _ = img.shape
    r_, g_, b_ = (int(x) for x in img[int(h * 0.75), int(w * 0.8)])
    assert 90 < r_ < 150 and g_ < 110                              # yarı saydam turuncu: koyu griyle karışık
    assert max(int(x) for x in img[int(h * 0.75), int(w * 0.3)]) < 70             # klibin dışında alttaki çekim
    assert img[int(h * 0.2):int(h * 0.4), int(w * 0.3):int(w * 0.7)].max() > 200  # metin çizildi
    assert frame(f, 0.1)[int(h * 0.2):int(h * 0.4), int(w * 0.3):int(w * 0.7)].max() < 90    # öncesinde yok
    lanes = {"video": 1, "hidden": ["V2"]}
    p = api.patch(f"/api/projects/{pid}", json={"settings": {"timeline_lanes": lanes}})
    assert p.status_code == 200 and p.json()["stages"] == ["ASSEMBLE"]
    hidden = frame(film(pid, tmp_path, "hidden.mp4"), 0.9)
    assert max(int(x) for x in hidden[int(h * 0.75), int(w * 0.8)]) < 70 and hidden[int(h * 0.2):int(h * 0.4), int(w * 0.3):int(w * 0.7)].max() < 90
    assert ledger(pid) == [] and calls == []


def test_a_picture_without_background_lets_the_film_show_through(api, project, tmp_path):
    """Kitap adı gibi saydam zeminli PNG: yalnızca harfler görünür, zemini sahneyi kapatmaz; önizleme de saydamdır."""
    pid, calls = project
    finished(api, pid, tmp_path, solid=True)
    q = sequence_id(pid)
    title = tmp_path / "ad.png"
    im = Image.new("RGBA", (320, 160), (255, 255, 255, 0))                # saydam yerin rengi beyaz: kenara sızmamalı
    im.paste((255, 255, 255, 255), (120, 40, 200, 120))
    im.save(title)
    r = upload(api, f"/api/sequences/{q}/overlays?filename=ad.png&lane=2&start_s=0.3&seconds=1.2", title)
    assert r.status_code == 201, r.text
    o = r.json()["overlay"]
    assert (o["media"], o["duration_s"]) == ("image", 1.2) and o["thumb_url"].endswith(".png")
    thumb = api.get(o["thumb_url"])
    assert thumb.status_code == 200 and thumb.headers["content-type"] == "image/png"
    assert Image.open(io.BytesIO(thumb.content)).getchannel("A").getextrema() == (0, 255)
    f = film(pid, tmp_path, "title.mp4")
    img, before = frame(f, 0.9), frame(f, 0.1)
    h, w, _ = img.shape
    assert img[h // 2, w // 2].min() > 200 and before[h // 2, w // 2].max() < 90           # harf
    assert abs(int(img[h // 2, w // 8].max()) - int(before[h // 2, w // 8].max())) < 12     # zemin: alttaki sahne
    shown = api.get(f"/api/projects/{pid}/overview").json()["timeline"]                      # izleyicinin üst izsiz görüntüsü
    clean = storage.download(shown["clean_url"].split("key=")[1], str(tmp_path / "v1.mp4"))
    assert frame(clean, 0.9)[h // 2, w // 2].max() < 90 and probe_duration(clean) == pytest.approx(probe_duration(f), abs=0.05)
    empty = tmp_path / "bos.png"
    Image.new("RGBA", (64, 64), (0, 0, 0, 0)).save(empty)
    assert upload(api, f"/api/sequences/{q}/overlays?filename=bos.png&lane=2&start_s=0", empty).status_code == 422
    assert ledger(pid) == [] and calls == []


def test_overlay_clips_are_copied_restored_and_a_video_cannot_outlast_its_source(api, project, tmp_path):
    pid, _ = project
    q = sequence_id(pid)
    vid = upload(api, f"/api/sequences/{q}/overlays?filename=a.mp4&lane=2&start_s=0", make_video(tmp_path / "a.mp4", seconds=2.0)).json()["overlay"]
    assert vid["source_s"] == pytest.approx(2.0, abs=0.1)
    assert api.patch(f"/api/timeline-overlays/{vid['id']}", json={"duration_s": 10}).json()["overlay"]["duration_s"] == pytest.approx(2.0, abs=0.1)
    cut = api.patch(f"/api/timeline-overlays/{vid['id']}", json={"in_s": 1.5}).json()["overlay"]
    assert cut["props"]["in_s"] == 1.5 and cut["duration_s"] == pytest.approx(0.5, abs=0.1)
    copy = api.post(f"/api/timeline-overlays/{vid['id']}/duplicate", json={"start_s": 3, "lane": 3})
    assert copy.status_code == 201 and (copy.json()["overlay"]["lane"], copy.json()["overlay"]["start_s"]) == (3, 3.0)
    t = api.post(f"/api/sequences/{q}/texts", json={}).json()["overlay"]
    assert (t["kind"], t["props"]["text"], t["url"]) == ("text", "Metin", None)
    assert api.patch(f"/api/timeline-overlays/{vid['id']}", json={"text": "x"}).status_code == 422     # metin değil
    assert api.delete(f"/api/timeline-overlays/{t['id']}").status_code == 200
    assert api.post(f"/api/timeline-overlays/{t['id']}/restore").json()["overlay"]["id"] == t["id"]
    assert len(api.get(f"/api/projects/{pid}/overlays").json()) == 3


def test_waveform_peaks_are_computed_and_cached(api, project, tmp_path):
    pid, _ = project
    q = sequence_id(pid)
    track = upload(api, f"/api/sequences/{q}/tracks?kind=music&filename=tema.wav", make_tone(tmp_path / "tema.wav", seconds=2.0),
                   "audio/wav").json()["track"]
    key = track["url"].split("key=")[1]
    r = api.get(f"/api/peaks?key={key}")
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["rate"] == 40 and abs(len(data["peaks"]) - 80) <= 2 and max(data["peaks"]) > 10
    assert api.get(f"/api/peaks?key={key}").json() == data
    assert api.get("/api/peaks?key=../etc/passwd").status_code == 400


def test_lane_and_marker_settings_are_validated(api, project):
    pid, _ = project
    ok = {"timeline_lanes": {"video": 1, "audio": [{"n": 4, "kind": "music"}], "hidden": ["V2"], "muted": ["A4"], "locked": ["A1"]},
          "timeline_markers": [{"t": 1.5, "label": "Vuruş", "color": "red"}]}
    assert api.patch(f"/api/projects/{pid}", json={"settings": ok}).status_code == 200
    for bad in ({"timeline_lanes": {"hidden": ["X9"]}}, {"timeline_markers": [{"t": -1}]},
                {"timeline_markers": [{"t": 1, "color": "pink"}]}):
        assert api.patch(f"/api/projects/{pid}", json={"settings": bad}).status_code == 422
