"use client";
/* Kurgu ekranında zaman çizelgesine dosya ekleme. İki yol aynı yükleyiciyi kullanır:
   - Sürükle-bırak: dosya hangi ize ve ana bırakılırsa oraya (lib/timelineDrop: klibin ortası = yerine, kenarı = araya).
   - "Ekle" düğmesi: dosyayı seç, tek tıkla yerini seç (seçili çekimin yerine / ondan sonra / başa / sona; sesler
     oynatma kafasında anlatım, müzik ya da efekt izine).
   Görüntü üretilmez, para harcanmaz: klip dış çekim olur (ses, renk ve montajdan geçer), ses sekans kanalı olur. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { usePanel } from "@/lib/panel";
import { timecode, type Layout } from "@/lib/timeline";
import {
  ACCEPT, TRACK_LANE_TR, fileKind, insertAt, isVisual, trackTarget, type DropTarget, type FileKind, type TrackKind,
} from "@/lib/timelineDrop";
import type { Scene, StageResult } from "@/lib/types";
import { Icon } from "./icons";

export const TL_NOTE = "timeline";

interface ShotResult extends StageResult { scene_id: string; scene_code: string; duration_s: number }
interface TrackResult { track: { id: string; duration_s?: number | null }; stages: string[] }

export type Place = (files: File[], targetFor: (kind: FileKind) => DropTarget) => void;

/** Dosyaları hedeflerine yükler. Aynı anda birden çok dosya: görseller art arda dizilir (ilki çekimin yerine geçtiyse
    sonrakiler onun arkasına yeni çekim olur), sesler bir öncekinin bittiği yerden başlar. */
export function useMediaPlacer(lay: Layout): Place {
  const { projectId, act, note, selectScene, frozen } = usePanel();
  return (files, targetFor) => {
    if (!files.length || !projectId) return;
    if (frozen) { note(TL_NOTE, "Üretim durduruldu: dosya eklemek için önce alt banttan Üretime devam et.", "err"); return; }
    const names = files.map((f) => f.name).join(", ");
    note(TL_NOTE, `Yükleniyor: ${names}…`);
    void act(async () => {
      const done: string[] = [], skipped: string[] = [];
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
        } else {
          const start = (t.startS + offset).toFixed(2);
          const r = await api.upload<TrackResult>(`/sequences/${t.sequenceId}/tracks?kind=${t.track}&filename=${name}&start_s=${start}`, f);
          offset += Number(r.track.duration_s || 0);
          done.push(`${TRACK_LANE_TR[t.track]} izine ses (${f.name})`);
        }
      }
      if (last) selectScene(last);
      const parts = [
        done.length ? `${done.join(" · ")}.` : "",
        visuals ? "Görüntü üretilmedi, para harcanmadı; filmde görmek için \"birleştir\"." : "",
        skipped.length ? `Atlandı: ${skipped.join(" · ")}.` : "",
      ].filter(Boolean);
      const text = parts.join(" ");
      note(TL_NOTE, text, done.length ? "ok" : "err");
      // başarı bildirimi izlerin üstünde durmasın: birkaç saniye sonra kapanır (atlanan dosya varsa kalır)
      if (done.length && !skipped.length) setTimeout(() => note(TL_NOTE, ""), 9000);
    }, TL_NOTE);
  };
}

/** "Ekle" düğmesi: dosya seçilir, sonra tek tıkla yeri seçilir. Seçenekler seçilen dosyaların türüne göre. */
export function AddMedia({ lay, scene, pos, place }: { lay: Layout; scene: Scene | null; pos: number | null; place: Place }) {
  const { busy, frozen } = usePanel();
  const input = useRef<HTMLInputElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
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

  const use = (list: File[], t: (k: FileKind) => DropTarget) => {
    place(list, t);
    const rest = (files ?? []).filter((f) => !list.includes(f) && fileKind(f));
    if (rest.length) setFiles(rest); else close();
  };
  const visualOptions: { label: string; target: DropTarget; title: string }[] = [
    ...(shot ? [
      { label: `${shot.scene.scene_code} klibinin yerine`, title: "Seçili çekim bu klibi kullanır; önceki adaylar havuzda kalır",
        target: { kind: "replace", scene: shot.scene, at: shot.start, end: shot.end, label: "" } as DropTarget },
      { label: `${shot.scene.scene_code} çekiminden sonra`, title: "Seçili çekimin arkasına yeni çekim açılır", target: insertAt(i + 1, lay) },
    ] : []),
    { label: "Filmin başına", title: "İlk çekimin önüne yeni çekim", target: insertAt(0, lay) },
    { label: "Filmin sonuna", title: "Son çekimin arkasına yeni çekim", target: insertAt(lay.shots.length, lay) },
  ];
  const kinds: TrackKind[] = ["music", "sfx", "dialogue"];

  return (
    <>
      <button ref={btn} className="btn primary" type="button" disabled={busy || frozen} aria-haspopup="dialog" aria-expanded={Boolean(files)}
        title={frozen ? "Üretim durduruldu, önce Üretime devam et" : "Video, görsel ya da ses ekle (dosyaları izlere sürükleyip de bırakabilirsin)"}
        onClick={() => input.current?.click()} data-tour="timeline-add">
        <Icon.plus />Ekle
      </button>
      <input ref={input} type="file" multiple accept={ACCEPT} hidden aria-hidden="true" tabIndex={-1}
        onChange={(e) => { const list = Array.from(e.target.files ?? []); if (list.length) setFiles(list); }} />
      {files && anchor && (
        <div ref={pop} className="tl-add-pop" role="dialog" aria-label="Dosyanın yeri" style={{ right: anchor.right, bottom: anchor.bottom }}>
          {visual.length > 0 && (
            <div className="stack">
              <b className="small">{visual.length === 1 ? visual[0].name : `${visual.length} video/görsel`}</b>
              <span className="faint small">Nereye? Görsel, çekimin süresi kadar (yeni çekimde 5 sn) sabit klip olur.</span>
              <div className="tl-add-opts">
                {visualOptions.map((o) => (
                  <button key={o.label} type="button" className="btn" title={o.title} onClick={() => use(visual, () => o.target)}>{o.label}</button>
                ))}
              </div>
            </div>
          )}
          {audio.length > 0 && (
            <div className="stack">
              <b className="small">{audio.length === 1 ? audio[0].name : `${audio.length} ses dosyası`}</b>
              <span className="faint small">Oynatma kafasından ({timecode(at)}) başlar.</span>
              <div className="tl-add-opts">
                {kinds.map((k) => {
                  const t = trackTarget(at, k, lay);
                  return (
                    <button key={k} type="button" className="btn" disabled={t.kind === "none"} title={t.label}
                      onClick={() => use(audio, () => trackTarget(at, k, lay))}>{TRACK_LANE_TR[k]}</button>
                  );
                })}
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
