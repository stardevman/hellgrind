"use client";
/* Kurgu sayfasının zaman çizelgesi (Premiere / CapCut düzeni). İzler: V2, V3 … (üst görüntü: görsel, video, metin),
   V1 (çekimler), A1 anlatım/diyalog, A2 müzik, A3 efekt, A4 … Düzenleme:
   - Seçim aracı (V): klibi sürükle = taşı (izler arası da), kenarı sürükle = kırp, Alt+sürükle = kopyala, Shift = çoklu seçim.
   - Jilet (C): klibe tıkla = o anda böl. Cmd/Ctrl+K: seçili klipleri oynatma kafasında böl.
   - V1: çekimi sürükle = sırasını değiştir, kenarı = baştan/sondan kırp, kesmedeki elmas = geçiş.
   - Yapışma (S), işaretçi (M), metin (T), geri al/yinele (Cmd+Z / Cmd+Shift+Z), kopyala/yapıştır/çoğalt (Cmd+C/V/D),
     kare kaydırma (, .), yakınlaştırma (Cmd+tekerlek, = -, \ sığdır), Delete sil.
   Hiçbir düzenleme görüntü üretmez ya da para harcamaz; film yeniden birleştirilir. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { api } from "@/lib/api";
import { noteAt } from "@/lib/client";
import { qcMarks } from "@/lib/delivery";
import {
  FRAME, MIN_CLIP, SNAP_PX, editClips, laneAccepts, moveBy, overlayPayload, refKey, snapPoints, splitAt, trackBefore,
  trackPayload, trimBy, type ClipRef, type EditClip,
} from "@/lib/edit";
import { compose, type Command } from "@/lib/history";
import { EMOTION_COLOR, WORKING } from "@/lib/i18n";
import { posterOf } from "@/lib/media";
import { promoteText } from "@/lib/mixing";
import { usePanel } from "@/lib/panel";
import { overlayClips, rulerStep, shotLength, timecode, type AudioClip, type Layout, type Overlay } from "@/lib/timeline";
import {
  TRACK_TR, addLane, dragKind, dropTarget, laneName, lanesOf, removeLane, type DropTarget, type LaneInfo, type LaneUse,
  type LanesConfig, type TrackKind,
} from "@/lib/timelineDrop";
import type { PromoteResult, Scene, TimelineTrack, TransitionType } from "@/lib/types";
import { Icon } from "../icons";
import { AddMedia, useMediaPlacer, type NewLane } from "../MediaAdd";
import { removeShot, useShotMenu } from "../ShotMenu";
import { NoteBox, useDismiss } from "../ui";
import { copyClip, created, cutShot, deleteClip, patchClip, patchShot, reorder } from "./commands";
import { TL_NOTE, useEditing, type Marker } from "./editing";
import { FilmAlert, FilmBadge } from "./FilmStatus";
import { TransitionMenu, transitionLabel } from "./TransitionMenu";
import { Waveform } from "./Waveform";

type Mode = "move" | "l" | "r";
interface Drag {
  mode: Mode; group: EditClip[]; primary: EditClip; x0: number; y0: number; moved: boolean; copy: boolean;
  dt: number; lane: string; trim?: { start: number; end: number; inS: number }; at: number | null;
}
interface ShotDrag { mode: Mode; sc: Scene; start: number; end: number; x0: number; moved: boolean; dx: number; at: number | null }

const MARKER_COLORS = ["orange", "red", "yellow", "green", "blue", "purple"] as const;
/** Yazı yazılıyor mu (kısayollar çalışmaz). Kaydırıcı, onay kutusu ve renk seçici yazı alanı değildir: bırakınca Cmd+Z çalışsın. */
const typing = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  const box = typeof el?.closest === "function" ? el.closest("input, select, textarea, [contenteditable]") : null;
  return Boolean(box) && !(box instanceof HTMLInputElement && ["range", "checkbox", "color"].includes(box.type));
};

/** "+ Yeni kanal ekle": yeni görüntü (V2 …) ya da ses kanalı (A4 …); menü sayfanın en üst katmanında açılır. */
function LaneAdd({ onAdd, next }: { onAdd: (what: "video" | TrackKind) => void; next: { video: string; audio: string } }) {
  const { busy } = usePanel();
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ right: number; top: number } | null>(null);
  useDismiss(Boolean(at), () => setAt(null), box);
  const open = () => {
    const r = btn.current?.getBoundingClientRect();
    if (r) setAt({ right: Math.max(8, window.innerWidth - r.right), top: r.bottom + 4 });
  };
  const pick = (what: "video" | TrackKind) => { setAt(null); onAdd(what); };
  return (
    <>
      <button ref={btn} type="button" className="btn" disabled={busy} aria-haspopup="menu" aria-expanded={Boolean(at)}
        title="Yeni görüntü ya da ses kanalı aç; sonra dosyaları o kanala sürükleyip bırak"
        onClick={() => (at ? setAt(null) : open())} data-tour="timeline-lane-add">
        <Icon.plus />Yeni kanal ekle
      </button>
      {at && createPortal(
        <div ref={box} className="menu ctx lane-menu" role="menu" aria-label="Yeni kanal" style={{ right: at.right, top: at.top }}
          onKeyDown={(e) => { if (e.key === "Escape") setAt(null); }}>
          <div role="none"><button type="button" role="menuitem" onClick={() => pick("video")}><span className="mi-t">Görüntü kanalı</span><kbd className="ctx-k">{next.video}</kbd></button></div>
          <hr className="ctx-sep" />
          {(["music", "sfx", "dialogue"] as TrackKind[]).map((k) => (
            <div key={k} role="none"><button type="button" role="menuitem" onClick={() => pick(k)}><span className="mi-t">{TRACK_TR[k]} kanalı</span><kbd className="ctx-k">{next.audio}</kbd></button></div>
          ))}
        </div>, document.body)}
    </>
  );
}

/** İşaretçinin adı ve rengi (çift tıkla açılır). */
function MarkerMenu({ marker, at, onSave, onRemove, onClose }: {
  marker: Marker; at: { left: number; top: number }; onSave: (m: Marker) => void; onRemove: () => void; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [label, setLabel] = useState(marker.label ?? "");
  useDismiss(true, onClose, box);
  return createPortal(
    <div ref={box} className="menu ctx marker-menu" role="dialog" aria-label="İşaretçi" style={{ left: at.left, top: at.top + 6 }}>
      <div className="ctx-h mono">{timecode(marker.t)}</div>
      <form className="stack pad" onSubmit={(e) => { e.preventDefault(); onSave({ ...marker, label: label.trim() }); }}>
        <input autoFocus type="text" maxLength={80} value={label} placeholder="İşaretçinin adı" aria-label="İşaretçinin adı" onChange={(e) => setLabel(e.target.value)} />
        <div className="row" role="group" aria-label="Renk">
          {MARKER_COLORS.map((c) => (
            <button key={c} type="button" className={`mk-swatch mk-${c}`} aria-label={c} aria-pressed={(marker.color ?? "orange") === c}
              onClick={() => onSave({ ...marker, label: label.trim(), color: c })} />
          ))}
        </div>
        <div className="row"><button className="btn ghost" type="button" onClick={onRemove}>Sil</button><span className="grow" /><button className="btn primary" type="submit">Kaydet</button></div>
      </form>
    </div>, document.body);
}

export function Timeline({ lay, pos, onRuler, onClip, onWatch }: {
  lay: Layout; pos: number | null; onRuler: (sec: number) => void; onClip: (sc: Scene) => void;
  /** Filmi bu andan oynatır. */
  onWatch: (sec: number) => void;
}) {
  const { ov, scene, projectId, busy, frozen, act, note, setVar } = usePanel();
  const ed = useEditing();
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const place = useMediaPlacer(lay, ed.remember);
  const [hover, setHover] = useState<{ lane: string; t: DropTarget } | null>(null);       // dosya sürükleme önizlemesi
  const [openMenu, menu] = useShotMenu();
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [shotDrag, setShotDrag] = useState<ShotDrag | null>(null);
  const shotRef = useRef<ShotDrag | null>(null);
  const [transAt, setTransAt] = useState<{ i: number; left: number; top: number } | null>(null);
  const [markerAt, setMarkerAt] = useState<{ i: number; left: number; top: number } | null>(null);
  const clipboard = useRef<EditClip[]>([]);

  const ovClips = useMemo(() => overlayClips(ed.overlays, lay), [ed.overlays, lay]);
  const clips = useMemo(() => editClips(lay, ovClips), [lay, ovClips]);
  const tracks = useMemo(() => {
    const m = new Map<string, TimelineTrack>();
    for (const c of [...lay.dialogue, ...lay.music, ...lay.effects, ...Object.values(lay.extra).flat()]) if (c.track) m.set(c.track.id, c.track);
    return m;
  }, [lay]);
  const overlaysById = useMemo(() => new Map(ed.overlays.map((o) => [o.id, o])), [ed.overlays]);
  const cfg = ed.lanesCfg;
  const used: LaneUse = {
    overlays: ovClips.map((o) => o.overlay.lane),
    audio: Object.entries(lay.extra).map(([n, cl]) => ({ n: Number(n), kind: cl[0]?.kind ?? "sfx" })),
  };
  const lanes = lanesOf(cfg, used);
  const allLanes = [...lanes.video, ...lanes.audio];
  const laneById = (id: string) => allLanes.find((l) => l.id === id);
  const locked = new Set(cfg.locked ?? []), hidden = new Set(cfg.hidden ?? []), muted = new Set(cfg.muted ?? []);
  const selKeys = new Set(ed.sel.map(refKey));
  const selClips = clips.filter((c) => selKeys.has(refKey(c.ref)));

  // ---------- ölçek ve yakınlaştırma ----------
  const [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const pps = Math.max(4, ((width - 24) / Math.max(1, lay.duration)) * zoom);        // saniye başına piksel
  const total = Math.max(width, lay.duration * pps + 120);
  const step = rulerStep(pps);
  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let t = 0; t <= lay.duration + 0.001; t += step) out.push(Number(t.toFixed(3)));
    return out;
  }, [lay.duration, step]);
  const x = (t: number) => t * pps;
  const secAt = (clientX: number) => Math.max(0, (clientX - (canvas.current?.getBoundingClientRect().left ?? 0)) / pps);
  const zoomBy = useCallback((factor: number, clientX?: number) => {
    const el = scroller.current;
    setZoom((z) => {
      const next = Math.min(60, Math.max(1, z * factor));
      if (el) {                                               // imlecin (yoksa ortanın) altındaki an yerinde kalsın
        const rect = el.getBoundingClientRect();
        const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
        const t = (el.scrollLeft + px) / pps;
        const nextPps = Math.max(4, ((width - 24) / Math.max(1, lay.duration)) * next);
        requestAnimationFrame(() => { el.scrollLeft = Math.max(0, t * nextPps - px); });
      }
      return next;
    });
  }, [pps, width, lay.duration]);
  useEffect(() => {                                           // Cmd/Ctrl + tekerlek: imlecin etrafında yakınlaştır
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomBy]);
  useEffect(() => {                                           // oynatma kafası görünür alanda kalsın
    const el = scroller.current;
    if (!el || pos == null || drag || shotDrag) return;
    const px = x(pos);
    if (px < el.scrollLeft || px > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, px - 60);
  }, [pos]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- yapışma ----------
  const tolerance = ed.snap ? SNAP_PX / pps : 0;
  const points = (exclude: Set<string>) => snapPoints(lay, clips, [pos ?? 0, ...ed.markers.map((m) => m.t)], exclude);

  // ---------- düzenleme komutları ----------
  const beforeOf = (c: EditClip): Record<string, unknown> => {
    if (c.ref.kind === "track") return trackBefore(tracks.get(c.ref.id)!);
    const o = overlaysById.get(c.ref.id)!;
    return { start_s: o.start_s, duration_s: o.duration_s, lane: o.lane, sequence_id: o.sequence_id,
             ...(c.media === "video" ? { in_s: Number(o.props?.in_s || 0) } : {}) };
  };
  const afterOf = (c: EditClip, next: { start: number; end: number; inS: number; openEnd?: boolean }, lane: LaneInfo) =>
    c.ref.kind === "track" ? trackPayload(tracks.get(c.ref.id)!, next, lane, lay)
      : overlayPayload(overlaysById.get(c.ref.id)?.sequence_id ?? null, next, lane, lay, c.media);
  const origin = (c: EditClip) => lay.bands.find((b) => b.id === c.seq)?.start ?? 0;

  /** Klipleri (sürükleme ya da kaydırma sonrası) yeni yerlerine yazar; copy: kopyasını oraya koyar. */
  const place2 = (moves: { c: EditClip; next: { start: number; end: number; inS: number; openEnd?: boolean }; lane: LaneInfo }[], copy: boolean, label: string) =>
    ed.run(label, async () => {
      const cmds: Command[] = [];
      const fresh: ClipRef[] = [];
      for (const { c, next, lane } of moves) {
        const after = afterOf(c, next, lane);
        if (copy) {
          const { kind, ...rest } = after as Record<string, unknown> & { kind?: string };
          const r = await copyClip(label, c.ref, rest);
          cmds.push(r.cmd);
          fresh.push({ kind: c.ref.kind, id: r.id });
          if (kind) cmds.push(await patchClip(label, { kind: c.ref.kind, id: r.id }, {}, { kind }));
        } else {
          cmds.push(await patchClip(label, c.ref, beforeOf(c), after));
        }
      }
      if (copy && fresh.length) ed.setSel(fresh);
      return cmds.length === 1 ? cmds[0] : compose(label, cmds);
    });

  const splitClips = (targets: EditClip[], t: number) => {
    const doable = targets.map((c) => ({ c, parts: splitAt(c, t) })).filter((x): x is { c: EditClip; parts: NonNullable<ReturnType<typeof splitAt>> } => Boolean(x.parts));
    if (!doable.length) { note(TL_NOTE, "Bölmek için oynatma kafası (ya da jilet) klibin içinde olmalı.", "err"); return; }
    void ed.run(doable.length === 1 ? `${doable[0].c.label} bölündü` : `${doable.length} klip bölündü`, async () => {
      const cmds: Command[] = [];
      for (const { c, parts } of doable) {
        const o = origin(c);
        if (c.ref.kind === "track") {
          const tr = tracks.get(c.ref.id)!;
          cmds.push(await patchClip("böl", c.ref, { end_s: tr.end_s }, { end_s: +(parts.left.end - o).toFixed(3) }));
          const copy = await copyClip("böl", c.ref, { start_s: +(parts.right.start - o).toFixed(3), in_s: +parts.right.inS.toFixed(3),
            ...(c.openEnd ? {} : { end_s: +(parts.right.end - o).toFixed(3) }) });
          cmds.push(copy.cmd);
        } else {
          cmds.push(await patchClip("böl", c.ref, { duration_s: overlaysById.get(c.ref.id)!.duration_s }, { duration_s: +(parts.left.end - c.start).toFixed(3) }));
          const copy = await copyClip("böl", c.ref, { start_s: +(parts.right.start - o).toFixed(3), duration_s: +(parts.right.end - parts.right.start).toFixed(3),
            ...(c.media === "video" ? { in_s: +parts.right.inS.toFixed(3) } : {}) });
          cmds.push(copy.cmd);
        }
      }
      return compose("böl", cmds);
    });
  };

  const deleteClips = (targets: EditClip[]) => ed.run(targets.length === 1 ? `${targets[0].label} silindi` : `${targets.length} klip silindi`, async () => {
    const cmds: Command[] = [];
    for (const c of targets) cmds.push(await deleteClip("sil", c.ref));
    ed.setSel([]);
    return compose("sil", cmds);
  });

  const nudgeSel = (frames: number) => {
    const group = selClips.filter((c) => !locked.has(c.lane));
    if (!group.length) return;
    const dt = frames * FRAME;
    void place2(group.map((c) => ({ c, next: { start: Math.max(0, c.start + dt), end: Math.max(MIN_CLIP, c.end + dt), inS: c.inS, openEnd: c.openEnd },
      lane: laneById(c.lane)! })), false, `${frames > 0 ? "+" : ""}${frames} kare kaydırıldı`);
  };

  const paste = (at: number, verb = "yapıştırıldı") => {
    const items = clipboard.current.filter((c) => clips.some((x) => refKey(x.ref) === refKey(c.ref)) && laneById(c.lane));
    if (!items.length) return false;
    const first = Math.min(...items.map((c) => c.start));
    void place2(items.map((c) => ({ c, next: { start: at + (c.start - first), end: at + (c.end - first), inS: c.inS, openEnd: c.openEnd },
      lane: laneById(c.lane)! })), true, `${items.length} klip ${verb}`);
    return true;
  };

  const addMarker = () => {
    const t = Number((pos ?? 0).toFixed(3));
    void ed.saveMarkers([...ed.markers, { t, label: `İşaret ${ed.markers.length + 1}`, color: "orange" }].sort((a, b) => a.t - b.t),
      `İşaretçi eklendi (${timecode(t)})`);
  };

  const addText = () => {
    const t = pos ?? 0;
    const band = lay.bands.find((b) => t >= b.start && t < b.end);
    if (!band) { note(TL_NOTE, "Metin eklemek için oynatma kafasını bir çekimin üstüne getir.", "err"); return; }
    const existing = lanes.video.find((l) => l.n >= 2 && !locked.has(l.id));
    const fresh = existing ? null : addLane(cfg, used, "video");
    const lane = existing ?? fresh!.lane;
    void ed.run("Metin eklendi", async () => {
      if (fresh) await api.patch(`/projects/${projectId}`, { settings: { timeline_lanes: fresh.cfg } });
      const r = await api.post<{ overlay: Overlay }>(`/sequences/${band.id}/texts`, { lane: lane.n, start_s: +(t - band.start).toFixed(3), duration_s: 3 });
      ed.setSel([{ kind: "overlay", id: r.overlay.id }]);
      return created("Metin eklendi", { kind: "overlay", id: r.overlay.id });
    }, `Metin eklendi (${lane.id}): sağdaki panelden yazıyı ve biçimini değiştir.`);
  };

  const removeSelected = () => {
    const group = selClips.filter((c) => !locked.has(c.lane));
    if (group.length) { void deleteClips(group); return; }
    if (scene && !locked.has("V1")) {
      if (scene.heading) {
        const included = scene.in_cut === false;
        void ed.run(`${scene.scene_code} ${included ? "filme geri alındı" : "filmden çıkarıldı"}`, () => cutShot(scene.scene_code, scene.id, included));
      } else removeShot(scene, act, note, TL_NOTE);
    }
  };

  ed.actions.current.split = () => splitClips(selClips, pos ?? 0);

  // ---------- klavye ----------
  const handlers = { removeSelected, nudgeSel, paste, addMarker, addText, splitClips, zoomBy };
  const live = useRef(handlers);
  live.current = handlers;
  const state = useRef({ selClips, pos, clipboard, ed, clips, scene });
  state.current = { selClips, pos, clipboard, ed, clips, scene };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const { selClips: chosen, pos: head, ed: editing } = state.current;
      const h = live.current;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === "z") { e.preventDefault(); if (e.shiftKey) editing.redo(); else editing.undo(); }
      else if (mod && k === "y") { e.preventDefault(); editing.redo(); }
      else if (mod && (k === "k" || k === "b")) { e.preventDefault(); h.splitClips(chosen, head ?? 0); }
      else if (mod && k === "c" && chosen.length) { e.preventDefault(); state.current.clipboard.current = chosen; note(TL_NOTE, `${chosen.length} klip kopyalandı: Cmd/Ctrl+V oynatma kafasına yapıştırır.`, "ok"); }
      else if (mod && k === "v") { if (h.paste(head ?? 0)) e.preventDefault(); }
      else if (mod && k === "d" && chosen.length) {
        e.preventDefault();
        const items = chosen;
        const first = Math.min(...items.map((c) => c.start)), span = Math.max(...items.map((c) => c.end)) - first;
        state.current.clipboard.current = items;
        h.paste(first + span, "çoğaltıldı");
      }
      else if (mod || e.altKey) return;
      else if (k === "v" && !e.shiftKey) editing.setTool("select");
      else if (k === "c" && !e.shiftKey) editing.setTool("razor");
      else if (k === "s" && !e.shiftKey) { editing.setSnap(!editing.snap); note(TL_NOTE, editing.snap ? "Yapışma kapalı." : "Yapışma açık.", ""); }
      else if (k === "m" && !e.shiftKey) h.addMarker();
      else if (k === "t" && !e.shiftKey) h.addText();
      else if (k === "," || k === "<") h.nudgeSel(e.shiftKey ? -10 : -1);
      else if (k === "." || k === ">") h.nudgeSel(e.shiftKey ? 10 : 1);
      else if (k === "=" || k === "+") h.zoomBy(1.4);
      else if (k === "-" || k === "_") h.zoomBy(1 / 1.4);
      else if (k === "\\") setZoom(1);
      else if (k === "delete" || k === "backspace") { e.preventDefault(); h.removeSelected(); }
      else if (k === "escape") { editing.setSel([]); editing.setTool("select"); }
      else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [note]);

  // ---------- klip sürükleme (taşı / kırp / böl) ----------
  const down = (c: EditClip, mode: Mode) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (ed.tool === "razor" && !locked.has(c.lane)) {
      const t = secAt(e.clientX);
      const s = Math.abs(t - (pos ?? -99)) * pps <= SNAP_PX ? (pos ?? t) : t;
      splitClips([c], s);
      return;
    }
    const key = refKey(c.ref);
    let nextSel = ed.sel;
    if (e.shiftKey || e.metaKey || e.ctrlKey) nextSel = selKeys.has(key) ? ed.sel.filter((r) => refKey(r) !== key) : [...ed.sel, c.ref];
    else if (!selKeys.has(key)) nextSel = [c.ref];
    ed.setSel(nextSel);
    if (locked.has(c.lane) || busy) return;
    const keysNow = new Set(nextSel.map(refKey));
    const group = mode === "move" ? clips.filter((x) => keysNow.has(refKey(x.ref)) && !locked.has(x.lane)) : [c];
    dragRef.current = { mode, group: group.length ? group : [c], primary: c, x0: e.clientX, y0: e.clientY, moved: false, copy: e.altKey, dt: 0, lane: c.lane, at: null };
    // Pencereye bağlı dinleyiciler: klip başka bir ize geçerken öğesi yer değiştirir (pointer capture kaybolmasın)
    const onMove = (ev: globalThis.PointerEvent) => move(ev);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      up();
    };
    const onCancel = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      dragRef.current = null;
      setDrag(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };
  const move = (e: { clientX: number; clientY: number }) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.abs(dx) < 3 && Math.abs(e.clientY - d.y0) < 3) return;
    const exclude = new Set(d.group.map((g) => refKey(g.ref)));
    const pts = points(exclude);
    let next: Drag;
    if (d.mode === "move") {
      const r = moveBy(d.primary, dx / pps, pts, tolerance);
      const minStart = Math.min(...d.group.map((g) => g.start));
      const dt = Math.max(r.start - d.primary.start, -minStart);
      let lane = d.lane;
      if (d.group.length === 1) {
        const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-lane]");
        const target = el?.dataset.lane ? laneById(el.dataset.lane) : undefined;
        if (target && laneAccepts(d.primary, target) && !locked.has(target.id)) lane = target.id;
      }
      next = { ...d, moved: true, dt, lane, at: r.at };
    } else {
      const r = trimBy(d.primary, d.mode, dx / pps, pts, tolerance);
      next = { ...d, moved: true, trim: { start: r.start, end: r.end, inS: r.inS }, at: r.at };
    }
    dragRef.current = next;
    setDrag(next);
  };
  const up = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (!d || !d.moved) return;
    if (d.mode === "move") {
      if (Math.abs(d.dt) < 1e-6 && d.lane === d.primary.lane && !d.copy) return;
      const label = d.copy ? "Kopyalandı" : d.group.length === 1 ? `${d.primary.label} taşındı` : `${d.group.length} klip taşındı`;
      void place2(d.group.map((c) => ({ c, next: { start: c.start + d.dt, end: c.end + d.dt, inS: c.inS, openEnd: c.openEnd },
        lane: laneById(d.group.length === 1 ? d.lane : c.lane)! })), d.copy, label);
    } else if (d.trim) {
      const c = d.primary;
      void place2([{ c, next: { ...d.trim, openEnd: d.mode === "l" ? c.openEnd : false }, lane: laneById(c.lane)! }], false, `${c.label} kırpıldı`);
    }
  };
  const view = (c: EditClip): EditClip => {
    if (!drag?.moved || !drag.group.some((g) => refKey(g.ref) === refKey(c.ref))) return c;
    if (drag.mode === "move") return { ...c, start: c.start + drag.dt, end: c.end + drag.dt, lane: drag.group.length === 1 ? drag.lane : c.lane };
    return drag.trim ? { ...c, ...drag.trim } : c;
  };

  // ---------- V1: sıra, kırpma, geçiş ----------
  const shotDown = (sc: Scene, start: number, end: number, mode: Mode) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    ed.setSel([]);
    if (ed.tool === "razor") { note(TL_NOTE, "Çekimler bölünmez: kırpmak için kenarını sürükle, araya çekim eklemek için dosya bırak.", ""); return; }
    if (locked.has("V1") || busy) { if (mode === "move") onClip(sc); return; }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    shotRef.current = { mode, sc, start, end, x0: e.clientX, moved: false, dx: 0, at: null };
  };
  const shotMove = (e: PointerEvent<HTMLElement>) => {
    const d = shotRef.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.abs(dx) < 4) return;
    let at: number | null = null;
    let adj = dx;
    if (d.mode !== "move" && tolerance) {
      const edge = (d.mode === "l" ? d.start : d.end) + dx / pps;
      const pts = snapPoints(lay, clips, [pos ?? 0, ...ed.markers.map((m) => m.t)], new Set()).filter((p) => Math.abs(p - (d.mode === "l" ? d.start : d.end)) > 1e-3);
      const s = pts.find((p) => Math.abs(p - edge) <= tolerance);
      if (s != null) { adj = (s - (d.mode === "l" ? d.start : d.end)) * pps; at = s; }
    }
    shotRef.current = { ...d, moved: true, dx: adj, at };
    setShotDrag(shotRef.current);
  };
  const shotUp = () => {
    const d = shotRef.current;
    shotRef.current = null;
    setShotDrag(null);
    if (!d) return;
    if (!d.moved) { if (d.mode === "move") onClip(d.sc); return; }
    const sc = d.sc;
    if (d.mode === "move") {
      const t = (d.start + d.end) / 2 + d.dx / pps;
      const others = lay.shots.filter((s) => s.scene.id !== sc.id);
      const idx = others.filter((s) => (s.start + s.end) / 2 < t).length;
      const before = lay.shots.map((s) => s.scene.id);
      const after = [...others.slice(0, idx).map((s) => s.scene.id), sc.id, ...others.slice(idx).map((s) => s.scene.id)];
      if (after.join() === before.join()) return;
      void ed.run(`${sc.scene_code} taşındı`, () => reorder(`${sc.scene_code} taşındı`, projectId!, before, after, sc.id, sc.sequence_id),
        `${sc.scene_code} yeni yerine taşındı. Senaryo yeniden işlenirse senaryodaki çekimler senaryonun sırasına döner.`);
      return;
    }
    const e = sc.edit ?? { transition: null, trim_in: 0, trim_out: 0, speed: 1, gain_db: 0, muted: false };
    const full = Number(sc.duration_s) || 0;
    const dSource = (d.dx / pps) * (e.speed || 1);
    const room = Math.max(0, full - 0.2);
    if (d.mode === "l") {
      const trimIn = Math.min(Math.max(0, e.trim_in + dSource), room - e.trim_out);
      void ed.run(`${sc.scene_code} baştan kırpıldı`, () => patchShot(`${sc.scene_code} kırpıldı`, sc.id, { trim_in: e.trim_in }, { trim_in: +trimIn.toFixed(3) }));
    } else {
      const trimOut = Math.min(Math.max(0, e.trim_out - dSource), room - e.trim_in);
      void ed.run(`${sc.scene_code} sondan kırpıldı`, () => patchShot(`${sc.scene_code} kırpıldı`, sc.id, { trim_out: e.trim_out }, { trim_out: +trimOut.toFixed(3) }));
    }
  };
  const pickTransition = (sc: Scene, type: TransitionType | null, duration: number) => {
    const cur = sc.edit?.transition ?? null;
    void ed.run(type ? `${sc.scene_code}: ${transitionLabel(type)}` : `${sc.scene_code}: geçiş kaldırıldı`,
      () => patchShot("geçiş", sc.id, { transition: cur }, { transition: type ? { type, duration } : null }));
  };

  // ---------- iz ayarları ----------
  const toggleLane = (key: "hidden" | "muted" | "locked", id: string, label: string) => {
    const list = new Set(cfg[key] ?? []);
    if (list.has(id)) list.delete(id); else list.add(id);
    void ed.saveLanes({ ...cfg, [key]: [...list] }, label);
  };
  const newLane: NewLane = (what) => { const r = addLane(cfg, used, what); return { lane: r.lane, save: () => api.patch(`/projects/${projectId}`, { settings: { timeline_lanes: r.cfg } }) }; };
  const openLane = (what: "video" | TrackKind) => {
    const r = addLane(cfg, used, what);
    void ed.saveLanes(r.cfg, `${r.lane.id} ${r.lane.video ? "görüntü" : TRACK_TR[r.lane.track ?? "sfx"].toLocaleLowerCase("tr")} kanalı açıldı`);
  };
  const closeLane = (l: LaneInfo) => void ed.saveLanes(removeLane(cfg, l) as LanesConfig, `${l.id} kanalı kaldırıldı`);

  // ---------- dosya sürükle-bırak ----------
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  const laneDrag = (lane: LaneInfo) => ({
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const items = Array.from(e.dataTransfer.items ?? []);
      const kind = items.length ? dragKind(items[0].type) : null;
      const t: DropTarget = locked.has(lane.id) ? { kind: "none", at: secAt(e.clientX), label: `${lane.id} kilitli.` }
        : frozen && (lane.video || kind !== "audio") ? { kind: "none", at: secAt(e.clientX), label: "Üretim durduruldu: önce Üretime devam et." }
        : dropTarget(lane, kind, secAt(e.clientX), lay, pps);
      e.dataTransfer.dropEffect = t.kind === "none" ? "none" : "copy";
      if (!hover || hover.lane !== lane.id || hover.t.label !== t.label || hover.t.at !== t.at) setHover({ lane: lane.id, t });
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover((h) => (h?.lane === lane.id ? null : h));
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setHover(null);
      if (locked.has(lane.id)) { note(TL_NOTE, `${lane.id} kilitli: önce kilidi aç.`, "err"); return; }
      const sec = secAt(e.clientX);
      place(Array.from(e.dataTransfer.files), (kind) => dropTarget(lane, kind, sec, lay, pps));
    },
  });
  const ghost = (lane: LaneInfo) => {
    if (!hover || hover.lane !== lane.id) return null;
    const t = hover.t;
    return (
      <>
        {t.kind === "replace" ? <span className="tl-ghost replace" style={{ left: x(t.at), width: Math.max(4, x(t.end - t.at) - 2) }} />
          : <span className={`tl-ghost ${t.kind === "none" ? "none" : "line"}`} style={{ left: x(t.at) }} />}
        <span className={`tl-tip${t.kind === "none" ? " bad" : ""}`} style={{ left: x(t.at) }}>{t.label}</span>
      </>
    );
  };
  const readDrag = (e: DragEvent) => { try { return JSON.parse(e.dataTransfer.getData("text/x-hg-variation") || "null") as { scene: string; variation: string } | null; } catch { return null; } };
  const dropTake = (sc: Scene, e: DragEvent) => {
    e.preventDefault(); setDropOn(null);
    const d = readDrag(e);
    if (!d) return;
    if (d.scene !== sc.id) { note(TL_NOTE, `Aday yalnızca kendi çekiminin (${ov?.scenes.find((y) => y.id === d.scene)?.scene_code ?? "?"}) üstüne bırakılabilir.`, "err"); return; }
    const v = sc.variations.find((y) => y.id === d.variation);
    if (!v) return;
    void act(async () => {
      const r = await api.post<PromoteResult>(`/scenes/${sc.id}/promote/${v.id}${v.rank ? "" : "?override=true"}`);
      setVar(null);
      const res = promoteText(r, v.rank ? "" : "Kapının kararı geçersiz kılındı. ");
      note(TL_NOTE, res.text, res.kind);
    }, TL_NOTE);
  };

  if (!ov) return null;
  const jumps = new Set((ov.project.continuity?.pairs ?? []).filter((p) => p.jump).map((p) => p.to));
  const done = ov.scenes.filter((s) => s.status === "done" && s.in_cut !== false).length;
  const assemble = () => act(async () => {
    await api.post(`/projects/${projectId}/assemble`);
    note(TL_NOTE, "Film birleştirmeye alındı.", "ok");
  }, TL_NOTE);
  const rulerAt = (el: HTMLElement, clientX: number) => {
    const r = el.getBoundingClientRect();
    onRuler(Math.max(0, Math.min(lay.duration, (clientX - r.left) / pps)));
  };
  const rulerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".mk")) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    rulerAt(e.currentTarget, e.clientX);
  };
  const rulerMove = (e: PointerEvent<HTMLDivElement>) => { if (e.buttons & 1 && !(e.target as HTMLElement).closest(".mk")) rulerAt(e.currentTarget, e.clientX); };
  const marks = (ov.client?.notes ?? []).map((n) => ({ n, t: noteAt(n, lay.shots) })).filter((m): m is { n: typeof m.n; t: number } => m.t != null);
  const qcs = qcMarks(ov.delivery, ov.timeline?.cut?.clips ?? [], lay.shots);
  const topVideo = lanes.video[0];
  const nextLane = { video: `V${topVideo.n + 1}`, audio: `A${Math.max(...lanes.audio.map((l) => l.n)) + 1}` };
  const laneEmpty = (l: LaneInfo) => (l.video ? !ovClips.some((o) => o.overlay.lane === l.n) : !(lay.extra[l.n] ?? []).length);
  const shotsPreview = shotDrag?.moved && shotDrag.mode === "move" ? (() => {
    const t = (shotDrag.start + shotDrag.end) / 2 + shotDrag.dx / pps;
    const others = lay.shots.filter((s) => s.scene.id !== shotDrag.sc.id);
    const idx = others.filter((s) => (s.start + s.end) / 2 < t).length;
    return idx === 0 ? 0 : others[idx - 1].end;
  })() : null;

  const head = (l: LaneInfo) => {
    const isLocked = locked.has(l.id);
    const removable = l.n >= (l.video ? 2 : 4) && laneEmpty(l) && (!l.video || l === topVideo);
    return (
      <div key={l.id} className={`${l.video ? (l.n === 1 ? "h-vid" : "h-ovl") : "h-aud"}${isLocked ? " h-locked" : ""}`}
        title={l.video ? (l.n === 1 ? "Çekimler: sürükle = sıra, kenar = kırp, kesmedeki elmas = geçiş" : "Üst görüntü: görsel, video ya da metin alttakini örter")
          : `${laneName(l)}: ses dosyası bırak, klibi sürükle = taşı, kenar = kırp`}>
        <b>{l.id}</b><span className="h-name">{l.video ? (l.n === 1 ? "Görüntü" : "Üst iz") : l.n === 1 ? "Diyalog" : laneName(l)}</span>
        <span className="h-tools">
          {l.video && l.n > 1 && (
            <button type="button" className="h-btn" aria-pressed={hidden.has(l.id)} aria-label={`${l.id} ${hidden.has(l.id) ? "göster" : "gizle"}`}
              title={hidden.has(l.id) ? "Gizli: filme girmiyor (göster)" : "Gizle: bu izdeki klipler filme girmez"}
              onClick={() => toggleLane("hidden", l.id, `${l.id} ${hidden.has(l.id) ? "gösterildi" : "gizlendi"}`)}>
              {hidden.has(l.id) ? <Icon.eyeOff /> : <Icon.eye />}
            </button>
          )}
          {!l.video && (
            <button type="button" className="h-btn" aria-pressed={muted.has(l.id)} aria-label={`${l.id} ${muted.has(l.id) ? "sesini aç" : "sustur"}`}
              title={muted.has(l.id) ? "Susturuldu: bu izdeki kanallar filme girmez (sesi aç)" : "Sustur: bu izdeki kanallar filme girmez (çekimlerin kendi sesi değişmez)"}
              onClick={() => toggleLane("muted", l.id, `${l.id} ${muted.has(l.id) ? "sesi açıldı" : "susturuldu"}`)}>
              {muted.has(l.id) ? <Icon.speakerOff /> : <Icon.speaker />}
            </button>
          )}
          <button type="button" className="h-btn" aria-pressed={isLocked} aria-label={`${l.id} ${isLocked ? "kilidi aç" : "kilitle"}`}
            title={isLocked ? "Kilitli: düzenlenemez (kilidi aç)" : "Kilitle: bu izdeki klipler taşınmaz, kırpılmaz, silinmez"}
            onClick={() => toggleLane("locked", l.id, `${l.id} ${isLocked ? "kilidi açıldı" : "kilitlendi"}`)}>
            {isLocked ? <Icon.lock /> : <Icon.unlock />}
          </button>
          {removable && <button type="button" className="h-btn" disabled={busy} aria-label={`${l.id} kanalını kaldır`} title="Boş kanalı kaldır" onClick={() => closeLane(l)}>×</button>}
        </span>
      </div>
    );
  };

  const clipEl = (c0: EditClip, cls: string, inner: React.ReactNode, extraTitle = "") => {
    const c = view(c0);
    const key = refKey(c.ref);
    const off = (c.ref.kind === "track" ? tracks.get(c.ref.id)?.enabled === false : overlaysById.get(c.ref.id)?.enabled === false);
    const isLocked = locked.has(c0.lane);
    return (
      <div key={key} className={`clip ${cls}${selKeys.has(key) ? " sel" : ""}${off ? " off" : ""}${isLocked ? " locked" : ""}${drag?.moved && drag.group.some((g) => refKey(g.ref) === key) ? " dragging" : ""}`}
        style={{ left: x(c.start), width: Math.max(4, x(c.end - c.start) - 1) }} role="button" tabIndex={0} aria-pressed={selKeys.has(key)}
        title={`${c.label} · ${timecode(c.start)} – ${timecode(c.end)}${extraTitle}${off ? " · kapalı" : ""}${isLocked ? " · kilitli" : ""}`}
        onPointerDown={down(c0, "move")} onClick={(e: MouseEvent) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Enter") ed.setSel([c.ref]); }}>
        {inner}
        {!isLocked && ed.tool === "select" && <>
          <span className="clip-h l" onPointerDown={down(c0, "l")} aria-hidden="true" />
          <span className="clip-h r" onPointerDown={down(c0, "r")} aria-hidden="true" />
        </>}
      </div>
    );
  };

  const audioLane = (l: LaneInfo) => {
    const list: AudioClip[] = l.n === 1 ? lay.dialogue : l.n === 2 ? lay.music : l.n === 3 ? lay.effects : (lay.extra[l.n] ?? []);
    const cls = l.track === "dialogue" ? "dlg" : l.track === "music" ? "mus" : "sfx";
    const moving = clips.filter((c) => c.media === "audio" && view(c).lane === l.id && c.lane !== l.id);   // başka izden buraya sürüklenen
    return (
      <div key={l.id} data-lane={l.id} className={`trk aud${hover?.lane === l.id ? " dropping" : ""}${muted.has(l.id) ? " muted" : ""}${locked.has(l.id) ? " locked" : ""}`} {...laneDrag(l)}>
        {list.map((a) => {
          if (!a.track) {                                         // çekimin kendi sesi: bilgi için (Ses sayfasından değişir)
            return (
              <span key={a.id} className={`clip ${cls} own`} style={{ left: x(a.start), width: Math.max(3, x(a.end - a.start) - 1) }} title={`${a.title} · çekimin sesi: Ses sayfasından değişir`}>
                <Waveform url={a.url} length={a.end - a.start} />
                <span className="clip-t">{a.label}</span>
              </span>
            );
          }
          const c = clips.find((y) => y.ref.id === a.track!.id && y.ref.kind === "track");
          if (!c || view(c).lane !== l.id) return null;
          return clipEl(c, cls, <>
            <Waveform url={a.url} inS={view(c).inS} length={view(c).end - view(c).start} />
            <span className="clip-t">{a.label}</span>
          </>, ` · ${Number(a.track.gain_db).toFixed(0)} dB`);
        })}
        {moving.map((c) => clipEl(c, cls, <span className="clip-t">{c.label}</span>))}
        {ghost(l)}
      </div>
    );
  };

  const overlayLane = (l: LaneInfo) => (
    <div key={l.id} data-lane={l.id} className={`trk ovl${hover?.lane === l.id ? " dropping" : ""}${hidden.has(l.id) ? " hidden-lane" : ""}${locked.has(l.id) ? " locked" : ""}`} {...laneDrag(l)}>
      {clips.filter((c) => c.ref.kind === "overlay" && view(c).lane === l.id).map((c) => {
        const o = overlaysById.get(c.ref.id);
        const text = c.media === "text";
        return clipEl(c, text ? "ovl txt" : "ovl", <>
          {text ? <span className="txt-ico" aria-hidden="true"><Icon.text /></span> : o?.thumb_url && <img src={o.thumb_url} alt="" loading="lazy" draggable={false} />}
          <span className="clip-t">{c.label}</span>
        </>, text ? " · metin" : ` · ${c.media === "image" ? "görsel" : "video"}`);
      })}
      {ghost(l)}
    </div>
  );

  return (
    <section className={`pnl tl${ed.tool === "razor" ? " razor" : ""}`} aria-label="Zaman çizelgesi" data-tour="timeline">
      <header className="pnl-h tl-head">
        <h2>Zaman çizelgesi</h2>
        <span className="meta" title="Çekimler, sekanslar ve film">{ov.sequences.length} sekans · {ov.scenes.length} çekim</span>
        <FilmBadge />
        <div className="tl-tools tl-edit" role="toolbar" aria-label="Kurgu araçları">
          <div className="seg" role="group" aria-label="Araç">
            <button type="button" aria-pressed={ed.tool === "select"} title="Seçim (V): sürükle = taşı, kenar = kırp, Alt+sürükle = kopyala" onClick={() => ed.setTool("select")}><Icon.pointer /></button>
            <button type="button" aria-pressed={ed.tool === "razor"} title="Jilet (C): klibe tıkla = o anda böl" onClick={() => ed.setTool("razor")}><Icon.razor /></button>
          </div>
          <button type="button" className="btn ghost icon-btn" aria-pressed={ed.snap} title={`Yapışma (S): ${ed.snap ? "açık" : "kapalı"}`} onClick={() => ed.setSnap(!ed.snap)}><Icon.magnet /></button>
          <button type="button" className="btn ghost icon-btn" disabled={!ed.canUndo || busy} title={ed.nextUndo ? `Geri al: ${ed.nextUndo} (Cmd/Ctrl+Z)` : "Geri al (Cmd/Ctrl+Z)"} aria-label="Geri al" onClick={ed.undo}><Icon.undo /></button>
          <button type="button" className="btn ghost icon-btn" disabled={!ed.canRedo || busy} title={ed.nextRedo ? `Yinele: ${ed.nextRedo} (Cmd/Ctrl+Shift+Z)` : "Yinele (Cmd/Ctrl+Shift+Z)"} aria-label="Yinele" onClick={ed.redo}><Icon.redo /></button>
          <button type="button" className="btn ghost icon-btn" disabled={!selClips.length || busy} title="Seçili klipleri oynatma kafasında böl (Cmd/Ctrl+K)" aria-label="Böl" onClick={() => splitClips(selClips, pos ?? 0)}><Icon.split /></button>
          <button type="button" className="btn ghost icon-btn" disabled={busy} title="Oynatma kafasına metin ekle (T)" aria-label="Metin ekle" onClick={addText}><Icon.text /></button>
          <button type="button" className="btn ghost icon-btn" disabled={busy} title="Oynatma kafasına işaretçi ekle (M)" aria-label="İşaretçi ekle" onClick={addMarker}><Icon.marker /></button>
          <span className="tl-sep" aria-hidden="true" />
          <LaneAdd onAdd={openLane} next={nextLane} />
          <AddMedia lay={lay} scene={scene ?? null} pos={pos} place={place} lanes={lanes} newLane={newLane} />
          <span className="tc" title="Oynatma kafası">{timecode(pos ?? 0)}</span>
          <button type="button" className="btn ghost icon-btn" title="Uzaklaştır (-)" aria-label="Uzaklaştır" onClick={() => zoomBy(1 / 1.4)}><Icon.zoomOut /></button>
          <input type="range" min={1} max={60} step={0.25} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label="Zaman çizelgesi ölçeği" title="Ölçek (Cmd/Ctrl+tekerlek)" />
          <button type="button" className="btn ghost icon-btn" title="Yakınlaştır (=)" aria-label="Yakınlaştır" onClick={() => zoomBy(1.4)}><Icon.zoomIn /></button>
          <button className="btn ghost" type="button" title="Bütün filmi sığdır (\)" onClick={() => setZoom(1)}>Sığdır</button>
          <button className="btn" type="button" disabled={!done || busy} onClick={assemble}>Tamamlanan {done} sahneyi birleştir</button>
        </div>
      </header>
      <FilmAlert noteKey={TL_NOTE} />
      <NoteBox id={TL_NOTE} className="tl-note" />
      <div className="tl-grid">
        <div className="tl-heads">
          <div className="h-ruler" />
          <div className="h-seq"><b>SQ</b>Sekans</div>
          {lanes.video.map(head)}
          {lanes.audio.map(head)}
          {marks.length > 0 && <div className="h-aud" title="Müşteri notları: ilgili çekimin üstünde"><b>MN</b>Müşteri</div>}
          {qcs.length > 0 && <div className="h-aud" title="QC raporunda kalan kontroller (final film)"><b>QC</b>Kontrol</div>}
        </div>
        <div className="tl-scroll" ref={scroller}>
          <div className="tl-canvas" ref={canvas} style={{ width: total }} onClick={() => ed.sel.length && ed.setSel([])}>
            <div className="ruler" onPointerDown={rulerDown} onPointerMove={rulerMove} title="Tıkla ya da sürükle: oynatma kafasını taşı · M: işaretçi">
              {ticks.map((t) => <span key={t} style={{ left: x(t) }}>{timecode(t).slice(3, 8)}</span>)}
              {ed.markers.map((m, i) => (
                <button key={`${m.t}-${i}`} type="button" className={`mk mk-${m.color ?? "orange"}`} style={{ left: x(m.t) }}
                  title={`${m.label || "İşaret"} · ${timecode(m.t)} (çift tıkla: düzenle)`} aria-label={`İşaretçi: ${m.label || timecode(m.t)}`}
                  onClick={(e) => { e.stopPropagation(); onRuler(m.t); }}
                  onDoubleClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMarkerAt({ i, left: r.left, top: r.bottom }); }} />
              ))}
            </div>
            <div className="trk seq">
              {lay.bands.map((b) => <span key={b.id} className="band" style={{ left: x(b.start), width: Math.max(2, x(b.end - b.start) - 2) }} title={`${b.code} · ${b.title}`}>{b.code} · {b.title}</span>)}
            </div>
            {lanes.video.map((l) => l.n === 1 ? (
              <div key={l.id} data-lane="V1" className={`trk vid${hover?.lane === l.id ? " dropping" : ""}${locked.has("V1") ? " locked" : ""}`} {...laneDrag(l)}>
                {lay.shots.map(({ scene: sc, start, end, trans }, i) => {
                  const th = posterOf(sc);
                  const sd = shotDrag?.moved && shotDrag.sc.id === sc.id ? shotDrag : null;
                  let s = start, e2 = end;
                  if (sd?.mode === "l") s = Math.min(end - 0.2, start + sd.dx / pps);
                  if (sd?.mode === "r") e2 = Math.max(start + 0.2, end + sd.dx / pps);
                  const cls = ["clip", "vid", sc.status === "blocked" ? "blocked" : "", WORKING.has(sc.status) ? "work" : "", jumps.has(sc.scene_code) ? "jump" : "",
                    sc.generation ? "mixed" : "", sc.in_cut === false ? "out" : "", dropOn === sc.id ? "drop" : "", sd?.mode === "move" ? "dragging" : "",
                    sc.edit && (sc.edit.speed !== 1 || sc.edit.muted || sc.edit.gain_db) ? "fx" : ""].filter(Boolean).join(" ");
                  const extra = [sc.generation ? "karma üretim" : "", sc.split?.warning ?? "", sc.edit && sc.edit.speed !== 1 ? `hız ${sc.edit.speed}×` : "",
                    sc.edit?.muted ? "sessiz" : sc.edit?.gain_db ? `${sc.edit.gain_db > 0 ? "+" : ""}${sc.edit.gain_db} dB` : ""].filter(Boolean).join(" · ");
                  return (
                    <div key={sc.id} className={cls} aria-current={scene?.id === sc.id} role="button" tabIndex={0}
                      style={{ left: x(s), width: Math.max(4, x(e2 - s) - 2), ["--clip" as string]: EMOTION_COLOR[sc.emotion] || "#6b6f78",
                        ...(th ? { backgroundImage: `url(${th})` } : {}), ...(sd?.mode === "move" ? { transform: `translateX(${sd.dx}px)` } : {}) }}
                      title={`${sc.scene_code} · ${sc.description ?? ""} · ${shotLength(sc).toFixed(1)} sn${sc.in_cut === false ? " · filmde yok" : ""}${extra ? ` · ${extra}` : ""} · sürükle: sıra · kenar: kırp · Delete: ${sc.heading ? "filmden çıkar" : "sil"}`}
                      aria-label={`${sc.scene_code} çekimine git`}
                      onPointerDown={shotDown(sc, start, end, "move")} onPointerMove={shotMove} onPointerUp={shotUp}
                      onPointerCancel={() => { shotRef.current = null; setShotDrag(null); }}
                      onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => { if (ev.key === "Enter") onClip(sc); }}
                      onContextMenu={(ev) => openMenu(ev, sc)}
                      onDragOver={(ev) => { if (ev.dataTransfer.types.includes("text/x-hg-variation")) { ev.preventDefault(); ev.dataTransfer.dropEffect = "move"; if (dropOn !== sc.id) setDropOn(sc.id); } }}
                      onDragLeave={() => { if (dropOn === sc.id) setDropOn(null); }} onDrop={(ev) => dropTake(sc, ev)}>
                      <span className="lbl"><b>{sc.scene_code}</b><span>{sc.description}</span>{extra && <em>{extra}</em>}</span>
                      {!locked.has("V1") && ed.tool === "select" && <>
                        <span className="clip-h l" onPointerDown={shotDown(sc, start, end, "l")} aria-hidden="true" />
                        <span className="clip-h r" onPointerDown={shotDown(sc, start, end, "r")} aria-hidden="true" />
                      </>}
                      {i > 0 && trans && <span className="tl-trans-band" style={{ width: Math.max(4, x(trans.duration)) }} aria-hidden="true" />}
                    </div>
                  );
                })}
                {lay.shots.slice(1).map((s, k) => {
                  const i = k + 1;
                  const prev = lay.shots[i - 1];
                  const tr = s.trans;
                  return (
                    <button key={`cut-${s.scene.id}`} type="button" className={`tl-cut${tr ? " on" : ""}`} style={{ left: x(s.start + (tr ? tr.duration / 2 : 0)) }}
                      disabled={busy || locked.has("V1")} aria-label={`${prev.scene.scene_code} ile ${s.scene.scene_code} arası: ${tr ? transitionLabel(tr.type) : "kesme"}`}
                      title={tr ? `${transitionLabel(tr.type)} · ${tr.duration.toFixed(2)} sn (değiştir)` : "Kesme: geçiş ekle"}
                      onPointerDown={(ev) => ev.stopPropagation()}
                      onClick={(ev) => { ev.stopPropagation(); const r = ev.currentTarget.getBoundingClientRect(); setTransAt({ i, left: r.left - 8, top: r.top }); }}>
                      <Icon.transition />
                    </button>
                  );
                })}
                {shotsPreview != null && <span className="tl-ghost line" style={{ left: x(shotsPreview) }} />}
                {shotDrag?.moved && shotDrag.at != null && <span className="tl-snap" style={{ left: x(shotDrag.at) }} />}
                {ghost(l)}
              </div>
            ) : overlayLane(l))}
            {lanes.audio.map(audioLane)}
            {marks.length > 0 && (
              <div className="trk aud notes">
                {marks.map(({ n, t }) => (
                  <button key={n.id} type="button" className={`cmark${n.resolved ? " done" : ""}`} style={{ left: x(t) }}
                    title={`${n.label ?? ""} ${n.scene_code ?? ""} · ${n.text}${n.resolved ? " (çözüldü)" : ""}`} aria-label={`Müşteri notu: ${n.text}`}
                    onClick={() => onRuler(t)} />
                ))}
              </div>
            )}
            {qcs.length > 0 && (
              <div className="trk aud notes">
                {qcs.map((q) => (
                  <button key={q.key} type="button" className="cmark qc" style={{ left: x(q.t) }} title={`QC · ${q.name}: ${q.detail} (${q.tc})`}
                    aria-label={`QC sorunu: ${q.name}`} onClick={() => onRuler(q.t)} />
                ))}
              </div>
            )}
            {drag?.moved && drag.at != null && <div className="tl-snap" style={{ left: x(drag.at) }} />}
            {drag?.moved && (
              <div className="tl-drag-tip" style={{ left: x(drag.mode === "r" ? (drag.trim?.end ?? 0) : drag.mode === "l" ? (drag.trim?.start ?? 0) : drag.primary.start + drag.dt) }}>
                {drag.mode === "move" ? `${timecode(drag.primary.start + drag.dt)} (${drag.dt >= 0 ? "+" : "−"}${timecode(Math.abs(drag.dt))})${drag.copy ? " · kopya" : ""}`
                  : `${timecode(drag.mode === "l" ? drag.trim!.start : drag.trim!.end)} · ${((drag.trim!.end - drag.trim!.start)).toFixed(2)} sn`}
              </div>
            )}
            {pos != null && <div className="playhead" style={{ left: x(pos) }} />}
          </div>
        </div>
      </div>
      {transAt && (() => {
        const s = lay.shots[transAt.i], before = lay.shots.slice(0, transAt.i);
        const prev = before.findLast((y) => y.scene.in_cut !== false) ?? before.at(-1);      // filmde ondan önce gelen çekim
        if (!s || !prev) return null;
        const max = Math.max(0.1, Math.min(3, 0.45 * Math.min(shotLength(prev.scene), shotLength(s.scene))));
        return <TransitionMenu key={s.scene.id} at={{ left: transAt.left, top: transAt.top }} prev={prev.scene} cur={s.scene} max={max}
          onClose={() => setTransAt(null)} onPick={(type, d) => pickTransition(s.scene, type, d)}
          onWatch={() => { setTransAt(null); onWatch(Math.max(0, s.start - 1)); }} />;
      })()}
      {markerAt && ed.markers[markerAt.i] && (
        <MarkerMenu marker={ed.markers[markerAt.i]} at={{ left: markerAt.left, top: markerAt.top }} onClose={() => setMarkerAt(null)}
          onSave={(m) => { const list = ed.markers.map((y, j) => (j === markerAt.i ? m : y)); setMarkerAt(null); void ed.saveMarkers(list, "İşaretçi düzenlendi"); }}
          onRemove={() => { const list = ed.markers.filter((_, j) => j !== markerAt.i); setMarkerAt(null); void ed.saveMarkers(list, "İşaretçi silindi"); }} />
      )}
      {menu}
    </section>
  );
}

