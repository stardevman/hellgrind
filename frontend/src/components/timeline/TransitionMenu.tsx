"use client";
/* İki çekim arasındaki geçiş: kesmenin üstündeki elmasa basınca açılır. Geçiş, sonraki çekimi öncekinin son karelerinin
   üstüne bindirir (film geçiş süresi kadar kısalır); montajda FFmpeg xfade ile uygulanır. */
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TransitionType } from "@/lib/types";
import { useDismiss } from "../ui";

export const TRANSITIONS: { id: TransitionType; label: string }[] = [
  { id: "fade", label: "Çapraz geçiş" }, { id: "fadeblack", label: "Siyahtan geçiş" }, { id: "fadewhite", label: "Beyazdan geçiş" },
  { id: "dissolve", label: "Dağılma" }, { id: "wipeleft", label: "Silme (sola)" }, { id: "wiperight", label: "Silme (sağa)" },
  { id: "slideleft", label: "Kaydırma (sola)" }, { id: "slideright", label: "Kaydırma (sağa)" },
  { id: "smoothleft", label: "Yumuşak kayma" }, { id: "circleopen", label: "Daire açılma" }, { id: "zoomin", label: "Yakınlaşma" },
];
export const transitionLabel = (t?: string | null) => TRANSITIONS.find((x) => x.id === t)?.label ?? "Kesme";

export function TransitionMenu({ at, title, current, max, onPick, onRemove, onClose }: {
  at: { left: number; top: number }; title: string; current: { type: TransitionType; duration: number } | null; max: number;
  onPick: (type: TransitionType, duration: number) => void; onRemove: () => void; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [dur, setDur] = useState(current?.duration ?? Math.min(0.5, max));
  useDismiss(true, onClose, box);
  const left = Math.min(at.left, (typeof window !== "undefined" ? window.innerWidth : 1200) - 280);
  return createPortal(
    <div ref={box} className="menu ctx trans-menu" role="menu" aria-label={title} style={{ left, bottom: (typeof window !== "undefined" ? window.innerHeight : 800) - at.top + 6 }}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="ctx-h">{title}</div>
      <label className="trans-dur small">Süre <b className="mono">{dur.toFixed(2)} sn</b>
        <input type="range" min={0.1} max={Math.max(0.1, max)} step={0.05} value={Math.min(dur, max)} aria-label="Geçiş süresi"
          onChange={(e) => setDur(Number(e.target.value))} />
      </label>
      <div className="trans-grid">
        {TRANSITIONS.map((t) => (
          <button key={t.id} type="button" role="menuitem" aria-checked={current?.type === t.id} className={current?.type === t.id ? "on" : undefined}
            onClick={() => onPick(t.id, Math.min(dur, max))}>
            <span className={`trans-ico t-${t.id}`} aria-hidden="true" />{t.label}
          </button>
        ))}
      </div>
      <hr className="ctx-sep" />
      <button type="button" role="menuitem" disabled={!current} onClick={onRemove}><span className="mi-t">Geçişi kaldır (düz kesme)</span></button>
      <p className="faint tiny trans-note">Geçiş sonraki çekimi öncekinin üstüne bindirir; film geçiş süresi kadar kısalır. Görüntü üretilmez.</p>
    </div>, document.body);
}
