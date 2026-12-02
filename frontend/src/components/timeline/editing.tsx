"use client";
/* Kurgu ekranının ortak düzenleme durumu: seçili klipler, geri al/yinele geçmişi, araç (seçim / jilet), yapışma,
   izler (proje ayarı timeline_lanes), işaretçiler (timeline_markers) ve üst iz klipleri. Zaman çizelgesi, klip
   özellikleri paneli, çekim denetçisinin Kurgu sekmesi ve izleyicideki dönüştürme kutusu bunu paylaşır. */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import useSWR from "swr";
import { api, fetcher } from "@/lib/api";
import type { ClipRef } from "@/lib/edit";
import { History, type Command } from "@/lib/history";
import { usePanel } from "@/lib/panel";
import type { Overlay } from "@/lib/timeline";
import type { LanesConfig } from "@/lib/timelineDrop";

export const TL_NOTE = "timeline";

export interface Marker { t: number; label?: string; color?: string }
export type Tool = "select" | "razor";

interface Editing {
  /** Değişikliği yapar ve geçmişe ekler: exec sunucuyu değiştirir ve tersini bilen komutu döndürür (null: kayıt yok). */
  run: (label: string, exec: () => Promise<Command | null>, done?: string) => Promise<boolean>;
  /** Başka bir yoldan (ör. dosya yükleme) yapılmış değişikliği geçmişe ekler. */
  remember: (cmd: Command) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean; canRedo: boolean; nextUndo: string | null; nextRedo: string | null;
  sel: ClipRef[]; setSel: (r: ClipRef[]) => void;
  tool: Tool; setTool: (t: Tool) => void;
  snap: boolean; setSnap: (on: boolean) => void;
  overlays: Overlay[];
  lanesCfg: LanesConfig;
  /** İz ayarını yazar (geçmişe eklenir). */
  saveLanes: (next: LanesConfig, label: string) => Promise<boolean>;
  markers: Marker[];
  saveMarkers: (next: Marker[], label: string) => Promise<boolean>;
  /** Zaman çizelgesinin eylemleri (klip panelinden çağrılır): seçili klipleri oynatma kafasında böl. */
  actions: React.MutableRefObject<{ split?: () => void }>;
}

const Ctx = createContext<Editing | null>(null);

export function useEditing(): Editing {
  const c = useContext(Ctx);
  if (!c) throw new Error("useEditing yalnızca EditProvider içinde");
  return c;
}

/** Bağlam dışında (ör. denetçi başka bir sayfada) null döner. */
export const useEditingMaybe = () => useContext(Ctx);

export function EditProvider({ children }: { children: ReactNode }) {
  const { ov, projectId, act, note } = usePanel();
  const history = useRef(new History());
  const [, setVersion] = useState(0);
  const bump = () => setVersion((v) => v + 1);
  const [sel, setSel] = useState<ClipRef[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [snap, setSnap] = useState(true);
  const { data: overlayRows } = useSWR<Overlay[]>(projectId ? `/projects/${projectId}/overlays` : null, fetcher);
  const settings = ov?.project.settings as unknown as { timeline_lanes?: LanesConfig; timeline_markers?: Marker[] } | undefined;
  const lanesCfg = useMemo(() => settings?.timeline_lanes ?? {}, [settings?.timeline_lanes]);
  const markers = useMemo(() => settings?.timeline_markers ?? [], [settings?.timeline_markers]);

  const run = useCallback((label: string, exec: () => Promise<Command | null>, done?: string) => act(async () => {
    const cmd = await exec();
    if (cmd) { history.current.push(cmd); bump(); }
    note(TL_NOTE, done ?? `${label}.`, "ok");
  }, TL_NOTE), [act, note]);

  const undo = useCallback(() => {
    if (!history.current.canUndo) { note(TL_NOTE, "Geri alınacak bir şey yok.", ""); return; }
    void act(async () => {
      try {
        const c = await history.current.undo();
        if (c) note(TL_NOTE, `Geri alındı: ${c.label}.`, "ok");
      } finally { bump(); }
    }, TL_NOTE);
  }, [act, note]);
  const redo = useCallback(() => {
    if (!history.current.canRedo) { note(TL_NOTE, "Yinelenecek bir şey yok.", ""); return; }
    void act(async () => {
      try {
        const c = await history.current.redo();
        if (c) note(TL_NOTE, `Yinelendi: ${c.label}.`, "ok");
      } finally { bump(); }
    }, TL_NOTE);
  }, [act, note]);

  const saveSetting = useCallback((key: "timeline_lanes" | "timeline_markers", before: unknown, after: unknown, label: string) =>
    run(label, async () => {
      await api.patch(`/projects/${projectId}`, { settings: { [key]: after } });
      return {
        label,
        undo: () => api.patch(`/projects/${projectId}`, { settings: { [key]: before } }),
        redo: () => api.patch(`/projects/${projectId}`, { settings: { [key]: after } }),
      };
    }), [projectId, run]);

  const remember = useCallback((cmd: Command) => { history.current.push(cmd); bump(); }, []);
  const actions = useRef<{ split?: () => void }>({});

  const value: Editing = {
    run, remember, undo, redo,
    canUndo: history.current.canUndo, canRedo: history.current.canRedo,
    nextUndo: history.current.nextUndo, nextRedo: history.current.nextRedo,
    sel, setSel, tool, setTool, snap, setSnap,
    overlays: overlayRows ?? [],
    lanesCfg, saveLanes: (next, label) => saveSetting("timeline_lanes", lanesCfg, next, label),
    markers, saveMarkers: (next, label) => saveSetting("timeline_markers", markers, next, label),
    actions,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
