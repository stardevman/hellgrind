/* Anında dinleme: film arka planda yeniden birleşirken zaman çizelgesindeki sesler tarayıcıda son yerlerinde çalınır. Burada
   hangi sesin filmin hangi anında, nereden, ne düzeyde çalınacağı hesaplanır (montajla aynı yer: app/post/timeline.py,
   place_tracks). Saf fonksiyonlar (tests/liveMix.test.ts); çalan taraf components/timeline/useLiveMix.ts. */
import { filmToTimeline, overlayClips, shotWindow, type AudioClip, type Layout, type Overlay } from "./timeline";
import type { Film } from "./types";

export interface LiveSound {
  key: string; url: string;
  /** Saatin saniyesi (bkz. liveClock). */
  start: number; end: number;
  /** Dosyanın başından atlanan süre ve hız. */
  inS: number; rate: number;
  gainDb: number; fadeIn: number; fadeOut: number;
  /** Anlatım ve çekimin kendi sesi: çalarken müzik ve efektler kısılır. */
  voice: boolean;
}
export interface LivePlan { sounds: LiveSound[]; clock: (filmTime: number) => number }

/** Filmin çekimleri zaman çizelgesindekilerle aynı mı (yalnızca sesler değişti): o zaman yerler filmin gerçek sürelerine göredir. */
export function sameShots(lay: Layout, film: Film | null): boolean {
  const cut = film?.cut?.clips ?? [];
  const shots = lay.shots.filter((s) => s.scene.in_cut !== false);
  return cut.length > 0 && cut.length === shots.length && shots.every((s, i) =>
    s.scene.scene_code === cut[i].scene_code && Math.abs((s.end - s.start) - (cut[i].out_s - cut[i].in_s)) < 0.15);
}

/** Çalınacak sesler ve filmin anını onların saatine çeviren fonksiyon. muted: susturulan izler ("A3" …).
    Aynı çekimlerde saat filmin kendisidir (klip süreleri yuvarlanmadığı için dudağa oturtmak kare kare doğru olur); çekimler
    değiştiyse zaman çizelgesidir. Dosyası olmayan (prosedürel) müzik tarayıcıda çalınamaz, atlanır. */
export function livePlan(lay: Layout, film: Film | null, muted: ReadonlySet<string>): LivePlan {
  const cut = film?.cut?.clips ?? [];
  const exact = sameShots(lay, film);
  const sounds: LiveSound[] = [];
  const lane = (id: string, clips: AudioClip[]) => {
    if (muted.has(id)) return;
    for (const c of clips) {
      const t = c.track;
      if (!t || !c.url || t.enabled === false) continue;
      const band = lay.bands.find((b) => b.id === c.seq);
      const real = exact && band ? film?.cut?.sequences?.find((q) => q.code === band.code) : undefined;
      const shift = real && band ? real.in_s - band.start : 0;
      const end = real ? Math.min(real.out_s, c.end + shift) : c.end;
      if (end - (c.start + shift) < 0.05) continue;
      sounds.push({ key: c.id, url: c.url, start: c.start + shift, end, inS: c.inS ?? 0, rate: 1, gainDb: Number(t.gain_db) || 0,
                    fadeIn: Number(t.fade_in_s) || 0, fadeOut: t.end_s != null ? Number(t.fade_out_s) || 0 : 0, voice: t.kind === "dialogue" });
    }
  };
  lane("A1", lay.dialogue);
  lane("A2", lay.music);
  lane("A3", lay.effects);
  for (const [n, clips] of Object.entries(lay.extra)) lane(`A${n}`, clips);
  for (const s of lay.shots) {                              // çekimin kendi sesi (diyalog, çekim müziği): bitmiş klibinin içindedir
    const sc = s.scene;
    if (!sc.final_url || !sc.tracks.length || sc.edit?.muted || sc.in_cut === false) continue;
    const w = shotWindow(sc);
    const at = exact ? cut.find((c) => c.scene_code === sc.scene_code)!.in_s : s.start;
    sounds.push({ key: `shot:${sc.id}`, url: sc.final_url, start: at, end: at + (s.end - s.start), inS: w.from, rate: w.speed,
                  gainDb: sc.edit?.gain_db ?? 0, fadeIn: 0, fadeOut: 0, voice: sc.tracks.some((t) => t.kind === "dialogue") });
  }
  return { sounds, clock: exact ? (t) => t : (t) => filmToTimeline(t, cut, lay.shots) ?? t };
}

/** Filmin üst izsiz görüntüsü: filmde üst iz yoksa filmin kendisi; eski montajda saklanmadıysa null (klipler iki kez görünürdü). */
export const cleanUrl = (film: Film | null): string | null =>
  !film ? null : film.clean_url ?? (film.cut?.overlays?.length ? null : film.url);

/** Saatin saniyesinde (livePlan().clock) üst iz klibi. */
export interface LiveOverlay { overlay: Overlay; start: number; end: number }

/** Filme girecek üst iz klipleri, alttan üste, saatteki yerleriyle (montajla aynı kural: app/post/overlays.py, place_overlays). */
export function liveOverlays(lay: Layout, film: Film | null, overlays: Overlay[], hidden: ReadonlySet<string>): LiveOverlay[] {
  const exact = sameShots(lay, film);
  return overlayClips(overlays.filter((o) => o.enabled !== false && !hidden.has(`V${o.lane}`)), lay).map((c) => {
    const band = lay.bands.find((b) => b.id === c.overlay.sequence_id);
    const real = exact && band ? film?.cut?.sequences?.find((q) => q.code === band.code) : undefined;
    const shift = real && band ? real.in_s - band.start : 0;
    return { overlay: c.overlay, start: c.start + shift, end: c.start + shift + Number(c.overlay.duration_s || 0) };
  }).sort((a, b) => a.overlay.lane - b.overlay.lane || a.start - b.start);
}

/** Klibin `t` anındaki opaklığı; o anda görünmüyorsa null. steady: solmasız (durmuş karede düzenlenirken kaybolmasın). */
export function overlayLevel(c: LiveOverlay, t: number, steady = false): number | null {
  if (t < c.start - 1e-3 || t >= c.end) return null;
  const p = c.overlay.props, full = Number(p?.opacity ?? 1);
  if (steady) return Math.max(0.15, full);
  return full * fadeAt({ start: c.start, end: c.end, fadeIn: Number(p?.fade_in_s) || 0, fadeOut: Number(p?.fade_out_s) || 0 }, t);
}

/** Aynı seslerin aynı yerde olduğunu söyleyen özet: değişince çalan sesler yeniden dizilir. */
export const planKey = (p: LivePlan) =>
  p.sounds.map((s) => [s.key, s.url, s.start.toFixed(3), s.end.toFixed(3), s.inS, s.rate, s.gainDb, s.fadeIn, s.fadeOut].join("|")).join("\n");

/** Saatin `at` anından başlayınca sesin çalınacak parçası: kaç saniye sonra, dosyanın neresinden, kaç saniye. Bittiyse null. */
export function slice(s: LiveSound, at: number): { wait: number; offset: number; length: number } | null {
  if (at >= s.end - 0.01) return null;
  const late = Math.max(0, at - s.start);
  return { wait: Math.max(0, s.start - at), offset: s.inS + late * s.rate, length: s.end - s.start - late };
}

/** Sesin ya da üst iz klibinin `t` anındaki düzeyi (0–1, yalnızca açılma ve kapanma). */
export function fadeAt(s: Pick<LiveSound, "start" | "end" | "fadeIn" | "fadeOut">, t: number): number {
  const up = s.fadeIn > 0 ? Math.min(1, Math.max(0, (t - s.start) / s.fadeIn)) : 1;
  const down = s.fadeOut > 0 ? Math.min(1, Math.max(0, (s.end - t) / s.fadeOut)) : 1;
  return up * down;
}
