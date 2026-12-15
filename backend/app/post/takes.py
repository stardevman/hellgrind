"""Sahne kaydı: birden çok repliği taşıyan tek ses dosyası sessizliklerden bölünür, her parça kendi repliğinin final
kaydı olur (Ses sayfası, toplu yükleme).

Konuşma bölümleri FFmpeg `silencedetect` ile bulunur; eşik kaydın tepe seviyesine göredir (sessiz ya da yüksek kayıt
aynı biçimde bölünür). N repliğe bölmek için konuşma bölümleri arasındaki en uzun N-1 sessizlikten kesilir: oyuncunun
replik içindeki kısa duraklamaları repliği bölmez. Parçalar konuşmanın biraz öncesinden ve sonrasından kesilir (ünsüz
kırpılmasın), komşu parçayla çakışmaz. Her parçanın kayıttaki yeri kanalın params.take alanına yazılır; çekim süresi
hesabı aradaki gerçek sessizliği buradan alır (app/post/voice.py). Bölmenin sonucu ses denetimiyle (Duyu-small) ayrıca
doğrulanır: yanlış yerden bölünen replik panelde "Uyuşmuyor" olur.
"""
import os
import re
import subprocess

SILENCE_S = 0.25        # bundan kısa sessizlik konuşmayı bölmez
BELOW_PEAK_DB = 32.0    # sessizlik eşiği: tepe seviyesinin bu kadar altı
FLOOR_DB, CEIL_DB = -60.0, -25.0     # eşiğin sınırları (dBFS)
MIN_SPEECH_S = 0.08     # bundan kısa "konuşma" (tık, nefes) sayılmaz
MARGIN_S = 0.12         # parça konuşmanın bu kadar öncesinden başlar, sonrasında biter


class TakeError(Exception):
    """Kayıt istenen sayıda repliğe bölünemedi (mesaj Türkçe)."""


def _ffmpeg(*args: str) -> str:
    return subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *args], capture_output=True, text=True).stderr


def duration_of(path: str) -> float:
    from app.quality.anomaly import probe_duration
    return float(probe_duration(path))


def threshold_db(path: str) -> float:
    """Sessizlik eşiği (dBFS): kaydın tepe seviyesinin BELOW_PEAK_DB altı, FLOOR_DB ile CEIL_DB arasında."""
    m = re.search(r"max_volume:\s*(-?[\d.]+) dB", _ffmpeg("-i", path, "-af", "volumedetect", "-f", "null", "-"))
    peak = float(m.group(1)) if m else 0.0
    return round(min(max(peak - BELOW_PEAK_DB, FLOOR_DB), CEIL_DB), 1)


def silences(path: str) -> list[tuple[float, float]]:
    """Kayıttaki sessizlikler [(başlangıç, bitiş)], sn."""
    err = _ffmpeg("-i", path, "-af", f"silencedetect=noise={threshold_db(path)}dB:d={SILENCE_S}", "-f", "null", "-")
    starts = [float(x) for x in re.findall(r"silence_start:\s*(-?[\d.]+)", err)]
    ends = [float(x) for x in re.findall(r"silence_end:\s*(-?[\d.]+)", err)]
    return [(max(0.0, a), ends[i] if i < len(ends) else float("inf")) for i, a in enumerate(starts)]


def speech(quiet: list[tuple[float, float]], total: float) -> list[tuple[float, float]]:
    """Sessizliklerin tümleyeni: konuşma bölümleri [(başlangıç, bitiş)] (çok kısalar atılır)."""
    out, at = [], 0.0
    for a, b in sorted(quiet):
        if a > at:
            out.append((at, min(a, total)))
        at = max(at, min(b, total))
    if at < total:
        out.append((at, total))
    return [(round(a, 3), round(b, 3)) for a, b in out if b - a >= MIN_SPEECH_S]


def group(parts: list[tuple[float, float]], n: int) -> list[tuple[float, float]]:
    """Konuşma bölümlerini n parçaya toplar: aralarındaki en uzun n-1 sessizlikten kesilir."""
    if n < 1:
        raise TakeError("Bölünecek replik yok.")
    if len(parts) < n:
        raise TakeError(f"Kayıtta {n} replik ayırt edilemedi: {len(parts)} konuşma bölümü bulundu. "
                        "Replikler arasında kısa bir sessizlik olmalı.")
    gaps = sorted(range(len(parts) - 1), key=lambda i: parts[i + 1][0] - parts[i][1], reverse=True)[:n - 1]
    out, first = [], 0
    for cut in sorted(gaps) + [len(parts) - 1]:
        out.append((parts[first][0], parts[cut][1]))
        first = cut + 1
    return out


def cuts(groups: list[tuple[float, float]], total: float, margin: float = MARGIN_S) -> list[tuple[float, float]]:
    """Kesim noktaları: her parça konuşmanın margin öncesinden sonrasına kadar, komşusunun ortasını geçmeden."""
    out = []
    for i, (a, b) in enumerate(groups):
        lo = (groups[i - 1][1] + a) / 2 if i else 0.0
        hi = (b + groups[i + 1][0]) / 2 if i + 1 < len(groups) else total
        out.append((round(max(lo, a - margin), 3), round(min(hi, b + margin), 3)))
    return out


def chunks(path: str, out_dir: str, min_gap: float = 0.6) -> list[str]:
    """Kaydın konuşma parçaları (aralarında en az min_gap sn sessizlik olanlar ayrı), yazıya dökmek için ayrı dosyalar:
    konuşma tanıma uzun kayıtta kısa parçalardakinden belirgin kötü döker."""
    total = duration_of(path)
    parts = speech(silences(path), total)
    if not parts:
        return []
    merged = [list(parts[0])]
    for a, b in parts[1:]:
        if a - merged[-1][1] < min_gap:
            merged[-1][1] = b
        else:
            merged.append([a, b])
    out = []
    for i, (a, b) in enumerate(cuts([(a, b) for a, b in merged], total), start=1):
        dst = os.path.join(out_dir, f"chunk{i:02d}.wav")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", path,
                        "-ar", "16000", "-ac", "1", dst], check=True)
        out.append(dst)
    return out


def split(path: str, n: int, out_dir: str) -> list[dict]:
    """Kaydı n repliğe böler. Dönen: [{"path", "start", "end"}] (kayıttaki yeri, sn), kayıttaki sırayla."""
    total = duration_of(path)
    if total <= 0:
        raise TakeError("Kaydın süresi 0.")
    pieces = cuts(group(speech(silences(path), total), n), total)
    out = []
    for i, (a, b) in enumerate(pieces, start=1):
        dst = os.path.join(out_dir, f"part{i:02d}.wav")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", path,
                        "-ar", "48000", "-c:a", "pcm_s16le", "-map_metadata", "-1", "-fflags", "+bitexact",
                        "-flags:a", "+bitexact", dst], check=True)
        out.append({"path": dst, "start": a, "end": b})
    return out

