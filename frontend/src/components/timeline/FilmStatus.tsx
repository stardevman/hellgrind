"use client";
/* Filmin kurguyla durumu (lib/filmState): başlıkta kısa rozet, birleşemediğinde ya da çekim beklediğinde zaman çizelgesinin
   üstünde nedeni ve elle birleştirme düğmesi. Film güncelse yalnızca uzunluğu yazar. */
import { api } from "@/lib/api";
import { filmLine } from "@/lib/filmState";
import { usePanel } from "@/lib/panel";
import { timecode } from "@/lib/timeline";

/** İzleyicide seçili filmin (final ya da kaba kurgu) durumu. */
export function useFilmLine() {
  const { ov, filmKind } = usePanel();
  return filmLine(ov?.film_state?.[filmKind], filmKind, ov?.scenes ?? []);
}

export function FilmBadge() {
  const { ov, filmKind } = usePanel();
  const line = useFilmLine();
  if (line?.tone === "work") return <span className="film-st work" role="status"><i aria-hidden="true" />{line.text} <span className="mono">{line.detail}</span></span>;
  const film = filmKind === "draft" ? ov?.draft_timeline : ov?.timeline;
  const name = filmKind === "draft" ? "kaba kurgu" : "film";
  return <span className={`film-st${line ? ` ${line.tone}` : ""}`}>{film ? `${name} ${timecode(film.cut?.clips?.at(-1)?.out_s ?? 0)}${line ? " (eski)" : ""}` : `${name} yok`}</span>;
}

/** Son değişiklik filme girmediyse nedeni ve çaresi; değilse hiçbir şey. */
export function FilmAlert({ noteKey }: { noteKey: string }) {
  const { projectId, filmKind, busy, act, note } = usePanel();
  const line = useFilmLine();
  if (!line?.action) return null;
  const retry = () => void act(async () => {
    await api.post(`/projects/${projectId}/assemble?rematch=false${filmKind === "draft" ? "&kind=draft" : ""}`);
    note(noteKey, `${filmKind === "draft" ? "Kaba kurgu" : "Film"} birleştirmeye alındı.`, "ok");
  }, noteKey);
  return (
    <div className={`film-alert ${line.tone}`} role={line.tone === "bad" ? "alert" : "status"}>
      <span><b>{line.text}.</b>{line.detail && <> <span className="dim">{line.detail}</span></>}</span>
      <button type="button" className="btn" disabled={busy} onClick={retry}>{line.action}</button>
    </div>
  );
}
