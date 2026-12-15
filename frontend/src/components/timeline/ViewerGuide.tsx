"use client";
/* İzleyicide seçili üst iz klibinin dönüştürme kutusu (CapCut / After Effects gibi): oynatma kafası klibin içindeyken kutuyu
   sürükle = konum, köşeyi sürükle = ölçek (metinde yazı boyutu). Bırakınca yazılır ve geri alınabilir. Klibin görüntüsü filmde
   ya da anında çizilen katmandadır (LiveOverlays); ikisi de yoksa (çekim modu, eski film) kutunun içinde önizlenir. */
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from "react";
import { usePanel } from "@/lib/panel";
import { overlayClips, type Layout } from "@/lib/timeline";
import { patchClip } from "./commands";
import { useEditing } from "./editing";
import { isText, overlayStyle, useFrameRect, type Moved } from "./LiveOverlays";

interface Drag {
  mode: "move" | "scale"; x0: number; y0: number; px: number; py: number; s0: number; w0: number;
  /** Son konum (state bir sonraki çizimi bekler; bırakma aynı karede gelirse ref'teki değer yazılır). */
  cur: { x: number; y: number; scale: number } | null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function ViewerGuide({ screen, pos, lay, picture, moved, setMoved }: {
  screen: RefObject<HTMLDivElement | null>; pos: number | null; lay: Layout;
  /** Klibin görüntüsü kutunun içinde çizilsin. */
  picture: boolean;
  moved: Moved | null; setMoved: (m: Moved | null) => void;
}) {
  const ed = useEditing();
  const { busy, refresh } = usePanel();
  const ref = ed.sel.length === 1 && ed.sel[0].kind === "overlay" ? ed.sel[0] : null;
  const o = ref ? ed.overlays.find((y) => y.id === ref.id) : undefined;
  const rect = useFrameRect(screen);
  const [aspect, setAspect] = useState(16 / 9);
  const drag = useRef<Drag | null>(null);
  const last = useRef(0);                                  // son bırakma: önceki yazma bitince yeni sürükleme silinmesin
  useEffect(() => { setMoved(null); setAspect(16 / 9); }, [o?.id, setMoved]);

  if (!o || !rect || pos == null) return null;
  const span = overlayClips([o], lay)[0];
  if (!span || pos < span.start - 1e-3 || pos > span.end + 1e-3) return null;
  const p = o.props ?? { opacity: 1, x: 0.5, y: 0.5, fade_in_s: 0, fade_out_s: 0 };
  const text = isText(o);
  const at = moved?.id === o.id ? moved : null;
  const x = at?.x ?? p.x, y = at?.y ?? p.y;
  const scale = at?.scale ?? (text ? Number(p.size ?? 7) : Number(p.scale ?? 1));
  const locked = (ed.lanesCfg.locked ?? []).includes(`V${o.lane}`);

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
    setMoved({ id: o.id, ...d.cur });
  };
  const up = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (d && !d.cur) move(e);                     // bırakma tek hareketle geldiyse son konum
    drag.current = null;
    const live = d?.cur;
    if (!d || !live || !ref) { setMoved(null); return; }
    const before: Record<string, unknown> = { x: p.x, y: p.y }, after: Record<string, unknown> = { x: +live.x.toFixed(4), y: +live.y.toFixed(4) };
    if (d.mode === "scale") {
      if (text) { before.size = p.size ?? 7; after.size = +live.scale.toFixed(2); }
      else { before.scale = p.scale ?? 1; after.scale = +live.scale.toFixed(3); }
    }
    const mine = ++last.current;
    const label = `${text ? "Metin" : o.filename ?? "Klip"}: ${d.mode === "move" ? "konum" : "ölçek"}`;
    void ed.run(label, () => patchClip(label, ref, before, after)).then(() => refresh())
      .finally(() => { if (mine === last.current && !drag.current) setMoved(null); });      // yeni yer okununca: eski yerine atlamasın
  };

  const style: CSSProperties = { ...overlayStyle(o, rect, aspect, moved), ...(picture ? { opacity: Math.max(0.15, Number(p.opacity)) }
    : text ? { color: "transparent", background: "none", textShadow: "none", WebkitTextStroke: "0" } : {}) };

  return (
    <div className="vg" aria-hidden={false}>
      <div className={`vg-box${text ? " text" : ""}${locked ? " locked" : ""}`} style={style}
        onPointerDown={down("move")} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setMoved(null); }}
        title={locked ? `V${o.lane} kilitli` : "Sürükle: konum · köşe: ölçek (bırakınca yazılır)"} role="group" aria-label="Klibin dönüştürme kutusu">
        {text ? <span className="vg-text">{p.text || "Metin"}</span>
          : o.thumb_url ? <img src={o.thumb_url} alt="" draggable={false} style={picture ? undefined : { visibility: "hidden" }} onLoad={(e) => {
              const im = e.currentTarget;
              if (im.naturalWidth && im.naturalHeight) setAspect(im.naturalWidth / im.naturalHeight);
            }} /> : null}
        {!locked && <span className="vg-h" onPointerDown={down("scale")} onPointerMove={move} onPointerUp={up} aria-hidden="true" />}
        <span className="vg-tag">V{o.lane}{picture ? " · önizleme" : ""}</span>
      </div>
    </div>
  );
}
