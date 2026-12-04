"use client";
/* Adaylar sütunu: Claude'un klip yorumu (backend quality/clip_review). Yeni klibe kendiliğinden bakar; bulguya basınca izleyici
   o saniyeyi gösterir. Yalnızca yorumdur: filme koyma ve yeniden üretme kararı yönetmenindir. */
import { api } from "@/lib/api";
import { usePanel } from "@/lib/panel";
import { atText, reviewAsk, VERDICT } from "@/lib/review";
import type { Scene, Variation } from "@/lib/types";
import { NoteBox } from "./ui";

export function ClipReview({ sc, v, onSeek }: { sc: Scene; v: Variation; onSeek: (t: number) => void }) {
  const { ov, busy, frozen, act } = usePanel();
  const cfg = ov?.project.claude_review;
  const r = v.claude ?? null;
  const ask = cfg && !frozen ? reviewAsk(r, { reason: cfg.reason, clipUsd: cfg.clip_usd }) : null;
  if (!r && !ask) return null;                              // ücretsiz mod ya da anahtar yok: yer kaplamaz
  const verdict = r?.status === "done" && r.verdict ? VERDICT[r.verdict] : null;
  return (
    <section className="cr" aria-label="Claude'un yorumu" aria-live="polite" data-tour="claude-review">
      {r && <h4>Claude{verdict && <span className={`tag ${verdict.tone}`}>{verdict.label}</span>}</h4>}
      {r?.status === "running" && <p className="faint">Klibe bakıyor…</p>}
      {verdict && <p>{r!.summary}</p>}
      {verdict && r!.findings.length > 0 && (
        <ul>{r!.findings.map((f, i) => (
          <li key={i}><button type="button" title="Klibin bu anını göster" onClick={() => onSeek(f.at_s)}>
            <time>{atText(f.at_s)}</time><span>{f.text}</span></button></li>
        ))}</ul>
      )}
      {verdict && r!.suggestion && <p className="cr-fix"><b>Öneri:</b> {r!.suggestion}</p>}
      {verdict && r!.outdated && <p className="faint">Sahnenin metni bu yorumdan sonra değişti.</p>}
      {(r?.status === "failed" || r?.status === "skipped") && <p className="faint">{r.error || "Yorum yazılamadı."}</p>}
      {ask && <button type="button" className="btn ghost" disabled={busy}
        onClick={() => act(() => api.post(`/scenes/${sc.id}/claude-review?variation_id=${v.id}`), "claude")}>{ask}</button>}
      <NoteBox id="claude" />
    </section>
  );
}
