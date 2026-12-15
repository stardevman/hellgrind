"use client";
/* Çekim denetçisinin Kurgu sekmesi: V1'deki çekimin kurgu ayarları. Hız (CapCut gibi 0,25×–4×, ses perdesi korunur),
   ses düzeyi ve sessiz, baştan/sondan kırpma, önceki çekimden giriş geçişi. Yalnızca film yeniden birleştirilir;
   çekim yeniden üretilmez, para harcanmaz. Kurgu ekranında geri alınabilir (Cmd/Ctrl+Z). */
import { api } from "@/lib/api";
import { usePanel } from "@/lib/panel";
import { shotLength, timecode } from "@/lib/timeline";
import type { Scene, ShotEdit, TransitionType } from "@/lib/types";
import { Section } from "../ui";
import { Range, Seconds } from "./ClipPanel";
import { patchShot } from "./commands";
import { useEditingMaybe } from "./editing";
import { TRANSITIONS } from "./TransitionMenu";

export const NO_EDIT: ShotEdit = { transition: null, trim_in: 0, trim_out: 0, speed: 1, gain_db: 0, muted: false };

export function ShotEditPanel({ sc, first }: { sc: Scene; first: boolean }) {
  const ed = useEditingMaybe();
  const { busy, act, note } = usePanel();
  const e = { ...NO_EDIT, ...(sc.edit ?? {}) };
  const full = Number(sc.duration_s) || 0;
  const apply = (what: string, after: Partial<ShotEdit>) => {
    const before = Object.fromEntries(Object.keys(after).map((k) => [k, e[k as keyof ShotEdit]])) as Partial<ShotEdit>;
    const label = `${sc.scene_code}: ${what}`;
    if (ed) void ed.run(label, () => patchShot(label, sc.id, before, after));
    else void act(async () => { await api.patch(`/scenes/${sc.id}/edit`, after); note("inspector", `${label}.`, "ok"); }, "inspector");
  };
  const changed = e.speed !== 1 || e.gain_db !== 0 || e.muted || e.trim_in > 0 || e.trim_out > 0 || Boolean(e.transition);
  return (
    <>
      <p className="faint small pad">Filmdeki süre <b className="mono">{timecode(shotLength(sc))}</b> · kaynak {full.toFixed(1)} sn. Bu ayarlar yalnızca filmi değiştirir; çekim yeniden üretilmez.</p>
      <Section title="Hız" meta={`${e.speed}×`}>
        <div className="row cp-presets">
          {[0.5, 0.75, 1, 1.5, 2].map((v) => (
            <button key={v} type="button" className="btn ghost" disabled={busy} aria-pressed={e.speed === v} onClick={() => apply(`hız ${v}×`, { speed: v })}>{v}×</button>
          ))}
        </div>
        <Range label="Hız" value={e.speed} min={0.25} max={4} step={0.05} fmt={(v) => `${v.toFixed(2)}×`} disabled={busy} onCommit={(v) => apply(`hız ${v.toFixed(2)}×`, { speed: +v.toFixed(2) })} />
      </Section>
      <Section title="Ses" meta={e.muted ? "sessiz" : e.gain_db ? `${e.gain_db > 0 ? "+" : ""}${e.gain_db} dB` : undefined}>
        <Range label="Ses düzeyi" value={e.gain_db} min={-30} max={12} step={0.5} fmt={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`} disabled={busy || e.muted}
          onCommit={(v) => apply("ses düzeyi", { gain_db: v })} />
        <label className="check cp-check"><input type="checkbox" checked={e.muted} disabled={busy} onChange={(x) => apply(x.target.checked ? "sessiz" : "ses açıldı", { muted: x.target.checked })} />
          Çekimin sesini kapat (diyalog ve çekim müziği; kanallardaki sesler sürer)</label>
      </Section>
      <Section title="Kırpma" meta={e.trim_in || e.trim_out ? `${(e.trim_in + e.trim_out).toFixed(1)} sn kırpıldı` : undefined}>
        <Seconds label="Baştan" value={e.trim_in} min={0} max={Math.max(0, full - 0.2 - e.trim_out)} disabled={busy} onCommit={(v) => apply("baştan kırpma", { trim_in: +v.toFixed(3) })} />
        <Seconds label="Sondan" value={e.trim_out} min={0} max={Math.max(0, full - 0.2 - e.trim_in)} disabled={busy} onCommit={(v) => apply("sondan kırpma", { trim_out: +v.toFixed(3) })} />
        <p className="faint tiny">Zaman çizelgesinde çekimin kenarını sürükleyerek de kırpabilirsin.</p>
      </Section>
      <Section title="Giriş geçişi" meta={e.transition ? TRANSITIONS.find((t) => t.id === e.transition!.type)?.label : "kesme"}>
        {first ? <p className="faint small">İlk çekim: önünde geçiş yapılacak bir çekim yok.</p> : <>
          <label className="cp-row"><span className="cp-l">Tür</span>
            <select value={e.transition?.type ?? ""} disabled={busy} aria-label="Geçiş türü"
              onChange={(x) => apply("geçiş", { transition: x.target.value ? { type: x.target.value as TransitionType, duration: e.transition?.duration ?? 0.5 } : null })}>
              <option value="">Kesme (geçiş yok)</option>
              {TRANSITIONS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
            <span />
          </label>
          {e.transition && <Range label="Süre" value={e.transition.duration} min={0.1} max={3} step={0.05} fmt={(v) => `${v.toFixed(2)} sn`} disabled={busy}
            onCommit={(v) => apply("geçiş süresi", { transition: { type: e.transition!.type, duration: +v.toFixed(2) } })} />}
          <p className="faint tiny">Zaman çizelgesinde iki çekim arasındaki elmasa basarak da seçebilirsin.</p>
        </>}
      </Section>
      {changed && (
        <div className="row pad"><span className="grow" />
          <button type="button" className="btn ghost" disabled={busy} onClick={() => apply("kurgu ayarları sıfırlandı", { ...NO_EDIT })}>Hepsini sıfırla</button>
        </div>
      )}
    </>
  );
}
