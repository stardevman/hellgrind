"""Kayıtları repliklere eşleme, sahne kaydını bölme ve sesten çekim süresi (ses-önce akışı).

Kabul:
  - Çekim süresinin üst sınırı motorun tek istekte ürettiği en uzun videodur (H3 Max 15, Seedance 2.5 30 sn); eski ya
    da bilinmeyen motorda 10 sn.
  - Sahne kaydı sessizliklerden replik sayısı kadar parçaya bölünür (en uzun sessizliklerden); replik içindeki kısa
    duraklama bölmez. Parçalar kayıttaki yerini taşır; kilitte aradaki gerçek sessizlik korunur, çekimden çekime geçen
    sessizlik iki çekimin paylarına yarı yarıya bölünür.
  - Adı çekim kodunu taşımayan kayıt içerikten (döküm) ya da adındaki karakter ve sıradan eşlenir; eşleme yalnızca
    öneridir, hiçbir şeyi değiştirmez. Bir replik en çok bir dosyaya önerilir.
"""
import subprocess
from types import SimpleNamespace

import pytest

from app.post import takes, voice, voice_match
from tests.test_voice_first import _lines, voiced  # noqa: F401 (fikstür)

# ---------- süre sınırı ----------


def test_the_voice_length_limit_follows_the_video_engine():
    assert voice.max_shot_s("h3max") == 15.0 and voice.max_shot_s("seedance25") == 30.0
    assert voice.max_shot_s("h3") == voice.MAX_SHOT_S == 10.0 and voice.max_shot_s(None) == 10.0
    assert voice.clamp_shot(14, 15.0) == 14 and voice.clamp_shot(14) == 10.0 and voice.clamp_shot(40, 30.0) == 30.0


# ---------- gerçek duraklar ----------

def _t(start=None, end=None, key="take.wav", d=1.0):
    params = {"take": {"key": key, "start": start, "end": end}} if start is not None else {}
    return SimpleNamespace(params=params, source="upload", duration_s=d)


def test_retiming_keeps_the_pauses_of_a_take_and_defaults_elsewhere():
    assert voice.retime([1.0, 2.0], [None]) == voice.retime([1.0, 2.0])
    offsets, total = voice.retime([1.0, 2.0], [0.9], pad_in=0.2, pad_out=0.3)
    assert offsets == [0.2, 2.1] and total == 4.4
    assert voice.slots(offsets, total, [0.9], 0.3) == [1.0, 2.0]


def test_a_take_inside_one_shot_and_across_a_cut():
    a, b = _t(0.1, 1.1), _t(2.0, 3.0)                           # aynı kayıt, arada 0,9 sn
    timing = voice.shot_timing([a, b])
    assert timing == {"gaps": [0.9], "pad_in": voice.PAD_IN_S, "pad_out": voice.PAD_OUT_S}
    assert voice.shot_timing([a, _t(2.0, 3.0, key="other.wav")])["gaps"] == [None]
    first, second = voice.shot_timing([a], after=b), voice.shot_timing([b], before=a)
    assert first["pad_out"] + second["pad_in"] == pytest.approx(0.9)  # çekimden çekime geçen sessizlik bölünür
    assert voice.shot_timing([_t()], after=_t())["pad_out"] == voice.PAD_OUT_S   # kayıt dışı: varsayılan paylar
    per = [("A", [a]), ("B", []), ("C", [b])]
    assert voice.neighbours(per) == [(None, None), (a, b), (None, None)]


# ---------- bölme ----------

def test_speech_parts_are_grouped_at_the_longest_silences():
    parts = takes.speech([(1.2, 2.0), (3.2, 3.5)], 4.3)
    assert parts == [(0.0, 1.2), (2.0, 3.2), (3.5, 4.3)]
    assert takes.group(parts, 2) == [(0.0, 1.2), (2.0, 4.3)]             # 0,3 sn'lik duraklama repliği bölmez
    assert takes.group(parts, 3) == parts
    with pytest.raises(takes.TakeError, match="ayırt edilemedi"):
        takes.group(parts, 4)
    assert takes.cuts([(0.2, 1.2), (2.0, 4.0)], 4.3) == [(0.08, 1.32), (1.88, 4.12)]
    assert takes.cuts([(0.2, 1.2), (1.3, 2.0)], 2.1) == [(0.08, 1.25), (1.25, 2.1)]   # komşunun ortasını geçmez


def _take(path, spans, total, freq=330):
    on = "+".join(f"between(t,{a},{b})" for a, b in spans)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i",
                    f"aevalsrc=exprs='0.5*sin(2*PI*{freq}*t)*({on})':d={total}:s=48000", str(path)], check=True)
    return path


def test_a_take_is_split_into_lines_with_their_place_in_the_take(tmp_path):
    path = _take(tmp_path / "take.wav", [(0.4, 1.2), (2.0, 3.2), (3.5, 4.0)], 4.3)
    pieces = takes.split(str(path), 2, str(tmp_path))
    assert [p["start"] for p in pieces] == pytest.approx([0.28, 1.88], abs=0.05)
    assert [p["end"] for p in pieces] == pytest.approx([1.32, 4.12], abs=0.05)
    for p in pieces:
        assert takes.duration_of(p["path"]) == pytest.approx(p["end"] - p["start"], abs=0.03)
    assert takes.split(str(path), 2, str(tmp_path))[1]["path"] == pieces[1]["path"]
    with pytest.raises(takes.TakeError):
        takes.split(str(path), 5, str(tmp_path))


@pytest.mark.parametrize("name,expected", [("S001.wav", "S001"), ("s002_sh03.MP3", "S002_SH03"),
                                           ("S001_SH01_2.wav", None), ("sahne1.wav", None)])
def test_take_files_are_recognised_by_name(name, expected):
    assert voice.parse_take_file(name) == expected


# ---------- eşleme ----------

LINES = [("S001_SH01", "Kerem", "Burada kimse yok mu?", "A"), ("S001_SH02", "Ayşe", "Sesini alçalt. Makineler hâlâ dinliyor.", "A"),
         ("S002_SH01", "Kerem", "Atla! Şimdi!", "B"), ("S002_SH02", "Ayşe", "Bırakmayacağım seni!", "B"),
         ("S002_SH03", "Ayşe", "Evet.", "B"), ("S002_SH04", "Kerem", "Evet.", "B")]


def _book():
    return [voice_match.Line(f"t{i}", f"s{i}", code, 1, who, text, False, seq, i)
            for i, (code, who, text, seq) in enumerate(LINES)]


def test_file_names_carry_a_character_and_a_number():
    book = _book()
    assert voice_match.hint("AYŞE_02.wav", book) == {"character": "Ayşe", "number": 2}
    assert voice_match.hint("ayse-take3-02.m4a", book) == {"character": "Ayşe", "number": 2}
    assert voice_match.hint("notlar.wav", book) == {"character": None, "number": None}
    named = voice_match.by_name("ayse_02.wav", book)
    assert [x.track_id for x in named["lines"]] == ["t3"] and not named["sure"]
    assert [x.track_id for x in voice_match.by_name("S001.wav", book)["lines"]] == ["t0", "t1"]


def test_recordings_are_matched_by_what_is_said():
    book = _book()
    said = {"a.wav": "atla şimdi", "b.wav": "burada kimse yok mu sesini alçalt makineler hala dinliyor",
            "c.wav": "hiç ilgisi olmayan bir cümle burada", "d.wav": "evet", "e.wav": ""}
    files = [{"key": k, "filename": k} for k in said]
    out = {r["filename"]: r for r in voice_match.match(files, book, lambda f: said[f["filename"]])}
    assert out["a.wav"]["kind"] == "line" and out["a.wav"]["sure"] and out["a.wav"]["lines"][0]["track_id"] == "t2"
    assert out["b.wav"]["kind"] == "take" and [x["track_id"] for x in out["b.wav"]["lines"]] == ["t0", "t1"]
    assert out["b.wav"]["sure"]
    assert out["c.wav"]["kind"] == "none" and out["e.wav"]["reason"] == "konuşma duyulmadı"
    assert out["d.wav"]["kind"] == "line" and not out["d.wav"]["sure"]          # iki "Evet." var: elle seçilir


def test_a_named_character_narrows_the_match_and_a_line_goes_to_one_file():
    book = _book()
    files = [{"key": "1", "filename": "kerem_evet.wav"}, {"key": "2", "filename": "evet_tekrar.wav"}]
    out = voice_match.match(files, book, lambda f: "evet")
    assert out[0]["lines"][0]["track_id"] == "t5" and out[0]["sure"]           # Kerem'in tek "Evet."i
    assert out[1]["lines"][0]["track_id"] == "t4"                               # kalan "Evet." öteki dosyaya
    out = voice_match.match([{"key": "x", "filename": "S002_SH01_1.wav"}], book, lambda f: pytest.fail("adı yeter"))
    assert out[0]["sure"] and out[0]["via"] == "name"


def test_the_name_stays_a_fallback_when_the_recording_is_not_understood():
    book = _book()
    out = voice_match.match([{"key": "k", "filename": "ayse_02.wav"}], book, lambda f: "mcgineler york")
    assert out[0]["lines"][0]["track_id"] == "t3" and not out[0]["sure"] and out[0]["via"] == "name"
    out = voice_match.match([{"key": "k", "filename": "ayse_01.wav"}], book, lambda f: "bırakmayacağım seni")
    assert out[0]["lines"][0]["track_id"] == "t3" and out[0]["via"] == "voice"     # içerik addan önce gelir
    said = "burada kimse yok mu sesilik makineler hala dinleyiyor"                  # ek ve döküm hatalarıyla
    out = voice_match.match([{"key": "k", "filename": "tam.wav"}], book, lambda f: said)
    assert out[0]["kind"] == "take" and out[0]["sure"]


# ---------- API ----------

def _upload(api, pid, path, name):
    r = api.post(f"/api/projects/{pid}/voice/upload?filename={name}", content=path.read_bytes())
    assert r.status_code == 201, r.text
    return r.json()


def test_a_scene_take_is_matched_split_and_keeps_its_pauses_through_the_lock(api, voiced, tmp_path):
    st, lines = _lines(api, voiced)
    first = [(sh, ln) for _, sh, ln in lines if sh["scene_code"].startswith("S001_")]
    assert len(first) == 2
    from app.db import session_scope
    from app.models import Scene
    with session_scope() as s:                                     # sınır çekimin motorundan
        assert st["sequences"][0]["shots"][0]["max_s"] == voice.shot_limit(s, s.get(Scene, first[0][0]["scene_id"]))
    up = _upload(api, voiced, _take(tmp_path / "s1.wav", [(0.4, 2.4), (3.2, 4.4), (4.7, 5.2)], 5.5), "S001.wav")
    assert up["take"] == "S001"
    m = api.post(f"/api/projects/{voiced}/voice/match", json={"files": [{"key": up["key"], "filename": "S001.wav"}]})
    assert m.status_code == 200, m.text
    proposal = m.json()["files"][0]
    assert proposal["kind"] == "take" and proposal["sure"]
    assert [x["track_id"] for x in proposal["lines"]] == [ln["track_id"] for _, ln in first]

    bad = api.post(f"/api/projects/{voiced}/voice/take", json={"key": "uploads/voice/x/y.wav", "filename": "S001.wav",
                                                              "track_ids": [first[0][1]["track_id"]]})
    assert bad.status_code == 422
    r = api.post(f"/api/projects/{voiced}/voice/take", json={"key": up["key"], "filename": "S001.wav",
                                                            "track_ids": [x["track_id"] for x in proposal["lines"]]})
    assert r.status_code == 200, r.text
    assert [x["scene_code"] for x in r.json()["lines"]] == ["S001_SH01", "S001_SH02"]
    _, after = _lines(api, voiced)
    finals = [ln for _, sh, ln in after if sh["scene_code"].startswith("S001_")]
    assert all(ln["final"] and ln["take"] for ln in finals)
    assert [ln["duration_s"] for ln in finals] == pytest.approx([2.24, 2.24], abs=0.05)
    assert finals[0]["text"] == first[0][1]["text"]

    api.post(f"/api/projects/{voiced}/voice/temp")                   # öteki sekansın replikleri
    seq = after[0][0]
    assert api.post(f"/api/sequences/{seq['id']}/voice-lock", json={"locked": True}).status_code == 200
    st, locked = _lines(api, voiced)
    shots = st["sequences"][0]["shots"]
    gap = 3.08 - 2.52                                              # kayıttaki sessizlik, iki çekime bölünür
    one, two = shots[0], shots[1]
    assert one["duration_s"] == pytest.approx(voice.PAD_IN_S + 2.24 + gap / 2, abs=0.06)
    assert two["duration_s"] == pytest.approx(gap / 2 + 2.24 + voice.PAD_OUT_S, abs=0.06)
    assert two["lines"][0]["start_offset_s"] == pytest.approx(gap / 2, abs=0.03)
    assert not one["drift"] and not two["drift"]

    r = api.post(f"/api/projects/{voiced}/voice/take", json={"key": up["key"], "filename": "S001.wav",
                                                            "track_ids": [ln["track_id"] for ln in finals]})
    assert r.status_code == 409 and "kilitli" in r.json()["detail"]
