/* Kurgu ekranında klip düzenleme: taşıma, kenardan kırpma, bölme (jilet), yapışma (snapping), izler arası taşıma ve
   bunların API gövdeleri. Saf fonksiyonlar (tests/edit.test.ts). Düzenlenen klipler: sekans ses kanalları (A1 …) ve
   üst iz klipleri (V2 …; görsel, video, metin). V1 çekimleri ayrı kurallarla (sıra, kırpma, geçiş) düzenlenir. */
import type { AudioClip, Layout, OverlayClip } from "./timeline";
import type { LaneInfo, TrackKind } from "./timelineDrop";
import type { TimelineTrack } from "./types";

export type ClipKind = "track" | "overlay";
export interface ClipRef { kind: ClipKind; id: string }
export type Media = "audio" | "video" | "image" | "text";

/** Düzenlenebilir klip: izi (A2, V3 …), zaman çizelgesindeki yeri, kaynak giriş noktası, kaynağın uzunluğu (biliniyorsa). */
export interface EditClip {
  ref: ClipRef; lane: string; start: number; end: number; inS: number; sourceS: number | null; label: string;
  seq: string | null; media: Media;
  /** Ses kanalının bitişi verilmemiş (dosyanın sonuna / sekansın sonuna kadar). */
  openEnd?: boolean;
}

export const MIN_CLIP = 0.1;
export const FPS = 24;
export const FRAME = 1 / FPS;
export const SNAP_PX = 8;

export const refKey = (r: ClipRef) => `${r.kind}:${r.id}`;

/** Ses kanalının izi: elle açılan iz (A4 …) ya da türün izi (A1 anlatım, A2 müzik, A3 efekt/ortam). */
export function trackLaneId(t: Pick<TimelineTrack, "kind" | "lane">): string {
  if (t.lane && t.lane >= 4) return `A${t.lane}`;
  return t.kind === "dialogue" ? "A1" : t.kind === "music" ? "A2" : "A3";
}

/** Zaman çizelgesindeki bütün düzenlenebilir klipler (sekans kanalları ve üst iz klipleri). */
export function editClips(lay: Layout, overlays: OverlayClip[]): EditClip[] {
  const out: EditClip[] = [];
  const audio: AudioClip[] = [...lay.dialogue, ...lay.music, ...lay.effects, ...Object.values(lay.extra).flat()];
  for (const c of audio) {
    if (!c.track) continue;                                    // çekimin kendi sesi: buradan düzenlenmez
    const t = c.track;
    out.push({ ref: { kind: "track", id: t.id }, lane: trackLaneId(t), start: c.start, end: c.end, inS: Number(t.in_s || 0),
               sourceS: t.source === "upload" && t.duration_s ? Number(t.duration_s) : null, label: c.label, seq: c.seq ?? null,
               media: "audio", openEnd: t.end_s == null });
  }
  for (const { overlay: o, start, end } of overlays) {
    const media: Media = o.kind === "text" || o.media === "text" ? "text" : o.media === "image" ? "image" : "video";
    out.push({ ref: { kind: "overlay", id: o.id }, lane: `V${o.lane}`, start, end, inS: Number(o.props?.in_s || 0),
               sourceS: media === "video" && o.source_s ? Number(o.source_s) : null,
               label: media === "text" ? (o.props?.text || "Metin") : (o.filename || "klip"), seq: o.sequence_id, media });
  }
  return out;
}

/** Klip bu ize taşınabilir mi: ses ses izine, görüntü/metin üst görüntü izine (V2 …). */
export function laneAccepts(c: Pick<EditClip, "media">, lane: LaneInfo): boolean {
  return c.media === "audio" ? !lane.video : lane.video && lane.n >= 2;
}

/** Yapışma noktaları: başlangıç, son, çekim sınırları, sekans kenarları, diğer kliplerin kenarları, ek noktalar
    (oynatma kafası, işaretçiler). */
export function snapPoints(lay: Layout, clips: EditClip[], extra: number[], exclude: Set<string>): number[] {
  const pts = [0, lay.duration, ...extra];
  for (const s of lay.shots) pts.push(s.start, s.end);
  for (const b of lay.bands) pts.push(b.start, b.end);
  for (const c of clips) if (!exclude.has(refKey(c.ref))) pts.push(c.start, c.end);
  return [...new Set(pts.map((p) => Math.round(p * 1000) / 1000))].sort((a, b) => a - b);
}

/** En yakın yapışma noktası (tolerans saniye cinsinden); yoksa an olduğu gibi. */
export function snapTo(t: number, points: number[], tolerance: number): { t: number; at: number | null } {
  let best: number | null = null;
  for (const p of points) if (Math.abs(p - t) <= tolerance && (best == null || Math.abs(p - t) < Math.abs(best - t))) best = p;
  return best == null ? { t, at: null } : { t: best, at: best };
}

/** Taşınmış klip: başı ya da sonu (hangisi daha yakınsa) bir noktaya yapışır; 0'ın gerisine gidemez. */
export function moveBy(c: EditClip, dt: number, points: number[] = [], tolerance = 0): { start: number; end: number; at: number | null } {
  const len = c.end - c.start;
  let start = Math.max(0, c.start + dt);
  let at: number | null = null;
  if (tolerance > 0) {
    const a = snapTo(start, points, tolerance), b = snapTo(start + len, points, tolerance);
    const da = a.at == null ? Infinity : Math.abs(a.t - start), db = b.at == null ? Infinity : Math.abs(b.t - (start + len));
    if (da <= db && a.at != null) { start = a.t; at = a.at; }
    else if (b.at != null) { start = b.t - len; at = b.at; }
  }
  start = Math.max(0, start);
  return { start, end: start + len, at };
}

/** Kenardan kırpma. Sol kenar kaynağın başına (giriş noktası 0) kadar uzatılabilir; sağ kenar kaynağın sonuna kadar.
    Görsel ve metin kaynağa bağlı değildir. En az MIN_CLIP kalır. */
export function trimBy(c: EditClip, side: "l" | "r", dt: number, points: number[] = [], tolerance = 0):
    { start: number; end: number; inS: number; at: number | null } {
  const sourced = c.media === "audio" || c.media === "video";
  if (side === "l") {
    let start = c.start + dt;
    const s = tolerance > 0 ? snapTo(start, points, tolerance) : { t: start, at: null };
    start = s.t;
    const earliest = sourced ? c.start - c.inS : 0;
    start = Math.min(c.end - MIN_CLIP, Math.max(earliest, Math.max(0, start)));
    return { start, end: c.end, inS: sourced ? c.inS + (start - c.start) : c.inS, at: start === s.t ? s.at : null };
  }
  let end = c.end + dt;
  const s = tolerance > 0 ? snapTo(end, points, tolerance) : { t: end, at: null };
  end = s.t;
  const latest = sourced && c.sourceS != null ? c.start + (c.sourceS - c.inS) : Infinity;
  end = Math.max(c.start + MIN_CLIP, Math.min(latest, end));
  return { start: c.start, end, inS: c.inS, at: end === s.t ? s.at : null };
}

/** Klibi `t` anında ikiye böler: sol parça kısalır, sağ parça aynı kaynaktan kaldığı yerden sürer. Kenara çok yakınsa null. */
export function splitAt(c: EditClip, t: number): { left: { end: number }; right: { start: number; end: number; inS: number } } | null {
  if (!(t > c.start + MIN_CLIP && t < c.end - MIN_CLIP)) return null;
  const sourced = c.media === "audio" || c.media === "video";
  return { left: { end: t }, right: { start: t, end: c.end, inS: sourced ? c.inS + (t - c.start) : c.inS } };
}

/** Andaki sekans: içindeki ya da en yakını (filmin başından önce ilk, sonundan sonra son sekans). */
export function bandAt(t: number, lay: Layout): { id: string; start: number } | null {
  const inside = lay.bands.find((b) => t >= b.start && t < b.end);
  if (inside) return inside;
  if (!lay.bands.length) return null;
  return t < lay.bands[0].start ? lay.bands[0] : lay.bands.reduce((a, b) => (b.end > a.end ? b : a));
}

const round = (x: number) => Math.round(x * 1000) / 1000;

/** Ses kanalının izi değişince türü: A1 anlatım, A2 müzik, A3 efekt (ortam korunur), A4 … izin türü. */
export function kindForLane(current: string, lane: LaneInfo): TrackKind | "ambience" {
  if (lane.n >= 4) return lane.track ?? "sfx";
  if (lane.n === 1) return "dialogue";
  if (lane.n === 2) return "music";
  return current === "ambience" ? "ambience" : "sfx";
}

/** Kanalın yeni yerinin API gövdesi (PATCH /timeline-tracks/{id}). */
export function trackPayload(t: TimelineTrack, next: { start: number; end: number; inS: number; openEnd?: boolean },
                             lane: LaneInfo, lay: Layout): Record<string, unknown> {
  const band = bandAt(next.start, lay);
  const origin = band?.start ?? 0;
  const body: Record<string, unknown> = {
    start_s: round(Math.max(0, next.start - origin)),
    end_s: next.openEnd ? null : round(Math.max(next.start - origin + MIN_CLIP, next.end - origin)),
    in_s: round(Math.max(0, next.inS)),
  };
  if (band && band.id !== t.sequence_id) body.sequence_id = band.id;
  const laneNow = trackLaneId(t);
  if (lane.id !== laneNow) {
    body.lane = lane.n >= 4 ? lane.n : null;
    const kind = kindForLane(t.kind, lane);
    if (kind !== t.kind) body.kind = kind;
  }
  return body;
}

/** Kanalın şimdiki yeri (geri almak için). */
export const trackBefore = (t: TimelineTrack): Record<string, unknown> => ({
  start_s: t.start_s, end_s: t.end_s, in_s: Number(t.in_s || 0), sequence_id: t.sequence_id, lane: t.lane ?? null, kind: t.kind,
});

/** Üst iz klibinin yeni yerinin API gövdesi (PATCH /timeline-overlays/{id}). */
export function overlayPayload(seqNow: string | null, next: { start: number; end: number; inS: number }, lane: LaneInfo,
                               lay: Layout, media: Media): Record<string, unknown> {
  const band = bandAt(next.start, lay);
  const origin = band?.start ?? 0;
  const body: Record<string, unknown> = {
    start_s: round(Math.max(0, next.start - origin)), duration_s: round(Math.max(MIN_CLIP, next.end - next.start)), lane: lane.n,
  };
  if (media === "video") body.in_s = round(Math.max(0, next.inS));
  if (band && band.id !== seqNow) body.sequence_id = band.id;
  return body;
}

/** Klip birkaç kare kaydırma (",", "." ile). */
export const nudge = (frames: number) => frames * FRAME;
