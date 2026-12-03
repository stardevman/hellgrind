"use client";
/* Senaryo sayfası: yeni proje (ad ve sanal bütçe) ya da mevcut projenin senaryosu; yanında etkileşimli senaryo
   düzenleyicisi (ScriptEditor). Mevcut projede yalnızca değişen çekimler yeniden üretilir. */
import { useEffect, useState, type FormEvent } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, fetcher } from "@/lib/api";
import { readDraft, writeDraft } from "@/lib/draft";
import { engineChoices } from "@/lib/engines";
import { ENGINE_TR } from "@/lib/i18n";
import { usePanel } from "@/lib/panel";
import { firstIssue, parseScript, scriptText, type Block } from "@/lib/screenplay";
import { awaitingPlanText } from "@/lib/text";
import type { DispatchAll } from "@/lib/types";
import { ScriptEditor, type Issue } from "./ScriptEditor";
import { NoteBox, Panel } from "./ui";

interface Ingest extends DispatchAll { cast: string[]; shots: number; created: string[]; updated: string[]; orphaned: string[] }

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
      title: name, budget_limit_usd: limit, settings: { ...meta!.presets.preview, max_spend_per_10min: Math.max(0.5, limit / 2) },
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
        setPage("edit");
        if (r.busy?.length) note("inspector", `${r.busy.join(", ")} şu an işlendiği için atlandı.`);
        else if (r.awaiting_plan?.length) note("inspector", awaitingPlanText(r.awaiting_plan));
      } else {
        const started = Object.entries(r.planned).filter(([, st]) => st.length).map(([code]) => code);
        // "updated" arka uçta yeniden yazılan (upsert) çekimlerdir; gerçekten değişenleri planlayıcı söyler.
        note("start", `${r.shots} çekim ayrıştırıldı${r.created.length ? `, ${r.created.length} yeni` : ""}.`
          + (started.length ? ` Üretime alındı: ${started.join(", ")}.` : " Değişen girdi yok; hiçbir çekim yeniden üretilmedi.")
          + (r.awaiting_plan?.length ? ` ${awaitingPlanText(r.awaiting_plan)}` : "")
          + (r.orphaned.length ? ` Senaryoda artık olmayan çekimler silinmedi: ${r.orphaned.join(", ")}.` : ""), "ok");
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
    // Mevcut projede tarayıcı doğrulaması kapalı: Yoğunluk alanları ayrı kaydedilir, senaryonun gönderimini engellemesin.
    <form className={`page ${admin && !newProject && ov ? "three" : "two-l"}`} noValidate={!newProject} onSubmit={submit}>
      <Panel title={newProject ? "Yeni proje" : "Proje"} meta={newProject ? "" : project?.title} tour="script-form"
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
            </>
          ) : (
            <dl className="kv">
              <dt>Çekim</dt><dd className="mono">{ov?.scenes.length ?? 0}</dd>
              <dt>Sekans</dt><dd className="mono">{ov?.sequences.length ?? 0}</dd>
              <dt>Bütçe</dt><dd className="mono">${ov?.project.budget_limit_usd.toFixed(2)}</dd>
            </dl>
          )}
          <p className="faint small adv">
            {meta?.dry_run === false ? "Ücretli mod açık: üretim gerçek harcama yapar ve bütçe limitinde durur." : "Ücretsiz modda harcama sanaldır; gerçek sağlayıcı fiyatlarıyla hesaplanır."}{" "}
            {(ov?.project.settings.lint_strictness ?? meta?.defaults.lint_strictness) === "block"
              ? "Çekimler, içlerindeki karakter, mekân ve nesneler Varlıklar sayfasında kilitlenene dek engelli kalır."
              : "Varlık kontrolü yalnızca uyarır: kilitlenmemiş varlıklar üretimi durdurmaz."}
          </p>
          <button className="btn primary lg" type="submit" disabled={sending || !meta || blockedByFreeze}
            title={blockedByFreeze ? FROZEN_TITLE : undefined}>
            {newProject || !hasShots ? "Senaryoyu işle ve üret" : "Değişiklikleri işle ve üret"}
          </button>
          {blockedByFreeze && (
            <div className="note err">
              Üretim durduruldu (Kill-Switch): senaryo işlenmez. Önce üretime devam edin; tek çekimi denemek için Kurgu'da
              çekimin denetçisindeki "donmayı geçici kaldır" seçeneğini kullanın.
              <div className="row mt8"><button className="btn" type="button" disabled={busy} onClick={resume}>Üretime devam et</button></div>
            </div>
          )}
          {!newProject && hasShots && <p className="faint small">Yalnızca değişen çekimler yeniden üretilir; değişmeyenler olduğu gibi kalır.</p>}
          <NoteBox id="start" />
        </div>
      </Panel>

      <section className="pnl script" data-tour="script-text">
        <header className="pnl-h">
          <h2>Senaryo</h2><span className="meta">{scenes ? `${scenes} sahne · ` : ""}{words} kelime</span>
          <span className="grow" />
          {stale && <span className="caution small" title="Taslak eski senaryodan başladı; işlersen yeni senaryonun yerine geçer.">Senaryo bu taslaktan sonra değişti</span>}
          {draft && <span className={`small ${kept ? "faint" : "warn"}`} title="Taslak yalnızca bu tarayıcıda saklanır; senaryo işlenince silinir.">{kept ? "Taslak kaydedildi" : "Taslak kaydedilemedi"}</span>}
          {draft && <button className="btn ghost" type="button" disabled={sending} onClick={discard}>{newProject ? "Taslağı sil" : "Değişiklikleri geri al"}</button>}
        </header>
        <ScriptEditor key={round} value={text} initial={edited} known={known} issue={issue} projectId={owner} onSave={() => void save()}
          onChange={(x, missing, next) => {
            if (edited === null) setBase(project ? project.script_source ?? "" : undefined);
            setScript(x); setEdited(next); setPending(missing); if (issue) { setIssue(null); note("start", ""); }
          }} />
      </section>

      {admin && !newProject && ov && <Intensity />}
    </form>
  );
}


const RESOLUTIONS = ["480p", "720p"];
const H3MAX_RESOLUTIONS = ["480P", "768P", "1080P"];
const SEEDANCE25_RESOLUTIONS = ["480p", "720p", "1080p"];

/** Proje yoğunluğu: test ve tam tur aday sayısı, çözünürlükler ve kimlik eşiği (proje ayarları; PATCH /projects). */
function Intensity() {
  const { ov, busy, act, note, meta } = usePanel();
  const cfg = (ov?.project.settings ?? {}) as Record<string, unknown>;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const fields: { key: string; label: string; kind: "int" | "res" | "num" | "edit" | "audio" | "bool" | "seam" | "cand" | "engine" | "h3res" | "sdraft" | "sres"; min?: number; max?: number; step?: string }[] = [
    { key: "draft_engine", label: "Taslak motoru (yeni çekimler)", kind: "engine" },
    { key: "final_engine", label: "Final motoru (yükseltme)", kind: "engine" },
    { key: "h3max_resolution", label: "H3 Max çözünürlüğü", kind: "h3res" },
    { key: "seedance25_draft", label: "Seedance 2.5 taslağı (480p önizleme; 7 gün içinde 1080p'ye tamamlanır)", kind: "sdraft" },
    { key: "seedance25_resolution", label: "Seedance 2.5 çözünürlüğü (yalnızca taslak kapalıyken)", kind: "sres" },
    { key: "candidate_mode", label: "Aday sayısı (çekim başına)", kind: "cand" },
    { key: "fal_clip_attempts", label: "fal.ai klip denemesi (kalite kapısından kalırsa)", kind: "int", min: 1, max: 5 },
    { key: "probe_n", label: "Test turu aday sayısı", kind: "int", min: 1, max: 200 },
    { key: "probe_resolution", label: "Test turu çözünürlüğü", kind: "res" },
    { key: "full_n", label: "Tam tur en çok aday", kind: "int", min: 1, max: 1000 },
    { key: "wave_size", label: "Tam tur dalga büyüklüğü", kind: "int", min: 1, max: 200 },
    { key: "full_resolution", label: "Tam tur çözünürlüğü", kind: "res" },
    { key: "refined_k", label: "Rafine havuz", kind: "int", min: 1, max: 3 },
    { key: "identity_threshold", label: "Kimlik eşiği (insan: yüz)", kind: "num", min: 0, max: 1, step: "0.01" },
    { key: "look_threshold", label: "Benzerlik eşiği (robot, hayvan: görsel)", kind: "num", min: 0, max: 1, step: "0.01" },
    { key: "qwen_edit_mode", label: "Karakterli ilk kare kalitesi (Qwen-Image-Edit)", kind: "edit" },
    { key: "audio", label: "H3 sesi (ortak ses + video üretimi)", kind: "audio" },
    { key: "chain_end_frame", label: "Kesme öncesi çekim kendi son karesinde biter (Kn_end)", kind: "bool" },
    { key: "seam_mode", label: "Devam eden çekimlerin dikişi", kind: "seam" },
    { key: "seam_crossfade_frames", label: "Dikişte geçiş (kare; 0 kapalı)", kind: "int", min: 0, max: 6 },
    { key: "arrival_review_threshold", label: "Varış eşiği (altı: inceleme önerilir)", kind: "num", min: 0, max: 1, step: "0.01" },
  ];
  const value = (k: string) => draft[k] ?? String(cfg[k] ?? "");
  const engineDefault = (k: string) => {
    const id = k === "final_engine" ? meta?.video?.final_engine ?? "seedance25" : meta?.video?.draft_engine ?? "h3max";
    return ENGINE_TR[id] ?? id;
  };
  const budgetNow = String(ov?.project.budget_limit_usd ?? "");
  const budget = draft.__budget ?? budgetNow;
  const budgetDirty = draft.__budget != null && draft.__budget !== budgetNow;
  const dirty = fields.filter((f) => draft[f.key] != null && draft[f.key] !== String(cfg[f.key] ?? ""));
  const save = () => act(async () => {
    const settings = Object.fromEntries(dirty.map((f) => [f.key, f.kind === "res" || f.kind === "audio" || f.kind === "seam" || f.kind === "cand" ? value(f.key)
      : f.kind === "bool" ? value(f.key) === "true" : f.kind === "sdraft" ? (value(f.key) === "" ? null : value(f.key) === "true")
      : f.kind === "edit" || f.kind === "engine" || f.kind === "h3res" || f.kind === "sres" ? (value(f.key) || null) : Number(value(f.key))]));
    await api.patch(`/projects/${ov!.project.id}`, { settings, ...(budgetDirty ? { budget_limit_usd: Number(budget) } : {}) });
    setDraft({});
    note("script", budgetDirty ? `Kaydedildi; bütçe $${Number(budget).toFixed(2)}.` : "Yoğunluk kaydedildi; sonraki üretimlerde geçerli.", "ok");
  }, "script");
  const changes = dirty.length + (budgetDirty ? 1 : 0);
  return (
    <Panel title="Yoğunluk" meta="test ve tam tur" tour="intensity">
      <div className="pad stack">
        <table className="tbl">
          <tbody>
            <tr>
              <td style={{ width: "45%" }}>Bütçe (USD)<small className="mono">budget_limit_usd · harcanan ${(ov?.project.spent_usd ?? 0).toFixed(2)}</small></td>
              <td><input type="number" className="mono" style={{ width: 110 }} aria-label="Bütçe (USD)" disabled={busy} min={0.01} step="0.5"
                value={budget} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
                onChange={(e) => setDraft({ ...draft, __budget: e.target.value })} /></td>
            </tr>
            {fields.map((f) => (
              <tr key={f.key}>
                <td style={{ width: "45%" }}>{f.label}<small className="mono">{f.key}</small></td>
                <td>
                  {f.kind === "engine" ? (
                    <select value={value(f.key)} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="">Ayarlar'daki varsayılan ({engineDefault(f.key)})</option>
                      {engineChoices(meta?.video, String(cfg[f.key] ?? "") || null).map((e) => (
                        <option key={e.id} value={e.id} disabled={e.disabled && e.id !== cfg[f.key]}>{e.label}</option>
                      ))}
                    </select>
                  ) : f.kind === "h3res" || f.kind === "sres" ? (
                    <select value={value(f.key)} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="">Ayarlar'daki varsayılan ({(f.kind === "h3res" ? meta?.video?.h3max_resolution : meta?.video?.seedance25_resolution) ?? "—"})</option>
                      {(f.kind === "h3res" ? meta?.video?.h3max_resolutions ?? H3MAX_RESOLUTIONS : meta?.video?.seedance25_resolutions ?? SEEDANCE25_RESOLUTIONS).map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  ) : f.kind === "sdraft" ? (
                    <select value={value(f.key)} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="">Ayarlar'daki varsayılan ({meta?.video?.seedance25_draft == null ? "—" : meta.video.seedance25_draft ? "açık" : "kapalı"})</option>
                      <option value="true">Açık: 480p önizleme + draft_id (en ucuz)</option>
                      <option value="false">Kapalı: seçili çözünürlükte doğrudan</option>
                    </select>
                  ) : f.kind === "bool" ? (
                    <select value={value(f.key) || "true"} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="true">Açık: video kendi eylemiyle biter (~0,007 $ / çekim)</option>
                      <option value="false">Kapalı: son kare serbest</option>
                    </select>
                  ) : f.kind === "seam" ? (
                    <select value={value(f.key) || "keyframe"} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="keyframe">Anahtar kare: çekimler paralel, son kare = sonraki çekimin karesi</option>
                      <option value="exact">Birebir: sonraki çekim önceki klibin gerçek son karesinden başlar (sıralı)</option>
                    </select>
                  ) : f.kind === "cand" ? (
                    <select value={value(f.key) || "single"} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="single">Tek aday: skor düşükse yeni aday için sorulur (ek maliyet gösterilir)</option>
                      <option value="multi">Çoklu: test ve tam tur adayları sormadan üretilir (aşağıdaki sayılar)</option>
                    </select>
                  ) : f.kind === "audio" ? (
                    <select value={value(f.key) || "on"} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="on">Açık: H3 sesi üretilir (filmde kullanılmaz)</option>
                      <option value="off">Kapalı: ses VAE'si yüklenmez, video sessiz</option>
                    </select>
                  ) : f.kind === "edit" ? (
                    <select value={value(f.key)} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="">Ayarlar'daki gibi</option>
                      <option value="full">Tam: 40 adım, cfg 4 (~195 sn)</option>
                      <option value="medium">Orta: 20 adım, cfg 4 (~100 sn)</option>
                      <option value="lightning">Lightning: 4 adım, cfg 1 (~15 sn)</option>
                    </select>
                  ) : f.kind === "res" ? (
                    <select value={value(f.key)} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      {RESOLUTIONS.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  ) : (
                    <input type="number" className="mono" style={{ width: 110 }} aria-label={f.label} disabled={busy}
                      min={f.min} max={f.max} step={f.step ?? "1"} value={value(f.key)}
                      onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
                      onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="faint small">Taslak motoru yeni çekimlerin motorudur (kaba kurgu); final motoru çekimin denetçisindeki
          "ile yükselt" düğmesinin motorudur. Var olan çekimlerin motoru denetçiden değişir. Varsayılanlar en ucuzudur: H3 Max
          480P ve Seedance 2.5 taslağı (480p önizleme); seçilen çekimler sonra denetçinin Bitirme bölümünden 1080p'ye tamamlanır
          ya da upscale edilir. Seedance 2.5 çözünürlüğü yalnızca taslak kapalıyken kullanılır.</p>
        <p className="faint small">Kimlik eşiği: insan karakterde yüz kimliği (0-1) bunun altında kalan ya da yüzü hiç görünmeyen aday rafine
          havuza giremez; küçük yüzde kimlik ölçülmez, eleme olmaz. Benzerlik eşiği: robot, hayvan gibi karakterlerde kare ile
          referans arasındaki görsel benzerlik. Tam tur için 720p önerilir; test turu 480p'de ucuzdur. Varış: klibin son karesinin
          hedefe (sonraki çekimin karesi ya da çekimin son karesi) benzerliği; sıralamaya girer, eşiğin altı inceleme önerilir.</p>
        <div className="row">
          <button className="btn primary" type="button" disabled={busy || !changes} onClick={save}>Kaydet{changes ? ` (${changes})` : ""}</button>
          {changes > 0 && <button className="btn ghost" type="button" onClick={() => setDraft({})}>Geri al</button>}
        </div>
      </div>
    </Panel>
  );
}
