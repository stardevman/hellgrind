"""Filmin kesmesi: geçişler her kesmede çalışmalı (yalnızca ilkinde değil), art arda gelebilmeli, ses ve görüntü eşit kalmalı.

Canlıda yaşanan hata: düz kesmeden sonra gelen geçişte FFmpeg zaman tabanı farkı yüzünden montaj düşüyordu ve film eski
hâliyle kalıyordu; art arda iki geçişte de son klibin sesi kayboluyordu."""
import numpy as np
import pytest

from app.post.edit import TRANSITIONS
from app.post.join import crossfade_join
from app.post.timeline import normalize
from app.quality.anomaly import probe_duration
from tests.media_utils import band_db, frame, make_av, pcm, probe

SIZE, FPS, RATE = (160, 90), 24, 16000
COLORS = {"red": (255, 0, 0), "green": (0, 128, 0), "blue": (0, 0, 255), "yellow": (255, 255, 0), "gray": (128, 128, 128),
          "purple": (128, 0, 128)}
TONES = {"red": 400, "green": 700, "blue": 1200, "yellow": 1900, "gray": 2800, "purple": 3900}


def clips(tmp_path, *parts: tuple[str, float]) -> tuple[list[str], list[float]]:
    """(renk, süre) kliplerinin ortak biçime çevrilmiş hâli; her rengin kendi tonu var."""
    paths = [normalize(make_av(tmp_path / f"{i}_{c}.mp4", color=c, freq=TONES[c], seconds=s, fps=FPS),
                       str(tmp_path / f"n{i}.mp4"), SIZE, FPS) for i, (c, s) in enumerate(parts)]
    return paths, [probe_duration(p) for p in paths]


def near(pixel, color: str, tol: int = 40) -> bool:
    return bool(np.all(np.abs(pixel.astype(int) - np.array(COLORS[color])) <= tol))


def lengths(path) -> tuple[float, float]:
    info = probe(path)
    return float(info["video"][0]["duration"]), float(info["audio"][0]["duration"])


def test_a_transition_after_a_straight_cut(tmp_path):
    paths, durations = clips(tmp_path, ("red", 2.0), ("green", 1.5), ("blue", 2.0), ("yellow", 1.5))
    out = str(tmp_path / "o.mp4")
    joined = crossfade_join(paths, [None, None, ("fadewhite", 0.5), None], out)
    assert [p.start for p in joined] == pytest.approx([0.0, 2.0, 3.0, 5.0], abs=0.03)
    assert [p.overlap for p in joined] == [0.0, 0.0, 0.5, 0.0]
    video, audio = lengths(out)
    assert video == pytest.approx(6.5, abs=0.05) and audio == pytest.approx(video, abs=0.05)
    at = lambda t: frame(out, t)[45, 80]                                                             # noqa: E731
    assert near(at(1.0), "red") and near(at(2.5), "green") and near(at(4.2), "blue") and near(at(6.0), "yellow")
    assert at(3.25).min() > 110 and not near(at(3.25), "blue") and not near(at(3.25), "green")       # ortası beyaza döner


@pytest.mark.parametrize("name", sorted(TRANSITIONS))
def test_every_transition_type_works_after_a_straight_cut(tmp_path, name):
    paths, durations = clips(tmp_path, ("red", 1.0), ("blue", 1.5), ("yellow", 1.5))
    out = str(tmp_path / "o.mp4")
    crossfade_join(paths, [None, None, (TRANSITIONS[name], 0.6)], out)
    video, audio = lengths(out)
    assert video == pytest.approx(3.4, abs=0.05) and audio == pytest.approx(video, abs=0.05)
    assert near(frame(out, 1.7)[45, 80], "blue") and near(frame(out, 3.2)[45, 80], "yellow")         # iki yanında kendi klipleri
    middle = frame(out, 2.35).reshape(-1, 3)             # geçişin %75'i: yakınlaşma ilk yarıda yalnızca önceki kareyi büyütür
    assert not all(near(p, "blue", 12) for p in middle[::97]) and not all(near(p, "yellow", 12) for p in middle[::97])


@pytest.mark.parametrize("name, level", [("fadeblack", 0), ("fadewhite", 255)])
def test_a_dip_darkens_slowly_and_opens_slowly(tmp_path, name, level):
    """xfade önceki görüntüyü sürenin beşte birinde karartıyordu: "yavaşça kararır" denen son sahne bir anda siyah oldu."""
    paths, _ = clips(tmp_path, ("red", 3.0), ("blue", 3.0))
    out = str(tmp_path / "o.mp4")
    crossfade_join(paths, [None, (name, 2.0)], out)
    assert lengths(out)[0] == pytest.approx(4.0, abs=0.05)
    at = lambda t: frame(out, t)[45, 80].astype(int)                                                 # noqa: E731
    half = lambda color: (np.array(COLORS[color]) + level) / 2                                       # noqa: E731
    assert np.all(np.abs(at(1.5) - half("red")) < 45) and np.all(np.abs(at(2.5) - half("blue")) < 45)      # yarı yol
    assert np.all(np.abs(at(2.0) - level) < 30)                                                      # ortada tam siyah / beyaz
    assert near(at(0.9), "red") and near(at(3.1), "blue")


def test_transitions_in_a_row_keep_every_clip_and_its_sound(tmp_path):
    """Kısa orta klibin iki yanında geçiş: son klibin görüntüsü de sesi de sonuna kadar sürer."""
    paths, durations = clips(tmp_path, ("red", 2.0), ("green", 0.6), ("blue", 2.0))
    out = str(tmp_path / "o.mp4")
    joined = crossfade_join(paths, [None, ("fade", 0.25), ("wipeleft", 0.25)], out)
    assert [p.start for p in joined] == pytest.approx([0.0, 1.75, 2.1], abs=0.03)
    video, audio = lengths(out)
    assert video == pytest.approx(4.1, abs=0.05) and audio == pytest.approx(video, abs=0.05)
    x = pcm(out, RATE)
    assert band_db(x, RATE, 3.5, 4.0, 1150, 1250) > band_db(x, RATE, 0.5, 1.5, 1150, 1250) + 30      # mavinin tonu sonunda da var
    assert band_db(x, RATE, 0.5, 1.5, 370, 430) > band_db(x, RATE, 3.5, 4.0, 370, 430) + 30


def test_a_transition_on_every_cut_does_not_drift(tmp_path):
    """Altı klip, beş geçiş: her klibin görüntüsü ve tonu hesaplanan yerinde başlar (kayma birikmez)."""
    order = list(COLORS)
    paths, durations = clips(tmp_path, *[(c, 1.5 if i % 2 else 1.25) for i, c in enumerate(order)])
    out = str(tmp_path / "o.mp4")
    joined = crossfade_join(paths, [None] + [("fade", 0.25)] * 5, out)
    starts = [p.start for p in joined]
    video, audio = lengths(out)
    assert video == pytest.approx(sum(durations) - 1.25, abs=0.05) and audio == pytest.approx(video, abs=0.05)
    x = pcm(out, RATE)
    for i, c in enumerate(order):
        middle = starts[i] + durations[i] / 2
        assert near(frame(out, middle)[45, 80], c), c
        f = TONES[c]
        loud = band_db(x, RATE, middle - 0.2, middle + 0.2, f - 40, f + 40)
        assert all(loud > band_db(x, RATE, starts[j] + durations[j] / 2 - 0.2, starts[j] + durations[j] / 2 + 0.2, f - 40, f + 40) + 25
                   for j in range(6) if abs(j - i) > 1), c
    # Geçişten sonra gelen klibin sesi tam yerinde yükselir: son geçişin ortasında iki ton birlikte duyulur
    mid = starts[5] + 0.125
    assert abs(band_db(x, RATE, mid - 0.03, mid + 0.03, 2700, 2900) - band_db(x, RATE, mid - 0.03, mid + 0.03, 3800, 4000)) < 8


@pytest.mark.parametrize("fps", ["24000/1001", "25", "30000/1001"])
def test_delivery_frame_rates_stay_frame_accurate(tmp_path, fps):
    """Teslim şartnamesinin kare hızları: kare sayısı tam, ses görüntüyle eşit, her klip yerinde."""
    paths = [normalize(make_av(tmp_path / f"{c}.mp4", color=c, freq=TONES[c], seconds=s, fps=24), str(tmp_path / f"n{c}.mp4"), SIZE, fps)
             for c, s in (("red", 1.5), ("green", 1.0), ("blue", 2.0))]
    out = str(tmp_path / "o.mp4")
    joined = crossfade_join(paths, [None, ("fade", 0.4), ("dissolve", 0.3)], out, fps)
    video, audio = lengths(out)
    assert probe(out)["video"][0]["avg_frame_rate"] == (fps if "/" in fps else f"{fps}/1")
    assert video == pytest.approx(joined[-1].start + joined[-1].duration, abs=0.002) and audio == pytest.approx(video, abs=0.05)
    assert near(frame(out, 0.5)[45, 80], "red") and near(frame(out, joined[2].start + 1)[45, 80], "blue")


def test_the_film_is_decodable_from_start_to_end(tmp_path):
    """Parçalar yeniden kodlanmadan eklenir: bütün film hatasız çözülmeli, kare sayısı tam olmalı."""
    import subprocess
    paths, durations = clips(tmp_path, ("red", 1.0), ("green", 1.5), ("blue", 1.5), ("yellow", 1.0))
    out = str(tmp_path / "o.mp4")
    crossfade_join(paths, [None, ("dissolve", 0.5), None, ("slideleft", 0.3)], out)
    done = subprocess.run(["ffmpeg", "-v", "error", "-i", out, "-f", "null", "-"], capture_output=True, text=True)
    assert done.returncode == 0 and done.stderr.strip() == ""
    frames = int(subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_frames", "-show_entries",
                                 "stream=nb_read_frames", "-of", "csv=p=0", out], capture_output=True, text=True).stdout)
    assert frames == 24 + 36 + 36 + 24 - 12 - 7                                                     # 0,3 sn = 7 kare
    assert probe(out)["video"][0]["avg_frame_rate"] == "24/1"


def test_a_slightly_wide_upscaled_clip_joins_with_the_others(tmp_path):
    """Büyütülmüş 1890x1080 klip 1280x720 filme (ve tersi) sığdırılınca piksel oranı 1 kalır, geçişle birleşir."""
    for size, film in (("1890x1080", (1280, 720)), ("1344x768", (1920, 1080))):
        odd = make_av(tmp_path / f"odd{size}.mp4", color="blue", freq=TONES["blue"], seconds=1.5, size=size, fps=FPS)
        plain = make_av(tmp_path / f"plain{size}.mp4", color="red", freq=TONES["red"], seconds=1.5, fps=FPS)
        paths = [normalize(x, str(tmp_path / f"n{size}{i}.mp4"), film, FPS) for i, x in enumerate((plain, odd))]
        assert {probe(x)["video"][0]["sample_aspect_ratio"] for x in paths} <= {"1:1", "N/A"}
        out = str(tmp_path / f"o{size}.mp4")
        crossfade_join(paths, [None, ("fade", 0.5)], out)
        assert lengths(out)[0] == pytest.approx(2.5, abs=0.06)
