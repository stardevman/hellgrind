"""Üst iz bindirmesi (post/overlays.composite): filmin ortasında renk etiketi değişse de bindirme biter.

Ponpon (2026-12-05): birleştirilmiş film 121. saniyede "unknown"dan "tv/bt709" renk etiketine geçiyordu; ffmpeg 7 filtre
grafiğini yeniden kurmaya çalıştı, saydam başlık görseli o sırada bitmiş olduğu için kurulum tamamlanmadı ve süreç
dakikalarca kapanmadı (film hiç oluşmadı)."""
import subprocess

from PIL import Image

from app import storage
from app.post import overlays
from tests.media_utils import probe


def _clip(path, color, tagged: bool, seconds=1.5):
    tags = ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"] if tagged else []
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"color=c={color}:s=320x180:r=24:d={seconds}",
                    "-f", "lavfi", "-i", f"sine=f=440:d={seconds}", "-c:v", "libx264", "-pix_fmt", "yuv420p", *tags,
                    "-c:a", "aac", "-shortest", str(path)], check=True)
    return path


def test_a_colour_tag_change_mid_film_does_not_hang_the_overlay(s3, tmp_path, monkeypatch):
    a, b = _clip(tmp_path / "a.mp4", "gray", False), _clip(tmp_path / "b.mp4", "navy", True)
    (tmp_path / "list.txt").write_text(f"file '{a}'\nfile '{b}'\n")
    film = tmp_path / "film.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(tmp_path / "list.txt"),
                    "-c", "copy", str(film)], check=True)
    png = tmp_path / "ad.png"
    im = Image.new("RGBA", (120, 60), (255, 255, 255, 0))
    im.paste((255, 255, 255, 255), (40, 20, 80, 40))
    im.save(png)
    key = "tests/overlay/ad.png"
    storage.put_file(str(png), key, "image/png")
    real = subprocess.run
    monkeypatch.setattr(overlays.subprocess, "run", lambda *a, **k: real(*a, **{**k, "timeout": 60}))   # takılırsa düşsün
    placed = [{"id": "ad", "file_key": key, "params": {"media": "image"}, "lane": 2, "at": 0.2, "length": 0.8}]
    out = overlays.composite(str(film), placed, str(tmp_path), 24)
    assert abs(float(probe(out)["format"]["duration"]) - float(probe(str(film))["format"]["duration"])) < 0.1
