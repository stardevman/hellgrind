/* Canlı film: film arka planda yeniden birleşirken izleyici zaman çizelgesinin son hâlini çekimlerin kendi kliplerinden oynatır
   (sıra, kırpma, hız ve geçiş). Burada hangi klibin ne zaman, neresinden oynayacağı hesaplanır; montajla aynı kural:
   app/post/timeline.py (_clip_of) ve lib/timeline (layout). Saf fonksiyonlar (tests/liveFilm.test.ts); oynatan taraf
   components/timeline/LivePlayer.ts. */
import type { FilmKind } from "./panel";
import { layout, shotWindow, type Layout } from "./timeline";
import type { CutClip, Film, Scene, Sequence } from "./types";

/** İzleyicideki "videonun" adresi: canlı film sürdükçe aynı kalır, kurgu değişince video yeniden yüklenmez. */
export const LIVE = "canli-film";

export interface LiveShot {
  id: string; url: string;
  /** Filmdeki yeri; from: klibin başladığı yer; speed: klibin hızı. */
  start: number; end: number; from: number; speed: number;
  /** Öncekiyle bindirildiği geçiş (çekimin başındaki duration saniye). */
  trans?: { type: string; duration: number };
}
export interface LiveCut { shots: LiveShot[]; duration: number; lay: Layout; film: Film }

const clipUrl = (sc: Scene, kind: FilmKind) => (sc.in_cut === false ? null : (kind === "draft" && sc.draft_url) || sc.final_url || null);

/** Klibi olan ve filmden çıkarılmamış çekimlerden film; hiç klip yoksa null. film: sesler ve üst izler için kesme listesi. */
export function liveCut(scenes: Scene[], sequences: Sequence[], kind: FilmKind): LiveCut | null {
  const used = scenes.filter((sc) => clipUrl(sc, kind));
  if (!used.length) return null;
  const lay = layout(used, sequences);
  const shots = lay.shots.map((s): LiveShot => {
    const w = shotWindow(s.scene);
    return { id: s.scene.id, url: clipUrl(s.scene, kind)!, start: s.start, end: s.end, from: w.from, speed: w.speed, ...(s.trans ? { trans: s.trans } : {}) };
  });
  // Geçişte sonraki çekim öncekinin üstüne biner: kesme listesinde çekim, sonrakinin başladığı yerde biter.
  const clips: CutClip[] = lay.shots.map((s) => ({ scene_code: s.scene.scene_code, scene_id: s.scene.id, in_s: s.start, out_s: s.end }));
  return { shots, duration: lay.duration, lay,
           film: { url: LIVE, clean_url: LIVE, cut: { clips, sequences: lay.bands.map((b) => ({ code: b.code, title: b.title, in_s: b.start, out_s: b.end })) } } };
}

/** `t` anında ekrandaki çekim; geçişin içindeyse öncekiyle birlikte (p: 0 → 1). */
export function liveAt(shots: LiveShot[], t: number): { i: number; mix?: { type: string; p: number } } {
  let i = 0;
  while (i + 1 < shots.length && shots[i + 1].start <= t + 1e-6) i++;
  const tr = shots[i]?.trans;
  return i > 0 && tr && t < shots[i].start + tr.duration ? { i, mix: { type: tr.type, p: Math.max(0, (t - shots[i].start) / tr.duration) } } : { i };
}

/** Çekimin klibinde `t` anına karşılık gelen saniye (çekim başlamadıysa ilk karesi). */
export const clipTime = (s: LiveShot, t: number) => s.from + Math.max(0, Math.min(t, s.end) - s.start) * s.speed;

/** Kurgu değişince izlenen kare yerinde kalır: aynı çekimin aynı anı; çekim çıktıysa aynı saniye. */
export function keepPlace(t: number, before: LiveShot[], after: LiveShot[]): number {
  const s = before[liveAt(before, t).i], n = s && after.find((x) => x.id === s.id);
  const end = after.at(-1)?.end ?? 0;
  return Math.max(0, Math.min(n ? n.start + (clipTime(s, t) - n.from) / n.speed : t, end));
}
