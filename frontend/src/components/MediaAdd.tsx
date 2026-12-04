"use client";
/* Kurgu ekranında zaman çizelgesine dosya ekleme. İki yol aynı yükleyiciyi kullanır:
   - Sürükle-bırak: dosya hangi ize ve ana bırakılırsa oraya (lib/timelineDrop: V1'de klibin ortası = yerine, kenarı =
     araya; V2+ üst iz = görüntünün üstüne; ses izleri = o andan başlayan ses).
   - "Ekle" menüsü › Dosya: dosyayı seç, tek tıkla yerini seç (seçili çekimin yerine / ondan sonra / başa / sona, bir üst
     ize ya da yeni bir ize; sesler oynatma kafasında bir ses izine ya da yeni bir ses izine). Metin, işaretçi ve yeni
     kanal da aynı menüdedir: zaman çizelgesine bir şey eklemenin tek yeri.
   Görüntü üretilmez, para harcanmaz: klip dış çekim ya da üst iz klibi olur, ses sekans kanalı olur. */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { usePanel } from "@/lib/panel";
import { timecode, type Layout, type Overlay } from "@/lib/timeline";
import {
  ACCEPT, TRACK_TR, fileKind, insertAt, isVisual, laneTitle, overlayTarget, trackTarget, type DropTarget, type FileKind,
  type LaneInfo, type TrackKind,
} from "@/lib/timelineDrop";
import { compose, type Command } from "@/lib/history";
import type { Scene, StageResult } from "@/lib/types";
import { created } from "./timeline/commands";
import { Icon } from "./icons";
import { ToolMenu } from "./ui";

export { TL_NOTE } from "./timeline/editing";
import { TL_NOTE } from "./timeline/editing";

interface ShotResult extends StageResult { scene_id: string; scene_code: string; duration_s: number }
interface TrackResult { track: { id: string; duration_s?: number | null }; stages: string[] }
interface OverlayResult { overlay: Overlay; stages: string[] }

/** Dosyaları hedeflerine yükler. `prepare` (ör. yeni izi ayara yazmak) yüklemeden önce aynı işlemde çalışır. */
export type Place = (files: File[], targetFor: (kind: FileKind) => DropTarget, prepare?: () => Promise<unknown>) => void;

/** Aynı anda birden çok dosya: V1'de görseller art arda dizilir (ilki çekimin yerine geçtiyse sonrakiler onun arkasına
    yeni çekim olur); üst izde ve ses izlerinde her dosya bir öncekinin bittiği yerden başlar. */
export function useMediaPlacer(lay: Layout, remember?: (cmd: Command) => void): Place {
  const { projectId, act, note, selectScene, frozen } = usePanel();
  return (files, targetFor, prepare) => {
    if (!files.length || !projectId) return;
    if (frozen && files.some((f) => isVisual(fileKind(f)))) {
      note(TL_NOTE, "Üretim durduruldu: görüntü eklemek için önce alt banttan Üretime devam et.", "err");
      return;
    }
    note(TL_NOTE, `Yükleniyor: ${files.map((f) => f.name).join(", ")}…`);
    void act(async () => {
      if (prepare) await prepare();
      const done: string[] = [], skipped: string[] = [], cmds: Command[] = [];
      let shift = 0, offset = 0, visuals = 0;
      let last: string | null = null;
      for (const f of files) {
        const kind = fileKind(f);
        const t = kind ? targetFor(kind) : null;
        if (!t || t.kind === "none") { skipped.push(`${f.name} (${t ? t.label : "desteklenmeyen dosya türü"})`); continue; }
        const name = encodeURIComponent(f.name);
        if (t.kind === "replace" && shift === 0) {
          const r = await api.upload<StageResult>(`/scenes/${t.scene.id}/external?filename=${name}`, f);
          done.push(`${t.scene.scene_code} klibi değişti (${f.name})${r.blocked ? ", engelli" : ""}`);
          last = t.scene.id; shift = 1; visuals++;
        } else if (t.kind === "replace" || t.kind === "insert") {
          const index = (t.kind === "insert" ? t.index : lay.shots.findIndex((s) => s.scene.id === t.scene.id)) + shift;
          const r = await api.upload<ShotResult>(`/projects/${projectId}/shots?filename=${name}&index=${index}`, f);
          done.push(`${r.scene_code} yeni çekim (${f.name}, ${Number(r.duration_s).toFixed(1)} sn)`);
          last = r.scene_id; shift++; visuals++;
        } else if (t.kind === "overlay") {
          const start = (t.startS + offset).toFixed(2);
          const r = await api.upload<OverlayResult>(`/sequences/${t.sequenceId}/overlays?filename=${name}&lane=${t.lane}&start_s=${start}`, f);
          offset += Number(r.overlay.duration_s || 0);
          cmds.push(created(`${f.name} eklendi`, { kind: "overlay", id: r.overlay.id }));
          done.push(`V${t.lane} izine klip (${f.name}, ${Number(r.overlay.duration_s).toFixed(1)} sn)`);
        } else {
          const start = (t.startS + offset).toFixed(2);
          const laneQ = t.lane ? `&lane=${t.lane}` : "";
          const r = await api.upload<TrackResult>(`/sequences/${t.sequenceId}/tracks?kind=${t.track}&filename=${name}&start_s=${start}${laneQ}`, f);
          offset += Number(r.track.duration_s || 0);
          cmds.push(created(`${f.name} eklendi`, { kind: "track", id: r.track.id }));
          done.push(`${t.lane ? `A${t.lane}` : TRACK_TR[t.track]} izine ses (${f.name})`);
        }
      }
      if (last) selectScene(last);
      if (remember && cmds.length) remember(cmds.length === 1 ? cmds[0] : compose(`${cmds.length} dosya eklendi`, cmds));
      const parts = [
        done.length ? `${done.join(" · ")}.` : "",
        visuals ? "Görüntü üretilmedi, para harcanmadı." : "",
        skipped.length ? `Atlandı: ${skipped.join(" · ")}.` : "",
      ].filter(Boolean);
      note(TL_NOTE, parts.join(" "), done.length ? "ok" : "err");
      // başarı bildirimi izlerin üstünde durmasın: birkaç saniye sonra kapanır (atlanan dosya varsa kalır)
      if (done.length && !skipped.length) setTimeout(() => note(TL_NOTE, ""), 9000);
    }, TL_NOTE);
  };
}

/** Yeni iz: izin kendisi ve onu proje ayarına yazan işlem. */
export type NewLane = (what: "video" | TrackKind) => { lane: LaneInfo; save: () => Promise<unknown> };

/** "Ekle" menüsü: dosya, metin, işaretçi ya da yeni kanal. Dosya seçilince tek tıkla yeri seçilir; seçenekler seçilen
    dosyaların türüne göredir. */
export function AddMedia({ lay, scene, pos, place, lanes, newLane, next, onText, onMarker, onLane }: {
  lay: Layout; scene: Scene | null; pos: number | null; place: Place;
  lanes: { video: LaneInfo[]; audio: LaneInfo[] }; newLane: NewLane;
  /** Açılacak kanalların adları (V2, A4 …). */
  next: { video: string; audio: string };
  onText: () => void; onMarker: () => void; onLane: (what: "video" | TrackKind) => void;
}) {
  const { busy } = usePanel();
  const input = useRef<HTMLInputElement>(null);
  const btn = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [files, setFiles] = useState<File[] | null>(null);
  const [anchor, setAnchor] = useState<{ right: number; bottom: number } | null>(null);
  const close = () => { setFiles(null); if (input.current) input.current.value = ""; };

  useLayoutEffect(() => {                              // menü düğmenin üstünde açılır (zaman çizelgesi ekranın altında)
    if (!files || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    setAnchor({ right: Math.max(8, window.innerWidth - r.right), bottom: window.innerHeight - r.top + 6 });
  }, [files]);
  useEffect(() => {
    if (!files) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const click = (e: MouseEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("mousedown", click);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("mousedown", click); };
  }, [files]);

  const visual = (files ?? []).filter((f) => isVisual(fileKind(f)));
  const audio = (files ?? []).filter((f) => fileKind(f) === "audio");
  const unknown = (files ?? []).filter((f) => !fileKind(f));
  const i = scene ? lay.shots.findIndex((s) => s.scene.id === scene.id) : -1;
  const shot = i >= 0 ? lay.shots[i] : null;
  const at = pos ?? shot?.start ?? 0;

  const use = (list: File[], t: (k: FileKind) => DropTarget, prepare?: () => Promise<unknown>) => {
    place(list, t, prepare);
    const rest = (files ?? []).filter((f) => !list.includes(f) && fileKind(f));
    if (rest.length) setFiles(rest); else close();
  };
  const onNew = (list: File[], what: "video" | TrackKind) => {
    const { lane, save } = newLane(what);
    use(list, () => (lane.video ? overlayTarget(at, lane, lay) : trackTarget(at, lane, lay)), save);
  };
  type Opt = { label: string; title: string; target: DropTarget };
  const v1: Opt[] = [
    ...(shot ? [
      { label: `${shot.scene.scene_code} klibinin yerine`, title: "Seçili çekim bu klibi kullanır; önceki adaylar havuzda kalır",
        target: { kind: "replace", scene: shot.scene, at: shot.start, end: shot.end, label: "" } as DropTarget },
      { label: `${shot.scene.scene_code} çekiminden sonra`, title: "Seçili çekimin arkasına yeni çekim açılır", target: insertAt(i + 1, lay) },
    ] : []),
    { label: "Filmin başına", title: "İlk çekimin önüne yeni çekim", target: insertAt(0, lay) },
    { label: "Filmin sonuna", title: "Son çekimin arkasına yeni çekim", target: insertAt(lay.shots.length, lay) },
  ];
  const overlays = lanes.video.filter((l) => l.n > 1);
  const outside = trackTarget(at, lanes.audio[0], lay).kind === "none";      // oynatma kafası filmin dışında
  const lower = (k: TrackKind) => TRACK_TR[k].toLocaleLowerCase("tr");

  return (
    <>
      <span ref={btn} className="tl-add">
        <ToolMenu label="Ekle" primary disabled={busy} title="Dosya, metin, işaretçi ya da kanal ekle (dosyaları izlere sürükleyip de bırakabilirsin)" tour="timeline-add">{(shut) => {
          const item = (label: string, hint: string, run: () => void, title?: string) => (
            <button type="button" role="menuitem" title={title} onClick={() => { shut(); run(); }}><span className="mi-t">{label}</span>{hint && <kbd className="ctx-k">{hint}</kbd>}</button>
          );
          return <>
            {item("Video, görsel ya da ses dosyası…", "", () => input.current?.click())}
            {item("Metin", "T", onText, "Oynatma kafasına metin ekler")}
            {item("İşaretçi", "M", onMarker, "Oynatma kafasına işaretçi ekler")}
            <div className="menu-sep" />
            {item("Yeni görüntü kanalı", next.video, () => onLane("video"))}
            {(["music", "sfx", "dialogue"] as TrackKind[]).map((k) => <Fragment key={k}>{item(`Yeni ${lower(k)} kanalı`, next.audio, () => onLane(k))}</Fragment>)}
          </>;
        }}</ToolMenu>
      </span>
      <input ref={input} type="file" multiple accept={ACCEPT} hidden aria-hidden="true" tabIndex={-1}
        onChange={(e) => { const list = Array.from(e.target.files ?? []); if (list.length) setFiles(list); }} />
      {files && anchor && (
        <div ref={pop} className="tl-add-pop" role="dialog" aria-label="Dosyanın yeri" style={{ right: anchor.right, bottom: anchor.bottom }}>
          {visual.length > 0 && (
            <div className="stack">
              <b className="small">{visual.length === 1 ? visual[0].name : `${visual.length} video/görsel`}</b>
              <span className="faint small">Çekim olarak (V1). Görsel, çekimin süresi kadar (yeni çekimde 5 sn) sabit klip olur.</span>
              <div className="tl-add-opts">
                {v1.map((o) => <button key={o.label} type="button" className="btn" title={o.title} onClick={() => use(visual, () => o.target)}>{o.label}</button>)}
              </div>
              <span className="faint small">Ya da üst bir ize: alttaki görüntüyü oynatma kafasından ({timecode(at)}) başlayarak örter.</span>
              <div className="tl-add-opts">
                {overlays.map((l) => (
                  <button key={l.id} type="button" className="btn" disabled={outside} title={`${laneTitle(l)} izine, oynatma kafasından`}
                    onClick={() => use(visual, () => overlayTarget(at, l, lay))}>{l.id} izine</button>
                ))}
                <button type="button" className="btn" disabled={outside} title="Yeni bir üst görüntü izi açılır ve klip oraya konur"
                  onClick={() => onNew(visual, "video")}><Icon.plus />Yeni görüntü izine</button>
              </div>
            </div>
          )}
          {audio.length > 0 && (
            <div className="stack">
              <b className="small">{audio.length === 1 ? audio[0].name : `${audio.length} ses dosyası`}</b>
              <span className="faint small">{outside ? "Oynatma kafası filmin dışında: önce bir çekime git." : `Oynatma kafasından (${timecode(at)}) başlar.`}</span>
              <div className="tl-add-opts">
                {lanes.audio.map((l) => (
                  <button key={l.id} type="button" className="btn" disabled={outside} title={trackTarget(at, l, lay).label}
                    onClick={() => use(audio, () => trackTarget(at, l, lay))}>{laneTitle(l)}</button>
                ))}
                {(["music", "sfx", "dialogue"] as TrackKind[]).map((k) => (
                  <button key={k} type="button" className="btn" disabled={outside} title={`Yeni bir ${lower(k)} izi açılır ve ses oraya konur`}
                    onClick={() => onNew(audio, k)}><Icon.plus />Yeni {lower(k)} izine</button>
                ))}
              </div>
            </div>
          )}
          {unknown.length > 0 && <span className="warn small">Desteklenmiyor: {unknown.map((f) => f.name).join(", ")} (video: mp4, mov, webm, mkv · görsel: png, jpg, webp · ses: wav, mp3, ogg, m4a, flac)</span>}
          <div className="row"><span className="grow" /><button type="button" className="btn ghost" onClick={close}>Vazgeç</button></div>
        </div>
      )}
    </>
  );
}
