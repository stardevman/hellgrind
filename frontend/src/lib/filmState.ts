/* Filmin kurguyla durumu, yönetmene söylenecek biçimde: güncelleniyor, birleşemedi ya da bitmeyen çekimleri bekliyor.
   Kurgu ekranındaki her değişiklik filmi arka planda yeniden birleştirir; bu durum görünmezse değişiklik (ör. geçiş) "çalışmıyor"
   sanılır. Kurgu başlığında yalnızca kısa bir yazı durur (filmBadge); nedeni ve elle birleştirme Teslim sayfasındadır.
   Saf fonksiyonlar (tests/filmState.test.ts). */
import type { FilmKind } from "./panel";
import { timecode } from "./timeline";
import type { FilmState, Scene } from "./types";

export interface FilmLine {
  tone: "work" | "bad" | "wait";
  text: string; detail?: string;
}

/** Film kurguyla aynıysa null. */
export function filmLine(st: FilmState | undefined, kind: FilmKind, scenes: Pick<Scene, "scene_code" | "status" | "in_cut">[], now = Date.now()): FilmLine | null {
  if (!st) return null;
  const film = kind === "draft" ? "Kaba kurgu" : "Film";
  if (st.updating) {
    const s = Math.max(0, Math.round(now / 1000 - (st.since ?? now / 1000)));
    return { tone: "work", text: `${film} güncelleniyor`, detail: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` };
  }
  if (st.error) return { tone: "bad", text: `Son değişiklikler filme girmedi: ${film.toLocaleLowerCase("tr")} birleştirilemedi`, detail: st.error };
  if (st.waiting) {
    const open = scenes.filter((x) => x.in_cut !== false && x.status !== "done").map((x) => x.scene_code);
    const names = open.slice(0, 6).join(", ") + (open.length > 6 ? ` ve ${open.length - 6} çekim daha` : "");
    return open.length
      ? { tone: "wait", text: `Son değişiklikler henüz filmde değil: ${open.length} çekim bitmedi, bitince kendiliğinden girer`, detail: names }
      : { tone: "wait", text: "Son değişiklikler henüz filmde değil" };
  }
  return null;
}

/** Kurgu başlığındaki kısa yazı; length: birleştirilmiş filmin saniyesi (film yoksa null). */
export function filmBadge(line: FilmLine | null, kind: FilmKind, length: number | null): { tone: FilmLine["tone"] | ""; text: string } {
  const film = kind === "draft" ? "Kaba kurgu" : "Film";
  if (line?.tone === "work") return { tone: "work", text: line.text };
  if (line?.tone === "bad") return { tone: "bad", text: `${film} birleştirilemedi` };
  if (length == null) return { tone: "", text: `${film} henüz yok` };
  return line ? { tone: "wait", text: `${film} eski` } : { tone: "", text: `${film} ${timecode(length)}` };
}

/** Teslim'deki tek birleştirme düğmesinin isteği. Var olan filme bekleyen ya da yarım kalan değişiklik işlenirken otomatik
    renk eşleme turu açılmaz (çekimler yeniden renklendirilmez). */
export function assembleQuery(kind: FilmKind, line: FilmLine | null, hasFilm: boolean): string {
  if (kind === "draft") return "?kind=draft";
  return line && hasFilm ? "?rematch=false" : "";
}
