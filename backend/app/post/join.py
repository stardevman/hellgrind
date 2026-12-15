"""Geçişli kesme: ortak biçimdeki klipler tek filme birleştirilir (görüntüde FFmpeg xfade, seste çapraz geçiş).

Görüntü parça parça kurulur: geçişte yalnızca üst üste binen kareler (öncekinin sonu + sonrakinin başı) ve o kliplerin
kalan gövdesi yeniden kodlanır, geçişe girmeyen klip olduğu gibi eklenir (-c copy). Her komut en çok iki klip açar:
filmin uzunluğu ve geçiş sayısı belleği büyütmez; bir geçiş değişince yalnızca o kesme yeniden kodlanır (ClipCache).

Ses tek parçada kurulur: her klip filmdeki yerine örnek hassasiyetinde konur, geçişte doğrusal kısılıp açılır. (FFmpeg'in
art arda acrossfade'i kısa klipten sonra sesi yarıda kesiyor; parça parça AAC eklemek geçişin iki kenarında boşluk
bırakırdı.) Bütün konumlar kare sayısıyla hesaplanır: görüntü ile ses arasında kayma birikmez."""
import os
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from typing import NamedTuple

import numpy as np

from app.post.clipcache import ClipCache

SAMPLE_RATE, CHANNELS = 48000, 2
VIDEO = ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]   # normalize ile aynı kodlama
DIPS = {"fadeblack": "black", "fadewhite": "white"}
WORKERS = 2                         # bir montajın aynı anda çalıştırdığı ffmpeg (worker'da birkaç montaj olabilir)


class Placed(NamedTuple):
    """Klibin filmdeki yeri (saniye). overlap: öncekiyle bindirildiği süre (geçişin kareye yuvarlanmışı; 0 = düz kesme)."""
    start: float
    duration: float
    overlap: float


def ff(*args) -> None:
    """ffmpeg çalıştırır; hata çıktısı istisnada kalır (olaya ve panele kısa yazılır)."""
    subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *map(str, args)],
                   check=True, capture_output=True, text=True)


FILL_TOLERANCE = 0.04               # kare oranı farkı bunun altındaysa görüntü kareyi doldurur


def fit(path: str, width: int, height: int) -> str:
    """Klibi filmin karesine oturtan süzgeç: oran hiç bozulmaz. Farklı oran (4:3, dikey) siyah kenarla durur. Çok yakın oranda
    (H3 Max'in 1344x768'i, 832x480'i) kenarda ince siyah şerit kalmasın diye kare doldurulur, taşan birkaç satır kesilir."""
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                          "-of", "csv=p=0", path], capture_output=True, text=True).stdout.strip().split(",")
    try:
        ratio = int(out[0]) / int(out[1])
    except (ValueError, IndexError, ZeroDivisionError):
        ratio = 0.0
    # setsar=1: ölçek yuvarlanınca (1890x1080 -> 1280x731) FFmpeg kare oranını korumak için pikseli 5117:5120 yapar; o zaman
    # geçişler ve concat klipleri birleştiremiyordu (bütün film 1080p'ye büyütülünce, "Benim Evim Nerede" 2026-12-05).
    if abs(ratio / (width / height) - 1) <= FILL_TOLERANCE:
        return f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},setsar=1"
    return f"scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1"


def frame_count(path: str) -> int:
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=nb_frames",
                          "-of", "csv=p=0", path], capture_output=True, text=True, check=True).stdout
    return int(out.strip().strip(","))


def overlaps(frames: list[int], fx: list[tuple[str, float] | None], rate: Fraction) -> list[int]:
    """Her klibin girişindeki geçişin kare sayısı (0: düz kesme); bir klibin iki geçişi kendi karelerini aşmaz."""
    out = [0] * len(frames)
    for i in range(1, len(frames)):
        if fx[i]:
            out[i] = max(0, min(round(fx[i][1] * float(rate)), frames[i - 1] - out[i - 1], frames[i]))
    return out


def blend(a: str, b: str, frames_a: int, n: int, name: str, rate: Fraction, out: str) -> None:
    """Geçişin kendisi: a'nın son n karesiyle b'nin ilk n karesi, n kare. İki girişin zaman tabanı ve kare hızı aynı
    olmalı (fps süzgeci): xfade farklı zaman tabanını reddeder ve bütün montaj düşerdi.
    Siyahtan ve beyazdan geçiş xfade'in kendisi değildir: o, önceki görüntüyü sürenin beşte birinde karartıyor (neredeyse
    kesme); burada ilk yarıda a söner, ikinci yarıda b açılır."""
    same = f"setpts=PTS-STARTPTS,fps={rate}"
    if name in DIPS and n >= 4:
        half, start = n // 2, frames_a - n
        ff("-i", a, "-i", b, "-filter_complex",
           f"[0:v]trim=start_frame={start}:end_frame={start + half},{same},fade=t=out:s=0:n={half}:c={DIPS[name]}[a];"
           f"[1:v]trim=start_frame={half}:end_frame={n},{same},fade=t=in:s=0:n={n - half}:c={DIPS[name]}[b];"
           f"[a][b]concat=n=2:v=1:a=0,format=yuv420p[v]", "-map", "[v]", "-frames:v", n, *VIDEO, out)
        return
    ff("-i", a, "-i", b, "-filter_complex",
       f"[0:v]trim=start_frame={frames_a - n},{same}[a];[1:v]trim=end_frame={n},{same}[b];"
       f"[a][b]xfade=transition={name}:duration={float(n / rate):.6f}:offset=0[v]", "-map", "[v]", "-frames:v", n, *VIDEO, out)


def body(path: str, first: int, last: int, rate: Fraction, out: str) -> None:
    """Klibin geçişlere girmeyen kareleri: [first, last)."""
    ff("-i", path, "-vf", f"trim=start_frame={first}:end_frame={last},setpts=PTS-STARTPTS,fps={rate}",
       "-frames:v", last - first, *VIDEO, out)


def split(path: str, stem: str) -> tuple[str, str, int]:
    """Klibin görüntüsü (kopya), sesi (ham float32) ve kare sayısı."""
    video, audio = stem + ".mp4", stem + ".f32"
    ff("-i", path, "-map", "0:v:0", "-c", "copy", video,
       "-map", "0:a:0", "-ac", CHANNELS, "-ar", SAMPLE_RATE, "-f", "f32le", audio)
    return video, audio, frame_count(video)


def mix(tracks: list[str], starts: list[int], lengths: list[int], fades: list[int], total: int, out: str) -> None:
    """Klip sesleri filmdeki yerlerine (hepsi örnek sayısı); geçişte önceki doğrusal kısılır, sonraki açılır. Film diske
    eşlenen ham dosyadır: uzun filmin sesi belleği doldurmaz."""
    film = np.memmap(out, np.float32, "w+", shape=(max(1, total), CHANNELS))
    for i, path in enumerate(tracks):
        x = np.zeros((lengths[i], CHANNELS), np.float32)
        data = np.fromfile(path, np.float32).reshape(-1, CHANNELS)[:lengths[i]]
        x[:len(data)] = data
        os.remove(path)
        head, tail = fades[i], fades[i + 1] if i + 1 < len(fades) else 0
        if head:
            x[:head] *= np.linspace(0, 1, head, endpoint=False, dtype=np.float32)[:, None]
        if tail:
            x[-tail:] *= np.linspace(1, 0, tail, endpoint=False, dtype=np.float32)[:, None]
        part = film[starts[i]:starts[i] + lengths[i]]
        part += x[:len(part)]
    film.flush()


def crossfade_join(paths: list[str], fx: list[tuple[str, float] | None], out: str, fps: str | int = 24,
                   cache: ClipCache | None = None) -> list[Placed]:
    """Klipleri (normalize çıktıları) tek filme birleştirir. fx[i]: i. klibin girişindeki (xfade adı, saniye); None: düz
    kesme. Geçiş, klibi öncekinin son karelerinin üstüne bindirir: film o kadar kısalır. cache verilirse klipler oradan
    gelmiştir (adları içeriklerinin özetidir) ve geçişlerle gövdeler de orada saklanır."""
    rate = Fraction(str(fps))
    with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(out)), prefix="join_") as work, \
            ThreadPoolExecutor(WORKERS) as pool:
        clips = list(pool.map(lambda i: split(paths[i], os.path.join(work, f"c{i:04d}")), range(len(paths))))
        frames = [n for _, _, n in clips]
        over = overlaps(frames, fx, rate)
        store = cache or ClipCache(work)
        name = [os.path.basename(p) if cache else str(i) for i, p in enumerate(paths)]

        def pieces(i: int) -> list[tuple[str, int]]:
            """i. klibin filme giren görüntüsü: girişindeki geçiş ve kalan gövdesi, (dosya, kare sayısı) olarak."""
            video, n, after = clips[i][0], over[i], over[i + 1] if i + 1 < len(over) else 0
            parts, rest = [], frames[i] - n - after
            if n:
                parts.append((store.get(["blend", fx[i][0], name[i - 1], name[i], n, str(rate)],
                                        lambda dst: blend(clips[i - 1][0], video, frames[i - 1], n, fx[i][0], rate, dst)), n))
            if rest and (n or after):
                parts.append((store.get(["body", name[i], n, after, str(rate)],
                                        lambda dst: body(video, n, frames[i] - after, rate, dst)), rest))
            elif rest:
                parts.append((video, rest))
            return parts

        film = [p for parts in pool.map(pieces, range(len(paths))) for p in parts]
        starts = [0]
        for i in range(1, len(frames)):
            starts.append(starts[-1] + frames[i - 1] - over[i])
        samples = [[round(f * SAMPLE_RATE / rate) for f in row] for row in (starts, frames, over)]
        sound = os.path.join(work, "mix.f32")
        mix([a for _, a, _ in clips], *samples, round((starts[-1] + frames[-1]) * SAMPLE_RATE / rate), sound)
        listing = os.path.join(work, "cut.txt")
        with open(listing, "w") as f:           # süre elle yazılır: mp4 başlığı milisaniyeye yuvarlar, parçalar kayardı
            f.writelines("file '%s'\nduration %.6f\n" % (p.replace("'", "'\\''"), float(n / rate)) for p, n in film)
        ff("-f", "concat", "-safe", 0, "-i", listing, "-f", "f32le", "-ar", SAMPLE_RATE, "-ac", CHANNELS, "-i", sound,
           "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out)
    return [Placed(*(round(float(f / rate), 6) for f in row)) for row in zip(starts, frames, over)]
