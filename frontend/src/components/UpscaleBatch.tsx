"use client";
/* Teslim › 1080p: sekansları tikleyip birlikte büyütme. Her sekansın yanında kalan sahne sayısı ve tahmini (kuru plan,
   ağ yok); altta seçilenlerin toplamı ve tek düğme. Kuyruktaki sahneler yeniden ödenmez (arka uç plana almaz). */
import { useState } from "react";
import useSWR from "swr";
import { api } from "@/lib/api";
import { sequenceUpscales } from "@/lib/finishing";
import { POLL_MS, usePanel } from "@/lib/panel";
import { usdTr } from "@/lib/text";
import type { UpscalePlan } from "@/lib/types";
import { NoteBox } from "./ui";

export function UpscaleBatch() {
  const { ov, projectId, busy, frozen, act, note } = usePanel();
  const key = projectId ? `/projects/${projectId}/upscale?dry_run=true` : null;
  const { data: plan, mutate } = useSWR<UpscalePlan>(key, (k: string) => api.post<UpscalePlan>(k), { refreshInterval: POLL_MS * 3 });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  if (!ov) return null;
  const rows = sequenceUpscales(ov.sequences, plan);
  const chosen = rows.filter((r) => picked.has(r.id) && r.shots > 0);
  const total = Math.round(chosen.reduce((a, r) => a + r.usd, 0) * 10000) / 10000;
  const left = plan?.remaining_usd ?? null;
  const short = left != null && total > left;
  const toggle = (id: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  const start = () => act(async () => {
    const r = await api.post<UpscalePlan>(`/projects/${projectId}/upscale?sequences=${chosen.map((x) => x.id).join(",")}&expected_usd=${total}`);
    setPicked(new Set());
    await mutate();
    note("upscale", `${r.queued ?? r.items.length} sahne 1080p'ye büyütülüyor.`, "ok");
  }, "upscale");

  return (
    <>
      <div className="side-h">1080p</div>
      <ul className="queue ups" data-tour="upscale">
        {rows.map((r) => (
          <li key={r.id}>
            <input type="checkbox" aria-label={`${r.label} 1080p`} checked={picked.has(r.id) && r.shots > 0} disabled={!r.shots || busy}
              onChange={(e) => toggle(r.id, e.target.checked)} />
            <span><b>{r.label}</b><small>{r.ready ? "1080p" : [r.shots ? `${r.shots} sahne` : "", r.running ? `${r.running} sahne büyütülüyor` : ""].filter(Boolean).join(" · ")}</small></span>
            <span className="mono small">{r.ready ? "✓" : r.shots ? `~${usdTr(r.usd)}` : ""}</span>
          </li>
        ))}
      </ul>
      <div className="pad stack">
        <button className="btn primary" type="button" disabled={!chosen.length || busy || frozen || short} onClick={() => void start()}
          title={short ? `Bütçe yetmiyor: kalan ${usdTr(left)}` : undefined}>
          {chosen.length ? `Seçilenleri 1080p yap (~${usdTr(total)})` : "1080p yap"}
        </button>
        <NoteBox id="upscale" />
      </div>
    </>
  );
}

