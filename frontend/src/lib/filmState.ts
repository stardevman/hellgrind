/* Filmin kurguyla durumu, yönetmene söylenecek biçimde: güncelleniyor, birleşemedi ya da bitmeyen çekimleri bekliyor.
   Kurgu ekranındaki her değişiklik filmi arka planda yeniden birleştirir; bu durum görünmezse değişiklik (ör. geçiş) "çalışmıyor"
   sanılır. Saf fonksiyon (tests/filmState.test.ts). */
import type { FilmKind } from "./panel";
import type { FilmState, Scene } from "./types";

export interface FilmLine {
  tone: "work" | "bad" | "wait";
  text: string; detail?: string;
  /** Elle birleştirme düğmesinin metni (güncellenirken yok). */
  action?: string;
}

/** Film kurguyla aynıysa null. */
export function filmLine(st: FilmState | undefined, kind: FilmKind, scenes: Pick<Scene, "scene_code" | "status" | "in_cut">[], now = Date.now()): FilmLine | null {
  if (!st) return null;
  const film = kind === "draft" ? "Kaba kurgu" : "Film";
  if (st.updating) {
    const s = Math.max(0, Math.round(now / 1000 - (st.since ?? now / 1000)));
    return { tone: "work", text: `${film} güncelleniyor`, detail: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` };
  }
  if (st.error) return { tone: "bad", text: `Son değişiklikler filme girmedi: ${film.toLocaleLowerCase("tr")} birleştirilemedi`, detail: st.error, action: "Yeniden birleştir" };
  if (st.waiting) {
    const open = scenes.filter((x) => x.in_cut !== false && x.status !== "done").map((x) => x.scene_code);
    const names = open.slice(0, 6).join(", ") + (open.length > 6 ? ` ve ${open.length - 6} çekim daha` : "");
    return open.length
      ? { tone: "wait", text: `Son değişiklikler henüz filmde değil: ${open.length} çekim bitmedi, bitince kendiliğinden girer`, detail: names, action: "Bitenlerle şimdi birleştir" }
      : { tone: "wait", text: "Son değişiklikler henüz filmde değil", action: "Şimdi birleştir" };
  }
  return null;
}
