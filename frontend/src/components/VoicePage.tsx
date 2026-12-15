"use client";
/* Ses sayfası (ses-önce akışı): sektörde diyalog animasyondan önce kaydedilir; çekim süresi ve tempo sesten çıkar. Solda
   replikler sekans ve çekim başlıkları altında (karakter, metin, kaynak rozeti, dalga formu, oynat, ölçülen süre ile
   çekimdeki yeri; fark 0,5 sn'yi aşarsa amber uyarı). Sağda toplu yükleme: S001_SH01_2.wav biçimindeki dosyalar repliğe
   kendiliğinden eşlenir; öteki kayıtlar adından ya da içeriğinden (sunucu yazıya döker) bir repliğe ya da sahne kaydı
   olarak ardışık repliklere eşlenir (sahne kaydı sessizliklerden bölünür); emin olunmayanlar elle atanır. Sekansın sesi kilitlenince replik düzenleme kapanır ve görüntüsü
   üretilmemiş çekimlerin süresi sesten hesaplanır; kilit ve kilidin açılması onay ister. Planlayıcı değişmez: görüntüsü
   üretilmiş çekimde süre farkı yalnızca uyarıdır. Altta "Anlatım ve dış sesler": hazır ses dosyaları (dış seslendirme,
   müzik, efekt, ortam) sekansın zaman çizelgesine yerleştirilir; hiçbir çekim yeniden üretilmez, yalnızca film
   yeniden birleştirilir. Anlatım müziği bastırır ve teslimde diyalog stem'ine girer. */
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import useSWR from "swr";
import { api, fetcher } from "@/lib/api";
import { POLL_MS, usePanel } from "@/lib/panel";
import { clock } from "@/lib/text";
import type { VoiceLine, VoiceLockResult, VoiceProposal, VoiceSequence, VoiceShot, VoiceState, VoiceTakeResult, VoiceUpload } from "@/lib/types";
import { TRACK_KIND_TR } from "@/lib/timeline";
import { checkBadge, DRIFT_TEXT, matchFiles, mismatchText, needsMatch, proposalTarget, secTr, sourceBadge, targets, uploadBody,
  type Assigned, type Target } from "@/lib/voice";
import { Icon } from "./icons";
import { NoteBox, Panel, Section, UploadForm } from "./ui";

/** Repliğin dalga formu (sunucunun tepe değerleri); seslendirilmemişse boş çizgi. */
function Wave({ line }: { line: VoiceLine }) {
  const { data } = useSWR<{ peaks: number[] }>(line.url ? `/audio-tracks/${line.track_id}/peaks?f=${encodeURIComponent(line.url)}` : null,
    fetcher, { revalidateOnFocus: false });
  const peaks = data?.peaks ?? [];
  return (
    <svg className={`wave${line.final ? " final" : ""}`} viewBox={`0 0 ${Math.max(1, peaks.length)} 20`} preserveAspectRatio="none"
      role="img" aria-label={line.url ? `${line.character || "Anlatıcı"} repliğinin dalga formu` : "Ses yok"}>
      {peaks.length ? peaks.map((p, i) => <rect key={i} x={i + 0.15} width={0.7} y={10 - Math.max(0.4, p * 9.5)} height={Math.max(0.8, p * 19)} />)
        : <line x1="0" y1="10" x2="1" y2="10" />}
    </svg>
  );
}

function LineRow({ line, locked, playing, onPlay, onUpload, onRemove }: {
  line: VoiceLine; locked: boolean; playing: boolean; onPlay: () => void; onUpload: (file: File) => void; onRemove: () => void;
}) {
  const { busy } = usePanel();
  const badge = sourceBadge(line);
  const check = checkBadge(line);
  const mismatch = mismatchText(line);
  return (
    <li className={`vl-row${line.drift || mismatch ? " drift" : ""}`}>
      <button type="button" className="btn ghost icon-only" disabled={!line.url} onClick={onPlay}
        aria-label={playing ? "Durdur" : `${line.character || "Anlatıcı"} repliğini oynat`} title={line.url ? "Oynat" : "Henüz ses yok"}>
        {playing ? <Icon.pause /> : <Icon.play />}
      </button>
      <span className="vl-who">{line.character || "Anlatıcı"}</span>
      <span className="vl-text">{line.text}</span>
      <span className="vl-tags">
        <span className={`tag ${badge.tone}`} title={badge.title}>{badge.text}</span>
        {check && <span className={`tag ${check.tone}`} title={check.title}>{check.text}</span>}
      </span>
      <Wave line={line} />
      <span className={`vl-dur mono${line.drift ? " warn" : ""}`} title={line.drift ? DRIFT_TEXT : "Ölçülen ses süresi / repliğin çekimdeki yeri"}>
        {secTr(line.duration_s)} <span className="faint">/ {secTr(line.slot_s)}</span>
      </span>
      <label className={`btn ghost vl-up${locked ? " disabled" : ""}`} title={locked ? "Sekansın sesi kilitli" : "Bu repliğin final kaydını yükle"}>
        Kayıt yükle
        <input type="file" accept=".wav,.mp3,.m4a,.aac,.flac,.ogg,audio/*" disabled={locked || busy} hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onUpload(f); }} />
      </label>
      <button type="button" className="btn ghost danger vl-up" disabled={locked || busy} onClick={onRemove}
        title={locked ? "Sekansın sesi kilitli" : "Repliği kaldır"}>Kaldır</button>
      {line.drift && <span className="vl-warn" role="note">{DRIFT_TEXT}</span>}
      {mismatch && <span className="vl-warn" role="note">{mismatch}</span>}
    </li>
  );
}

function ShotBlock({ shot, locked, playing, play, upload, remove }: {
  shot: VoiceShot; locked: boolean; playing: string | null; play: (l: VoiceLine) => void; upload: (l: VoiceLine, shot: VoiceShot, f: File) => void;
  remove: (l: VoiceLine, shot: VoiceShot) => void;
}) {
  const { selectScene, setPage } = usePanel();
  return (
    <div className="vs">
      <div className={`vs-h${shot.drift ? " drift" : ""}`}>
        <button type="button" className="mono vs-code" onClick={() => { selectScene(shot.scene_id); setPage("edit"); }} title="Kurguda aç">{shot.scene_code}</button>
        <span className="faint small vs-head">{shot.heading}</span>
        <span className="grow" />
        <span className="mono small" title="Çekim süresi">çekim {secTr(shot.duration_s)}</span>
        {shot.duration_source === "voice" && <span className="tag info" title="Süre sekansın ses kilidinde ölçülen sesten hesaplandı">sesten</span>}
        {shot.voice_s != null && <span className="mono small faint" title="Giriş payı + replikler + çıkış payı">ses {secTr(shot.voice_s)}</span>}
        {shot.has_video && <span className="tag" title="Görüntüsü üretildi: süre sesten yeniden hesaplanmaz">görüntü var</span>}
      </div>
      {shot.drift && <p className="vs-warn" role="note">{shot.has_video ? shot.drift_text : `Kilitlenince çekim süresi sesten hesaplanır (${secTr(shot.voice_clamped)}).`}</p>}
      {shot.lines.length ? (
        <ol className="vl">{shot.lines.map((l) => (
          <LineRow key={l.track_id} line={l} locked={locked} playing={playing === l.track_id} onPlay={() => play(l)} onUpload={(f) => upload(l, shot, f)}
            onRemove={() => remove(l, shot)} />
        ))}</ol>
      ) : <p className="faint small vs-none">Diyalog yok.</p>}
    </div>
  );
}

function LockDialog({ seq, onCancel, onConfirm }: { seq: VoiceSequence; onCancel: () => void; onConfirm: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onCancel]);
  const fresh = seq.shots.filter((x) => !x.has_video && x.lines.length).length;
  const rendered = seq.shots.filter((x) => x.has_video && x.lines.length).length;
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby="vlock-t" aria-describedby="vlock-d">
        <h2 id="vlock-t"><Icon.lock />{seq.locked ? `${seq.code} ses kilidi açılsın mı?` : `${seq.code} sesi kilitlensin mi?`}</h2>
        <p id="vlock-d" className="faint small">
          {seq.locked
            ? "Replikler yeniden düzenlenebilir ve yüklenebilir. Çekim süreleri ve replik zamanlaması olduğu gibi kalır."
            : `Replik düzenleme kapanır. Görüntüsü henüz üretilmemiş ${fresh} çekimin süresi ve replik zamanlaması ölçülen sesten hesaplanır (storyboard karesi çizilmişse yeniden çizilir).${rendered ? ` Görüntüsü üretilmiş ${rendered} çekim değişmez; süre farkı varsa yalnızca uyarı kalır.` : ""}`}
        </p>
        <div className="row">
          <span className="grow" />
          <button ref={cancel} type="button" className="btn ghost" onClick={onCancel}>Vazgeç</button>
          <button type="button" className="btn primary" onClick={onConfirm}>{seq.locked ? "Kilidi aç" : "Sesi kilitle"}</button>
        </div>
      </div>
    </div>
  );
}

/** Toplu yükleme: sürükle-bırak ya da dosya seç. S001_SH01_2 adlı dosyalar burada eşlenir; öteki ses dosyaları önce
    yüklenir, sunucu onları adından ya da içeriğinden (yazıya döküp) bir repliğe ya da ardışık replik dizisine (sahne
    kaydı, sessizliklerden bölünür) eşler. Emin olunmayan öneri elle seçime düşer, seçili gelir. */
function BulkUpload({ state, send }: { state: VoiceState; send: (items: Assigned[]) => Promise<void> }) {
  const { projectId, busy, note } = usePanel();
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const [manual, setManual] = useState<Map<File, string>>(new Map());
  const [ups, setUps] = useState<Map<File, VoiceUpload>>(new Map());
  const [proposals, setProposals] = useState<Map<File, VoiceProposal>>(new Map());
  const [matching, setMatching] = useState(0);
  const asked = useRef(new Set<File>());
  const local = useMemo(() => matchFiles(files.filter((f) => !needsMatch(f)), state), [files, state]);
  const options = useMemo(() => targets(state), [state]);
  useEffect(() => {                                   // yeni dosyalar: yükle, sonra sunucuya eşlet
    const fresh = files.filter((f) => needsMatch(f) && !asked.current.has(f));
    if (!fresh.length || !projectId) return;
    fresh.forEach((f) => asked.current.add(f));
    setMatching((n) => n + fresh.length);
    void (async () => {
      try {
        const done = new Map<File, VoiceUpload>();
        for (const f of fresh) done.set(f, await api.upload<VoiceUpload>(`/projects/${projectId}/voice/upload?filename=${encodeURIComponent(f.name)}`, f));
        setUps((m) => new Map([...m, ...done]));
        const r = await api.post<{ files: VoiceProposal[] }>(`/projects/${projectId}/voice/match`,
          { files: fresh.map((f) => ({ key: done.get(f)!.key, filename: f.name })) });
        setProposals((m) => new Map([...m, ...fresh.map((f, i) => [f, r.files[i]] as const)]));
      } catch (err) {
        note("voice", (err as Error).message, "err");
        setFiles((list) => list.filter((f) => !fresh.includes(f)));
      } finally {
        setMatching((n) => n - fresh.length);
      }
    })();
  }, [files, projectId, note]);
  const add = (list: FileList | null) => { if (list?.length) { setFiles((f) => [...f, ...Array.from(list)]); } };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); };
  const matched: Assigned[] = [...local.matched.map((m) => ({ file: m.file, target: { value: m.line.track_id, label: "", lines: [{ line: m.line, shot: m.shot }] } })),
    ...files.flatMap((f) => {
      const p = proposals.get(f), t = p && p.sure ? proposalTarget(p, state) : null;
      return t ? [{ file: f, up: ups.get(f), target: t }] : [];
    })];
  const unmatched = [...local.unmatched.map((u) => ({ file: u.file, reason: u.reason, suggested: null as Target | null })),
    ...files.flatMap((f) => {
      const p = proposals.get(f);
      if (!p || (p.sure && proposalTarget(p, state))) return [];
      const t = proposalTarget(p, state);
      return [{ file: f, reason: t ? "emin değil" : p.reason ?? "eşlenemedi", suggested: t }];
    })];
  const choice = (u: (typeof unmatched)[number]) => manual.get(u.file) ?? u.suggested?.value ?? "";
  const assigned: Assigned[] = unmatched.flatMap((u) => {
    const t = [u.suggested, ...options].find((o) => o && o.value === choice(u));
    return t ? [{ file: u.file, up: ups.get(u.file), target: t }] : [];
  });
  const go = async (items: Assigned[]) => {
    await send(items);
    setFiles((f) => f.filter((file) => !items.some((m) => m.file === file)));
    setManual(new Map());
  };
  const shown = (t: Target) => t.lines.length > 1 ? t.label
    : <><b className="mono">{t.lines[0].shot.scene_code} · {t.lines[0].line.n}</b> {t.lines[0].line.character || "Anlatıcı"}: {t.lines[0].line.text}</>;
  return (
    <div className="stack">
      <label className={`drop${over ? " over" : ""}`} data-tour="voice-upload"
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <Icon.voice />
        <b>Kayıtları buraya sürükle</b>
        <span className="faint small">ya da tıklayıp seç</span>
        <input type="file" multiple accept=".wav,.mp3,.m4a,.aac,.flac,.ogg,audio/*" hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      </label>
      {matching > 0 && <p className="faint small" role="status">Eşleniyor ({matching})…</p>}
      {matched.length > 0 && (
        <div className="stack">
          <h3 className="small">Eşlenen ({matched.length})</h3>
          <ul className="vu-list">{matched.map((m) => (
            <li key={m.file.name + m.target.value}><span className="mono">{m.file.name}</span><Icon.chevron /><span>{shown(m.target)}</span></li>
          ))}</ul>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void go(matched)}>Eşlenenleri yükle ({matched.length})</button>
        </div>
      )}
      {unmatched.length > 0 && (
        <div className="stack">
          <h3 className="small">Eşlenemeyen ({unmatched.length})</h3>
          <ul className="vu-list">{unmatched.map((u, i) => (
            <li key={u.file.name + i} className="col">
              <span><span className="mono">{u.file.name}</span> <span className="faint small">· {u.reason}</span></span>
              <select aria-label={`${u.file.name} hangi repliğe`} value={choice(u)}
                onChange={(e) => setManual(new Map(manual).set(u.file, e.target.value))}>
                <option value="">Replik seç…</option>
                {u.suggested && !options.some((o) => o.value === u.suggested!.value) && <option value={u.suggested.value}>{u.suggested.label}</option>}
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </li>
          ))}</ul>
          <div className="row">
            <button type="button" className="btn" disabled={busy || !assigned.length} onClick={() => void go(assigned)}>Atananları yükle ({assigned.length})</button>
            <button type="button" className="btn ghost" onClick={() => { setFiles((f) => f.filter((file) => !unmatched.some((u) => u.file === file))); setManual(new Map()); }}>Listeyi temizle</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Hazır ses dosyaları (dış seslendirme / anlatım, müzik, efekt, ortam) sekans kanalı olarak: dosya sekansın başından
    "Başlangıç" saniye sonra çalar. Çekimlere dokunulmaz; film yeniden birleştirilir. */
function ExternalAudio() {
  const { ov, busy, frozen, act, note } = usePanel();
  const seqs = ov?.sequences ?? [];
  const [seqId, setSeqId] = useState("");
  const [kind, setKind] = useState("dialogue");
  const target = seqs.find((q) => q.id === seqId) ?? seqs[0];
  const remove = (id: string) => act(async () => {
    const r = await api.del<{ stages: string[] }>(`/timeline-tracks/${id}`);
    note("voice-ext", "Kanal kaldırıldı." + (r.stages.length ? " Film yeniden birleştiriliyor." : ""), "ok");
  }, "voice-ext");
  return (
    <Panel title="Anlatım ve dış sesler" meta={`${seqs.reduce((n, q) => n + q.tracks.length, 0)} kanal`} tour="voice-external">
      <div className="pad stack">
        <NoteBox id="voice-ext" />
        {seqs.length === 0 ? <p className="faint small">Önce senaryoyu işle: sesler sekansların üstüne yerleşir.</p> : (
          <>
            {seqs.map((q) => (
              <section key={q.id} className="stack">
                {seqs.length > 1 && <h4 className="small dim">{q.code} · {q.title}</h4>}
                <ul className="lines">
                  {q.tracks.length ? q.tracks.map((t) => (
                    <li key={t.id}>
                      <button type="button" className="btn ghost" disabled={busy} onClick={() => remove(t.id)}>Kaldır</button>{" "}
                      {t.source === "procedural" ? `Otomatik müzik (${t.mood ?? "—"})` : `${TRACK_KIND_TR[t.kind] ?? t.kind} · ${t.filename ?? ""}`}{" "}
                      <span className="faint mono small">({secTr(Number(t.start_s))}{t.duration_s ? ` · ${secTr(Number(t.duration_s))}` : ""}, {Number(t.gain_db).toFixed(0)} dB)</span>
                      {t.url && <> <a href={t.url} target="_blank" rel="noopener" className="small">dinle</a></>}
                    </li>
                  )) : <li className="faint">Kanal yok.</li>}
                </ul>
              </section>
            ))}
            <UploadForm label="Ses dosyası" accept="audio/*,.wav,.mp3,.m4a,.aac,.flac,.ogg" button="Filme ekle" className="form-row wrap"
              disabled={frozen || !target}
              onUpload={(file, field) => act(async () => {
                const params = new URLSearchParams({ filename: file.name, kind, start_s: field("start_s") || "0", gain_db: field("gain_db") || "0" });
                const r = await api.upload<{ stages: string[] }>(`/sequences/${target!.id}/tracks?${params}`, file);
                note("voice-ext", `${TRACK_KIND_TR[kind]} ${target!.code} sekansına eklendi; hiçbir çekim yeniden üretilmedi.` + (r.stages.length ? " Film yeniden birleştiriliyor." : ""), "ok");
              }, "voice-ext")}>
              {seqs.length > 1 && (
                <label className="field">Sekans
                  <select value={target?.id ?? ""} onChange={(e) => setSeqId(e.target.value)}>
                    {seqs.map((q) => <option key={q.id} value={q.id}>{q.code} · {q.title}</option>)}
                  </select>
                </label>
              )}
              <label className="field">Tür
                <select value={kind} onChange={(e) => setKind(e.target.value)}>
                  {Object.entries(TRACK_KIND_TR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <details className="vx-more">
                <summary className="small dim">Ayrıntı</summary>
                <div className="form-row wrap">
                  <label className="field">Başlangıç (sn)<input type="number" name="start_s" min={0} step={0.1} defaultValue={0} /></label>
                  <label className="field">Seviye (dB)<input type="number" name="gain_db" min={-40} max={6} step={1} defaultValue={kind === "dialogue" ? 0 : -8} key={kind} /></label>
                </div>
              </details>
            </UploadForm>
          </>
        )}
      </div>
    </Panel>
  );
}

export function VoicePage() {
  const { ov, projectId, busy, frozen, act, note } = usePanel();
  const { data: st, mutate } = useSWR<VoiceState>(projectId ? `/projects/${projectId}/voice` : null, fetcher, { refreshInterval: POLL_MS });
  const [playing, setPlaying] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<VoiceSequence | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => audio.current?.pause(), []);
  if (!st || !ov) return <p className="loading">Yükleniyor…</p>;

  const play = (line: VoiceLine) => {
    if (!line.url) return;
    const a = audio.current ?? (audio.current = new Audio());
    if (playing === line.track_id) { a.pause(); setPlaying(null); return; }
    a.src = line.url;
    a.onended = () => setPlaying(null);
    void a.play().then(() => setPlaying(line.track_id)).catch(() => setPlaying(null));
  };
  const send = (items: Assigned[]) => act(async () => {
    const done: string[] = [];
    for (const m of items) {
      const up = m.up ?? await api.upload<VoiceUpload>(`/projects/${projectId}/voice/upload?filename=${encodeURIComponent(m.file.name)}`, m.file);
      const [first] = m.target.lines;
      if (m.target.lines.length === 1) {
        await api.put(`/scenes/${first.shot.scene_id}/audio`, uploadBody(first.line, up.key, up.filename));
        done.push(`${first.shot.scene_code} · ${first.line.n}`);
      } else {                                        // sahne kaydı: sessizliklerden bölünür, parçalar sırayla repliklere
        await api.post<VoiceTakeResult>(`/projects/${projectId}/voice/take`,
          { key: up.key, filename: up.filename, track_ids: m.target.lines.map((x) => x.line.track_id) });
        done.push(`${m.file.name} → ${m.target.lines.length} replik`);
      }
    }
    await mutate();
    note("voice", `Final kayıt yüklendi: ${done.join(", ")}.`, "ok");
  }, "voice").then(() => undefined);
  const removeLine = (line: VoiceLine, shot: VoiceShot) => act(async () => {
    await api.del(`/scenes/${shot.scene_id}/audio/${line.track_id}`);
    await mutate();
    note("voice", `${shot.scene_code} · replik kaldırıldı.`, "ok");
  }, "voice").then(() => undefined);
  const lockSeq = (q: VoiceSequence) => act(async () => {
    const r = await api.post<VoiceLockResult>(`/sequences/${q.id}/voice-lock`, { locked: !q.locked });
    await mutate();
    note("voice", r.locked
      ? `${r.code} sesi kilitlendi.${r.retimed?.length ? ` Süresi sesten hesaplanan: ${r.retimed.join(", ")}.` : ""}${r.drift?.length ? ` Görüntüsü üretilmiş ve süresi farklı (uyarı): ${r.drift.join(", ")}.` : ""}${r.clamped?.length ? ` Süre sınırına çekilen: ${r.clamped.join(", ")}.` : ""}`
      : `${r.code} ses kilidi açıldı; replikler düzenlenebilir.`, "ok");
  }, "voice");
  const c = st.counts;
  const toVoice = c.unmeasured + (c.outdated ?? 0);
  return (
    <div className="page voice" data-tour="voice">
      <Panel title="Replikler" meta={`${c.lines} replik · ${c.final} final · ${c.temp} geçici${c.drift ? ` · ${c.drift} süre farkı` : ""}${c.mismatch ? ` · ${c.mismatch} uyuşmuyor` : ""}`}
        tools={<div className="row">
          {st.checker && c.unchecked > 0 && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => act(async () => {
              await api.post(`/projects/${projectId}/voice/check`);
              note("voice", "Ses denetimi kuyruğa alındı: sesler yazıya dökülüp replik metniyle karşılaştırılacak.", "ok");
            }, "voice")} title="Sesi olan ama denetlenmemiş replikleri yazıya döker ve metinle karşılaştırır (yerel, ücretsiz)">Sesleri denetle ({c.unchecked})</button>
          )}
          <button type="button" className="btn" disabled={busy || frozen || toVoice === 0} onClick={() => act(async () => {
            await api.post(`/projects/${projectId}/voice/temp`);
            note("voice", `Geçici sesler kuyruğa alındı; bitince süreler ölçülür${st.checker ? " ve sesler denetlenir" : ""}.`, "ok");
          }, "voice")} title={`Seslendirilmemiş${c.outdated ? " ya da önceki ses modeliyle seslendirilmiş" : ""} repliklerin geçici sesini üretir (Ayarlar'daki konuşma motoruyla)`}>{toVoice ? `Geçici sesleri üret (${toVoice})` : "Geçici sesler hazır"}</button>
        </div>}>
        <div className="pad"><NoteBox id="voice" /></div>
        {st.sequences.map((q) => (
          <section key={q.id ?? "none"} className="vq">
            <header className="vq-h">
              <h3>{q.code ? `${q.code} · ${q.title}` : q.title}</h3>
              {q.locked && <span className="tag ok" title={q.locked_at ? `Kilit: ${clock(q.locked_at)}` : ""}><Icon.lock />Kilitli</span>}
              <span className="faint small">{q.final}/{q.lines} final</span>
              <span className="grow" />
              {q.id && (
                <button type="button" className={`btn${q.locked ? " ghost" : ""}`} disabled={busy} data-tour="voice-lock"
                  onClick={() => setConfirm(q)}>{q.locked ? "Kilidi aç" : "Sesi kilitle"}</button>
              )}
            </header>
            {q.shots.map((shot) => (
              <ShotBlock key={shot.scene_id} shot={shot} locked={q.locked} playing={playing} play={play}
                upload={(line, sh, file) => void send([{ file, target: { value: line.track_id, label: "", lines: [{ line, shot: sh }] } }])} remove={(line, sh) => void removeLine(line, sh)} />
            ))}
          </section>
        ))}
      </Panel>
      <div className="voice-side">
      <Panel title="Toplu yükleme" meta={st.voice_first ? "ses-önce açık" : ""}>
        <div className="pad stack">
          <BulkUpload state={st} send={send} />
        </div>
        <Section title="Ayrıntı" open={false}>
          <div className="stack">
          <p className="faint small">
            S001_SH01_2.wav adlı dosya o repliğe eşlenir. Başka adlı kayıt adındaki karakter ve sıradan ya da içeriğinden
            eşlenir. Birden çok repliği taşıyan kayıt (S001.wav, S001_SH01.wav ya da bir sahnenin tamamı) sessizliklerden
            bölünür; aradaki duraklar çekim süresinde korunur.
          </p>
          <p className="faint small">
            Ölçülen süre ile repliğin çekimdeki yeri karşılaştırılır; fark {String(st.pads.drift).replace(".", ",")} saniyeyi aşarsa
            amber uyarı çıkar. Kilitte çekim süresi: {String(st.pads.in).replace(".", ",")} sn giriş payı + replikler (aralarında {String(st.pads.gap).replace(".", ",")} sn)
            + {String(st.pads.out).replace(".", ",")} sn çıkış payı. Görüntüsü üretilmiş çekim yeniden üretilmez.
          </p>
          <p className="faint small">
            Geçici sesler yerelde Okur TTS ile üretilir (ahakan/okur-tts, CC BY 4.0, Ahmet Hakan Beşel). Ses denetimi
            yerelde Duyu-small ile yapılır (KaanAydinli/Duyu-small, Apache-2.0): ses yazıya dökülür, replik metniyle
            karşılaştırılır; yüklenen kayıtlar da kendiliğinden denetlenir.
          </p>
            <label className="check adv">
              <input type="checkbox" checked={st.voice_first} disabled={busy} onChange={(e) => {
                const on = e.target.checked;
                void act(async () => {
                  await api.patch(`/projects/${projectId}`, { settings: { voice_first: on } });
                  await mutate();
                  note("voice", on ? "Ses-önce açık: sesi kilitlenmemiş sekansta görüntü üretilmez." : "Ses-önce kapalı: görüntü ses kilidini beklemez.", "ok");
                }, "voice");
              }} /> Ses kilitlenmeden görüntü üretme
            </label>
          </div>
        </Section>
      </Panel>
      <ExternalAudio />
      </div>
      {confirm && <LockDialog seq={confirm} onCancel={() => setConfirm(null)} onConfirm={() => { const q = confirm; setConfirm(null); void lockSeq(q); }} />}
    </div>
  );
}
