/* Kurgu ekranında zaman çizelgesine dosya ekleme: bırakılan (ya da "Ekle" ile seçilen) dosyanın türü ve bırakıldığı
   iz ile an, nereye gideceğini belirler. Saf fonksiyonlar (tests/timelineDrop.test.ts).
   - V1 (görüntü): video ya da görsel. Klibin ortasına bırakılırsa çekimin yerine geçer; kenarına (ya da boş alana)
     bırakılırsa iki çekimin arasına (sona) yeni çekim açılır.
   - A1 / A2 / A3 (anlatım / müzik / efekt): ses dosyası, bırakıldığı anda başlayan sekans kanalı olur. */
import { timecode, type Layout } from "./timeline";
import type { Scene } from "./types";

export type FileKind = "video" | "image" | "audio";
export type Lane = "vid" | "dlg" | "mus" | "sfx";
export type TrackKind = "dialogue" | "music" | "sfx";

export const LANE_TRACK: Record<Exclude<Lane, "vid">, TrackKind> = { dlg: "dialogue", mus: "music", sfx: "sfx" };
export const TRACK_LANE_TR: Record<TrackKind, string> = { dialogue: "Anlatım (A1)", music: "Müzik (A2)", sfx: "Efekt (A3)" };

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
  | { kind: "track"; track: TrackKind; sequenceId: string; startS: number; at: number; label: string }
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

/** Ses izine bırakılan dosyanın hedefi: o andaki sekans, sekansın başına göre başlangıç. */
export function trackTarget(sec: number, track: TrackKind, lay: Layout): DropTarget {
  const band = lay.bands.find((b) => sec >= b.start && sec < b.end);
  if (!band) return { kind: "none", at: sec, label: "Sesi bir çekimin altına bırakın." };
  const startS = Math.round((sec - band.start) * 100) / 100;
  return { kind: "track", track, sequenceId: band.id, startS, at: sec,
           label: `${TRACK_LANE_TR[track]} · ${band.code} · ${timecode(sec)}` };
}

/** İz + dosya türü + an → hedef. Tür ize uymuyorsa neden yazılı "none". `kind` bilinmiyorsa (sürüklerken) ize göre. */
export function dropTarget(lane: Lane, kind: FileKind | null, sec: number, lay: Layout, pps: number): DropTarget {
  if (lane === "vid") {
    if (kind === "audio") return { kind: "none", at: sec, label: "Ses dosyalarını A1, A2 ya da A3 izine bırakın." };
    return visualTarget(sec, lay, pps);
  }
  if (isVisual(kind)) return { kind: "none", at: sec, label: "Video ve görselleri V1 (Görüntü) izine bırakın." };
  return trackTarget(sec, LANE_TRACK[lane], lay);
}
