"""Üst görüntü izleri (V2, V3 …): V1'deki çekimlerin üstüne bindirilen görsel, video ya da metin klipleri.

Zamanlar ses kanalları gibi sekansın başına göredir (sekansın çekimleri kayarsa klip de onlarla kayar). Film
birleştirilirken klip, kendi özellikleriyle (opaklık, ölçek, konum, döndürme, solma; metinde yazı biçimi) filmin üstüne
bindirilir; numarası büyük iz üsttedir. Klibin kendi sesi kullanılmaz (ses, ses izlerine konur). Kapatılan klip ve
gizlenen izdeki klipler filme girmez. Görüntü üretilmez, para harcanmaz."""
import os
import subprocess
import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, Text, func, select
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app import storage
from app.models import PK, Base
from app.post.edit import is_text, media_chain, overlay_args, props_spec, text_filter

MIN_OVERLAY_S = 0.1


class TimelineOverlay(Base):
    __tablename__ = "timeline_overlays"
    id: Mapped[uuid.UUID] = PK()
    project_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("projects.id"))
    sequence_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("sequences.id"))
    lane: Mapped[int] = mapped_column(Integer)
    file_key: Mapped[str | None] = mapped_column(Text)                    # metin klibinde boş
    thumb_key: Mapped[str | None] = mapped_column(Text)
    start_s: Mapped[float] = mapped_column(Float, default=0.0)
    duration_s: Mapped[float] = mapped_column(Float)
    params: Mapped[dict] = mapped_column(JSONB, default=dict)
    content_hash: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


def overlay_spec(o: TimelineOverlay, sequence_code: str | None) -> list:
    """Klibin filmi belirleyen her şeyi (filmin anahtar özetine girer). Varsayılan özellikler özete girmez."""
    spec = ["overlay", sequence_code, o.lane, o.content_hash, round(o.start_s, 3), round(o.duration_s, 3)]
    props = props_spec(o.params)
    return spec + [props] if props else spec


def active_overlays(s, project_id: str, sequences: dict, off: set[str] = frozenset()) -> list[dict]:
    """Filme girecek klipler: etkin, izi gizlenmemiş, sekansı projede."""
    rows = s.scalars(select(TimelineOverlay).where(TimelineOverlay.project_id == project_id, TimelineOverlay.is_active)
                     .order_by(TimelineOverlay.lane, TimelineOverlay.start_s, TimelineOverlay.created_at)).all()
    out = []
    for o in rows:
        if o.sequence_id is not None and o.sequence_id not in sequences:
            continue
        if (o.params or {}).get("enabled") is False or f"V{o.lane}" in off:
            continue
        code = sequences[o.sequence_id].code if o.sequence_id else None
        out.append({"id": str(o.id), "sequence": code, "lane": o.lane, "file_key": o.file_key, "start_s": o.start_s,
                    "duration_s": o.duration_s, "params": dict(o.params or {}), "spec": overlay_spec(o, code)})
    return out


def place_overlays(overlays: list[dict], spans: dict, total: float) -> list[dict]:
    """Klipleri film süresine yerleştirir: başlangıç sekansın başına göredir, bitiş filmin sonunu aşamaz. Filme girmeyen
    sekansın klibi atlanır. Alttan üste (iz numarasına göre) sıralı."""
    placed = []
    for o in overlays:
        span = spans.get(o["sequence"]) if o["sequence"] else (0.0, total)
        if span is None:
            continue
        start = span[0] + o["start_s"]
        end = min(total, start + o["duration_s"])
        if end - start >= MIN_OVERLAY_S:
            placed.append({**o, "at": round(start, 3), "length": round(end - start, 3)})
    return sorted(placed, key=lambda p: (p["lane"], p["at"], p["id"]))


def _size(path: str) -> tuple[int, int]:
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                          "-of", "csv=p=0:s=x", path], capture_output=True, text=True, check=True).stdout.strip()
    w, h = out.split("x")[:2]
    return int(w), int(h)


def composite(film: str, placed: list[dict], work: str, fps) -> str:
    """Klipleri filmin üstüne bindirir (alttan üste). Görsel klipler kaynakları bitse de sürelerince durur (döngü);
    metin klipleri drawtext ile çizilir. Filmin sesi olduğu gibi kopyalanır."""
    width, height = _size(film)
    # -reinit_filter 0: filmin ortasında renk etiketi değişince (çekimler farklı etiketli; Ponpon 121. sn'de "unknown" ->
    # "tv/bt709") ffmpeg 7 grafiği yeniden kurar; bindirilen girdi o sırada bittiyse kurulum hiç bitmez, süreç takılır.
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-reinit_filter", "0", "-i", film]
    chains, last, n = [], "[0:v]", 0
    for k, p in enumerate(placed, start=1):
        out = f"[v{k}]"
        if is_text(p["params"]):
            textfile = os.path.join(work, f"text_{p['id']}.txt")
            with open(textfile, "w", encoding="utf-8") as f:
                f.write(str(p["params"].get("text") or ""))
            chains.append(f"{last}{text_filter(p, textfile, height)}{out}")
        else:
            n += 1
            path = storage.download(p["file_key"], os.path.join(work, f"overlay_{p['id']}{os.path.splitext(p['file_key'])[1]}"))
            if path.endswith(".png"):
                cmd += ["-loop", "1", "-framerate", str(fps)]         # saydam görsel (başlık, logo): alfa kanalıyla
            elif (p["params"] or {}).get("media") == "image":
                cmd += ["-stream_loop", "-1"]                         # sabit görsel: kendi süresinden uzun durabilir
            cmd += ["-i", path]
            chains.append(media_chain(n, p, width, height, fps))
            chains.append(f"{last}[o{n}]{overlay_args(p)}{out}")
        last = out
    target = os.path.join(work, "film_overlays.mp4")
    cmd += ["-filter_complex", ";".join(chains), "-map", last, "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast",
            "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", target]
    subprocess.run(cmd, check=True, capture_output=True)
    return target
