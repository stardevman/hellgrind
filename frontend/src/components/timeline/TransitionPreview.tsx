"use client";
/* Geçişin canlı önizlemesi: iki çekimin filme giren gerçek kareleri, montajın formülüyle (lib/xfade) karıştırılır. Film yeniden
   birleşmeden, geçişin üzerine gelince hemen oynar; sessizdir ve döngüdedir. type null: düz kesme. Hareketi azalt ayarında
   geçişin ortası durağan gösterilir. */
import { useEffect, useRef, useState } from "react";
import { posterOf } from "@/lib/media";
import { shotWindow } from "@/lib/timeline";
import { xfade } from "@/lib/xfade";
import type { Scene, TransitionType } from "@/lib/types";

const W = 384, H = 216;
const LEAD = 0.6, TAIL = 0.6, REST = 0.4;            // sn: geçişin öncesi ve sonrası, döngüler arası bekleme

/** Kareyi 16:9 alana sığdırarak çizer (montajdaki gibi kenarlar siyah). */
function paint(ctx: CanvasRenderingContext2D, v: HTMLVideoElement) {
  const k = Math.min(W / (v.videoWidth || W), H / (v.videoHeight || H)), w = v.videoWidth * k, h = v.videoHeight * k;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
}
const loaded = (v: HTMLVideoElement) => new Promise<void>((done) => {
  if (v.readyState >= 2) done(); else v.addEventListener("loadeddata", () => done(), { once: true });
});
const seek = (v: HTMLVideoElement, t: number) => new Promise<void>((done) => {
  if (!v.seeking && Math.abs(v.currentTime - t) < 0.02) { done(); return; }
  v.addEventListener("seeked", () => done(), { once: true });
  v.currentTime = Math.max(0, t);
});

export function TransitionPreview({ prev, cur, type, duration }: { prev: Scene; cur: Scene; type: TransitionType | null; duration: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const va = useRef<HTMLVideoElement>(null), vb = useRef<HTMLVideoElement>(null);
  const live = useRef({ prev, cur, type, duration });
  const replay = useRef<(() => void) | null>(null);
  const [failed, setFailed] = useState(false);
  const srcA = prev.final_url ?? prev.draft_url, srcB = cur.final_url ?? cur.draft_url;

  useEffect(() => {
    const a = va.current, b = vb.current, view = canvas.current?.getContext("2d");
    const scratch = document.createElement("canvas");
    scratch.width = W;
    scratch.height = H;
    const pad = scratch.getContext("2d", { willReadFrequently: true });
    if (!a || !b || !view || !pad) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const out = view.createImageData(W, H);
    const pixels = (v: HTMLVideoElement) => { paint(pad, v); return pad.getImageData(0, 0, W, H).data; };
    const mix = (p: number) => { xfade(live.current.type ?? "fade", pixels(a), pixels(b), out.data, W, H, p); view.putImageData(out, 0, 0); };
    let turn = 0, raf = 0, rest = 0;                       // turn: yeni bir geçiş seçilince önceki oynatma bırakılır
    const stop = () => { turn++; cancelAnimationFrame(raf); window.clearTimeout(rest); a.pause(); b.pause(); };
    const play = async () => {
      stop();
      const me = turn;
      await Promise.all([loaded(a), loaded(b)]);
      if (me !== turn) return;
      const { prev: p, cur: c, type: kind, duration: dur } = live.current;
      const A = shotWindow(p, a.duration), B = shotWindow(c, b.duration);
      const d = kind ? dur : 0, lead = Math.min(LEAD, Math.max(0, (A.to - A.from) / A.speed - d));
      if (calm) {
        await Promise.all([seek(a, A.to - d / 2 * A.speed - 0.05), seek(b, B.from + d / 2 * B.speed)]);
        if (me === turn) { if (kind) mix(0.5); else paint(view, b); }
        return;
      }
      await Promise.all([seek(a, A.to - (d + lead) * A.speed), seek(b, B.from)]);
      if (me !== turn) return;
      a.playbackRate = A.speed;
      b.playbackRate = B.speed;
      await a.play().catch(() => {});
      const t0 = performance.now();
      const tick = () => {
        if (me !== turn) return;
        const t = (performance.now() - t0) / 1000 - lead;                // 0: geçişin (ya da kesmenin) anı
        if (t >= 0 && b.paused) void b.play().catch(() => {});
        if (t < 0) paint(view, a); else if (t < d) mix(t / d); else paint(view, b);
        if (t < d + TAIL) raf = requestAnimationFrame(tick);
        else { a.pause(); b.pause(); rest = window.setTimeout(() => void play(), REST * 1000); }
      };
      raf = requestAnimationFrame(tick);
    };
    replay.current = () => void play();
    void play();
    return () => { replay.current = null; stop(); };
  }, [srcA, srcB]);

  useEffect(() => { live.current = { prev, cur, type, duration }; });
  useEffect(() => { replay.current?.(); }, [type, duration]);

  if (!srcA || !srcB || failed) {
    return <div className="trans-prev empty"><p className="faint tiny">{failed ? "Çekimlerin videosu açılamadı." : "Önizleme için iki çekimin de videosu gerekir."}</p></div>;
  }
  return (
    <div className="trans-prev" style={{ backgroundImage: `url(${posterOf(prev) ?? ""})` }}>
      <canvas ref={canvas} width={W} height={H} role="img" aria-label="Geçişin önizlemesi" />
      <video ref={va} src={srcA} muted playsInline preload="auto" onError={() => setFailed(true)} aria-hidden="true" tabIndex={-1} />
      <video ref={vb} src={srcB} muted playsInline preload="auto" onError={() => setFailed(true)} aria-hidden="true" tabIndex={-1} />
    </div>
  );
}
