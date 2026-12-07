"use client";
/* Ayarlar › Üretim ayarları: açık projenin motorları, aday sayıları, kalite eşikleri ve geçişleri (PATCH /projects). Eskiden
   Senaryo sayfasının sağındaki "Yoğunluk" paneliydi; günlük işte gerekenler (bütçe, video motoru) Senaryo'daki Proje kutusunda. */
import { Fragment, useState } from "react";
import useSWR from "swr";
import { api, fetcher } from "@/lib/api";
import { defaultResolution, engineChoices, resolutionsFor } from "@/lib/engines";
import { ENGINE_TR } from "@/lib/i18n";
import { usePanel } from "@/lib/panel";
import { about } from "@/lib/review";
import { NoteBox, Panel } from "./ui";

const RESOLUTIONS = ["480p", "720p"];

export function ProductionPanel() {
  const { ov, busy, act, note, meta } = usePanel();
  const cfg = (ov?.project.settings ?? {}) as Record<string, unknown>;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const fields: { group: string; key: string; label: string; kind: "int" | "res" | "num" | "edit" | "bool" | "seam" | "cand" | "engine" | "vres" | "sdraft" | "review"; engine?: string; min?: number; max?: number; step?: string }[] = [
    { group: "Video motoru", key: "draft_engine", label: "Taslak motoru (yeni çekimler)", kind: "engine" },
    { group: "Video motoru", key: "final_engine", label: "Final motoru (yükseltme)", kind: "engine" },
    { group: "Video motoru", key: "h3max_resolution", label: "H3 Max çözünürlüğü", kind: "vres", engine: "h3max" },
    { group: "Video motoru", key: "seedance25_draft", label: "Seedance 2.5 taslağı (480p önizleme; 7 gün içinde 1080p'ye tamamlanır)", kind: "sdraft" },
    { group: "Video motoru", key: "seedance25_resolution", label: "Seedance 2.5 çözünürlüğü (yalnızca taslak kapalıyken)", kind: "vres", engine: "seedance25" },
    { group: "Video motoru", key: "kling4_resolution", label: "Kling 4.0 çözünürlüğü", kind: "vres", engine: "kling4" },
    { group: "Video motoru", key: "happywan_resolution", label: "Happy Wan çözünürlüğü", kind: "vres", engine: "happywan" },
    { group: "Adaylar", key: "candidate_mode", label: "Aday sayısı (çekim başına)", kind: "cand" },
    { group: "Adaylar", key: "fal_clip_attempts", label: "fal.ai klip denemesi (kalite kapısından kalırsa)", kind: "int", min: 1, max: 5 },
    { group: "Adaylar", key: "probe_n", label: "Test turu aday sayısı", kind: "int", min: 1, max: 200 },
    { group: "Adaylar", key: "probe_resolution", label: "Test turu çözünürlüğü", kind: "res" },
    { group: "Adaylar", key: "full_n", label: "Tam tur en çok aday", kind: "int", min: 1, max: 1000 },
    { group: "Adaylar", key: "wave_size", label: "Tam tur dalga büyüklüğü", kind: "int", min: 1, max: 200 },
    { group: "Adaylar", key: "full_resolution", label: "Tam tur çözünürlüğü", kind: "res" },
    { group: "Adaylar", key: "refined_k", label: "Rafine havuz", kind: "int", min: 1, max: 3 },
    { group: "Ses", key: "lipsync", label: "Dudak senkronu (ücretli; kapalıyken hiç yapılmaz)", kind: "bool" },
    { group: "Klip yorumu", key: "clip_review", label: "Yeni klipleri kontrol et", kind: "review" },
    { group: "Kalite eşikleri", key: "identity_threshold", label: "Kimlik eşiği (insan: yüz)", kind: "num", min: 0, max: 1, step: "0.01" },
    { group: "Kalite eşikleri", key: "look_threshold", label: "Benzerlik eşiği (robot, hayvan: görsel)", kind: "num", min: 0, max: 1, step: "0.01" },
    { group: "Kalite eşikleri", key: "arrival_review_threshold", label: "Varış eşiği (altı: inceleme önerilir)", kind: "num", min: 0, max: 1, step: "0.01" },
    { group: "Kareler ve geçişler", key: "qwen_edit_mode", label: "Karakterli ilk kare kalitesi (Qwen-Image-Edit)", kind: "edit" },
    { group: "Kareler ve geçişler", key: "chain_end_frame", label: "Kesme öncesi çekim kendi son karesinde biter (Kn_end)", kind: "bool" },
    { group: "Kareler ve geçişler", key: "seam_mode", label: "Devam eden çekimlerin dikişi", kind: "seam" },
    { group: "Kareler ve geçişler", key: "seam_crossfade_frames", label: "Dikişte geçiş (kare; 0 kapalı)", kind: "int", min: 0, max: 6 },
  ];
  const value = (k: string) => draft[k] ?? String(cfg[k] ?? "");
  const engineDefault = (k: string) => {
    const id = k === "final_engine" ? meta?.video?.final_engine ?? "seedance25" : meta?.video?.draft_engine ?? "h3max";
    return ENGINE_TR[id] ?? id;
  };
  const dirty = fields.filter((f) => draft[f.key] != null && draft[f.key] !== String(cfg[f.key] ?? ""));
  const save = () => act(async () => {
    const settings = Object.fromEntries(dirty.map((f) => [f.key, f.kind === "res" || f.kind === "seam" || f.kind === "cand" ? value(f.key)
      : f.kind === "bool" || f.kind === "review" ? value(f.key) === "true" : f.kind === "sdraft" ? (value(f.key) === "" ? null : value(f.key) === "true")
      : f.kind === "edit" || f.kind === "engine" || f.kind === "vres" ? (value(f.key) || null) : Number(value(f.key))]));
    await api.patch(`/projects/${ov!.project.id}`, { settings });
    setDraft({});
    note("settings", "Üretim ayarları kaydedildi; sonraki üretimlerde geçerli.", "ok");
  }, "settings");
  const changes = dirty.length;
  if (!ov) return <Panel title="Üretim ayarları"><p className="pad faint">Önce bir proje aç: bu ayarlar projeye özeldir.</p></Panel>;
  return (
    <Panel title="Üretim ayarları" meta={ov.project.title} tour="intensity">
      <div className="pad stack">
        <table className="tbl">
          <tbody>
            {fields.map((f, i) => (
              <Fragment key={f.key}>
              {f.group !== fields[i - 1]?.group && <tr><th colSpan={2} scope="colgroup">{f.group}</th></tr>}
              <tr>
                <td style={{ width: "45%" }}>{f.label}<small className="mono">{f.key}</small></td>
                <td>
                  {f.kind === "engine" ? (
                    <select value={value(f.key)} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="">Ayarlar'daki varsayılan ({engineDefault(f.key)})</option>
                      {engineChoices(meta?.video, String(cfg[f.key] ?? "") || null).map((e) => (
                        <option key={e.id} value={e.id}>{e.label}</option>
                      ))}
                    </select>
                  ) : f.kind === "vres" ? (
                    <select value={value(f.key)} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="">{f.engine === "kling4" || f.engine === "happywan" ? "Varsayılan" : "Ayarlar'daki varsayılan"} ({defaultResolution(f.engine!, meta?.video)})</option>
                      {resolutionsFor(f.engine!, meta?.video).map((r) => <option key={r} value={r}>{r}</option>)}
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
                  ) : f.kind === "review" ? (
                    <select value={value(f.key) || "true"} aria-label={f.label} disabled={busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}>
                      <option value="true">Açık: her yeni adaya bakar, yorum yazar ({about(ov.project.claude_review?.clip_usd ?? 0.05)} / klip)</option>
                      <option value="false">Kapalı: yalnızca istenince</option>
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
              </Fragment>
            ))}
          </tbody>
        </table>
        <FilmReview key={ov.project.id} projectId={ov.project.id} />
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
        <NoteBox id="settings" />
      </div>
    </Panel>
  );
}

/** Filmde oynayan, yorumu olmayan klipler: hepsini tek düğmeyle, fiyatıyla (üretim yapmaz). */
function FilmReview({ projectId }: { projectId: string }) {
  const { busy, frozen, act, note } = usePanel();
  const { data, mutate } = useSWR<{ pending: number; estimate_usd: number; reason: string | null }>(`/projects/${projectId}/claude-review`, fetcher);
  if (!data || (!data.pending && !data.reason)) return null;
  if (data.reason) return <p className="faint small">Klip yorumu: {data.reason}</p>;
  const run = () => act(async () => {
    const r = await api.post<{ queued: number }>(`/projects/${projectId}/claude-review`);
    await mutate();
    note("settings", `${r.queued} klip kontrol ediliyor; yorumlar Kurgu'da adayların altında görünür.`, "ok");
  }, "settings");
  return (
    <div className="row">
      <button type="button" className="btn" disabled={busy || frozen} onClick={run}>Yorumu olmayan {data.pending} klibi kontrol ettir ({about(data.estimate_usd)})</button>
    </div>
  );
}
