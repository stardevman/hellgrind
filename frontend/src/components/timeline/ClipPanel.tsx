"use client";
/* Seçili klibin özellikleri (Kurgu ekranının sağ paneli; Premiere'de Effect Controls, CapCut'ta sağ panel):
   - Ses kanalı: zaman, süre, ses düzeyi, giriş/çıkış solması, aç/kapat.
   - Görsel/video: zaman, süre, kaynak girişi, opaklık, ölçek, konum, döndürme, sığdır/doldur, solma, aç/kapat.
   - Metin: yazı, boyut, renk, kalın, hizalama, kutu, kontur, gölge, opaklık, konum, solma.
   Değişiklik bırakınca (kaydırıcıda) ya da alandan çıkınca yazılır, geri alınabilir; film yeniden birleştirilir. */
import { useEffect, useState, type ReactNode } from "react";
import { MIN_CLIP, editClips, overlayPayload, refKey, trackBefore, trackPayload, type ClipRef, type EditClip } from "@/lib/edit";
import { usePanel } from "@/lib/panel";
import { overlayClips, timecode, type Layout, type OverlayProps } from "@/lib/timeline";
import { lanesOf } from "@/lib/timelineDrop";
import type { TimelineTrack } from "@/lib/types";
import { Icon } from "../icons";
import { deleteClip, patchClip } from "./commands";
import { useEditing } from "./editing";

type Body = Record<string, unknown>;

/** Kaydırıcı: sürüklerken yerel değer, bırakınca (ya da klavyeyle değiştirince) yazılır. */
export function Range({ label, value, min, max, step, fmt, onCommit, disabled }: {
  label: string; value: number; min: number; max: number; step: number; fmt: (v: number) => string; onCommit: (v: number) => void; disabled?: boolean;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { if (Math.abs(v - value) > 1e-9) onCommit(v); };
  return (
    <label className="cp-row">
      <span className="cp-l">{label}</span>
      <input type="range" min={min} max={max} step={step} value={v} disabled={disabled} aria-label={label}
        onChange={(e) => setV(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
      <output className="mono">{fmt(v)}</output>
    </label>
  );
}

/** Sayı alanı (saniye): Enter ya da alandan çıkınca yazılır. */
export function Seconds({ label, value, min, max, onCommit, disabled }: {
  label: string; value: number; min: number; max?: number; onCommit: (v: number) => void; disabled?: boolean;
}) {
  const [v, setV] = useState(value.toFixed(2));
  useEffect(() => setV(value.toFixed(2)), [value]);
  const commit = () => {
    const n = Number(v.replace(",", "."));
    if (!Number.isFinite(n)) { setV(value.toFixed(2)); return; }
    const c = Math.max(min, max != null ? Math.min(max, n) : n);
    if (Math.abs(c - value) > 1e-6) onCommit(c); else setV(value.toFixed(2));
  };
  return (
    <label className="cp-row">
      <span className="cp-l">{label}</span>
      <input type="text" inputMode="decimal" value={v} disabled={disabled} aria-label={`${label} (saniye)`}
        onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
      <output className="mono faint">{timecode(Number(v.replace(",", ".")) || 0)}</output>
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <fieldset className="cp-sec"><legend>{title}</legend>{children}</fieldset>;
}

const pct = (v: number) => `%${Math.round(v * 100)}`;
const sec = (v: number) => `${v.toFixed(1)} sn`;

export function ClipPanel({ refItem, lay, pos }: { refItem: ClipRef; lay: Layout; pos: number | null }) {
  const { busy } = usePanel();
  const ed = useEditing();
  const overlay = refItem.kind === "overlay" ? ed.overlays.find((o) => o.id === refItem.id) : undefined;
  const audio = refItem.kind === "track"
    ? [...lay.dialogue, ...lay.music, ...lay.effects, ...Object.values(lay.extra).flat()].find((c) => c.track?.id === refItem.id) : undefined;
  const track: TimelineTrack | undefined = audio?.track;
  const clip: EditClip | undefined = editClips(lay, overlayClips(ed.overlays, lay)).find((c) => refKey(c.ref) === refKey(refItem));
  const [text, setText] = useState(overlay?.props?.text ?? "");
  useEffect(() => setText(overlay?.props?.text ?? ""), [overlay?.props?.text]);
  if (!clip || (!overlay && !track)) {
    return (
      <section className="pnl insp clip-panel" aria-label="Klip"><header className="pnl-h"><h2>Klip</h2><span className="grow" />
        <button type="button" className="btn ghost icon-btn" aria-label="Kapat" onClick={() => ed.setSel([])}><Icon.close /></button></header>
        <p className="empty">Klip bulunamadı (silinmiş olabilir).</p></section>
    );
  }
  const lanes = lanesOf(ed.lanesCfg, { overlays: overlay ? [overlay.lane] : [], audio: [] });
  const lane = [...lanes.video, ...lanes.audio].find((l) => l.id === clip.lane) ?? { id: clip.lane, video: !track, n: Number(clip.lane.slice(1)) };
  const locked = (ed.lanesCfg.locked ?? []).includes(clip.lane);
  const off = busy || locked;
  const label = (what: string) => `${clip.label}: ${what}`;

  const setProps = (what: string, after: Partial<OverlayProps> & { enabled?: boolean }) => {
    const props = { ...(overlay?.props ?? {}), enabled: overlay?.enabled !== false } as Record<string, unknown>;
    const before = Object.fromEntries(Object.keys(after).map((k) => [k, props[k] ?? null]));
    void ed.run(label(what), () => patchClip(label(what), refItem, before as Body, after as Body));
  };
  const setTrack = (what: string, after: Body) => {
    const before = Object.fromEntries(Object.keys(after).map((k) => [k, k === "enabled" ? track?.enabled !== false : (track as unknown as Body)[k] ?? null]));
    void ed.run(label(what), () => patchClip(label(what), refItem, before, after));
  };
  const setTime = (what: string, next: { start: number; end: number }) => {
    const n = { start: next.start, end: Math.max(next.start + MIN_CLIP, next.end), inS: clip.inS, openEnd: false };
    const before = track ? trackBefore(track) : { start_s: overlay!.start_s, duration_s: overlay!.duration_s, lane: overlay!.lane, sequence_id: overlay!.sequence_id };
    const after = track ? trackPayload(track, n, lane, lay) : overlayPayload(overlay!.sequence_id, n, lane, lay, clip.media);
    void ed.run(label(what), () => patchClip(label(what), refItem, before, after));
  };
  const enabled = track ? track.enabled !== false : overlay?.enabled !== false;
  const p = overlay?.props ?? ({ opacity: 1, x: 0.5, y: 0.5, fade_in_s: 0, fade_out_s: 0 } as OverlayProps);
  const kind = clip.media === "text" ? "Metin" : clip.media === "image" ? "Görsel" : clip.media === "video" ? "Video" : "Ses";
  const maxLen = clip.sourceS != null ? clip.sourceS - clip.inS : undefined;

  return (
    <section className="pnl insp clip-panel" aria-label="Klip özellikleri" data-tour="clip-panel">
      <header className="pnl-h">
        <h2 className="cp-title">{kind}: {clip.label}</h2>
        <span className="meta mono">{clip.lane}</span><span className="grow" />
        <button type="button" className="btn ghost icon-btn" aria-label="Seçimi kaldır" title="Seçimi kaldır (Esc)" onClick={() => ed.setSel([])}><Icon.close /></button>
      </header>
      <div className="pnl-b cp">
        {locked && <p className="warn small pad">{clip.lane} kilitli: değiştirmek için iz başlığındaki kilidi aç.</p>}
        <Section title="Zaman">
          <Seconds label="Başlangıç" value={clip.start} min={0} disabled={off} onCommit={(v) => setTime("başlangıç", { start: v, end: v + (clip.end - clip.start) })} />
          <Seconds label="Süre" value={clip.end - clip.start} min={MIN_CLIP} max={maxLen} disabled={off} onCommit={(v) => setTime("süre", { start: clip.start, end: clip.start + v })} />
          {(clip.media === "audio" || clip.media === "video") && (
            <p className="faint tiny">Kaynak girişi <span className="mono">{timecode(clip.inS)}</span>{clip.sourceS != null && <> · dosya <span className="mono">{timecode(clip.sourceS)}</span></>} · kenarı sürükleyerek kırp</p>
          )}
          <label className="check cp-check"><input type="checkbox" checked={enabled} disabled={off}
            onChange={(e) => (track ? setTrack(e.target.checked ? "açıldı" : "kapatıldı", { enabled: e.target.checked }) : setProps(e.target.checked ? "açıldı" : "kapatıldı", { enabled: e.target.checked }))} />
            Filme girsin (kapalı klip zaman çizelgesinde kalır ama filme girmez)</label>
        </Section>

        {track && (
          <Section title="Ses">
            <Range label="Ses düzeyi" value={Number(track.gain_db)} min={-40} max={12} step={0.5} fmt={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`} disabled={off}
              onCommit={(v) => setTrack("ses düzeyi", { gain_db: v })} />
            <Range label="Giriş solması" value={Number(track.fade_in_s)} min={0} max={10} step={0.1} fmt={sec} disabled={off} onCommit={(v) => setTrack("giriş solması", { fade_in_s: v })} />
            <Range label="Çıkış solması" value={Number(track.fade_out_s)} min={0} max={10} step={0.1} fmt={sec} disabled={off} onCommit={(v) => setTrack("çıkış solması", { fade_out_s: v })} />
            <p className="faint tiny">Diyalog çalarken müzik ve efektler kendiliğinden kısılır (ducking).</p>
          </Section>
        )}

        {overlay && clip.media === "text" && (
          <Section title="Yazı">
            <textarea className="cp-text" rows={3} maxLength={500} value={text} disabled={off} aria-label="Metin"
              onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim() && text !== p.text) setProps("yazı", { text }); }}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.target as HTMLTextAreaElement).blur(); }} />
            <Range label="Boyut" value={Number(p.size ?? 7)} min={2} max={30} step={0.5} fmt={(v) => `%${v}`} disabled={off} onCommit={(v) => setProps("yazı boyutu", { size: v })} />
            <div className="cp-row"><span className="cp-l">Renk</span>
              <input type="color" value={p.color ?? "#ffffff"} disabled={off} aria-label="Yazı rengi" onChange={(e) => setProps("yazı rengi", { color: e.target.value })} />
              <label className="check"><input type="checkbox" checked={p.bold !== false} disabled={off} onChange={(e) => setProps("kalınlık", { bold: e.target.checked })} />Kalın</label>
              <label className="check"><input type="checkbox" checked={p.shadow !== false} disabled={off} onChange={(e) => setProps("gölge", { shadow: e.target.checked })} />Gölge</label>
            </div>
            <div className="cp-row"><span className="cp-l">Hizala</span>
              <div className="seg" role="group" aria-label="Hizalama">
                {(["left", "center", "right"] as const).map((a) => (
                  <button key={a} type="button" disabled={off} aria-pressed={(p.align ?? "center") === a} onClick={() => setProps("hizalama", { align: a })}>
                    {a === "left" ? "Sol" : a === "center" ? "Orta" : "Sağ"}</button>
                ))}
              </div>
            </div>
            <div className="cp-row"><span className="cp-l">Kutu</span>
              <label className="check"><input type="checkbox" checked={Boolean(p.box)} disabled={off} onChange={(e) => setProps("kutu", { box: e.target.checked })} />Arka plan</label>
              <input type="color" value={p.box_color ?? "#000000"} disabled={off || !p.box} aria-label="Kutu rengi" onChange={(e) => setProps("kutu rengi", { box_color: e.target.value })} />
            </div>
            {p.box && <Range label="Kutu opaklığı" value={Number(p.box_opacity ?? 0.55)} min={0} max={1} step={0.05} fmt={pct} disabled={off} onCommit={(v) => setProps("kutu opaklığı", { box_opacity: v })} />}
            <Range label="Kontur" value={Number(p.outline ?? 0)} min={0} max={0.2} step={0.01} fmt={(v) => (v ? `${Math.round(v * 100)}` : "yok")} disabled={off} onCommit={(v) => setProps("kontur", { outline: v })} />
          </Section>
        )}

        {overlay && (
          <Section title="Görünüm">
            <Range label="Opaklık" value={Number(p.opacity)} min={0} max={1} step={0.01} fmt={pct} disabled={off} onCommit={(v) => setProps("opaklık", { opacity: v })} />
            {clip.media !== "text" && <>
              <Range label="Ölçek" value={Number(p.scale ?? 1)} min={0.05} max={3} step={0.01} fmt={pct} disabled={off} onCommit={(v) => setProps("ölçek", { scale: v })} />
              <Range label="Döndürme" value={Number(p.rotation ?? 0)} min={-180} max={180} step={1} fmt={(v) => `${Math.round(v)}°`} disabled={off} onCommit={(v) => setProps("döndürme", { rotation: v })} />
              <div className="cp-row"><span className="cp-l">Yerleşim</span>
                <div className="seg" role="group" aria-label="Sığdırma">
                  <button type="button" disabled={off} aria-pressed={(p.fit ?? "contain") === "contain"} title="Kareye sığdır (kenarlar boş kalabilir)" onClick={() => setProps("sığdır", { fit: "contain" })}>Sığdır</button>
                  <button type="button" disabled={off} aria-pressed={p.fit === "cover"} title="Kareyi doldur (taşan kırpılır)" onClick={() => setProps("doldur", { fit: "cover" })}>Doldur</button>
                </div>
              </div>
            </>}
            <Range label="Yatay konum" value={Number(p.x)} min={0} max={1} step={0.01} fmt={pct} disabled={off} onCommit={(v) => setProps("konum", { x: v })} />
            <Range label="Dikey konum" value={Number(p.y)} min={0} max={1} step={0.01} fmt={pct} disabled={off} onCommit={(v) => setProps("konum", { y: v })} />
            <div className="cp-row cp-presets"><span className="cp-l">Hazır</span>
              {clip.media === "text" ? <>
                <button type="button" className="btn ghost" disabled={off} onClick={() => setProps("konum", { x: 0.5, y: 0.12 })}>Üst</button>
                <button type="button" className="btn ghost" disabled={off} onClick={() => setProps("konum", { x: 0.5, y: 0.5 })}>Orta</button>
                <button type="button" className="btn ghost" disabled={off} onClick={() => setProps("konum", { x: 0.5, y: 0.85 })}>Alt yazı</button>
              </> : <>
                <button type="button" className="btn ghost" disabled={off} onClick={() => setProps("tam ekran", { x: 0.5, y: 0.5, scale: 1, rotation: 0, fit: "cover" })}>Tam ekran</button>
                <button type="button" className="btn ghost" disabled={off} onClick={() => setProps("köşe", { x: 0.82, y: 0.18, scale: 0.28, fit: "contain" })}>Sağ üst</button>
                <button type="button" className="btn ghost" disabled={off} onClick={() => setProps("köşe", { x: 0.82, y: 0.8, scale: 0.28, fit: "contain" })}>Sağ alt</button>
                <button type="button" className="btn ghost" disabled={off} onClick={() => setProps("ortala", { x: 0.5, y: 0.5 })}>Ortala</button>
              </>}
            </div>
            <Range label="Giriş solması" value={Number(p.fade_in_s)} min={0} max={5} step={0.1} fmt={sec} disabled={off} onCommit={(v) => setProps("giriş solması", { fade_in_s: v })} />
            <Range label="Çıkış solması" value={Number(p.fade_out_s)} min={0} max={5} step={0.1} fmt={sec} disabled={off} onCommit={(v) => setProps("çıkış solması", { fade_out_s: v })} />
            <p className="faint tiny">İzleyicide kutuyu sürükleyerek de taşıyabilir, köşesinden ölçekleyebilirsin.</p>
          </Section>
        )}

        <div className="row pad">
          <button type="button" className="btn ghost" disabled={off || pos == null || !(pos > clip.start && pos < clip.end)}
            title="Oynatma kafasında böl (Cmd/Ctrl+K)" onClick={() => ed.actions.current.split?.()}>
            <Icon.split />Böl</button>
          <span className="grow" />
          <button type="button" className="btn ghost danger" disabled={off} onClick={() => void ed.run(`${clip.label} silindi`, async () => {
            const c = await deleteClip(`${clip.label} silindi`, refItem);
            ed.setSel([]);
            return c;
          })}><Icon.trash />Sil</button>
        </div>
      </div>
    </section>
  );
}

