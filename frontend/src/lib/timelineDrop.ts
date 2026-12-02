/* Kurgu ekranında zaman çizelgesine dosya ekleme ve izler. Bırakılan (ya da "Ekle" ile seçilen) dosyanın türü ve
   bırakıldığı iz ile an, nereye gideceğini belirler. Saf fonksiyonlar (tests/timelineDrop.test.ts).
   - V1 (görüntü): video ya da görsel. Klibin ortasına bırakılırsa çekimin yerine geçer; kenarına (ya da boş alana)
     bırakılırsa iki çekimin arasına (sona) yeni çekim açılır.
   - V2, V3 … (üst görüntü izleri): video ya da görsel, bırakıldığı andan başlayıp alttaki görüntüyü örter.
   - A1 / A2 / A3 (anlatım / müzik / efekt) ve elle açılan A4 …: ses dosyası, bırakıldığı anda başlayan sekans kanalı. */
import { timecode, type Layout } from "./timeline";
import type { Scene } from "./types";

export type FileKind = "video" | "image" | "audio";
export type TrackKind = "dialogue" | "music" | "sfx";

/** Zaman çizelgesinin bir izi: görüntü (V1 çekimler, V2+ üst izler) ya da ses (A1–A3 sabit, A4+ elle açılan). */
export interface LaneInfo { id: string; video: boolean; n: number; track?: TrackKind }

export const TRACK_TR: Record<TrackKind, string> = { dialogue: "Anlatım", music: "Müzik", sfx: "Efekt" };
export const V1: LaneInfo = { id: "V1", video: true, n: 1 };
export const BASE_AUDIO: LaneInfo[] = [
  { id: "A1", video: false, n: 1, track: "dialogue" },
  { id: "A2", video: false, n: 2, track: "music" },
  { id: "A3", video: false, n: 3, track: "sfx" },
];
export const laneName = (l: LaneInfo) => (l.video ? (l.n === 1 ? "Görüntü" : "Üst görüntü") : TRACK_TR[l.track ?? "sfx"]);
export const laneTitle = (l: LaneInfo) => `${laneName(l)} (${l.id})`;

const EXT: Record<FileKind, string[]> = {
  video: [".mp4", ".mov", ".webm", ".mkv"],
  image: [".jpg", ".jpeg", ".png", ".webp"],
  audio: [".wav", ".mp3", ".ogg", ".m4a", ".flac"],
};
/** Dosya seçicinin kabul listesi: arka ucun kabul ettiği uzantılar. */
export const ACCEPT = [...EXT.video, ...EXT.image, ...EXT.audio].join(",");

/** Dosyanın türü: önce uzantı (arka uç uzantıya bakar), yoksa MIME türü. Desteklenmiyorsa null. */
export function fileKind(f: { name?: string; type?: string }): FileKind | null {
  const name = (f.name || "").toLowerCase();
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
  if (ext) return (Object.keys(EXT) as FileKind[]).find((k) => EXT[k].includes(ext)) ?? null;
  const t = (f.type || "").split("/")[0];
  return t === "video" || t === "image" || t === "audio" ? t : null;
}

/** Sürükleme sırasında (dosya adı henüz okunamaz) MIME türünden tahmin: bilinmiyorsa null (bırakınca adından bakılır). */
export const dragKind = (mime: string): FileKind | null => fileKind({ type: mime });

export const isVisual = (k: FileKind | null) => k === "video" || k === "image";

export type DropTarget =
  | { kind: "replace"; scene: Scene; at: number; end: number; label: string }
  | { kind: "insert"; index: number; at: number; label: string }
  | { kind: "overlay"; lane: number; sequenceId: string; startS: number; at: number; label: string }
  | { kind: "track"; track: TrackKind; lane?: number; sequenceId: string; startS: number; at: number; label: string }
  | { kind: "none"; at: number; label: string };

/** Klibin kenar bölgesi (saniye): bu kadar yakına bırakılan dosya araya girer, daha içerisi çekimin yerine geçer. */
export const edgeSeconds = (duration: number, pps: number) => Math.min(duration * 0.25, 14 / Math.max(1, pps));

/** V1'e bırakılan video ya da görselin hedefi. `sec`: zaman çizelgesindeki an, `pps`: saniye başına piksel. */
export function visualTarget(sec: number, lay: Layout, pps: number): DropTarget {
  const shots = lay.shots;
  const i = shots.findIndex((s) => sec >= s.start && sec < s.end);
  if (i < 0) {
    const last = shots.at(-1);
    return { kind: "insert", index: shots.length, at: last?.end ?? 0,
             label: last ? `${last.scene.scene_code} çekiminden sonra yeni çekim` : "Yeni çekim" };
  }
  const s = shots[i];
  const edge = edgeSeconds(s.end - s.start, pps);
  if (sec - s.start < edge) return insertAt(i, lay);
  if (s.end - sec < edge) return insertAt(i + 1, lay);
  return { kind: "replace", scene: s.scene, at: s.start, end: s.end, label: `${s.scene.scene_code} klibinin yerine` };
}

/** `index`. sıraya yeni çekim (0 = başa, shots.length = sona). */
export function insertAt(index: number, lay: Layout): DropTarget {
  const shots = lay.shots;
  const i = Math.max(0, Math.min(index, shots.length));
  const before = shots[i - 1], after = shots[i];
  const label = !before ? "Başa yeni çekim"
    : !after ? `${before.scene.scene_code} çekiminden sonra yeni çekim`
    : `${before.scene.scene_code} ile ${after.scene.scene_code} arasına yeni çekim`;
  return { kind: "insert", index: i, at: before?.end ?? 0, label };
}

/** O andaki sekans ve sekansın başına göre an (iki ondalık); film dışındaysa null. */
function bandAt(sec: number, lay: Layout) {
  const band = lay.bands.find((b) => sec >= b.start && sec < b.end);
  return band ? { band, startS: Math.round((sec - band.start) * 100) / 100 } : null;
}

/** Ses izine bırakılan dosyanın hedefi: o andaki sekans, sekansın başına göre başlangıç. */
export function trackTarget(sec: number, lane: LaneInfo, lay: Layout): DropTarget {
  const at = bandAt(sec, lay);
  if (!at) return { kind: "none", at: sec, label: "Sesi bir çekimin altına bırakın." };
  const track = lane.track ?? "sfx";
  return { kind: "track", track, ...(lane.n >= 4 ? { lane: lane.n } : {}), sequenceId: at.band.id, startS: at.startS,
           at: sec, label: `${laneTitle(lane)} · ${at.band.code} · ${timecode(sec)}` };
}

/** Üst görüntü izine (V2 …) bırakılan video ya da görselin hedefi. */
export function overlayTarget(sec: number, lane: LaneInfo, lay: Layout): DropTarget {
  const at = bandAt(sec, lay);
  if (!at) return { kind: "none", at: sec, label: "Klibi bir çekimin üstüne bırakın." };
  return { kind: "overlay", lane: lane.n, sequenceId: at.band.id, startS: at.startS, at: sec,
           label: `${lane.id} · ${at.band.code} · ${timecode(sec)}` };
}

/** İz + dosya türü + an → hedef. Tür ize uymuyorsa neden yazılı "none". `kind` bilinmiyorsa (sürüklerken) ize göre. */
export function dropTarget(lane: LaneInfo, kind: FileKind | null, sec: number, lay: Layout, pps: number): DropTarget {
  if (lane.video) {
    if (kind === "audio") return { kind: "none", at: sec, label: "Ses dosyalarını bir ses izine (A1, A2 …) bırakın." };
    return lane.n === 1 ? visualTarget(sec, lay, pps) : overlayTarget(sec, lane, lay);
  }
  if (isVisual(kind)) return { kind: "none", at: sec, label: "Video ve görselleri bir görüntü izine (V1, V2 …) bırakın." };
  return trackTarget(sec, lane, lay);
}

/* ---------- izler (proje ayarı timeline_lanes + verideki izler) ---------- */

export interface LanesConfig {
  video?: number; audio?: { n: number; kind: TrackKind }[];
  /** Gizlenen görüntü izleri, susturulan ses izleri (filme girmez) ve kilitli izler (düzenlenmez): ["V2", "A4" …]. */
  hidden?: string[]; muted?: string[]; locked?: string[];
}
export interface LaneUse { overlays: number[]; audio: { n: number; kind: string }[] }

const asTrack = (k: string): TrackKind => (k === "dialogue" || k === "music" ? k : "sfx");

/** Görünen izler. Görüntü izleri üstten alta (V3, V2, V1), ses izleri A1'den aşağı. Ayardaki boş izler de görünür;
    ayarda olmayıp verisi olan iz (ör. başka tarayıcıda açılmış) kendiliğinden eklenir. */
export function lanesOf(cfg: LanesConfig | null | undefined, used: LaneUse): { video: LaneInfo[]; audio: LaneInfo[] } {
  const top = Math.max(1 + Math.max(0, Number(cfg?.video) || 0), ...used.overlays);
  const video: LaneInfo[] = [];
  for (let n = top; n >= 1; n--) video.push(n === 1 ? V1 : { id: `V${n}`, video: true, n });
  const extra = new Map<number, TrackKind>();
  for (const a of cfg?.audio ?? []) if (a.n >= 4) extra.set(a.n, asTrack(a.kind));
  for (const a of used.audio) if (a.n >= 4 && !extra.has(a.n)) extra.set(a.n, asTrack(a.kind));
  const audio = [...BASE_AUDIO, ...[...extra.entries()].sort((a, b) => a[0] - b[0])
    .map(([n, track]) => ({ id: `A${n}`, video: false, n, track }))];
  return { video, audio };
}

/** Yeni iz eklenmiş ayar ve yeni izin kendisi. */
export function addLane(cfg: LanesConfig | null | undefined, used: LaneUse, what: "video" | TrackKind): { cfg: LanesConfig; lane: LaneInfo } {
  const now = lanesOf(cfg, used);
  if (what === "video") {
    const n = now.video[0].n + 1;
    return { cfg: { ...cfg, video: n - 1 }, lane: { id: `V${n}`, video: true, n } };
  }
  const n = Math.max(...now.audio.map((l) => l.n)) + 1;
  return { cfg: { ...cfg, audio: [...(cfg?.audio ?? []), { n, kind: what }] }, lane: { id: `A${n}`, video: false, n, track: what } };
}

/** Boş izi kaldırılmış ayar. Görüntüde yalnızca en üstteki iz kaldırılır (numaralar boşluksuz kalsın). */
export function removeLane(cfg: LanesConfig | null | undefined, lane: LaneInfo): LanesConfig {
  if (lane.video) return { ...cfg, video: Math.max(0, lane.n - 2) };      // V{n} gidince en üst iz V{n-1}
  return { ...cfg, audio: (cfg?.audio ?? []).filter((a) => a.n !== lane.n) };
}
