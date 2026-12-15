/* Kurgu sayfasının zaman çizelgesi: çekimlerin, sekansların ve ses izlerinin film süresi üzerindeki yeri; film
   oynatıcısının zamanıyla zaman çizelgesi arasında eşleme; zaman kodu. Saf fonksiyonlar (tests/timeline.test.ts). */
import { EMOTION_TR } from "./i18n";
import type { CutClip, Scene, Sequence, TimelineTrack } from "./types";

export const FPS = 24;

/** V1'deki çekim: zaman çizelgesindeki yeri; trans: önceki çekimle bindirilen giriş geçişi (etkin süresiyle). */
export interface ShotClip { scene: Scene; start: number; end: number; trans?: { type: string; duration: number } }
export interface Band { id: string; code: string; title: string; start: number; end: number }
/** Ses izindeki klip. sceneId: çekimin kendi sesi (diyalog, çekim müziği); track: sekans kanalı (taşınır, kırpılır). */
export interface AudioClip {
  id: string; label: string; start: number; end: number; sceneId?: string; title: string; kind?: string;
  track?: TimelineTrack; seq?: string; url?: string | null; inS?: number;
}
export interface Layout {
  shots: ShotClip[]; bands: Band[]; dialogue: AudioClip[]; music: AudioClip[]; effects: AudioClip[]; duration: number;
  /** Kurgu ekranında elle açılan ses izleri (A4 …): iz numarası → klipler. */
  extra: Record<number, AudioClip[]>;
}

/** Üst iz klibinin özellikleri (görsel/video ve metin). */
export interface OverlayProps {
  opacity: number; x: number; y: number; fade_in_s: number; fade_out_s: number;
  scale?: number; rotation?: number; fit?: "contain" | "cover"; in_s?: number;
  text?: string; size?: number; color?: string; bold?: boolean; align?: "left" | "center" | "right"; box?: boolean;
  box_color?: string; box_opacity?: number; outline?: number; shadow?: boolean;
}

/** Üst görüntü izindeki klip (GET /projects/{id}/overlays): görsel, video ya da metin. */
export interface Overlay {
  id: string; sequence_id: string | null; lane: number; start_s: number; duration_s: number; filename: string | null;
  media: "video" | "image" | "text"; url: string | null; thumb_url: string | null;
  kind?: "media" | "text"; source_s?: number | null; enabled?: boolean; props?: OverlayProps;
}
export interface OverlayClip { overlay: Overlay; start: number; end: number }

/** Üst iz kliplerinin zaman çizelgesindeki yeri: sekansın başına göre; sekansı filmde yoksa atlanır. */
export function overlayClips(overlays: Overlay[], lay: Pick<Layout, "bands" | "duration">): OverlayClip[] {
  const out: OverlayClip[] = [];
  for (const o of overlays) {
    const band = o.sequence_id ? lay.bands.find((b) => b.id === o.sequence_id) : { start: 0 };
    if (!band) continue;
    const start = band.start + Number(o.start_s || 0);
    const end = Math.min(lay.duration, start + Number(o.duration_s || 0));
    if (end > start) out.push({ overlay: o, start, end });
  }
  return out;
}

/** Konuşma süresi tahmini (Hermes'in kuralıyla aynı hız: saniyede 2,5 kelime). */
export const speechSeconds = (text: string | null) => Math.max(0.8, (text || "").trim().split(/\s+/).filter(Boolean).length / 2.5 + 0.3);

/** Film/sekans kanalı türleri (yüklenen dış ses): dialogue = anlatım (dış seslendirme). */
export const TRACK_KIND_TR: Record<string, string> = { dialogue: "Anlatım", music: "Müzik", sfx: "Efekt", ambience: "Ortam" };

const moodLabel = (mood: string | null) => (mood ? EMOTION_TR[mood] || mood : "");

/** Çekimin klibinden filme giren aralık (kırpma) ve hızı (montajla aynı kural; en az 0,2 sn kalır). full: klibin gerçek
    süresi biliniyorsa o, yoksa çekimin süresi. */
export function shotWindow(scene: Pick<Scene, "duration_s" | "edit">, full = Math.max(0.1, Number(scene.duration_s) || 0)): { from: number; to: number; speed: number } {
  const e = scene.edit;
  if (!e) return { from: 0, to: full, speed: 1 };
  const from = Math.min(e.trim_in || 0, Math.max(0, full - 0.2));
  return { from, to: from + Math.max(0.2, full - from - (e.trim_out || 0)), speed: e.speed || 1 };
}

/** Çekimin filmdeki uzunluğu: kırpma ve hızdan sonra. */
export function shotLength(scene: Scene): number {
  const w = shotWindow(scene);
  return (w.to - w.from) / w.speed;
}

/** Geçişin etkin süresi: iki çekimin kısasının %45'ini aşmaz (montajla aynı kural). */
export const transitionSeconds = (d: number, prev: number, cur: number) => Math.min(d, 0.45 * Math.min(prev, cur));

/** Çekimler sırayla, süreleri kadar yan yana dizilir; sekans bantları ve ses izleri bu konumlara göre yerleşir. */
export function layout(scenes: Scene[], sequences: Sequence[]): Layout {
  let t = 0;
  let prevLen = 0;
  const shots: ShotClip[] = scenes.map((scene, i) => {
    const len = shotLength(scene);
    const tr = i > 0 ? scene.edit?.transition : null;
    const d = tr ? transitionSeconds(tr.duration, prevLen, len) : 0;
    const start = Math.max(0, t - (d >= 0.04 ? d : 0));
    t = start + len;
    prevLen = len;
    return { scene, start, end: t, ...(tr && d >= 0.04 ? { trans: { type: tr.type, duration: d } } : {}) };
  });
  const bands: Band[] = [];
  for (const q of sequences) {
    const mine = shots.filter((s) => s.scene.sequence_id === q.id);
    if (mine.length) bands.push({ id: q.id, code: q.code, title: q.title, start: mine[0].start, end: mine[mine.length - 1].end });
  }
  const dialogue: AudioClip[] = [], music: AudioClip[] = [], effects: AudioClip[] = [];
  const extra: Record<number, AudioClip[]> = {};
  for (const s of shots) {
    const e = s.scene.edit;
    for (const tr of s.scene.tracks) {
      // kırpılan baş kadar erken, hız kadar sık: diyalog çekimin içinde kalır
      const offset = (Number(tr.start_offset_s || 0) - (e?.trim_in || 0)) / (e?.speed || 1);
      if (offset < -0.05 && tr.kind === "dialogue") continue;
      const at = Math.min(s.end, s.start + Math.max(0, offset));
      if (tr.kind === "dialogue") {
        const who = tr.character || "Anlatıcı";
        dialogue.push({ id: tr.id, sceneId: s.scene.id, label: who, title: `${who}: ${tr.text ?? ""}`, url: tr.file_url ?? null,
                        start: at, end: Math.min(s.end, at + (Number(tr.duration_s) || speechSeconds(tr.text)) / (e?.speed || 1)) });   // ölçülen ses varsa o
      } else if (tr.kind === "music") {
        const label = `Çekim müziği${tr.mood ? " · " + moodLabel(tr.mood) : ""}`;
        music.push({ id: tr.id, sceneId: s.scene.id, label, title: `${s.scene.scene_code}: ${label}`, start: s.start, end: s.end });
      } else {
        const label = tr.kind === "sfx" ? "Efekt" : "Ortam";
        effects.push({ id: tr.id, sceneId: s.scene.id, label, title: `${s.scene.scene_code}: ${label}`, start: at, end: s.end });
      }
    }
  }
  for (const b of bands) {
    const q = sequences.find((x) => x.id === b.id)!;
    for (const tr of q.tracks) {
      const start = Math.min(b.end, b.start + Number(tr.start_s || 0));
      // yüklenen kanal dosyanın kalanı kadar sürer (end_s verilmemişse; giriş noktası düşülür), sekansın sonunu aşmaz
      const own = tr.source === "upload" && tr.duration_s ? start + Math.max(0.05, Number(tr.duration_s) - Number(tr.in_s || 0)) : b.end;
      const end = tr.end_s != null ? Math.min(b.end, b.start + Number(tr.end_s)) : Math.min(b.end, own);
      if (end <= start) continue;
      const label = tr.source === "procedural" ? `Müzik · ${moodLabel(tr.mood)}` : `${TRACK_KIND_TR[tr.kind] ?? tr.kind} · ${tr.filename ?? ""}`;
      const clip: AudioClip = { id: tr.id, label, title: `${b.code}: ${label} (${Number(tr.gain_db).toFixed(0)} dB)`, start, end, kind: tr.kind,
                                track: tr, seq: b.id, url: tr.url, inS: Number(tr.in_s || 0) };
      const lane = Number((tr as TimelineTrack & { lane?: number | null }).lane) || 0;   // elle açılan iz (A4 …)
      if (lane >= 4) (extra[lane] ??= []).push(clip);
      else (tr.kind === "dialogue" ? dialogue : tr.kind === "music" ? music : effects).push(clip);
    }
  }
  return { shots, bands, dialogue, music, effects, extra, duration: t };
}

/** Birleştirilmiş filmin t saniyesi, zaman çizelgesinde nereye düşer (filmde olmayan çekimler atlanmıştır). */
export function filmToTimeline(t: number, cut: CutClip[], shots: ShotClip[]): number | null {
  const c = cut.find((x) => t >= x.in_s && t < x.out_s) ?? (cut.length && t >= cut[cut.length - 1].out_s ? cut[cut.length - 1] : undefined);
  const s = c && shots.find((x) => x.scene.scene_code === c.scene_code);
  if (!c || !s) return null;
  return Math.min(s.end, s.start + Math.max(0, t - c.in_s));
}

/** Film yenilenince (kurgu değişti) izlenen kare yerinde kalsın: eski filmin t anındaki çekimin aynı yeri yeni filmde. */
export function sameFrame(t: number, before: CutClip[], after: CutClip[]): number {
  const c = before.find((x) => t >= x.in_s && t < x.out_s) ?? before.at(-1);
  const n = c && after.find((x) => x.scene_code === c.scene_code);
  return c && n ? Math.min(n.out_s - 0.001, n.in_s + Math.max(0, t - c.in_s)) : t;
}

/** Zaman çizelgesindeki x saniyesi, filmde hangi ana karşılık gelir; o çekim filmde yoksa null. */
export function timelineToFilm(x: number, cut: CutClip[], shots: ShotClip[]): number | null {
  const s = shots.find((y) => x >= y.start && x < y.end) ?? (shots.length && x >= shots[shots.length - 1].end ? shots[shots.length - 1] : undefined);
  const c = s && cut.find((y) => y.scene_code === s.scene.scene_code);
  if (!s || !c) return null;
  return Math.min(c.out_s - 0.001, c.in_s + Math.max(0, x - s.start));
}

/** Zaman kodu: SS:DD:SN:KR (24 fps). */
export function timecode(seconds: number, fps = FPS): string {
  const total = Math.max(0, Math.round((Number(seconds) || 0) * fps));
  const f = total % fps, s = Math.floor(total / fps) % 60, m = Math.floor(total / fps / 60) % 60, h = Math.floor(total / fps / 3600);
  return [h, m, s, f].map((n) => String(n).padStart(2, "0")).join(":");
}

/** Cetvel aralığı: ekranda en az `minPx` piksel aralık bırakan en küçük adım (saniye). */
export function rulerStep(pxPerSecond: number, minPx = 64): number {
  for (const step of [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (step * pxPerSecond >= minPx) return step;
  return 600;
}
