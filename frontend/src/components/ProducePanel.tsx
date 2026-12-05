"use client";
/* Denetçinin açılış sekmesi (yönetmen kararı 2026-12-04): çekimi üretmek için gereken üç şey. Görsel (seçince ya da
   bırakınca hemen yüklenir), Durağan / Hareketli ve fiyatı üstünde yazan tek düğme. Diğer her şey Ayrıntı sekmesindedir. */
import { useRef, useState, type DragEvent } from "react";
import { useSWRConfig } from "swr";
import { api } from "@/lib/api";
import { defaultResolution, engineShort } from "@/lib/engines";
import { MOVE_TR } from "@/lib/i18n";
import { usePanel } from "@/lib/panel";
import { isStill, motionPatch, produceState } from "@/lib/produce";
import { resultText, usdTr } from "@/lib/text";
import type { FalPlan, Scene, SceneAssetRef, StageResult } from "@/lib/types";
import { Icon } from "./icons";
import { MoreCandidates } from "./MoreCandidates";
import { TranslationMark } from "./TranslationMark";
import { NoteBox, StatusDot } from "./ui";

const IMAGES = "image/png,image/jpeg,image/webp";

export function ProducePanel({ sc, plan, refMode, error, missing, onDetail }: {
  sc: Scene; plan: FalPlan | undefined;
  /** Referans modu: kare kullanılmaz, video onaylı referanslardan üretilir. */
  refMode: boolean;
  error: string; missing: (list: SceneAssetRef[]) => React.ReactNode; onDetail: () => void;
}) {
  const { ov, meta, busy, frozen, projectId, act, note, setVar, refresh } = usePanel();
  const { mutate } = useSWRConfig();
  const [sending, setSending] = useState(false);                    // basıldı, çekimin yeni durumu henüz okunmadı
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const moves = useRef<Record<string, string>>({});                 // durağandan önceki kamera (çekim başına)
  const cfg = ov?.project.settings;
  const st = produceState(sc, { frozen, lint: cfg?.lint_strictness ?? "block" });
  const still = isStill(sc);
  const cam = (sc.camera_effective || sc.camera || {}).movement;
  const working = sending || st.label === "Üretiliyor…";
  const framed = !refMode && sc.method === "generate";
  const ready = sc.method === "external";                           // yüklenmiş hazır klip: üretim düğmesi yok
  const animatable = ready && !sc.heading;                          // Kurgu'dan eklenen görsel/klip: canlandırılabilir
  const [idea, setIdea] = useState("");
  const engine = sc.engine ?? meta?.video?.draft_engine ?? "h3max";
  const projectRes = (cfg as unknown as Record<string, unknown> | undefined)?.[`${engine}_resolution`] as string | null | undefined;
  const resolution = plan?.resolution ?? sc.video_opts?.resolution ?? (projectRes || defaultResolution(engine, meta?.video));
  const price = plan?.cost ? ` (~${usdTr(plan.cost.reserve_usd)}${meta?.dry_run ? " sanal" : ""})` : "";

  const upload = (file: File | undefined) => {
    if (input.current) input.current.value = "";
    if (!file) return;
    if (!IMAGES.includes(file.type) || !file.type) { note("inspector", "Görsel PNG, JPG ya da WebP olmalı.", "err"); return; }
    void act(async () => {
      await api.upload(`/scenes/${sc.id}/keyframe?filename=${encodeURIComponent(file.name)}`, file);
      note("inspector", `${file.name} yüklendi: video bu görselden başlayacak.`, "ok");
    }, "inspector");
  };
  const choose = (on: boolean) => {
    if (on === still) return;
    if (on && cam) moves.current[sc.id] = cam;
    void act(async () => {
      await api.patch(`/scenes/${sc.id}`, motionPatch(sc, on, moves.current[sc.id]));
      note("inspector", "");
    }, "inspector");
  };
  const produce = (thaw = false) => act(async () => {
    setSending(true);
    try {
      const r = await api.post<StageResult>(`/scenes/${sc.id}/render?force_visual=true${thaw ? "&thaw=true" : ""}`);
      setVar(null);
      note("inspector", (thaw ? "Donma bu çekim için kaldırıldı; iş bitince proje yeniden donacak. " : "") + resultText(r), r.blocked ? "err" : "ok");
      await refresh();        // düğme, sunucu çekimi "sırada" gösterene dek kapalı kalır
    } finally { setSending(false); }
  }, "inspector");
  const animate = () => act(async () => {
    await api.post(`/scenes/${sc.id}/animate`, { prompt: idea });
    setIdea("");
    note("inspector", "");
    await refresh();
  }, "inspector");
  const turbo = Boolean(plan?.turbo);
  const setTurbo = (on: boolean) => act(async () => {
    await api.patch(`/scenes/${sc.id}`, { video_turbo: on ? "on" : "off" });
    await mutate(`/scenes/${sc.id}/fal-plan`);
    note("inspector", "");
  }, "inspector");
  const acceptStills = () => act(async () => {
    await api.patch(`/projects/${projectId}`, { settings: { asset_min_status: "still_approved" } });
    note("inspector", "Bu filmde artık onaylı görsel yeterli. Henüz hiçbir şey üretilmedi.", "ok");
  }, "inspector");
  const drop = {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); if (!busy && !working) upload(e.dataTransfer.files[0]); },
  };

  return (
    <div className="prod" data-tour="produce">
      <div className="prod-h">{!(sc.status === "blocked" && st.enabled) && <StatusDot status={sc.status} />}<p>{sc.description}
        {sc.method === "generate" && sc.description?.trim() && (
          <TranslationMark inline text={sc.description} source={{ projectId, texts: [sc.description], names: sc.characters ?? [], lang: sc.prompt_lang ?? "tr" }} />
        )}</p></div>

      {framed && <>
        <button type="button" className={`prod-img${over ? " over" : ""}${sc.keyframe_url ? "" : " none"}`} disabled={busy || working} data-tour="first-frame"
          title="PNG, JPG ya da WebP; tıkla ya da buraya bırak" onClick={() => input.current?.click()} {...drop}>
          {sc.keyframe_url && <img src={sc.keyframe_url} alt="Videonun başladığı görsel" />}
          <span><Icon.plus />{sc.keyframe_url ? "Görseli değiştir" : "Görsel yükle"}</span>
        </button>
        <input ref={input} type="file" accept={IMAGES} hidden aria-hidden="true" tabIndex={-1} onChange={(e) => upload(e.target.files?.[0])} />
      </>}

      {animatable && (
        <form className="prod-anim" onSubmit={(e) => { e.preventDefault(); if (idea.trim()) void animate(); }}>
          {sc.keyframe_url && <div className="prod-img"><img src={sc.keyframe_url} alt="Eklenen görsel" /></div>}
          <textarea rows={3} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="Videoda ne olsun?"
            aria-label="Videoda ne olsun?" disabled={busy} />
          <button type="submit" className="btn primary" disabled={busy || !idea.trim()}>Canlandır</button>
        </form>
      )}

      {sc.more_candidates?.ask && <MoreCandidates key={sc.id} sc={sc} />}
      <div className="prod-foot">
        {framed && (
          <div className="prod-move" role="group" aria-label="Hareket" data-tour="end-frame">
            <button type="button" aria-pressed={still} disabled={busy || working} onClick={() => choose(true)}>
              <b>Durağan</b><small>Kamera sabit, video aynı görselde biter</small></button>
            <button type="button" aria-pressed={!still} disabled={busy || working} onClick={() => choose(false)}>
              <b>Hareketli</b><small>{!still && cam ? `Serbest ilerler, kamera: ${MOVE_TR[cam] ?? cam}` : "Serbest ilerler, kamera hareket eder"}</small></button>
          </div>
        )}
        <NoteBox id="inspector" />
        {error && !working && <p className="warn small prod-err">{error}</p>}
        {st.text && !animatable && <p className="prod-why">{(st.stop === "still" || st.stop === "asset") && <>{missing(sc.missing)} </>}{st.text}</p>}
        {st.stop === "still"
          ? <button type="button" className="btn prod-go" disabled={busy} title="Proje ayarı: varlıklarda en az durum 'durağan onaylı' olur; üretim başlamaz" onClick={acceptStills}>Onaylı görselle devam et</button>
          : st.stop === "frozen"
            ? <button type="button" className="btn prod-go" disabled={busy || working} title="Donma yalnızca bu çekim için kaldırılır; işi bitince proje yeniden donar" onClick={() => produce(true)}>{working ? "Üretiliyor…" : `Yalnızca bu çekimi üret${price}`}</button>
            : ready ? null : (
              <div className="prod-go-row">
                <button type="button" className="btn primary prod-go" disabled={!st.enabled || busy || working} onClick={() => produce()} data-tour="produce-go">{working ? "Üretiliyor…" : st.label + price}</button>
                {plan?.turbo_available && (
                  <button type="button" className={`btn prod-turbo${turbo ? " on" : ""}`} aria-pressed={turbo} disabled={busy || working}
                    aria-label="H3 Max Turbo" title={turbo ? "H3 Max Turbo açık" : "H3 Max Turbo"} onClick={() => void setTurbo(!turbo)}><Icon.bolt /></button>
                )}
              </div>
            )}
        {st.stop === "detail" && !animatable && <button type="button" className="btn" onClick={onDetail}>Ayrıntı'yı aç</button>}
        {!ready && <p className="prod-sum">
          <span>{engineShort(engine, turbo ? plan?.engine_label : sc.engine_label ?? undefined)} · {resolution} · {String(Number(sc.duration_s)).replace(".", ",")} sn</span>
          <button type="button" className="btn ghost" onClick={onDetail}>Değiştir</button>
        </p>}
      </div>
    </div>
  );
}
