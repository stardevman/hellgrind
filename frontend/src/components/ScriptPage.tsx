"use client";
/* Senaryo sayfası: solda küçük bir kutu (yeni projede ad ve sanal bütçe; açık projede ad, bütçe ve video motoru, diğer üretim
   ayarları Ayarlar'da) ve altında Biçim kutusu, yanında etkileşimli senaryo düzenleyicisi (ScriptEditor). Mevcut projede yalnızca değişen çekimler yeniden üretilir. */
import { useDeferredValue, useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, fetcher } from "@/lib/api";
import { readDraft, writeDraft } from "@/lib/draft";
import { engineChoices } from "@/lib/engines";
import { ENGINE_TR } from "@/lib/i18n";
import { usePanel } from "@/lib/panel";
import { compareScripts, revisionText } from "@/lib/revision";
import { openSettings } from "@/lib/settingsSection";
import { firstIssue, parseScript, scriptText, type Block } from "@/lib/screenplay";
import { awaitingPlanText } from "@/lib/text";
import type { DispatchAll } from "@/lib/types";
import { ScriptEditor, type Issue } from "./ScriptEditor";
import { NoteBox, Panel } from "./ui";

interface Ingest extends DispatchAll {
  cast: string[]; shots: number; created: string[]; updated: string[]; orphaned: string[];
  /** Ücretli modda yeniden işleme: video üretilmedi; yeni ve metni değişen çekimler Üret'i bekler. */
  video_held?: string[];
}

const BUDGET = "20";
const FROZEN_TITLE = "Üretim durduruldu, önce Üretime devam et";

/** Proje değişince yazılan taslak da değişir: bir projenin senaryosu başka bir projeye işlenmesin. */
export function ScriptPage() {
  const { projectId, creating } = usePanel();
  return <ScriptForm key={creating || !projectId ? "new" : projectId} />;
}

function ScriptForm() {
  const { meta, projects, projectId, creating, setCreating, selectProject, setPage, note, ov, frozen, busy, act, admin } = usePanel();
  const { mutate } = useSWRConfig();
  const [toolbox, setToolbox] = useState<HTMLElement | null>(null);     // Biçim düğmelerini düzenleyici çizer, yeri sol sütundadır
  const [head, setHead] = useState<HTMLElement | null>(null);           // değişiklik özeti de Senaryo başlığında
  const newProject = creating || !projectId;
  const { data: project } = useSWR<{ script_source: string | null; title: string }>(!newProject ? `/projects/${projectId}` : null, fetcher);
  const owner = newProject ? null : projectId;
  const [saved] = useState(() => readDraft(owner));               // önceki ziyaretten kalan taslak
  const [title, setTitle] = useState(saved?.title ?? "");
  const [budget, setBudget] = useState(saved?.budget ?? BUDGET);
  const [edited, setEdited] = useState<Block[] | null>(saved?.blocks ?? null);      // düzenleyicideki bloklar (taslak)
  const [script, setScript] = useState<string | null>(() => (saved?.blocks ? scriptText(saved.blocks) : null));      // null: kullanıcı dokunmadı
  const [base, setBase] = useState(saved?.base);
  const [pending, setPending] = useState<Issue | null>(() => (saved?.blocks ? firstIssue(saved.blocks) : null));     // yazılan senaryodaki ilk eksik
  const [round, setRound] = useState(0);                          // taslak atılınca düzenleyici baştan kurulur
  const [kept, setKept] = useState(true);
  const [issue, setIssue] = useState<Issue | null>(null);         // İşle'ye basılınca gösterilen eksik
  const [sending, setSending] = useState(false);
  const [voiceFirst, setVoiceFirst] = useState(false);            // ses kayıtları hazır: görüntü ses kilidini bekler
  const draft = edited !== null || (newProject && (title !== "" || budget !== BUDGET));
  useEffect(() => {
    setKept(writeDraft(owner, draft ? { blocks: edited, ...(newProject ? { title, budget } : { base }) } : null));
  }, [owner, newProject, draft, edited, title, budget, base]);
  const reset = () => { setEdited(null); setScript(null); setBase(undefined); setPending(null); setIssue(null); };
  const discard = () => {
    if (!window.confirm(newProject ? "Yazdığın taslak silinsin mi?" : "İşlenmemiş değişikliklerin silinsin mi?")) return;
    reset();
    setTitle(""); setBudget(BUDGET); setRound(round + 1);
    note("start", "");
  };
  // Hız bekçisi (10 dakikada izin verilen harcama) bütçenin yarısıdır; yoğunluk sorulmaz: önizleme ön ayarı.
  const createProject = (name: string) => {
    const limit = Number(budget) || Number(BUDGET);
    return api.post<{ id: string }>("/projects", {
      title: name, budget_limit_usd: limit,
      settings: { ...meta!.presets.preview, max_spend_per_10min: Math.max(0.5, limit / 2), ...(voiceFirst ? { voice_first: true } : {}) },
    });
  };
  /** Filmi senaryoyu işlemeden kaydeder: taslak yeni filme taşınır, çeviriler onun bütçesinden yapılabilir. */
  const save = async () => {
    if (!meta || sending) return;
    setSending(true);
    try {
      const { id } = await createProject(title.trim() || "Adsız film");
      writeDraft(id, { blocks: edited, base: "" });
      writeDraft(null, null);
      await mutate("/projects");
      selectProject(id);
      note("start", "Film kaydedildi; senaryo henüz işlenmedi. Çeviri simgesinin üstüne gelerek İngilizcesini görebilirsin.", "ok");
    } catch (err) {
      note("start", (err as Error).message, "err");
      setSending(false);
    }
  };
  const stale = !newProject && edited !== null && base !== undefined && project !== undefined && base !== (project.script_source ?? "");
  const text = script ?? (newProject ? "" : project?.script_source ?? "");
  const hasShots = Boolean(ov?.scenes.length);
  const blocks = parseScript(text);
  // İşlenmiş senaryoya göre fark: yalnızca çekimleri olan projede ve yazılmış bir taslak varken.
  const processed = useMemo(() => parseScript(project?.script_source ?? ""), [project?.script_source]);
  const settled = useDeferredValue(edited);                       // yazarken önce harf, sonra işaretler çizilir
  const revision = useMemo(() => (settled && hasShots && project?.script_source ? compareScripts(processed, settled) : null),
    [settled, hasShots, project?.script_source, processed]);
  const scenes = blocks.filter((b) => b.type === "scene").length, words = text.split(/\s+/).filter(Boolean).length;
  const assets = newProject ? [] : (ov?.scenes ?? []).flatMap((s) => s.assets);
  const named = (type: string) => [...new Set(assets.filter((a) => a.type === type).map((a) => a.name))];
  const known = { characters: named("character"), props: named("prop"), places: named("location") };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!meta) return;
    const missing = pending ?? (blocks.some((b) => (b.type === "action" || b.type === "speech") && b.text.trim()) ? null
      : { id: -1, text: "Senaryo boş. Sahnede ne olduğunu en az bir paragrafla yaz." });
    setIssue(missing && { ...missing });
    if (missing) { note("start", missing.text, "err"); return; }
    setSending(true);
    note("start", "İşleniyor…");
    try {
      let id = projectId;
      if (newProject) {
        const created = await createProject(title);
        id = created.id;
      }
      const r = await api.post<Ingest>(`/projects/${id}/script`, { text });
      if (newProject || !hasShots) {
        writeDraft(owner, null);                       // senaryo artık projede
        note("start", "");
        await mutate("/projects");                     // yeni proje listede olmadan seçilirse en yeniye düşülürdü
        selectProject(id);
        const waiting = voiceFirst || ov?.project.settings.voice_first;
        setPage(waiting && r.shots ? "voice" : "edit");    // ses-önce: önce kayıtlar, görüntü ses kilidini bekler
        if (waiting && r.shots) note("voice", "Kayıtları yükle ve sekansın sesini kilitle; görüntü sesi bekliyor.", "ok");
        else if (r.busy?.length) note("inspector", `${r.busy.join(", ")} şu an işlendiği için atlandı.`);
        else if (r.awaiting_plan?.length) note("inspector", awaitingPlanText(r.awaiting_plan));
      } else {
        const started = Object.entries(r.planned).filter(([, st]) => st.length).map(([code]) => code);
        const held = r.video_held;
        // "updated" arka uçta yeniden yazılan (upsert) çekimlerdir; gerçekten değişenleri planlayıcı söyler.
        note("start", `${r.shots} çekim ayrıştırıldı${r.created.length ? `, ${r.created.length} yeni` : ""}.`
          + (held ? (held.length ? ` Video bekliyor: ${held.join(", ")}. Kurgu'da çekimi seçip Üret'e bas.` : " Video gerektiren değişiklik yok.")
            + (started.length ? ` Ses ve montaj: ${started.join(", ")}.` : "")
            : started.length ? ` Üretime alındı: ${started.join(", ")}.` : " Değişen girdi yok; hiçbir çekim yeniden üretilmedi.")
          + (r.awaiting_plan?.length ? ` ${awaitingPlanText(r.awaiting_plan)}` : "")
          + (r.orphaned.length ? ` Filmden çıkan (silinmeyen) çekimler: ${r.orphaned.join(", ")}.` : ""), "ok");
        await mutate(`/projects/${id}`);               // önce yeni metin: düzenleyici eski senaryoya dönüp yanıp sönmesin
        reset();
      }
    } catch (err) {
      note("start", (err as Error).message, "err");
    } finally {
      setSending(false);
    }
  };

  const blockedByFreeze = !newProject && frozen;
  const resume = () => act(() => api.post(`/projects/${projectId}/killswitch`, { action: "resume" }), "start");
  return (
    // Mevcut projede tarayıcı doğrulaması kapalı: bütçe ayrı kaydedilir, senaryonun gönderimini engellemesin.
    <form className={`page two-l ${newProject ? "" : "script-open"}`.trim()} noValidate={!newProject} onSubmit={submit}>
      <div className="script-side">
      <Panel title={newProject ? "Yeni proje" : "Proje"} tour="script-form"
        tools={creating && projects && projects.length > 0 ? <button className="btn ghost" type="button" onClick={() => setCreating(false)}>Vazgeç</button> : undefined}>
        <div className="pad stack">
          {newProject ? (
            <>
              <label className="field">Proje adı
                <input type="text" required maxLength={200} placeholder="Örn. Ormandaki ışık" value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="field">Sanal bütçe (USD)
                <input type="number" min={1} max={1000000} step={1} required value={budget} onChange={(e) => setBudget(e.target.value)} />
              </label>
              <label className="check" title="Görüntü üretimi sekansın sesi kilitlenene dek bekler; çekim süreleri kayıtlardan hesaplanır">
                <input type="checkbox" checked={voiceFirst} onChange={(e) => setVoiceFirst(e.target.checked)} /> Ses kayıtlarım hazır
              </label>
            </>
          ) : (
            <ProjectBasics />
          )}
          {!newProject && !hasShots && ov && (
            <label className="check" title="Görüntü üretimi sekansın sesi kilitlenene dek bekler; çekim süreleri kayıtlardan hesaplanır">
              <input type="checkbox" checked={Boolean(ov.project.settings.voice_first)} disabled={busy}
                onChange={(e) => { const on = e.target.checked; void act(async () => {
                  await api.patch(`/projects/${projectId}`, { settings: { voice_first: on } });
                  await mutate(`/projects/${projectId}/overview`);
                }, "start"); }} /> Ses kayıtlarım hazır
            </label>
          )}
          {newProject && <p className="faint small adv">
            {meta?.dry_run === false ? "Ücretli mod açık: üretim gerçek harcama yapar ve bütçe limitinde durur." : "Ücretsiz modda harcama sanaldır; gerçek sağlayıcı fiyatlarıyla hesaplanır."}{" "}
            {(ov?.project.settings.lint_strictness ?? meta?.defaults.lint_strictness) === "block"
              ? "Çekimler, içlerindeki karakter, mekân ve nesneler Varlıklar sayfasında kilitlenene dek engelli kalır."
              : "Varlık kontrolü yalnızca uyarır: kilitlenmemiş varlıklar üretimi durdurmaz."}
          </p>}
          <button className="btn primary lg" type="submit" disabled={sending || !meta || blockedByFreeze}
            title={blockedByFreeze ? FROZEN_TITLE : undefined}>
            {newProject || !hasShots ? "Senaryoyu işle ve üret" : "Değişiklikleri işle"}
          </button>
          {blockedByFreeze && (
            <div className="note err">
              Üretim durduruldu (Kill-Switch): senaryo işlenmez. Önce üretime devam edin; tek çekimi denemek için Kurgu'da
              çekimin denetçisindeki "donmayı geçici kaldır" seçeneğini kullanın.
              <div className="row mt8"><button className="btn" type="button" disabled={busy} onClick={resume}>Üretime devam et</button></div>
            </div>
          )}
          {hasShots && !newProject && <p className="faint small script-note" title="Silinen paragrafın çekimi filmden çıkar ama kaydı durur.">{revision && revisionText(revision)
            ? "Yalnızca değişen paragrafların çekimleri etkilenir."
            : "Senaryoda işlenmemiş değişiklik yok."}</p>}
          <NoteBox id="start" />
        </div>
      </Panel>
      <div className="script-tools" ref={setToolbox} />
      </div>

      <section className="pnl script" data-tour="script-text">
        <header className="pnl-h">
          <h2>Senaryo</h2><span className="meta">{scenes ? `${scenes} sahne · ` : ""}{words} kelime</span>
          <span className="sc-head" ref={setHead} onMouseDown={(e) => e.preventDefault()} />
          <span className="grow" />
          {stale && <span className="caution small" title="Taslak eski senaryodan başladı; işlersen yeni senaryonun yerine geçer.">Senaryo bu taslaktan sonra değişti</span>}
          {draft && <span className={`small ${kept ? "faint" : "warn"}`} title="Taslak yalnızca bu tarayıcıda saklanır; senaryo işlenince silinir.">{kept ? "Taslak kaydedildi" : "Taslak kaydedilemedi"}</span>}
          {draft && <button className="btn ghost" type="button" disabled={sending} onClick={discard}>{newProject ? "Taslağı sil" : "Değişiklikleri geri al"}</button>}
        </header>
        <ScriptEditor key={round} value={text} initial={edited} known={known} issue={issue} projectId={owner} onSave={() => void save()} revision={revision} toolbox={toolbox} head={head}
          onChange={(x, missing, next) => {
            if (edited === null) setBase(project ? project.script_source ?? "" : undefined);
            setScript(x); setEdited(next); setPending(missing); if (issue) { setIssue(null); note("start", ""); }
          }} />
      </section>

    </form>
  );
}

/** Açık projede günlük işte gerekenler: ad, bütçe ve (yönetici) video motoru. Gerisi Ayarlar › Üretim ayarları'nda. */
function ProjectBasics() {
  const { ov, meta, admin, busy, act, note, setPage } = usePanel();
  const p = ov?.project;
  const [name, setName] = useState<string | null>(null);
  const [budget, setBudget] = useState<string | null>(null);
  if (!p) return <p className="faint small">Yükleniyor…</p>;
  const save = (body: Record<string, unknown>, done: string) => act(async () => {
    await api.patch(`/projects/${p.id}`, body);
    if ("title" in body) setName(null); else setBudget(null);
    note("start", done, "ok");
  }, "start");
  const saveName = () => {
    const title = name?.trim();
    if (title && title !== p.title) void save({ title }, "Proje adı değişti.");
    else setName(null);
  };
  const saveBudget = () => {
    const n = Number(budget);
    if (budget !== null && n > 0 && n !== p.budget_limit_usd) void save({ budget_limit_usd: n }, `Bütçe $${n.toFixed(2)} oldu.`);
    else setBudget(null);
  };
  const engine = String((p.settings as Record<string, unknown>).draft_engine ?? "");
  /** Enter kaydeder (senaryoyu göndermez), Esc yazılanı bırakır. */
  const keys = (cancel: () => void) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); }
    if (e.key === "Escape") cancel();
  };
  return (
    <>
      <label className="field">Proje adı
        <input type="text" maxLength={200} disabled={busy} value={name ?? p.title} onChange={(e) => setName(e.target.value)}
          onBlur={saveName} onKeyDown={keys(() => setName(null))} />
      </label>
      <p className="faint small">{ov.scenes.filter((x) => !x.left_script).length} çekim · {ov.sequences.length} sekans · harcanan <span className="mono">${p.spent_usd.toFixed(2)}</span></p>
      <label className="field">Bütçe (USD)
        <input type="number" min={0.01} step="any" disabled={busy} value={budget ?? String(p.budget_limit_usd)} onChange={(e) => setBudget(e.target.value)}
          onBlur={saveBudget} onKeyDown={keys(() => setBudget(null))} />
      </label>
      {admin && (
        <label className="field">Video motoru (yeni çekimler)
          <select value={engine} disabled={busy} onChange={(e) => void save({ settings: { draft_engine: e.target.value || null } }, "Video motoru kaydedildi; yeni çekimlerde geçerli.")}>
            <option value="">{ENGINE_TR[meta?.video?.draft_engine ?? "h3max"] ?? meta?.video?.draft_engine} (varsayılan)</option>
            {engineChoices(meta?.video, engine || null).map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select>
        </label>
      )}
      {admin && <button className="link-btn" type="button" onClick={() => { openSettings("production"); setPage("settings"); }}>Diğer üretim ayarları</button>}
    </>
  );
}
