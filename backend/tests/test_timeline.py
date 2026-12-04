"""Film birleştirme: gerçek renkli ve tonlu klipler, nesne deposu ve veritabanı ile."""
import json
import os
import subprocess
import uuid

import pytest
from sqlalchemy import text

from app import storage
from app.config import settings
from app.budget import killswitch as ks
from app.db import session_scope
from app.post import film_state, join, timeline
from app.post.timeline import assemble, concat, normalize
from tests.media_utils import band_db, frame, make_av, pcm, probe

RATE = 16000


def dominant(rgb):
    return "RGB"[int(rgb.reshape(-1, 3).mean(axis=0).argmax())]


def film_info(path):
    info = probe(path)
    return info, info["video"][0], info["audio"][0]


# ---------- normalize ----------

def test_clips_are_normalised_to_1280x720_24fps_yuv420p_with_stereo_aac(tmp_path):
    out = normalize(make_av(tmp_path / "a.mp4", "red", 440, 2.0, size="160x90", fps=12), str(tmp_path / "n.mp4"))
    _, v, a = film_info(out)
    assert (v["codec_name"], v["pix_fmt"], int(v["width"]), int(v["height"]), v["r_frame_rate"]) == ("h264", "yuv420p", 1280, 720, "24/1")
    assert (a["codec_name"], int(a["channels"]), int(a["sample_rate"])) == ("aac", 2, 48000)


def test_other_aspect_ratios_are_letterboxed_not_stretched(tmp_path):
    out = normalize(make_av(tmp_path / "a.mp4", "red", 440, 2.0, size="160x120"), str(tmp_path / "n.mp4"))   # 4:3
    img = frame(out, 1.0)
    assert dominant(img[:, 640 - 50:640 + 50]) == "R"                        # ortada görüntü
    assert img[:, :100].mean() < 30 and img[:, -100:].mean() < 30            # yanlarda siyah şerit


@pytest.mark.parametrize("size", ["1344x768", "832x480", "1280x736"])
def test_a_nearly_wide_clip_fills_the_frame_without_black_edges(tmp_path, size):
    """H3 Max 768P kliplerinin iki yanında 10'ar piksel siyah şerit kalıyordu (24 sahnelik filmin 21'inde)."""
    src = make_av(tmp_path / "a.mp4", "red", None, 0.5, size=size)
    img = frame(normalize(src, str(tmp_path / "n.mp4")), 0.2)
    assert img.shape[:2] == (720, 1280)
    for edge in (img[:, :4], img[:, -4:], img[:4], img[-4:]):
        assert dominant(edge) == "R"


def test_a_clip_without_sound_gets_a_silent_audio_track(tmp_path):
    out = normalize(make_av(tmp_path / "a.mp4", "red", None, 2.0), str(tmp_path / "n.mp4"))
    info, _, a = film_info(out)
    assert float(info["duration"]) == pytest.approx(2.0, abs=0.1)
    assert abs(pcm(out, RATE)).max() < 0.01


@pytest.mark.parametrize("audio_seconds", [1.0, 3.5])
def test_audio_is_made_exactly_as_long_as_the_picture(tmp_path, audio_seconds):
    """Kısa ses sessizlikle tamamlanır, uzun ses kesilir: yoksa -c copy birleştirmede ses kayması birikir."""
    out = normalize(make_av(tmp_path / "a.mp4", "red", 440, 2.0, audio_seconds=audio_seconds), str(tmp_path / "n.mp4"))
    info, v, a = film_info(out)
    assert float(a["duration"]) == pytest.approx(float(v["duration"]), abs=0.06)
    assert info["duration"] == pytest.approx(2.0, abs=0.1)


def test_frame_rate_is_converted_to_24(tmp_path):
    out = normalize(make_av(tmp_path / "a.mp4", "red", 440, 2.0, fps=30), str(tmp_path / "n.mp4"))
    assert film_info(out)[1]["r_frame_rate"] == "24/1"


# ---------- concat ----------

def test_concat_joins_without_re_encoding_and_sums_durations(tmp_path):
    parts = [normalize(make_av(tmp_path / f"{c}.mp4", c, f, 1.5), str(tmp_path / f"n{c}.mp4"))
             for c, f in (("red", 400), ("blue", 800))]
    out = concat(parts, str(tmp_path / "f.mp4"))
    assert probe(out)["duration"] == pytest.approx(3.0, abs=0.1)
    assert not (tmp_path / "f.mp4.txt").exists()


def test_concat_survives_quotes_in_paths(tmp_path):
    odd = tmp_path / "it's here"
    odd.mkdir()
    part = normalize(make_av(tmp_path / "a.mp4", "red", 400, 1.0), str(odd / "n.mp4"))
    assert probe(concat([part], str(tmp_path / "f.mp4")))["duration"] == pytest.approx(1.0, abs=0.1)


# ---------- assemble ----------

@pytest.fixture
def film(mk_project, tmp_path, s3):
    """Sahne ekleyen yardımcı: gerçek bir 'final' videosu yükler ve sahneyi done yapar."""
    pid = mk_project()
    counter = iter(range(1, 100))

    def add(color="red", freq: float | None = 440.0, seconds=2.0, *, status="done", order=None, desc=None,
            emotion="neutral", with_final=True, project=None, size="160x90", audio_seconds=None):
        n = next(counter)
        sid, code = str(uuid.uuid4()), f"S{n:03d}_SH01"
        key = f"final/{sid}/{uuid.uuid4().hex}.mp4" if with_final else None
        if with_final:
            storage.put_file(make_av(tmp_path / f"{sid}.mp4", color, freq, seconds, size=size,
                                     audio_seconds=audio_seconds), key)
        with session_scope() as s:
            s.execute(text("""INSERT INTO scenes (id, project_id, scene_code, seq_order, status, description, emotion, final_video_key)
                              VALUES (:i, :p, :c, :o, CAST(:st AS scene_status), :d, CAST(:e AS emotion_tag), :k)"""),
                      {"i": sid, "p": project or pid, "c": code, "o": order if order is not None else n,
                       "st": status, "d": desc or f"{color} sahnesi", "e": emotion, "k": key})
        return sid, code, key

    add.pid = pid
    return add


def cutlist(result):
    return json.loads(storage.read_bytes(result["cutlist_key"]))


def test_film_follows_scene_order_and_the_cut_list_matches_what_is_on_screen(film, tmp_path):
    film("red", 400, 2.0, order=3, desc="üçüncü", emotion="anger")
    film("green", 800, 1.5, order=1, desc="birinci", emotion="joy")
    film("blue", 1200, 2.5, order=2, desc="ikinci", emotion="fear")

    result = assemble(film.pid)

    assert result["scenes"] == 3 and result["key"].startswith(f"timeline/{film.pid}/") and result["key"].endswith(".mp4")
    cuts = cutlist(result)
    assert [c["description"] for c in cuts["clips"]] == ["birinci", "ikinci", "üçüncü"]
    assert [c["emotion"] for c in cuts["clips"]] == ["joy", "fear", "anger"]
    assert all(set(c) >= {"scene_code", "in_s", "out_s", "description"} for c in cuts["clips"])
    path = storage.download(result["key"], str(tmp_path / "film.mp4"))
    expected = [("G", 800), ("B", 1200), ("R", 400)]
    for clip, (color, freq) in zip(cuts["clips"], expected):                       # kesme listesi gerçek görüntü ve sesle uyuşuyor
        mid = (clip["in_s"] + clip["out_s"]) / 2
        assert dominant(frame(path, mid)) == color
        x = pcm(path, RATE)
        assert band_db(x, RATE, clip["in_s"] + 0.3, clip["out_s"] - 0.3, freq - 30, freq + 30) \
            > band_db(x, RATE, clip["in_s"] + 0.3, clip["out_s"] - 0.3, 100, 300) + 30


def test_cut_list_is_contiguous_and_totals_the_film_duration(film, tmp_path):
    for color, secs in (("red", 2.0), ("green", 1.5), ("blue", 2.5)):
        film(color, 440, secs)
    result = assemble(film.pid)
    cuts = cutlist(result)
    clips = cuts["clips"]
    assert clips[0]["in_s"] == 0
    assert all(b["in_s"] == a["out_s"] for a, b in zip(clips, clips[1:]))
    path = storage.download(result["key"], str(tmp_path / "film.mp4"))
    assert clips[-1]["out_s"] == pytest.approx(probe(path)["duration"], abs=0.15) and cuts["duration_s"] == clips[-1]["out_s"]
    assert [round(c["out_s"] - c["in_s"], 1) for c in clips] == [2.0, 1.5, 2.5]


def test_the_film_is_one_normalised_stream_pair(film, tmp_path):
    film("red", 440, 1.5, size="160x90")
    film("green", None, 1.5, size="160x120")            # sessiz ve 4:3
    path = storage.download(assemble(film.pid)["key"], str(tmp_path / "f.mp4"))
    info, v, a = film_info(path)
    assert (int(v["width"]), int(v["height"]), v["r_frame_rate"], a["codec_name"]) == (1280, 720, "24/1", "aac")
    assert len(info["video"]) == 1 and len(info["audio"]) == 1


def test_picture_and_sound_stay_in_sync_when_the_scene_audio_is_shorter_or_longer_than_its_video(film, tmp_path):
    """-shortest ile ses görüntüden yarım saniye uzun çıkardı; concat her klipte biraz daha kayardı."""
    film("red", 400, 2.0, audio_seconds=1.0)
    film("green", 800, 2.0, audio_seconds=3.5)
    film("blue", 1200, 2.0)
    film("red", 400, 2.0, audio_seconds=0.5)
    result = assemble(film.pid)
    path = storage.download(result["key"], str(tmp_path / "f.mp4"))
    info = probe(path)
    assert float(info["audio"][0]["duration"]) == pytest.approx(float(info["video"][0]["duration"]), abs=0.1)
    clips = cutlist(result)["clips"]
    assert [round(c["out_s"] - c["in_s"], 1) for c in clips] == [2.0] * 4
    for a, b, (ca, cb) in zip(clips, clips[1:], (("R", "G"), ("G", "B"), ("B", "R"))):      # sınırda doğru kare
        assert dominant(frame(path, a["out_s"] - 0.15)) == ca and dominant(frame(path, b["in_s"] + 0.15)) == cb


def test_straight_cuts_do_not_push_the_sound_ahead_of_the_picture(film, tmp_path):
    """Kopyalanan her ekte ses 20-40 ms uzuyordu: 24 sahnelik filmde anlatım görüntünün 0,8 sn önüne geçti. Ses akışının
    içeriği görüntü kadar, paketleri eşit aralıklı olmalı; son sahnenin sesi kendi yerinde başlamalı."""
    import subprocess
    for i in range(9):
        film(("red", "green", "blue")[i % 3], 2500 if i == 8 else 400, 1.04)
    result = assemble(film.pid)
    path = storage.download(result["key"], str(tmp_path / "f.mp4"))
    stamps = [float(x) for x in subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "packet=pts_time", "-of", "csv=p=0", path],
        capture_output=True, text=True, check=True).stdout.replace(",", "").split()]
    steps = [b - a for a, b in zip(stamps, stamps[1:])]
    assert max(abs(s - 1024 / 48000) for s in steps) < 0.002
    assert len(stamps) * 1024 / 48000 == pytest.approx(float(probe(path)["video"][0]["duration"]), abs=0.07)
    last = cutlist(result)["clips"][-1]["in_s"]
    heard = pcm(path, RATE, start=last - 0.5, seconds=1.0)                      # oynatıcı gibi: dosyada o ana giderek
    assert band_db(heard, RATE, 0.05, 0.42, 2400, 2600) < band_db(heard, RATE, 0.58, 0.95, 2400, 2600) - 20


def test_a_silent_scene_between_scenes_with_sound_keeps_audio_aligned(film, tmp_path):
    film("red", 400, 2.0)
    film("green", None, 2.0)
    film("blue", 1200, 2.0)
    result = assemble(film.pid)
    path = storage.download(result["key"], str(tmp_path / "f.mp4"))
    x, clips = pcm(path, RATE), cutlist(result)["clips"]
    assert band_db(x, RATE, 0.4, 1.6, 370, 430) > band_db(x, RATE, 2.4, 3.6, 370, 430) + 20      # ortada sessizlik
    assert band_db(x, RATE, clips[2]["in_s"] + 0.4, clips[2]["out_s"] - 0.4, 1170, 1230) \
        > band_db(x, RATE, 2.4, 3.6, 1170, 1230) + 20                                           # üçüncü sahne kendi yerinde


def test_only_finished_scenes_enter_the_film(film):
    film("red", status="done", desc="girer")
    film("green", status="refined", desc="yeniden üretiliyor: eski videosu girmemeli")
    film("blue", status="failed", desc="başarısız")
    film("red", status="frozen", desc="donmuş")
    film("red", status="done", with_final=False, desc="videosu yok")
    assert [c["description"] for c in cutlist(assemble(film.pid))["clips"]] == ["girer"]


def test_a_shot_taken_out_of_the_cut_is_skipped_and_comes_back_unchanged(film, api, monkeypatch):
    film("red", desc="birinci")
    out, _, _ = film("green", desc="çıkarılan")
    film("blue", desc="üçüncü")
    whole = assemble(film.pid)
    queued = []
    from app.worker import tasks
    monkeypatch.setattr(tasks.assemble_timeline, "delay", lambda *a: queued.append(a))

    assert api.post(f"/api/scenes/{out}/cut", json={"included": False}).json()["in_cut"] is False
    cut = assemble(film.pid)
    assert [c["description"] for c in cutlist(cut)["clips"]] == ["birinci", "üçüncü"] and cut["key"] != whole["key"]
    assert api.post(f"/api/projects/{film.pid}/assemble").json()["scenes"] == 2      # sayım da çıkarılanı atlar
    with session_scope() as s:
        assert s.execute(text("SELECT final_video_key IS NOT NULL FROM scenes WHERE id = :i"), {"i": out}).scalar()
        actions = s.execute(text("SELECT action FROM curation_events WHERE scene_id = :i"), {"i": out}).scalars().all()
    assert actions == ["cut_exclude"]

    assert api.post(f"/api/scenes/{out}/cut", json={"included": True}).json()["in_cut"] is True
    assert assemble(film.pid)["key"] == whole["key"]                                   # aynı film, yeniden kodlanmadan


def test_a_shot_out_of_the_cut_does_not_hold_back_the_automatic_assembly(film):
    from app.worker.tasks import not_ready
    film("red")
    waiting, _, _ = film("green", status="needs_review")
    assert not_ready(film.pid) == ["S002_SH01"]
    with session_scope() as s:
        s.execute(text("UPDATE scenes SET in_cut = false WHERE id = :i"), {"i": waiting})
    assert not_ready(film.pid) == []


def test_scenes_of_other_projects_never_enter_the_film(film, mk_project):
    other = mk_project()
    film("red", desc="benim")
    film("green", desc="başkasının", project=other)
    assert [c["description"] for c in cutlist(assemble(film.pid))["clips"]] == ["benim"]


def test_project_remembers_its_film(film):
    film("red")
    result = assemble(film.pid)
    with session_scope() as s:
        assert s.execute(text("SELECT timeline_key FROM projects WHERE id = :p"), {"p": film.pid}).scalar() == result["key"]


def test_no_finished_scene_means_no_film_and_an_unchanged_project(film):
    film("red", status="refined")
    assert assemble(film.pid) == {"error": "Henüz tamamlanmış sahne yok"}
    with session_scope() as s:
        assert s.execute(text("SELECT timeline_key FROM projects WHERE id = :p"), {"p": film.pid}).scalar() is None


# ---------- içerik-adresli çıktı ----------

def test_assembling_twice_reuses_the_film(film, monkeypatch):
    film("red")
    first = assemble(film.pid)
    calls = []
    real = timeline.normalize
    monkeypatch.setattr(timeline, "normalize", lambda *a: calls.append(a) or real(*a))
    second = assemble(film.pid)
    assert second == first and calls == []                  # yeniden kodlama yok


def test_a_changed_scene_gives_a_new_film_and_keeps_the_old_one(film):
    sid, _, _ = film("red", desc="a")
    first = assemble(film.pid)
    with session_scope() as s:
        s.execute(text("UPDATE scenes SET description = 'b' WHERE id = :s"), {"s": sid})
    second = assemble(film.pid)
    assert second["key"] != first["key"] and storage.exists(first["key"]) and storage.exists(second["key"])
    with session_scope() as s:
        assert s.execute(text("SELECT timeline_key FROM projects WHERE id = :p"), {"p": film.pid}).scalar() == second["key"]


def test_a_new_final_video_or_scene_order_changes_the_key(film):
    a, _, _ = film("red", order=1)
    film("green", order=2)
    first = assemble(film.pid)
    with session_scope() as s:
        s.execute(text("UPDATE scenes SET seq_order = 5 WHERE id = :s"), {"s": a})
    assert assemble(film.pid)["key"] != first["key"]


def test_an_interrupted_upload_is_completed_on_the_next_run(film):
    film("red")
    first = assemble(film.pid)
    storage.delete(first["cutlist_key"])                    # film var, kesme listesi yarım kalmış
    second = assemble(film.pid)
    assert second == first and storage.exists(first["cutlist_key"])


# ---------- görev ----------

def test_assemble_task_reports_progress_and_failure_as_events(film):
    from app.worker.tasks import assemble_timeline
    events = lambda: [json.loads(e)["kind"] for e in ks.r().lrange(ks.EVENTS.format(film.pid), 0, -1)]  # noqa: E731
    assert assemble_timeline.apply(args=[film.pid]).get() == {"error": "Henüz tamamlanmış sahne yok"}
    assert events() == ["timeline_failed"]
    film("red")
    result = assemble_timeline.apply(args=[film.pid]).get()
    assert result["scenes"] == 1 and events() == ["timeline", "timeline_failed"]


def test_a_broken_source_video_fails_the_task_with_an_event(film):
    from app.worker.tasks import assemble_timeline
    _, _, key = film("red")
    storage.client().put_object(Bucket=settings.s3_bucket, Key=key, Body=b"bozuk")
    with pytest.raises(subprocess.CalledProcessError):
        assemble_timeline.apply(args=[film.pid], throw=True).get()
    event = json.loads(ks.r().lindex(ks.EVENTS.format(film.pid), 0))
    assert event["kind"] == "timeline_failed"
    assert event["error"].startswith("S001_SH01 klibi işlenemedi (FFmpeg") and len(event["error"]) < 300     # komutun tamamı değil
    assert film_state.view(film.pid, "final") == {**IDLE, "error": event["error"]}


# ---------- kurgu düzenlemesi: önbellek, sıra, biriken istekler ----------

IDLE = {"updating": False, "since": None, "error": None, "waiting": False}


def set_edit(sid, **edit):
    with session_scope() as s:
        s.execute(text("UPDATE scenes SET edit = CAST(:e AS jsonb) WHERE id = :i"), {"e": json.dumps(edit), "i": sid})


def film_key(pid):
    with session_scope() as s:
        return s.execute(text("SELECT timeline_key FROM projects WHERE id = :p"), {"p": pid}).scalar()


def test_an_edit_encodes_only_what_changed(film, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "work_dir", str(tmp_path / "work"))
    ids = [film(c, 400, 1.5)[0] for c in ("red", "green", "blue", "gray")]
    work = []
    for module, name in ((timeline, "normalize"), (join, "blend"), (join, "body")):
        real = getattr(module, name)
        monkeypatch.setattr(module, name, lambda *a, _n=name, _f=real: work.append(_n) or _f(*a))
    assemble(film.pid)
    assert work == ["normalize"] * 4
    work.clear()
    set_edit(ids[2], transition={"type": "fade", "duration": 0.5})             # yalnızca o kesme: geçiş ve iki gövde
    first = assemble(film.pid)
    assert sorted(work) == ["blend", "body", "body"]
    work.clear()
    set_edit(ids[2], transition={"type": "wipeleft", "duration": 0.5})         # tür değişti: gövdeler aynı
    second = assemble(film.pid)
    assert work == ["blend"] and second["key"] != first["key"]
    work.clear()
    set_edit(ids[0], speed=2)                                                  # bir çekim hızlandı: yalnızca o klip
    assemble(film.pid)
    assert work == ["normalize"]


def test_a_replaced_source_never_comes_from_the_cache(film, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "work_dir", str(tmp_path / "work"))
    _, _, key = film("red", 400, 1.5)
    assert dominant(frame(storage.download(assemble(film.pid)["key"], str(tmp_path / "a.mp4")), 0.5)) == "R"
    storage.put_file(make_av(tmp_path / "b.mp4", "blue", 400, 1.5), key)       # aynı anahtar, başka görüntü
    storage.delete(film_key(film.pid))
    assert dominant(frame(storage.download(assemble(film.pid)["key"], str(tmp_path / "c.mp4")), 0.5)) == "B"


def test_an_older_assembly_that_ends_late_does_not_replace_the_newer_film(film, monkeypatch):
    """İki düzenleme art arda gelince iki montaj aynı anda çalışır; önce başlayan sonra biterse yeni film kalmalı."""
    film("red", desc="eski")
    sid, _, _ = film("green", desc="eski")
    real, newer = timeline.crossfade_join, {}

    def slow(*a):                                    # ilk montaj sürerken kurgu değişir ve ikincisi baştan sona biter
        if not newer:
            newer["running"] = True
            with session_scope() as s:
                s.execute(text("UPDATE scenes SET description = 'yeni' WHERE id = :s"), {"s": sid})
            newer["film"] = assemble(film.pid)
        return real(*a)

    monkeypatch.setattr(timeline, "crossfade_join", slow)
    old = assemble(film.pid)
    assert old["superseded"] is True and old["key"] != newer["film"]["key"]
    assert film_key(film.pid) == newer["film"]["key"] and "superseded" not in newer["film"]
    assert "superseded" not in assemble(film.pid)                                        # sonraki montaj yine yazar


def test_waiting_requests_are_covered_by_the_run_that_reads_the_last_edit(film):
    pid = film.pid
    film_state.requested(pid, "final")
    assert film_state.begin(pid, "final", "t1")                                         # ilk istek çalışır
    film_state.requested(pid, "final")
    film_state.requested(pid, "final")                                                  # o sürerken iki istek daha
    second = film_state.begin(pid, "final", "t2")
    assert second and film_state.begin(pid, "final", "t3") is None                      # t2 ikisini de kapsar
    assert film_state.begin(pid, "final", "t2")                                         # worker çöktü, aynı görev yeniden geldi
    assert film_state.begin(pid, "final", "t4", force=True)                             # elle birleştirme her zaman çalışır
    assert film_state.begin(pid, "draft", "t5")                                         # kaba kurgu ayrı sayılır
    film_state.requested(pid, "final")
    assert film_state.begin(pid, "final", "t6")                                         # yeni istek yeni montaj


def test_the_panel_knows_whether_the_film_is_updating(film, api, monkeypatch):
    pid = film.pid
    view = lambda: api.get(f"/api/projects/{pid}/overview").json()["film_state"]["final"]        # noqa: E731
    assert view() == IDLE
    sid, _, _ = film("red")
    queued = []
    from app.worker import tasks
    monkeypatch.setattr(tasks.assemble_timeline, "delay", lambda *a: queued.append(a))
    assert api.patch(f"/api/scenes/{sid}/edit", json={"speed": 2}).json()["stages"] == ["ASSEMBLE"]
    assert view()["updating"] is True and queued == [(pid, "final", False)]
    tasks.assemble_timeline(*queued[0])
    assert view() == IDLE and film_key(pid)
    assert tasks.assemble_timeline(pid, "final", False) == {"covered": True}            # aynı isteğin ikinci görevi
    old = film_state.begin(pid, "final", "eski", force=True)
    new = film_state.begin(pid, "final", "yeni", force=True)
    film_state.finished(pid, "final", new)
    film_state.finished(pid, "final", old, "FFmpeg: eski montajın hatası")              # geç biten eski montaj sonucu değiştirmez
    assert view()["error"] is None
    film("green", status="needs_review")                                                # bitmemiş çekim: film bilerek güncellenmez
    assert api.patch(f"/api/scenes/{sid}/edit", json={"speed": 1}).json()["stages"] == [] and len(queued) == 1
    assert view() == {**IDLE, "waiting": True}
    tasks.follow_film(pid)
    assert len(queued) == 1 and view() == {**IDLE, "waiting": True}            # hâlâ bitmedi
    tasks.queue_film(pid)                                                               # elle: bitenlerle birleştir
    tasks.assemble_timeline(*queued[1])
    assert view() == IDLE and len(queued) == 2
    api.patch(f"/api/scenes/{sid}/edit", json={"speed": 2})
    with session_scope() as s:
        s.execute(text("UPDATE scenes SET status = 'done' WHERE project_id = :p"), {"p": pid})
    tasks.follow_film(pid)                                                              # son çekim bitti: değişiklik filme girer
    assert queued[2:] == [(pid, "final", False)] and view()["updating"] is True
    monkeypatch.setattr(film_state, "STALLED_S", -1)
    film_state.requested(pid, "final")
    assert view()["updating"] is False and "bitmedi" in view()["error"]


def test_an_edit_does_not_measure_the_colour_of_unchanged_cuts_again(film, monkeypatch, api):
    """Süreklilik denetimi her film birleşmesinden sonra çalışır: değişmeyen kesmeler önceki rapordan gelmeli (canlıda 26
    çekimlik filmde 200-400 sn sürüyor, film güncellemelerini bekletiyordu)."""
    from app.quality import consistency
    from app.worker import tasks
    ids = [film(c, 400, 1.0)[0] for c in ("red", "green", "blue")]
    measured = []
    real = consistency.mid_frame
    monkeypatch.setattr(consistency, "mid_frame", lambda path, *a: measured.append(path) or real(path, *a))
    first = consistency.check_project(film.pid)
    whole = len(measured)
    assert [(p["from"], p["to"]) for p in first["pairs"]] == [("S001_SH01", "S002_SH01"), ("S002_SH01", "S003_SH01")] and whole
    set_edit(ids[1], transition={"type": "fade", "duration": 0.3}, trim_in=0.1)
    measured.clear()
    second = consistency.check_project(film.pid)
    assert measured == [] and second["pairs"] == first["pairs"]
    with session_scope() as s:                                                           # eski rapor: özeti olmayan kesmeler
        s.execute(text("UPDATE projects SET continuity = jsonb_set(continuity, '{pairs}', (SELECT jsonb_agg(p - 'basis') "
                       "FROM jsonb_array_elements(continuity->'pairs') p)) WHERE id = :p"), {"p": film.pid})
    assert consistency.check_project(film.pid)["pairs"] == first["pairs"] and measured == []
    with session_scope() as s:                                                           # üçüncü çekimin montajı yenilendi
        s.execute(text("UPDATE scenes SET final_video_key = (SELECT final_video_key FROM scenes WHERE id = :a) WHERE id = :b"),
                  {"a": ids[0], "b": ids[2]})
    third = consistency.check_project(film.pid)
    assert third["pairs"][0] == first["pairs"][0] and third["pairs"][1] != first["pairs"][1] and 0 < len(measured) < whole
    queued = []
    monkeypatch.setattr(tasks.assemble_timeline, "delay", lambda *a: queued.append(a))
    api.post(f"/api/projects/{film.pid}/assemble?rematch=false")                         # yeniden deneme: renk eşleme turu yok
    api.post(f"/api/projects/{film.pid}/assemble?rematch=false&kind=draft")
    api.post(f"/api/projects/{film.pid}/assemble")
    assert queued == [(film.pid, "final", False), (film.pid, "draft", False), (film.pid,)]


def test_the_film_follows_a_renewed_shot_and_a_shot_taken_out(film, api, monkeypatch):
    """Başka aday seçmek, renk ya da ses değiştirmek çekimin montajını yeniler: film de kendiliğinden yenilenir."""
    from app.worker import tasks
    queued = []
    monkeypatch.setattr(tasks.assemble_timeline, "delay", lambda *a: queued.append(a))
    monkeypatch.setattr("app.post.pipeline.mux_scene", lambda scene_id: "final/x.mp4")
    (first, _, _), (second, _, _) = film("red"), film("green")
    tasks.mux_scene(film.pid, first)
    assert queued == []                                                                 # ilk film elle birleştirilir
    assemble(film.pid)
    tasks.mux_scene(film.pid, first)
    assert queued == [(film.pid, "final", False)]
    with session_scope() as s:
        s.execute(text("UPDATE scenes SET status = 'muxing' WHERE id = :i"), {"i": second})
    tasks.mux_scene(film.pid, first)
    assert len(queued) == 1 and film_state.view(film.pid, "final")["waiting"] is True               # öbürü sürüyor
    with session_scope() as s:
        s.execute(text("UPDATE scenes SET status = 'done' WHERE id = :i"), {"i": second})
    tasks.mux_scene(film.pid, second)
    assert queued[1:] == [(film.pid, "final", False)]
    r = api.post(f"/api/scenes/{second}/cut", json={"included": False}).json()
    assert (r["in_cut"], r["stages"]) == (False, ["ASSEMBLE"]) and len(queued) == 3


def test_the_clip_cache_drops_the_least_recently_used_files_only(tmp_path, monkeypatch):
    from app.post import clipcache
    cache = clipcache.ClipCache(str(tmp_path / "c"), limit=250)
    make = lambda dst: open(dst, "wb").write(b"x" * 100)                                         # noqa: E731
    paths = [cache.get([i], make) for i in range(4)]
    assert cache.prune() == 0 and all(os.path.exists(p) for p in paths)                 # az önce kullanılan silinmez
    for i, p in enumerate(paths):
        os.utime(p, (1000 + i, 1000 + i))
    cache.get([0], lambda dst: pytest.fail("var olan klip yeniden üretildi"))           # kullanım zamanı yenilenir
    assert cache.prune() >= 2 and [os.path.exists(p) for p in paths] == [True, False, False, True]


def test_a_failed_encode_leaves_nothing_in_the_cache(tmp_path):
    from app.post.clipcache import ClipCache
    cache = ClipCache(str(tmp_path / "c"))

    def broken(dst):
        open(dst, "wb").write(b"yarim")
        raise subprocess.CalledProcessError(1, "ffmpeg")

    with pytest.raises(subprocess.CalledProcessError):
        cache.get(["a"], broken)
    assert open(cache.get(["a"], lambda dst: open(dst, "wb").write(b"tam")), "rb").read() == b"tam"
