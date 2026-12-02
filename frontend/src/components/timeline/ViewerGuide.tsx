"use client";
/* İzleyicide seçili üst iz klibinin dönüştürme kutusu (CapCut / After Effects gibi): oynatma kafası klibin içindeyken
   klip izleyicinin üstünde önizlenir; kutuyu sürükle = konum, köşeyi sürükle = ölçek (metinde yazı boyutu). Bırakınca
   yazılır ve geri alınabilir; film yeniden birleştirilince kalıcı görüntüye girer. Önizleme yaklaşıktır (yazı tipi,
   döndürme ve solma montajda FFmpeg ile çizilir). */
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { usePanel } from "@/lib/panel";
import { fitRect } from "@/lib/safe";
import { overlayClips, type Layout } from "@/lib/timeline";
import { patchClip } from "./commands";
import { useEditing } from "./editing";

type Box = { left: number; top: number; width: number; height: number };
interface Drag {
  mode: "move" | "scale"; x0: number; y0: number; px: number; py: number; s0: number; w0: number;
  /** Son konum (state bir sonraki çizimi bekler; bırakma aynı karede gelirse ref'teki değer yazılır). */
  cur: { x: number; y: number; scale: number } | null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function ViewerGuide({ screen, pos, lay }: { screen: RefObject<HTMLDivElement | null>; pos: number | null; lay: Layout }) {
  const ed = useEditing();
  const { busy } = usePanel();
  const ref = ed.sel.length === 1 && ed.sel[0].kind === "overlay" ? ed.sel[0] : null;
  const o = ref ? ed.overlays.find((y) => y.id === ref.id) : undefined;
  const [rect, setRect] = useState<Box | null>(null);
  const [aspect, setAspect] = useState(16 / 9);
  const [live, setLive] = useState<{ x: number; y: number; scale: number } | null>(null);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    const el = screen.current;
    if (!el) return;
    const measure = () => setRect(fitRect(el.clientWidth, el.clientHeight, 16 / 9));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [screen]);
  useEffect(() => { setLive(null); setAspect(16 / 9); }, [o?.id]);

  if (!o || !rect || pos == null) return null;
  const span = overlayClips([o], lay)[0];
  if (!span || pos < span.start - 1e-3 || pos > span.end + 1e-3) return null;
  const p = o.props ?? { opacity: 1, x: 0.5, y: 0.5, fade_in_s: 0, fade_out_s: 0 };
  const text = o.kind === "text" || o.media === "text";
  const x = live?.x ?? p.x, y = live?.y ?? p.y;
  const scale = live?.scale ?? (text ? Number(p.size ?? 7) : Number(p.scale ?? 1));
  const locked = (ed.lanesCfg.locked ?? []).includes(`V${o.lane}`);

  let w: number, h: number;
  if (text) { w = 0; h = 0; }
  else if (p.fit === "cover") { w = rect.width * scale; h = rect.height * scale; }
  else {
    const bw = rect.width * scale, bh = rect.height * scale;
    w = Math.min(bw, bh * aspect); h = w / aspect;
  }
  const cx = rect.left + rect.width * x, cy = rect.top + rect.height * y;
  const align = p.align ?? "center";
  const tx = text ? (align === "left" ? "0" : align === "right" ? "-100%" : "-50%") : "-50%";

  const down = (mode: Drag["mode"]) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || busy || locked) return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const box = (e.currentTarget.closest(".vg-box") as HTMLElement | null)?.getBoundingClientRect();
    drag.current = { mode, x0: e.clientX, y0: e.clientY, px: x, py: y, s0: scale, w0: Math.max(20, box?.width ?? 100), cur: null };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
    if (d.mode === "move") d.cur = { x: clamp(d.px + dx / rect.width, -0.5, 1.5), y: clamp(d.py + dy / rect.height, -0.5, 1.5), scale: d.s0 };
    else {
      const f = Math.max(0.05, (d.w0 + dx * 2) / d.w0);              // merkezden ölçek: köşe iki kat yol alır
      d.cur = { x: d.px, y: d.py, scale: text ? clamp(d.s0 * f, 1, 40) : clamp(d.s0 * f, 0.05, 4) };
    }
    setLive(d.cur);
  };
  const up = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (d && !d.cur) move(e);                     // bırakma tek hareketle geldiyse son konum
    drag.current = null;
    const live = d?.cur;
    if (!d || !live || !ref) { setLive(null); return; }
    const before: Record<string, unknown> = { x: p.x, y: p.y }, after: Record<string, unknown> = { x: +live.x.toFixed(4), y: +live.y.toFixed(4) };
    if (d.mode === "scale") {
      if (text) { before.size = p.size ?? 7; after.size = +live.scale.toFixed(2); }
      else { before.scale = p.scale ?? 1; after.scale = +live.scale.toFixed(3); }
    }
    const label = `${text ? "Metin" : o.filename ?? "Klip"}: ${d.mode === "move" ? "konum" : "ölçek"}`;
    void ed.run(label, () => patchClip(label, ref, before, after)).then(() => setLive(null));
  };

  const style = text
    ? { left: cx, top: cy, transform: `translate(${tx}, -50%)`, fontSize: rect.height * scale / 100, color: p.color ?? "#fff",
        fontWeight: p.bold === false ? 400 : 700, textAlign: align, opacity: Math.max(0.15, Number(p.opacity)),
        background: p.box ? `${p.box_color ?? "#000000"}${Math.round((p.box_opacity ?? 0.55) * 255).toString(16).padStart(2, "0")}` : undefined,
        WebkitTextStroke: p.outline ? `${Math.max(1, rect.height * scale / 100 * Number(p.outline))}px #000` : undefined,
        textShadow: p.shadow !== false ? "0 2px 3px rgba(0,0,0,.6)" : undefined }
    : { left: cx, top: cy, width: w, height: h, transform: `translate(-50%, -50%) rotate(${Number(p.rotation ?? 0)}deg)`, opacity: Math.max(0.15, Number(p.opacity)) };

  return (
    <div className="vg" aria-hidden={false}>
      <div className={`vg-box${text ? " text" : ""}${locked ? " locked" : ""}`} style={style as React.CSSProperties}
        onPointerDown={down("move")} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setLive(null); }}
        title={locked ? `V${o.lane} kilitli` : "Sürükle: konum · köşe: ölçek (bırakınca yazılır)"} role="group" aria-label="Klibin dönüştürme kutusu">
        {text ? <span className="vg-text">{p.text || "Metin"}</span>
          : o.thumb_url ? <img src={o.thumb_url} alt="" draggable={false} onLoad={(e) => {
              const im = e.currentTarget;
              if (im.naturalWidth && im.naturalHeight) setAspect(im.naturalWidth / im.naturalHeight);
            }} /> : null}
        {!locked && <span className="vg-h" onPointerDown={down("scale")} onPointerMove={move} onPointerUp={up} aria-hidden="true" />}
        <span className="vg-tag">V{o.lane} · önizleme</span>
      </div>
    </div>
  );
}
