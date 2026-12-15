"use client";
/* Üst izlerin (yazı, görsel, video) izleyicide anında çizilen hâli: film arka planda yenilenirken üst izsiz görüntü oynar,
   klipler son yerleri ve solmalarıyla onun üstüne konur (plan: lib/liveMix.ts, liveOverlays). Yaklaşıktır: kesin görüntüyü
   montajda FFmpeg çizer (app/post/edit.py). */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { overlayLevel, type LiveOverlay } from "@/lib/liveMix";
import { fitRect } from "@/lib/safe";
import type { Overlay, OverlayProps } from "@/lib/timeline";
import { frameOf, type Playback } from "./LivePlayer";

export interface Box { left: number; top: number; width: number; height: number }
/** İzleyicide sürüklenen klibin henüz yazılmamış yeri. */
export interface Moved { id: string; x: number; y: number; scale: number }
export const isText = (o: Overlay) => o.kind === "text" || o.media === "text";
const still = (o: Overlay) => o.media === "image" && Boolean(o.url?.endsWith(".png"));     // saydam görsel; diğerleri video dosyası
const PLAIN: OverlayProps = { opacity: 1, x: 0.5, y: 0.5, fade_in_s: 0, fade_out_s: 0 };

/** Filmin izleyicideki dikdörtgeni. */
export function useFrameRect(screen: RefObject<HTMLDivElement | null>): Box | null {
  const [rect, setRect] = useState<Box | null>(null);
  useEffect(() => {
    const el = screen.current;
    if (!el) return;
    const measure = () => setRect(fitRect(el.clientWidth, el.clientHeight, 16 / 9));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [screen]);
  return rect;
}

/** Klibin filmdeki yeri, boyu ve yazı biçimi (opaklık ve solma hariç). */
export function overlayStyle(o: Overlay, rect: Box, aspect: number, moved?: Moved | null): CSSProperties {
  const p = o.props ?? PLAIN, at = moved?.id === o.id ? moved : null;
  const left = rect.left + rect.width * (at?.x ?? p.x), top = rect.top + rect.height * (at?.y ?? p.y);
  if (isText(o)) {
    const px = rect.height * (at?.scale ?? Number(p.size ?? 7)) / 100, align = p.align ?? "center";
    return { left, top, transform: `translate(${align === "left" ? "0" : align === "right" ? "-100%" : "-50%"}, -50%)`, fontSize: px,
             color: p.color ?? "#fff", fontWeight: p.bold === false ? 400 : 700, textAlign: align,
             background: p.box ? `${p.box_color ?? "#000000"}${Math.round((p.box_opacity ?? 0.55) * 255).toString(16).padStart(2, "0")}` : undefined,
             WebkitTextStroke: p.outline ? `${Math.max(1, px * Number(p.outline))}px #000` : undefined,
             textShadow: p.shadow !== false ? "0 2px 3px rgba(0,0,0,.6)" : undefined };
  }
  const scale = at?.scale ?? Number(p.scale ?? 1), bw = rect.width * scale, bh = rect.height * scale;
  const width = p.fit === "cover" ? bw : Math.min(bw, bh * aspect);
  return { left, top, width, height: p.fit === "cover" ? bh : width / aspect, transform: `translate(-50%, -50%) rotate(${Number(p.rotation ?? 0)}deg)` };
}

function Layer({ item, rect, moved, film, clock, held, ready }: {
  item: LiveOverlay; rect: Box; moved: Moved | null; film: RefObject<Playback | null>; clock: (t: number) => number;
  /** Düzenlenen klip: dururken solması uygulanmaz, hep görünür. */
  held: boolean;
  /** Değilse film videosu değişiyor: klip olduğu gibi kalır. */
  ready: boolean;
}) {
  const o = item.overlay;
  const el = useRef<HTMLDivElement>(null), clip = useRef<HTMLVideoElement>(null);
  const [aspect, setAspect] = useState(16 / 9);
  const now = useRef({ item, clock, held, ready });
  useEffect(() => { now.current = { item, clock, held, ready }; });
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const v = film.current, box = el.current, s = now.current;
      if (!v || !box || !s.ready || v.readyState < 2) return;
      const t = s.clock(v.currentTime), c = clip.current;
      const level = overlayLevel(s.item, t, s.held && v.paused);
      box.style.visibility = level == null ? "hidden" : "visible";
      if (level != null) box.style.opacity = String(level);
      if (!c || s.item.overlay.media !== "video") return;
      const run = level != null && !v.paused && !v.seeking;
      const want = Math.min((c.duration || Infinity) - 0.01, Number(s.item.overlay.props?.in_s ?? 0) + Math.max(0, t - s.item.start));
      if (Number.isFinite(want) && !c.seeking && Math.abs(c.currentTime - want) > (run ? 0.12 : 0.02)) c.currentTime = want;
      if (run && c.paused) void c.play().catch(() => {});
      else if (!run && !c.paused) c.pause();
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [film]);
  return (
    <div ref={el} className={`lo${isText(o) ? " text" : ""}`} style={{ ...overlayStyle(o, rect, aspect, moved), visibility: "hidden" }}>
      {isText(o) ? o.props?.text || "Metin"
        : still(o) ? <img src={o.url!} alt="" draggable={false} onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight || 16 / 9)} />
        : o.url ? <video ref={clip} src={o.url} muted playsInline preload="auto"
            onLoadedMetadata={(e) => setAspect(e.currentTarget.videoWidth / e.currentTarget.videoHeight || 16 / 9)} /> : null}
    </div>
  );
}

export function LiveOverlays({ show, ready, screen, film, items, clock, moved, editing }: {
  /** Değilse klipler yalnızca yüklenir: sürüklemeye başlayınca hazır olsun. */
  show: boolean;
  ready: boolean;
  screen: RefObject<HTMLDivElement | null>; film: RefObject<Playback | null>; items: LiveOverlay[]; clock: (t: number) => number;
  moved: Moved | null; editing: string | null;
}) {
  const rect = useFrameRect(screen);
  if (!rect) return null;
  return (
    <div className="los" style={{ ...rect, opacity: show ? 1 : 0 }} aria-hidden="true">
      {items.map((i) => <Layer key={i.overlay.id} item={i} rect={{ ...rect, left: 0, top: 0 }} moved={moved} film={film} clock={clock} held={i.overlay.id === editing} ready={ready} />)}
    </div>
  );
}

/** Sürüklerken (ve bırakınca video değişene dek) filmin üstüne konan üst izsiz kare: klibin filme işlenmiş eski yeri altta
    görünmesin. */
export function CleanFrame({ src, film, show, ready }: { src: string; film: RefObject<Playback | null>; show: boolean; ready: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const now = useRef({ show, ready });
  useEffect(() => { now.current = { show, ready }; });
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const v = film.current, c = ref.current;
      if (!v || !c) return;
      c.style.visibility = now.current.show ? "visible" : "hidden";
      if (now.current.ready && v.readyState >= 2 && (v.paused || now.current.show) && !c.seeking && c.readyState >= 1 && Math.abs(c.currentTime - v.currentTime) > 0.02) c.currentTime = v.currentTime;
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [film]);
  return <video ref={ref} className="clean" src={src} muted playsInline preload="auto" style={{ visibility: "hidden" }} aria-hidden="true" tabIndex={-1} />;
}

/** Video değişirken (yeni film, üst izsiz görüntü) önceki karesi altta durur: ekran kararmaz. Videodan sonra çizilmeli (ref). */
export function HoldFrame({ src, film, loaded }: { src: string; film: RefObject<Playback | null>; loaded: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const v = film.current, c = ref.current;
    return () => {
      const f = v && frameOf(v);
      if (!f || !c) return;
      c.width = f.w; c.height = f.h;
      c.getContext("2d")?.drawImage(f.image, 0, 0);
    };
  }, [src, film]);
  return <canvas ref={ref} className="hold" style={{ visibility: loaded ? "hidden" : "visible" }} aria-hidden="true" />;
}
