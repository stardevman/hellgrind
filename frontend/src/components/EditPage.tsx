"use client";
/* Kurgu sayfası (kurgu yazılımı düzeni): solda çekim havuzu ve olaylar, ortada zaman kodlu izleyici ve çekimin
   adayları, sağda denetçi, altta görüntü/diyalog/müzik izleriyle zaman çizelgesi. İzleyici ve oynatma kafası
   birbirine bağlıdır: filmde oynarken kafa çekimler üzerinde ilerler, cetvele tıklamak filmi oraya sarar. */
import {
  memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode, type RefObject,
} from "react";
import { api } from "@/lib/api";
import { parseIds, playable, toggle } from "@/lib/compare";
import { promoteText } from "@/lib/mixing";
import { resolutionBadge } from "@/lib/finishing";
import { LIVE, liveCut, type LiveCut } from "@/lib/liveFilm";
import { cleanUrl, liveOverlays, livePlan } from "@/lib/liveMix";
import { pickMedia, posterOf } from "@/lib/media";
import { readFlag, usePanel, writeFlag } from "@/lib/panel";
import { reviewMark } from "@/lib/review";
import { clock, eventText, tileSpec, usd } from "@/lib/text";
import { FPS, filmToTimeline, layout, sameFrame, shotWindow, timecode, timelineToFilm, type Layout, type ShotClip } from "@/lib/timeline";
import { toggleCut, useShotMenu } from "./ShotMenu";
import type { CutClip, Film, PromoteResult, Scene, Variation } from "@/lib/types";
import { SafeAreas, SafeToggle } from "./Broadcast";
import { ClipReview } from "./ClipReview";
import { Icon } from "./icons";
import { Inspector } from "./Inspector";
import { TL_NOTE } from "./MediaAdd";
import { StatusDot, shortcutTarget } from "./ui";
import { ClipPanel } from "./timeline/ClipPanel";
import { EditProvider, useEditing } from "./timeline/editing";
import { useFilmLine } from "./timeline/FilmStatus";
import { Timeline } from "./timeline/Timeline";
import { useLiveMix } from "./timeline/useLiveMix";
import { LivePlayer, type Playback } from "./timeline/LivePlayer";
import { CleanFrame, HoldFrame, LiveOverlays, type Moved } from "./timeline/LiveOverlays";
import { ViewerGuide } from "./timeline/ViewerGuide";

type Mode = "shot" | "film";
const INSP_KEY = "hg-inspector";     // denetçi açık mı (tarayıcıda hatırlanır; varsayılan kapalı)

/* ---------- oynatıcı durumu (izleyici ile zaman çizelgesi paylaşır) ---------- */

function usePlayer() {
  const ref = useRef<Playback | null>(null);
  const pending = useRef<number | null>(null);
  const resume = useRef(false);                           // yeni video yüklenince oynamaya başlasın
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [mute, setMute] = useState(false);                // yalnızca dinlemeyi susturur: filme yazılmaz, sayfa yenilenince açılır
  const [loaded, setLoaded] = useState<string | null>(null);    // karesi ekranda olan video

  const bind = useCallback((el: Playback | null) => { ref.current = el; }, []);
  const seek = useCallback((t: number) => {
    const v = ref.current;
    if (v && v.readyState >= 1) { v.currentTime = Math.max(0, Math.min(t, (v.duration || t) - 0.001)); setTime(v.currentTime); }
    else pending.current = t;
  }, []);
  const play = useCallback(() => { ref.current?.play().catch(() => {}); }, []);
  const pause = useCallback(() => { ref.current?.pause(); }, []);
  const toggle = useCallback(() => { const v = ref.current; if (v) { if (v.paused) play(); else pause(); } }, [play, pause]);
  const step = useCallback((dt: number) => { const v = ref.current; if (v) { v.pause(); seek(v.currentTime + dt); } }, [seek]);
  /** Video değişince (yeni film, başka kaynak) t anından sürer; `on`: oynayarak. */
  const carry = useCallback((t: number, on: boolean) => { pending.current = t; resume.current = on; }, []);

  useEffect(() => {                                       // oynarken zaman kodu kare hızında güncellenir
    if (!playing) return;
    let raf = 0;
    const tick = () => { if (ref.current) setTime(ref.current.currentTime); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const events = {
    onLoadedMetadata: (e: At) => {
      const v = e.currentTarget;
      setDuration(v.duration || 0);
      if (pending.current != null) { v.currentTime = Math.min(pending.current, (v.duration || 0) - 0.001); pending.current = null; }
      setTime(v.currentTime);
      if (resume.current) void v.play().catch(() => setPlaying(false));
      else setPlaying(!v.paused);                         // önceki video oynarken değiştiyse düğme "duraklat"ta kalmasın
      resume.current = false;
    },
    onLoadedData: (e: At) => { if (!e.currentTarget.seeking) setLoaded(e.currentTarget.getAttribute("src")); },
    onDurationChange: (e: At) => { setDuration(e.currentTarget.duration || 0); if (!playing) setTime(e.currentTarget.currentTime); },
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onEnded: (e: At) => { if (loop) { e.currentTarget.currentTime = 0; void e.currentTarget.play(); } else setPlaying(false); },
    onTimeUpdate: (e: At) => { if (!playing) setTime(e.currentTarget.currentTime); },
    onSeeked: (e: At) => { setTime(e.currentTarget.currentTime); setLoaded(e.currentTarget.getAttribute("src")); },
  };
  return { ref, bind, seek, play, pause, toggle, step, carry, time, duration, playing, loop, setLoop, mute, setMute, loaded, events, pending };
}
type At = { currentTarget: Playback };
type Player = ReturnType<typeof usePlayer>;

/** Canlı film: film yenilenirken izleyicinin videosu yerine çekimlerin klipleri oynar (geçiş, kırpma, sıra hemen görünür). */
function LiveView({ cut, player }: { cut: LiveCut; player: Player }) {
  const box = useRef<HTMLDivElement>(null);
  const [p] = useState(() => { const x = new LivePlayer(); x.setShots(cut.shots, cut.duration); return x; });
  const ev = useRef(player.events);
  useEffect(() => { ev.current = player.events; });
  const { bind } = player;
  const start = useRef(cut);
  useLayoutEffect(() => {
    const at = { currentTarget: p };
    const on: [string, () => void][] = [
      ["loadeddata", () => ev.current.onLoadedData(at)], ["seeked", () => ev.current.onSeeked(at)], ["play", () => ev.current.onPlay()],
      ["pause", () => ev.current.onPause()], ["ended", () => ev.current.onEnded(at)], ["durationchange", () => ev.current.onDurationChange(at)]];
    for (const [k, f] of on) p.addEventListener(k, f);
    p.attach(box.current!);
    bind(p);
    ev.current.onLoadedMetadata(at);
    return () => { bind(null); for (const [k, f] of on) p.removeEventListener(k, f); p.detach(); };
  }, [bind, p]);
  useLayoutEffect(() => { if (start.current !== cut) { start.current = cut; p.setShots(cut.shots, cut.duration); } }, [cut, p]);
  return <div ref={box} className="live-box" onClick={player.toggle} />;
}

/* ---------- çekim havuzu ---------- */

/** Müşteri notları: sürüm, zaman kodu, çekim ve metin; çözüldü / çözülmedi. Nota tıklamak çekimi seçer. */
function ClientNotes() {
  const { ov, selectScene, busy, act, note } = usePanel();
  const notes = ov?.client?.notes ?? [];
  const resolve = (id: string, resolved: boolean) => act(async () => {
    await api.patch(`/client-notes/${id}`, { resolved });
    note("inspector", resolved ? "Müşteri notu çözüldü olarak işaretlendi." : "Müşteri notu yeniden açıldı.", "ok");
  }, "inspector");
  return (
    <ol className="cnotes">
      {notes.map((n) => (
        <li key={n.id} className={n.resolved ? "done" : ""}>
          <label className="check" title={n.resolved ? "Çözüldü" : "Çözülmedi"}>
            <input type="checkbox" checked={n.resolved} disabled={busy} onChange={(e) => void resolve(n.id, e.target.checked)} aria-label={`${n.text} çözüldü`} />
          </label>
          <button type="button" className="cn-body" disabled={!n.scene_id} onClick={() => n.scene_id && selectScene(n.scene_id)}>
            <span className="mono small faint">{n.label ?? n.gate_tr}{n.at_s != null ? ` · ${timecode(n.at_s)}` : ""}{n.scene_code ? ` · ${n.scene_code}` : ""}</span>
            <span>{n.text}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function ShotBin({ onPick, onSeek }: { onPick: () => void; onSeek: (t: number, fresh: boolean) => void }) {
  const { ov, scene, selectScene } = usePanel();
  const [tab, setTab] = useState<"shots" | "takes" | "events" | "notes">("takes");
  const [openMenu, menu] = useShotMenu();
  if (!ov) return null;
  const codes = Object.fromEntries(ov.scenes.map((s) => [s.id, s.scene_code]));
  const groups = ov.sequences.map((q) => ({ q, scenes: ov.scenes.filter((s) => s.sequence_id === q.id) }))
    .concat([{ q: null as never, scenes: ov.scenes.filter((s) => !ov.sequences.some((q) => q.id === s.sequence_id)) }])
    .filter((g) => g.scenes.length);
  return (
    <section className="pnl bin" data-tour="edit-bin">
      <div className="pnl-tabs" role="tablist" aria-label="Havuz">
        <button type="button" role="tab" aria-selected={tab === "takes"} onClick={() => setTab("takes")}>Adaylar{scene ? <span className="faint mono"> {scene.variations.filter(playable).length}</span> : null}</button>
        <button type="button" role="tab" aria-selected={tab === "shots"} onClick={() => setTab("shots")}>Çekimler <span className="faint mono">{ov.scenes.length}</span></button>
        <button type="button" role="tab" aria-selected={tab === "events"} onClick={() => setTab("events")}>Olay akışı</button>
        {(ov.client?.notes.length ?? 0) > 0 && (
          <button type="button" role="tab" aria-selected={tab === "notes"} onClick={() => setTab("notes")} data-tour="client-notes">
            Notlar <span className={`mono ${ov.client!.notes.some((x) => !x.resolved) ? "warn" : "faint"}`}>{ov.client!.notes.filter((x) => !x.resolved).length}</span>
          </button>
        )}
      </div>
      <div className={`pnl-b${tab === "takes" ? " takes" : ""}`}>
        {tab === "notes" ? <ClientNotes /> : tab === "takes" ? <Takes onPick={onPick} onSeek={onSeek} /> : tab === "events" ? (
          <ol className="ev">
            {ov.events.length ? ov.events.map((e, i) => {
              const x = eventText(e, codes);
              return <li key={`${e.ts}-${i}`}><time>{clock(e.ts)}</time><span className={x.c || ""}>{x.t}</span></li>;
            }) : <li><span /><span className="faint">Henüz olay yok.</span></li>}
          </ol>
        ) : (
          <>
            {groups.map((g) => (
              <div key={g.q?.id ?? "none"}>
                <div className="bin-seq">
                  <b>{g.q ? `${g.q.code} · ${g.q.title}` : "Sekanssız"}</b>
                  {g.q?.status === "capped" && <span className="tag bad">Tavan doldu</span>}
                  <span className="meta mono">{g.q ? `${g.q.done}/${g.q.shots} · ${usd(g.q.spent_usd)}${g.q.budget_cap_usd != null ? " / " + usd(g.q.budget_cap_usd) : ""}` : `${g.scenes.length} çekim`}</span>
                </div>
                {g.scenes.map((sc) => {
                  const th = posterOf(sc);
                  return (
                    <button key={sc.id} type="button" className={`bin-row${sc.in_cut === false ? " out" : ""}`} aria-current={scene?.id === sc.id} onClick={() => selectScene(sc.id)}
                      onContextMenu={(e) => openMenu(e, sc)}
                      aria-label={`${sc.scene_code} çekimini seç`}>
                      {th ? <img className="th" src={th} alt="" loading="lazy" /> : <span className="th" />}
                      <span style={{ minWidth: 0 }}>
                        <span className="code">{sc.scene_code}</span>
                        <span className="desc" style={{ display: "block" }}>{sc.description}</span>
                      </span>
                      <span className="side">
                        <StatusDot status={sc.status} />
                        <span className="mono faint">{usd(sc.spent_usd)}</span>
                        {sc.cut_tier === "draft" && <span className="tag warn">Taslak</span>}
                        {sc.engine_disabled && <span className="tag bad" title="Kendi MiniMax H3 motorumuz kaldırıldı: denetçiden H3 Max'e geçin">Motor kaldırıldı</span>}
                        {sc.upgrade_requested && <span className="tag info">İyileştirilecek</span>}
                        {sc.in_cut === false && <span className="tag" title="Montaj ve dışa aktarma bu çekimi atlar">Filmde yok</span>}
                        {sc.generation && <span className="tag warn" title={`${sc.generation.message} Farklı üretimden: ${sc.generation.mismatched.join(", ")}.`}>karma üretim</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </>
        )}
      </div>
      {menu}
    </section>
  );
}

/* ---------- izleyici ---------- */

function Viewer({ mode, setMode, player, src, poster, label, right, guide, silent, live }: {
  mode: Mode; setMode: (m: Mode) => void; player: Player; src: string | null; poster: string | null; label: string; right: string;
  /** Anında dinleme: sesler zaman çizelgesinden gelir, filmin eski sesi susar. */
  silent: boolean;
  /** Canlı film (src LIVE iken). */
  live: LiveCut | null;
  /** İzleyicinin üstüne çizilen katman (seçili klibin dönüştürme kutusu); ekran öğesini ölçer. */
  guide?: (screen: RefObject<HTMLDivElement | null>) => ReactNode;
}) {
  const { ov, filmKind, setFilmKind, varId, setVar } = usePanel();
  const p = player;
  const screen = useRef<HTMLDivElement>(null);
  return (
    <section className="pnl viewer" data-tour="viewer">
      <header className="pnl-h">
        <h2>İzleyici</h2>
        <div className="seg" role="group" aria-label="Kaynak">
          <button type="button" aria-pressed={mode === "shot"} onClick={() => setMode("shot")}>Çekim</button>
          <button type="button" aria-pressed={mode === "film" && filmKind === "final"} disabled={!ov?.timeline && !live}
            title={ov?.timeline || live ? undefined : "Önce bir çekim üretin"}
            onClick={() => { setFilmKind("final"); setMode("film"); }}>Film</button>
          {ov?.draft_timeline && <button type="button" aria-pressed={mode === "film" && filmKind === "draft"}
            onClick={() => { setFilmKind("draft"); setMode("film"); }}>Kaba kurgu</button>}
        </div>
        <span className="grow" />
        <SafeToggle />
        {mode === "shot" && varId && <button className="btn ghost" type="button" onClick={() => setVar(null)}>Sonuca dön</button>}
      </header>
      <div className="screen" ref={screen}>
        {src === LIVE && live ? <LiveView cut={live} player={p} /> : src
          ? <video key={src} ref={p.bind} src={src} poster={poster ?? undefined} preload="metadata" playsInline muted={silent || p.mute} {...p.events}
              onClick={p.toggle} />
          : <p className="none">{mode === "film" ? "Henüz film yok." : "Henüz video yok."}</p>}
        {src && <HoldFrame src={src} film={p.ref} loaded={p.loaded === src} />}
        {src && <SafeAreas box={screen} />}
        {guide?.(screen)}
        <div className="osd"><span>{label}</span>{right && <span className="mono">{right}</span>}</div>
      </div>
      <div className="transport">
        <div className="btns">
          <button className="btn ghost icon-btn" type="button" aria-label="Başa sar" title="Başa sar (Home)" onClick={() => p.seek(0)} disabled={!src}><Icon.toStart /></button>
          <button className="btn ghost icon-btn" type="button" aria-label="Bir kare geri" title="Bir kare geri (←) · bir saniye: J" onClick={() => p.step(-1 / FPS)} disabled={!src}><Icon.stepBack /></button>
          <button className="btn icon-btn" type="button" aria-label={p.playing ? "Duraklat" : "Oynat"} title={`${p.playing ? "Duraklat" : "Oynat"} (Boşluk)`} onClick={p.toggle} disabled={!src}>
            {p.playing ? <Icon.pause /> : <Icon.play />}
          </button>
          <button className="btn ghost icon-btn" type="button" aria-label="Bir kare ileri" title="Bir kare ileri (→) · bir saniye: L" onClick={() => p.step(1 / FPS)} disabled={!src}><Icon.stepFwd /></button>
          <button className="btn ghost icon-btn" type="button" aria-label="Döngü" title="Döngü" aria-pressed={p.loop} onClick={() => p.setLoop(!p.loop)}><Icon.loop /></button>
          <button className="btn ghost icon-btn" type="button" aria-label={p.mute ? "Sesi aç" : "Sesi kapat"} aria-pressed={p.mute}
            title={p.mute ? "Sesi aç" : "Sesi kapat (filmi etkilemez)"} onClick={() => p.setMute(!p.mute)}>{p.mute ? <Icon.speakerOff /> : <Icon.speaker />}</button>
        </div>
        <span className="tc" aria-label="Zaman kodu">{timecode(p.time)}<small>/ {timecode(p.duration)}</small></span>
        <input className="scrub" type="range" min={0} max={p.duration || 0} step={1 / FPS} value={Math.min(p.time, p.duration || 0)}
          aria-label="Konum" disabled={!src} onChange={(e) => { p.pause(); p.seek(Number(e.target.value)); }} />
      </div>
    </section>
  );
}

/* ---------- çekimin adayları ---------- */

/** Aday filme konabilir mi: havuzdaysa doğrudan, kapıdan geçememişse yönetmen kararıyla (override). */
const usable = (v: Variation) => playable(v) && v.rank !== 1 && Boolean(v.rank || v.overridable);

const Tile = memo(function Tile({ v, prev, selected, picked, onPick, sceneId, onHover }: {
  v: Variation; prev?: Variation; selected: boolean; picked: boolean; onPick: (v: Variation, e: MouseEvent) => void; sceneId: string;
  onHover: (v: Variation | null, el: HTMLElement | null) => void;
}) {
  const t = tileSpec(v, prev);
  const badge = resolutionBadge(v);
  const cls = ["tile", t.state === "passed" ? "" : t.state, selected ? "selected" : "", picked ? "compare-pick" : ""].filter(Boolean).join(" ");
  const mark = reviewMark(v.claude);
  const label = t.label + (badge ? ` · ${badge.long}` : "") + (mark ? ` · ${mark.title}` : "") + (picked ? " · karşılaştırmada" : "") + (usable(v) ? " · zaman çizelgesine sürükleyerek filme koy" : "");
  const drag = (e: DragEvent<HTMLButtonElement>) => {
    e.dataTransfer.setData("text/x-hg-variation", JSON.stringify({ scene: sceneId, variation: v.id }));
    e.dataTransfer.effectAllowed = "move";
  };
  return (
    <>
      {t.tierStart && <span className="gap" aria-hidden="true" title="Tam tur" />}
      <button type="button" className={cls} aria-pressed={selected} aria-label={label} onClick={(e) => onPick(v, e)}
        draggable={usable(v)} onDragStart={usable(v) ? drag : undefined}
        onMouseEnter={(e) => onHover(v, e.currentTarget)} onMouseLeave={() => onHover(null, null)}
        onFocus={(e) => onHover(v, e.currentTarget)} onBlur={() => onHover(null, null)}>
        {v.thumb_url && <img src={v.thumb_url} alt="" loading="lazy" decoding="async" />}
        {v.score != null && <span className="sc adv">{v.score.toFixed(3)}</span>}
        {v.revision ? <span className="rev">R{v.revision}</span> : null}
        {badge ? <span className="res" aria-hidden="true">{badge.short}</span> : null}
        {picked ? <span className="cmp">K</span> : null}
        {v.rank ? <span className="rank">{v.rank === 1 ? "filmde" : v.rank}</span> : null}
        {mark ? <i className={`cl ${mark.tone}`} aria-hidden="true" /> : null}
      </button>
    </>
  );
});

/** Üzerine gelinen adayın büyük önizlemesi ve ayrıntısı: sütunun dışında, izleyicinin üstünde açılır (kırpılmaz); video varsa
    sessiz ve döngülü oynar, yoksa küçük resim. */
function TakePop({ v, prev, top, left }: { v: Variation; prev?: Variation; top: number; left: number }) {
  const t = tileSpec(v, prev);
  const badge = resolutionBadge(v);
  return (
    <div className="take-pop" style={{ top, left }} role="tooltip">
      {v.video_url ? <video src={v.video_url} poster={v.thumb_url ?? undefined} muted autoPlay loop playsInline preload="auto" />
        : v.thumb_url ? <img src={v.thumb_url} alt="" /> : <span className="ph" />}
      <div className="tp-body">
        <b>{v.rank === 1 ? "Filmde bu klip oynuyor" : t.label}</b>
        {!t.label.includes(t.fate) && <span className="dim">{t.fate}</span>}
        <span className="mono tiny dim">{v.score != null ? `skor ${v.score.toFixed(3)}` : "skor yok"}{badge ? ` · ${badge.long}` : v.resolution ? ` · ${v.resolution}` : ""}{v.seed != null ? ` · seed ${v.seed}` : ""}</span>
        {v.anomalies?.length ? <span className="warn tiny">{v.anomalies.join(", ")}</span> : null}
        {v.claude?.status === "done" && <span className="tiny">{v.claude.summary}</span>}
      </div>
    </div>
  );
}

/** Adayı filme koyar: havuzdaysa promote, kapıyı geçememişse yönetmen kararıyla (override). Yalnızca ses ve montaj yeniden çalışır. */
function usePromote(sc: Scene) {
  const { act, note, setVar } = usePanel();
  return useCallback((v: Variation) => act(async () => {
    const r = await api.post<PromoteResult>(`/scenes/${sc.id}/promote/${v.id}${v.rank ? "" : "?override=true"}`);
    setVar(null);
    const x = promoteText(r, v.rank ? "" : "Kapının kararı geçersiz kılındı. ");
    note("inspector", x.text, x.kind);
  }, "inspector"), [act, note, setVar, sc.id]);
}

/** onSeek(saniye, fresh): klibin o anını göster; fresh: izleyicideki video değişiyor. */
function Takes({ onPick, onSeek }: { onPick: () => void; onSeek: (t: number, fresh: boolean) => void }) {
  const { scene: sc, varId, setVar, compareRaw, setCompare, openCompare, admin, busy } = usePanel();
  const [showAll, setShowAll] = useState(false);
  const [hover, setHover] = useState<{ v: Variation; top: number; left: number } | null>(null);
  const onHover = useCallback((v: Variation | null, el: HTMLElement | null) => {
    if (!v || !el) { setHover(null); return; }
    const r = el.getBoundingClientRect();
    setHover({ v, top: Math.max(8, Math.min(window.innerHeight - 220, r.top - 20)), left: r.right + 8 });
  }, []);
  const promote = usePromote(sc ?? ({ id: "" } as Scene));
  if (!sc) return <p className="empty">Çekim seçin.</p>;
  const picked = parseIds(compareRaw, sc);
  const pick = (v: Variation, e: MouseEvent) => {
    if (e.shiftKey && playable(v)) { setCompare(toggle(picked, v.id)); return; }
    setVar(varId === v.id ? null : v.id);
    onPick();
  };
  const probe = sc.variations.filter((v) => v.tier === "probe").length;
  const winner = sc.variations.find((v) => v.rank === 1);
  const chosen = varId ? sc.variations.find((v) => v.id === varId) : undefined;
  const hidden = admin || showAll ? [] : sc.variations.filter((v) => !playable(v) && !["queued", "running", "generated"].includes(v.status));
  const shown = hidden.length ? sc.variations.filter((v) => !hidden.includes(v)) : sc.variations;
  const openAll = !admin && showAll && hidden.length === 0 && sc.variations.some((v) => !playable(v));      // elenenler açık
  const judged = chosen ?? winner ?? sc.variations.find(playable);      // yorumu görünen aday
  const showAt = (t: number) => {
    const fresh = Boolean(judged) && (varId ? varId !== judged!.id : judged!.rank !== 1);
    if (fresh) setVar(judged!.id);
    onSeek(t, fresh);
  };
  return (
    <>
      <div className="takes-bar">
        <span className="faint tiny mono">{sc.scene_code} · {winner ? `${sc.variations.filter(playable).length} izlenebilir` : `${probe} test + ${sc.variations.length - probe} tam`}</span>
        {chosen && (
          chosen.rank === 1 ? <span className="tag ok">Filmde bu oynuyor</span>
            : usable(chosen) ? <button className="btn primary" type="button" disabled={busy || sc.upscaling} onClick={() => promote(chosen)}
              title="Bu adayı çekimin filmdeki klibi yapar; görüntü motoru çağrılmaz, yalnızca ses ve montaj yeniden çalışır">Filmde kullan</button>
              : <span className="faint tiny">{playable(chosen) ? "Filme konamaz: kapıdan geçmedi, karar değiştirilemez." : "İzlenebilir videosu yok."}</span>
        )}
        <span className="legend adv" aria-label="Aday göstergeleri">
          <span><i className="refined" />havuzda</span><span><i className="rejected" />elendi</span>
          <span><i className="retired" />havuz dışı</span><span><i className="working" />üretiliyor</span>
          <span><kbd>Shift</kbd>+tık: karşılaştır</span>
        </span>
      </div>
      <div className="strip" aria-label={`${sc.scene_code} adayları`}>
        {shown.length
          ? shown.map((v, i) => <Tile key={v.id} v={v} prev={shown[i - 1]} selected={varId === v.id} picked={picked.includes(v.id)} onPick={pick} sceneId={sc.id} onHover={onHover} />)
          : <span className="faint">Henüz klip yok</span>}
      </div>
      {judged && <ClipReview key={judged.id} sc={sc} v={judged} onSeek={showAt} />}
      {hover && <TakePop v={hover.v} prev={sc.variations[sc.variations.indexOf(hover.v) - 1]} top={hover.top} left={hover.left} />}
      {(hidden.length > 0 || openAll || picked.length >= 2) && (
        <div className="takes-foot">
          {hidden.length > 0 && <button className="btn ghost" type="button" onClick={() => setShowAll(true)}>{hidden.length} elenen adayı göster</button>}
          {openAll && <button className="btn ghost" type="button" onClick={() => setShowAll(false)}>Elenenleri gizle</button>}
          {picked.length >= 2 && <button className="btn" type="button" onClick={() => openCompare(sc.id, picked)}>Seçilen {picked.length} klibi karşılaştır</button>}
        </div>
      )}
    </>
  );
}

/* ---------- sayfa ---------- */

/** Çekim klibinin t anı zaman çizelgesinde nereye düşer (kırpma ve hız düşülür). */
function shotPos(s: ShotClip, t: number): number {
  const w = shotWindow(s.scene);
  return Math.min(s.end, Math.max(s.start, s.start + (t - w.from) / w.speed));
}

/** İzleyicinin üst iz katmanı: anında çizilen klipler ve seçili klibin kutusu. clean: filmin üst izsiz görüntüsü (yalnızca film
    modunda); film günceldeyken klipler zaten içindedir, yalnızca sürüklerken temiz karenin üstüne çizilir. */
function UpperLanes({ screen, pos, lay, lanes, film, player, clean, live, clock }: {
  screen: RefObject<HTMLDivElement | null>; pos: number | null; lay: Layout; lanes: Layout; film: Film | null; player: Player; clean: string | null; live: boolean;
  clock: (t: number) => number;
}) {
  const ed = useEditing();
  const [moved, setMoved] = useState<Moved | null>(null);
  const hidden = (ed.lanesCfg.hidden ?? []).join(",");
  const items = useMemo(() => liveOverlays(lanes, film, ed.overlays, new Set(hidden.split(","))), [lanes, film, ed.overlays, hidden]);
  const editing = ed.sel.length === 1 && ed.sel[0].kind === "overlay" ? ed.sel[0].id : null;
  const ready = player.loaded === (live ? clean : film?.url);              // izleyicideki videonun doğru karesi ekranda
  const [under, setUnder] = useState<string | null>(null);              // katmanın en son üstüne çizildiği video
  useEffect(() => { if (live && clean) setUnder(clean); }, [live, clean]);
  const drawn = under != null && player.loaded === under && under !== film?.url;      // yeni filmin karesi gelene dek katman kalır
  return (
    <>
      {clean && clean !== LIVE && editing && clean !== film?.url && <CleanFrame src={clean} film={player.ref} ready={ready} show={moved != null || !ready} />}
      {clean && (live || drawn || editing) && <LiveOverlays ready={ready} show={live || drawn || moved != null} screen={screen} film={player.ref} items={items} clock={clock} moved={moved} editing={editing} />}
      <ViewerGuide screen={screen} pos={pos} lay={lay} picture={!clean} moved={moved} setMoved={setMoved} />
    </>
  );
}

export function EditPage() {
  return <EditProvider><EditWorkspace /></EditProvider>;
}

function EditWorkspace() {
  const { ov, scene, selectScene, varId, filmKind, act, note } = usePanel();
  const ed = useEditing();
  const filmLine = useFilmLine();
  const [mode, setMode] = useState<Mode>("shot");
  const [inspOpen, setInspOpen] = useState(() => readFlag(INSP_KEY));
  const toggleInsp = (on: boolean) => { writeFlag(INSP_KEY, on); setInspOpen(on); };
  const player = usePlayer();
  const lay = useMemo(() => layout(ov?.scenes ?? [], ov?.sequences ?? []), [ov?.scenes, ov?.sequences]);
  const made = (filmKind === "draft" ? ov?.draft_timeline : ov?.timeline) ?? null;
  // Film kurgudan eskiyse (ya da henüz yoksa) beklenmez: izleyici çekimlerin kliplerini zaman çizelgesindeki son hâliyle oynatır.
  const now = useMemo(() => liveCut(ov?.scenes ?? [], ov?.sequences ?? [], filmKind), [ov?.scenes, ov?.sequences, filmKind]);
  const stale = Boolean(now) && (filmLine != null || !made);
  const film = stale ? now!.film : made;
  const cut = film?.cut?.clips ?? [];
  const filmMode = mode === "film" && Boolean(film);
  const media = scene ? pickMedia(scene, varId) : null;
  const shot = scene ? lay.shots.find((s) => s.scene.id === scene.id) : undefined;

  // Sesler, yazılar ve diğer üst iz klipleri de son hâlleriyle.
  const live = filmMode && stale;
  const lanes = stale ? now!.lay : lay;
  const muted = (ed.lanesCfg.muted ?? []).join(",");
  const plan = useMemo(() => livePlan(lanes, film, new Set(muted.split(","))), [lanes, film, muted]);
  useLiveMix(player.ref, player.playing, live && !player.mute, plan);

  // Her kurgu değişikliğinde film arka planda yenilenir ve video değişir: izlenen kare yerinde kalır, oynuyorsa sürer.
  const clean = filmMode ? cleanUrl(film) : null;
  const filmUrl = filmMode ? (live && clean) || film!.url : null;
  const shownFilm = useRef<{ url: string | null; time: number; cut: CutClip[]; playing: boolean }>({ url: null, time: 0, cut: [], playing: false });
  // Çizim sırasında (efektte değil): canlı görünüm (LiveView) kendi efektinde, üstteki efektlerden ÖNCE açılır ve
  // konumunu o an okur; aktarım efektte kalsaydı kurguda her taşımadan sonra film başa dönerdi.
  const carried = useRef(filmUrl);
  if (carried.current !== filmUrl) {
    const was = shownFilm.current;
    if (filmUrl && was.url && was.url !== filmUrl) player.carry(sameFrame(was.time, was.cut, cut), was.playing);
    carried.current = filmUrl;
  }
  useEffect(() => { shownFilm.current = { url: filmUrl, time: player.time, cut, playing: player.playing }; });

  // Film oynarken oynatma kafasının üstündeki çekim denetçide seçili kalır.
  const filmPos = filmMode ? filmToTimeline(player.time, cut, lay.shots) : null;
  const filmShot = filmPos != null ? lay.shots.find((s) => filmPos >= s.start && filmPos < s.end) : undefined;
  useEffect(() => {
    if (filmShot && filmShot.scene.id !== scene?.id) selectScene(filmShot.scene.id);
  }, [filmShot?.scene.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const pos = filmMode ? filmPos : shot ? shotPos(shot, player.time) : null;

  const goTo = useCallback((sec: number) => {
    const f = film ? timelineToFilm(sec, cut, lay.shots) : null;
    if (f != null) {
      if (mode !== "film") { player.pending.current = f; setMode("film"); }
      else player.seek(f);
      return;
    }
    const s = lay.shots.find((y) => sec >= y.start && sec < y.end) ?? lay.shots[lay.shots.length - 1];
    if (!s) return;
    setMode("shot");
    const w = shotWindow(s.scene), t = w.from + (sec - s.start) * w.speed;
    if (s.scene.id !== scene?.id) { player.pending.current = t; selectScene(s.scene.id); }
    else player.seek(t);
  }, [film, cut, lay.shots, mode, player, scene?.id, selectScene]);

  /** Filmi zaman çizelgesinin bu anından oynatır (ör. yeni geçişi izlemek için). */
  const watch = useCallback((sec: number) => {
    const f = film ? timelineToFilm(sec, cut, lay.shots) : null;
    if (f == null) return;
    if (mode !== "film") { player.carry(f, true); setMode("film"); }
    else { player.seek(f); player.play(); }
  }, [film, cut, lay.shots, mode, player]);

  // Geçiş seçilince izleyici onu kendiliğinden oynatır: kesmeden biraz önce başlar, geçiş bitince durur.
  const [show, setShow] = useState<{ id: string; type: string | null } | null>(null);
  const until = useRef<{ from: number; to: number; in: boolean } | null>(null);
  useEffect(() => {
    const s = show && lay.shots.find((x) => x.scene.id === show.id);
    if (!s || (s.scene.edit?.transition?.type ?? null) !== show.type) return;      // yeni kurgu daha gelmedi
    setShow(null);
    watch(Math.max(0, s.start - 1));
    until.current = { from: s.start - 1.5, to: s.start + (s.trans?.duration ?? 0) + 1, in: false };
  }, [show, lay.shots, watch]);
  useEffect(() => {
    const u = until.current;
    if (!u || pos == null || !player.playing) return;
    const inside = pos >= u.from && pos <= u.to;
    if (inside) u.in = true;
    else if (u.in) { until.current = null; if (pos > u.to && pos < u.to + 0.5) player.pause(); }       // daha uzaktaysa yönetmen başka yere gitti
  }, [pos, player]);

  /** Seçili çekimin klibinden bir an (yorumdaki bulgu): video değişiyorsa yüklenince, değişmiyorsa hemen. */
  const showAt = useCallback((t: number, fresh: boolean) => {
    if (fresh || mode === "film") player.carry(t, false);
    else { player.pause(); player.seek(t); }
    setMode("shot");
  }, [mode, player]);

  const onClip = useCallback((sc: Scene) => {
    const s = lay.shots.find((y) => y.scene.id === sc.id);
    if (filmMode && s && cut.some((c) => c.scene_code === sc.scene_code)) goTo(s.start);
    else { setMode("shot"); selectScene(sc.id); }
  }, [filmMode, lay.shots, cut, goTo, selectScene]);

  // Klavye: Boşluk/K oynat-duraklat, J/L bir saniye, ←/→ bir kare, ↑/↓ önceki/sonraki çekim, Home başa,
  // X seçili çekimi filmden çıkar / geri al.
  const keys = useRef({ player, scene, lay, onClip, act, note });
  useEffect(() => { keys.current = { player, scene, lay, onClip, act, note }; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!shortcutTarget(e) || e.shiftKey) return;
      const { player: p, scene: sc, lay: l, onClip: clip, act: run, note: say } = keys.current;
      const onButton = (e.target as HTMLElement | null)?.closest?.("button, a, [role=tab]");
      if ((e.key === " " && !onButton) || e.key === "k" || e.key === "K") { e.preventDefault(); p.toggle(); }
      else if (e.key === "j" || e.key === "J") p.step(-1);
      else if (e.key === "l" || e.key === "L") p.step(1);
      else if (e.key === "ArrowLeft" && !onButton) { e.preventDefault(); p.step(-1 / FPS); }
      else if (e.key === "ArrowRight" && !onButton) { e.preventDefault(); p.step(1 / FPS); }
      else if (e.key === "Home") { e.preventDefault(); p.seek(0); }
      else if ((e.key === "x" || e.key === "X") && sc) { e.preventDefault(); void toggleCut(sc, run, say); }
      else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        const i = l.shots.findIndex((s) => s.scene.id === sc?.id);
        const next = l.shots[i + (e.key === "ArrowDown" ? 1 : -1)];
        if (next) { e.preventDefault(); clip(next.scene); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Zaman çizelgesi dışına bırakılan dosyayı tarayıcı açmasın (panel kapanırdı); nereye bırakılacağı söylenir.
  useEffect(() => {
    const files = (e: globalThis.DragEvent) => Boolean(e.dataTransfer?.types.includes("Files"));
    const over = (e: globalThis.DragEvent) => { if (files(e)) e.preventDefault(); };
    const drop = (e: globalThis.DragEvent) => {
      if (!files(e) || e.defaultPrevented) return;
      e.preventDefault();
      note(TL_NOTE, "Dosyayı zaman çizelgesindeki bir ize bırakın: video ve görsel V1'e, ses A1, A2 ya da A3'e.", "err");
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); };
  }, [note]);

  if (!ov) return null;
  const src = filmUrl ?? media?.src ?? null;
  const label = filmMode ? (filmKind === "draft" ? "Kaba kurgu" : "Film") + (filmShot ? ` · ${filmShot.scene.scene_code}` : "")
    : scene ? `${scene.scene_code} · ${media?.label ?? "video yok"}` : "";
  const right = !filmMode ? (scene ? `${Number(scene.duration_s).toFixed(1)} sn · ${FPS} kare/sn` : "")
    : live ? "canlı önizleme" : "";
  return (
    <div className={`page edit${inspOpen || ed.sel.length === 1 ? "" : " insp-closed"}`}>
      <ShotBin onPick={() => setMode("shot")} onSeek={showAt} />
      <Viewer mode={filmMode ? "film" : "shot"} setMode={setMode} player={player} src={src} poster={filmMode ? null : media?.poster ?? null}
        label={label} right={right} silent={live} live={now}
        guide={(screen) => <UpperLanes screen={screen} pos={pos} lay={lay} lanes={lanes} film={film} player={player} clean={clean} live={live} clock={plan.clock} />} />
      {ed.sel.length === 1 ? <ClipPanel key={`${ed.sel[0].kind}:${ed.sel[0].id}`} refItem={ed.sel[0]} lay={lay} pos={pos} />
        : inspOpen ? <Inspector className="insp" onClose={() => toggleInsp(false)} />
        : <aside className="insp-rail" aria-label="Denetçi kapalı">
          <button type="button" className="btn ghost" onClick={() => toggleInsp(true)} data-tour="inspector-open" title="Denetçiyi aç: seçili çekimin ayrıntıları, ses ve üretim ayarları">
            <Icon.chevron />Denetçi{scene?.status === "blocked" || scene?.status === "plan_review" ? <span className="tag warn">!</span> : null}
          </button>
        </aside>}
      <Timeline lay={lay} pos={pos} onRuler={goTo} onClip={onClip} onWatch={watch} onTransition={(id, type) => setShow({ id, type })} />
    </div>
  );
}
