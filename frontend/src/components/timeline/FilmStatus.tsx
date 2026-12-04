"use client";
/* Filmin kurguyla durumu (lib/filmState): Kurgu başlığında kısa bir yazı (tıklamak Teslim'i açar), Teslim'de nedeni.
   Birleştirme düğmesi yalnızca Teslim sayfasındadır (yönetmen kararı 2026-12-04). */
import { filmBadge, filmLine } from "@/lib/filmState";
import { usePanel } from "@/lib/panel";

/** İzleyicide seçili filmin (final ya da kaba kurgu) durumu. */
export function useFilmLine() {
  const { ov, filmKind } = usePanel();
  return filmLine(ov?.film_state?.[filmKind], filmKind, ov?.scenes ?? []);
}

export function FilmBadge() {
  const { ov, filmKind, setPage } = usePanel();
  const line = useFilmLine();
  const film = filmKind === "draft" ? ov?.draft_timeline : ov?.timeline;
  const b = filmBadge(line, filmKind, film ? film.cut?.clips?.at(-1)?.out_s ?? 0 : null);
  const why = line && line.tone !== "work" ? `${line.text}${line.detail ? ` (${line.detail})` : ""}. ` : "";
  return (
    <button type="button" className={`film-st ${b.tone}`} title={`${why}Teslim sayfasını aç: film orada birleştirilir ve indirilir`} onClick={() => setPage("deliver")}>
      {b.tone === "work" && <i aria-hidden="true" />}{b.text}{b.tone === "work" && <span className="mono">{line?.detail}</span>}
    </button>
  );
}

/** Teslim: son değişiklik filme girmediyse nedeni; değilse hiçbir şey. Çaresi üstündeki birleştirme düğmesidir. */
export function FilmAlert() {
  const line = useFilmLine();
  if (!line || line.tone === "work") return null;
  return (
    <div className={`film-alert ${line.tone}`} role={line.tone === "bad" ? "alert" : "status"}>
      <span><b>{line.text}.</b>{line.detail && <> <span className="dim">{line.detail}</span></>}</span>
    </div>
  );
}
