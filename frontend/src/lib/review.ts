/* Claude'un klip yorumu: küçük resimdeki işaret, saniye ve düğme. Saf fonksiyonlar (tests/review.test.ts). */
import type { ClaudeReview } from "./types";

export const VERDICT = {
  good: { label: "Uygun", tone: "ok" }, minor: { label: "Küçük kusur", tone: "warn" }, bad: { label: "Sorunlu", tone: "bad" },
} as const;

/** Küçük resmin köşesindeki nokta; yorum yoksa ya da yapılamadıysa hiçbir şey. */
export function reviewMark(r: ClaudeReview | null | undefined): { tone: string; title: string } | null {
  if (r?.status === "running") return { tone: "work", title: "Claude klibe bakıyor" };
  if (r?.status !== "done" || !r.verdict) return null;
  return { tone: VERDICT[r.verdict].tone, title: `Claude: ${VERDICT[r.verdict].label}. ${r.summary ?? ""}`.trim() };
}

export const atText = (s: number) => `${(Math.round(s * 10) / 10).toString().replace(".", ",")} sn`;

/** Yaklaşık fiyat, kuruşa yuvarlanmış (~0,05 $). */
export const about = (usd: number) => `~${Math.max(0.01, usd).toFixed(2).replace(".", ",")} $`;

/** Yorumun altındaki düğme. Güncel yorumu olan klipte ve Claude çağrılamıyorken yoktur. */
export function reviewAsk(r: ClaudeReview | null | undefined, x: { reason: string | null; clipUsd: number }): string | null {
  if (x.reason || r?.status === "running" || (r?.status === "done" && !r.outdated)) return null;
  const price = ` (${about(x.clipUsd)})`;
  return !r ? `Claude'a kontrol ettir${price}` : `Yeniden kontrol ettir${price}`;
}
