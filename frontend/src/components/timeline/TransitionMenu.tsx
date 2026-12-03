"use client";
/* İki çekim arasındaki geçiş: kesmenin üstündeki elmasa basınca açılır. Üstte canlı önizleme vardır (geçişin üzerine gelince iki
   çekimin gerçek kareleriyle oynar); tıklamak uygular, menü açık kalır ki başka geçişler de denenebilsin. Geçiş, sonraki çekimi
   öncekinin son karelerinin üstüne bindirir (film geçiş süresi kadar kısalır); film arka planda yeniden birleşir ve altta geçişin
   filme girip girmediği yazar. */
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { filmLine } from "@/lib/filmState";
import { usePanel } from "@/lib/panel";
import type { Scene, TransitionType } from "@/lib/types";
import { Icon } from "../icons";
import { useDismiss, useSynced } from "../ui";
import { TransitionPreview } from "./TransitionPreview";

export const TRANSITIONS: { id: TransitionType; label: string }[] = [
  { id: "fade", label: "Çapraz geçiş" }, { id: "fadeblack", label: "Siyahtan geçiş" }, { id: "fadewhite", label: "Beyazdan geçiş" },
  { id: "dissolve", label: "Dağılma" }, { id: "wipeleft", label: "Silme (sola)" }, { id: "wiperight", label: "Silme (sağa)" },
  { id: "slideleft", label: "Kaydırma (sola)" }, { id: "slideright", label: "Kaydırma (sağa)" },
  { id: "smoothleft", label: "Yumuşak kayma" }, { id: "circleopen", label: "Daire açılma" }, { id: "zoomin", label: "Yakınlaşma" },
];
export const transitionLabel = (t?: string | null) => TRANSITIONS.find((x) => x.id === t)?.label ?? "Kesme";

export function TransitionMenu({ at, prev, cur, max, onPick, onWatch, onClose }: {
  at: { left: number; top: number }; prev: Scene; cur: Scene; max: number;
  /** Geçişi uygular; null: kaldır (düz kesme). */
  onPick: (type: TransitionType | null, duration: number) => void;
  /** İzleyicide filmi bu kesmeden oynatır. */
  onWatch: () => void; onClose: () => void;
}) {
  const { ov, filmKind } = usePanel();
  const box = useRef<HTMLDivElement>(null);
  const current = cur.edit?.transition ?? null;
  const [dur, setDur] = useSynced(Math.min(current?.duration ?? 0.5, max), `${cur.id}:${current?.duration ?? ""}`);     // geri alınca da döner
  const [over, setOver] = useState<TransitionType | "cut" | null>(null);
  const [lift, setLift] = useState(0);
  useDismiss(true, onClose, box);
  useLayoutEffect(() => {                                   // ekranın üstünden taşarsa aşağı iner
    const top = box.current?.getBoundingClientRect().top ?? 8;
    if (top < 8) setLift(8 - top);
  }, []);
  const shown = over === "cut" ? null : over ?? current?.type ?? null;
  const commit = () => { if (current && Math.abs(dur - current.duration) > 0.001) onPick(current.type, dur); };

  const line = filmLine(ov?.film_state?.[filmKind], filmKind, ov?.scenes ?? []);
  const clip = (filmKind === "draft" ? ov?.draft_timeline : ov?.timeline)?.cut?.clips?.find((c) => c.scene_code === cur.scene_code);
  const inFilm = !line && Boolean(clip) && (clip!.transition?.type ?? null) === (current?.type ?? null);
  const left = Math.max(8, Math.min(at.left, window.innerWidth - 316));
  return createPortal(
    <div ref={box} className="menu ctx trans-menu" role="dialog" aria-label={`${prev.scene_code} ile ${cur.scene_code} arasındaki geçiş`}
      style={{ left, bottom: window.innerHeight - at.top + 6 - lift }}>
      <div className="ctx-h">{prev.scene_code} → {cur.scene_code}</div>
      <TransitionPreview prev={prev} cur={cur} type={shown} duration={dur} />
      <label className="trans-dur small"><span>{shown ? transitionLabel(shown) : "Düz kesme"}</span> <b className="mono">{dur.toFixed(2)} sn</b>
        <input type="range" min={0.1} max={Math.max(0.1, max)} step={0.05} value={Math.min(dur, max)} aria-label="Geçiş süresi"
          onChange={(e) => setDur(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
      </label>
      <div className="trans-grid" role="group" aria-label="Geçiş türü" onMouseLeave={() => setOver(null)}>
        {TRANSITIONS.map((t) => (
          <button key={t.id} type="button" aria-pressed={current?.type === t.id} className={current?.type === t.id ? "on" : undefined}
            onMouseEnter={() => setOver(t.id)} onFocus={() => setOver(t.id)} onClick={() => onPick(t.id, Math.min(dur, max))}>
            <span className={`trans-ico t-${t.id}`} aria-hidden="true" />{t.label}
          </button>
        ))}
        <button type="button" aria-pressed={!current} className={current ? undefined : "on"} onMouseEnter={() => setOver("cut")} onFocus={() => setOver("cut")}
          onClick={() => { if (current) onPick(null, 0); }}>
          <span className="trans-ico t-cut" aria-hidden="true" />Geçiş yok
        </button>
      </div>
      <div className={`trans-state small ${line?.tone ?? ""}`} role="status">
        {line ? <span title={line.detail}>{line.tone === "work" ? `${line.text}…` : line.text}</span>
          : inFilm ? <><span>{current ? "Geçiş filmde." : "Filmde düz kesme var."}</span>
            <button type="button" className="btn" onClick={onWatch}><Icon.play />Filmde izle</button></>
          : <span>Geçiş, film birleşince görünür.</span>}
      </div>
    </div>, document.body);
}
