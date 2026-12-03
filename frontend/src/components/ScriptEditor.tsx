"use client";
/* Etkileşimli senaryo düzenleyicisi. Yazar düz paragraf yazar; soldaki Biçim kutusunun düğmeleri imlecin olduğu paragrafa biçim ekler
   (CUT TO:, sekans, sahne, konuşma, karakter, nesne) ve biçim metnin içinde tıklanıp değiştirilebilen bir çip olur.
   Senaryo biçimini bilen biri elle de yazabilir ya da yapıştırabilir: satırlar kendiliğinden çipe dönüşür. */
import {
  Fragment, useEffect, useLayoutEffect, useReducer, useRef, useState, type ClipboardEventHandler, type KeyboardEvent, type KeyboardEventHandler, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  CONTINUOUS, CUT, HINTS, PREFIXES, TIMES, addScene, addSequence, addSpeech, anchor, backspace, continueAfter, copyOf, cueText, enter, firstIssue, indexOf, insertBefore,
  isBlank, isContinuous, languageOf, leadOf, markTarget, namesIn, paragraph, parseScript, patch, remove, sceneNumbers, scriptText, sequenceScenes, settle, toggleCut, upper,
  type Block, type Edit, type MarkKind, type Of,
} from "@/lib/screenplay";
import { plain, revisionText, wordDiff, type Piece, type Revision } from "@/lib/revision";
import { useTranslation, type Source } from "@/lib/translation";
import { Icon } from "./icons";

export interface Names { characters: string[]; props: string[]; places: string[] }
export interface Issue { id: number; text: string }

const merge = (a: string[], b: string[]) => [...new Map([...a, ...b].map((x) => [x.toLocaleLowerCase("tr"), x])).values()];
const fromText = (text: string) => { const b = parseScript(text); return b.length ? b : [paragraph()]; };

export function ScriptEditor({ value, initial, onChange, known, issue, projectId, onSave, revision, toolbox, head }: {
  value: string;
  /** Geri yüklenen taslağın blokları (`value` onların metnidir); yarım kalan parçaları da taşır. */
  initial?: Block[] | null;
  /** Yeni senaryo metni ve varsa işlenmeden düzeltilmesi gereken ilk eksik. */
  onChange: (text: string, issue: Issue | null, blocks: Block[]) => void;
  /** Projede zaten olan adlar: yazarken önerilir. */
  known: Names;
  /** İşle düğmesine basılınca gösterilen eksik: blok vurgulanır ve odaklanır. */
  issue: Issue | null;
  /** Çeviriler bu filmin bütçesinden yapılır; null: film henüz kaydedilmedi. */
  projectId: string | null;
  /** Filmi senaryoyu işlemeden kaydeder (çeviri için). */
  onSave: () => void;
  /** İşlenmiş senaryoya göre fark (yalnızca çekimleri olan projede). */
  revision: Revision | null;
  /** Biçim kutusunun çizildiği yer: sol sütun, proje kutusunun altı. */
  toolbox: HTMLElement | null;
  /** Değişiklik özetinin yeri: Senaryo başlığı (metin, özet belirince kaymasın). */
  head: HTMLElement | null;
}) {
  const [blocks, setBlocks] = useState<Block[]>(() => initial ?? fromText(value));
  const [active, setActive] = useState<number | null>(null);
  const [marking, setMarking] = useState<{ id: number; kind: MarkKind } | null>(null);
  const now = useRef(blocks);                    // blur ve tıklama aynı karede gelebilir: hep son hâl okunur
  const emitted = useRef(value);
  const focus = useRef<{ id: number; pos: number } | null>(null);
  const past = useRef<Block[][]>([]), future = useRef<Block[][]>([]), last = useRef({ key: "", at: 0 });
  const doc = useRef<HTMLDivElement>(null);
  const [showChanges, setShowChanges] = useState(true);
  const visited = useRef(-1);
  const [, refocus] = useReducer((x: number) => x + 1, 0);       // metin değişmeden yalnızca odak taşınır

  const show = (next: Block[]) => { now.current = next; setBlocks(next); };
  // Metin dışarıdan değişti (proje yüklendi, "Değişiklikleri geri al"): bloklar yeniden kurulur.
  useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    past.current = []; future.current = []; last.current = { key: "", at: 0 };
    show(fromText(value));
  }, [value]);

  const emit = (next: Block[]) => {
    show(next);
    emitted.current = scriptText(next);
    onChange(emitted.current, firstIssue(next), next);
  };
  /** Değişikliği yazar. Aynı alana art arda yazılan harfler tek geri alma adımıdır. */
  const commit = (next: Block[], key = "") => {
    if (next === now.current) return;
    const t = Date.now();
    if (!key || key !== last.current.key || t - last.current.at > 1200) past.current = [...past.current.slice(-199), now.current];
    last.current = { key, at: t };
    future.current = [];
    emit(next);
  };
  const go = (id: number, pos = -1) => { focus.current = { id, pos }; setActive(id); };
  const apply = (e: Edit & { pos?: number }) => { go(e.focus, e.pos ?? -1); commit(e.blocks); refocus(); };
  const travel = (from: typeof past, to: typeof past) => {
    const prev = from.current.at(-1);
    if (!prev) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, now.current];
    last.current = { key: "", at: 0 };
    setMarking(null);
    // İmleç değişen bloğa gider; silinen blokla birlikte düzenleyiciden çıksaydı sonraki ⌘Z tarayıcının olurdu.
    const was = now.current, i = prev.findIndex((b, k) => b !== was[k]);
    go(prev[i < 0 ? prev.length - 1 : i].id);
    emit(prev);
  };

  useLayoutEffect(() => {
    const want = focus.current;
    if (!want) return;
    focus.current = null;
    const row = doc.current?.querySelector<HTMLElement>(`[data-block="${want.id}"]`);
    const main = row?.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("[data-main]");
    // Adı yazılmış konuşmada doğrudan repliğe geçilir.
    const el = row?.classList.contains("speech") && main?.value ? row.querySelector("textarea") : main;
    el?.focus();
    if (!el || el instanceof HTMLSelectElement) return;
    const pos = want.pos < 0 ? el.value.length : want.pos;
    el.setSelectionRange(pos, pos);
  });
  useEffect(() => {
    if (!issue) return;
    const row = doc.current?.querySelector<HTMLElement>(`[data-block="${issue.id}"]`);
    row?.scrollIntoView({ block: "center" });
    // Konuşmada hangi alan boşsa o; diğer bloklarda ana alan.
    const fields = [...(row?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-need]") ?? [])];
    (fields.find((f) => !f.value.trim()) ?? fields[0])?.focus();
  }, [issue]);

  const lang = languageOf(blocks);
  const inText = namesIn(blocks);
  const names: Names = {
    characters: merge(known.characters, inText.characters), props: merge(known.props, inText.props), places: merge(inText.places, known.places.map((x) => upper(x, lang))),
  };
  const source: Source = { projectId, names: names.characters, lang, texts: blocks.flatMap((b) => (b.type === "action" && b.text.trim() ? [b.text] : [])) };
  const numbers = sceneNumbers(blocks);
  const spot = anchor(blocks, active);
  const lead = leadOf(spot.blocks, spot.at);

  const mark = (kind: MarkKind) => {
    const e = markTarget(now.current, active);
    commit(e.blocks);
    setActive(e.focus);
    setMarking({ id: e.focus, kind });
  };
  const finishMark = (b: Of<"action">, kind: MarkKind, raw: string) => {
    setMarking(null);
    const add = raw.split(",").map((x) => x.replace(/[[\]]/g, "").trim()).filter((x) => x && !b[kind].some((y) => y.toLocaleLowerCase(lang) === x.toLocaleLowerCase(lang)));
    if (add.length) commit(patch(now.current, b.id, { [kind]: [...b[kind], ...add] }));
  };
  const drop = (id: number) => {
    const at = indexOf(now.current, id), next = remove(now.current, id);
    go(next[Math.min(at, next.length - 1)].id);
    commit(next);
  };
  const set = (id: number, fields: object, key: string) => commit(patch(now.current, id, fields), `${id}:${key}`);
  /** Ok tuşu metnin ucundaysa komşu bloğa geçer. */
  const arrows = (e: KeyboardEvent<HTMLTextAreaElement>, id: number) => {
    const el = e.currentTarget, at = indexOf(now.current, id);
    if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || el.selectionStart !== el.selectionEnd) return;
    const to = e.key === "ArrowUp" && el.selectionStart === 0 ? now.current[at - 1]
      : e.key === "ArrowDown" && el.selectionStart === el.value.length ? now.current[at + 1] : undefined;
    if (!to) return;
    e.preventDefault();
    go(to.id, e.key === "ArrowUp" ? -1 : 0);
    refocus();
  };
  const changes = revision && showChanges ? revision : null;
  const summary = revision ? revisionText(revision) : "";
  /** Sıradaki değişikliğe gider (sondan sonra başa döner). */
  const nextChange = () => {
    const rows = [...(doc.current?.querySelectorAll<HTMLElement>(".sc-b.new, .sc-b.changed, .sc-gone") ?? [])];
    if (!rows.length) return;
    visited.current = (visited.current + 1) % rows.length;
    rows[visited.current].scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const gone = (before: number | null) => changes?.removed.filter((x) => x.before === before).map(({ block }) => (
    <div key={`gone-${block.id}`} className="sc-gone">
      <b>Silindi</b><s>{plain(block) || "Boş başlık"}</s>
      <button type="button" onClick={() => { const back = copyOf(block); go(back.id); commit(insertBefore(now.current, before, back)); }}>Geri getir</button>
    </div>
  ));
  const keys = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k !== "z" && k !== "y") return;
    e.preventDefault();
    if (k === "y" || e.shiftKey) travel(future, past); else travel(past, future);
  };

  const tools: { label: string; icon: ReactNode; title: string; on?: boolean; run: () => void }[] = [
    { label: CUT, icon: <Icon.razor />, title: "Bu paragraf kesmeyle gelir: kamera açısı değişir, mekân aynı kalır. Yeniden basınca kalkar.", on: Boolean(lead.cut), run: () => apply(toggleCut(now.current, active)) },
    { label: "SEKANS", icon: <Icon.bookmark />, title: "Bu paragrafla filmin yeni bir bölümü başlar", on: Boolean(lead.sequence), run: () => apply(addSequence(now.current, active)) },
    { label: "SAHNE", icon: <Icon.clapper />, title: "Bu paragrafla yeni bir sahne başlar: nerede ve ne zaman", on: Boolean(lead.scene), run: () => apply(addScene(now.current, active)) },
    { label: "KONUŞMA", icon: <Icon.chat />, title: "Bir karakterin repliği: adı, duygusu ve sözü", run: () => apply(addSpeech(now.current, active)) },
    { label: "KARAKTER", icon: <Icon.person />, title: "Bu paragrafta görünen, konuşmayan karakter. İmleç sahne başlığındaysa sahnenin tamamında görünür.", run: () => mark("characters") },
    { label: "NESNE", icon: <Icon.assets />, title: "Bu paragrafta görünmesi gereken nesne. İmleç sahne başlığındaysa sahnenin tamamında görünür.", run: () => mark("props") },
  ];

  /** Değişen paragrafta ya da replikte yeni kelimeler (metnin arkasında boyanır). */
  const added = (b: Of<"action"> | Of<"speech">): Piece[] | undefined => {
    const m = changes?.marks.get(b.id);
    return m?.kind === "changed" && m.old.type === b.type ? wordDiff(m.old.text, b.text).after : undefined;
  };

  const row = (b: Block, i: number): ReactNode => {
    switch (b.type) {
      case "sequence": return (
        <>
          <span className="sc-chip">SEKANS</span>
          <Combo main className="sc-title" label="Sekans adı" placeholder="Bölümün adı" value={b.title}
            onChange={(x) => set(b.id, { title: x }, "title")} onEnter={() => apply(continueAfter(now.current, b.id))} />
          <span className="sc-note sc-range">{sequenceScenes(blocks, numbers, i)}</span>
          <Remove label="Sekansı kaldır" onClick={() => drop(b.id)} />
        </>
      );
      case "transition": return (
        <>
          <select className="sc-chip" aria-label="Geçiş" data-main value={b.text} onChange={(e) => set(b.id, { text: e.target.value }, "text")}>
            {b.text !== CUT && b.text !== CONTINUOUS && <option>{b.text}</option>}
            <option>{CUT}</option><option>{CONTINUOUS}</option>
          </select>
          <span className="sc-note">{isContinuous(b.text) ? "önceki çekim kesilmeden sürer" : "kesmeyle yeni açı"}</span>
          <Remove label="Geçişi kaldır" onClick={() => drop(b.id)} />
        </>
      );
      case "scene": return (
        <>
          <b className="sc-no">Sahne {numbers[i]}</b>
          <select className="sc-chip" aria-label="İç ya da dış mekân" value={b.prefix} onChange={(e) => set(b.id, { prefix: e.target.value }, "prefix")}>
            {PREFIXES[PREFIXES.en.includes(b.prefix) ? "en" : "tr"].map((p) => <option key={p} value={p}>{p.replace(/\.$/, "")}</option>)}
          </select>
          <Combo main className="sc-place" label="Sahnenin yeri" placeholder="Nerede geçiyor?" value={b.place} options={names.places}
            onChange={(x) => set(b.id, { place: x }, "place")} onDone={(x) => { if (x !== upper(x, lang)) set(b.id, { place: upper(x, lang) }, "place"); }}
            onEnter={(el) => el.closest("[data-block]")?.querySelectorAll("input")[1]?.focus()} />
          <Combo className="sc-chip-in" label="Günün zamanı" placeholder="Ne zaman?" value={b.time} options={TIMES[lang]}
            onChange={(x) => set(b.id, { time: x }, "time")} onDone={(x) => { if (x !== upper(x, lang)) set(b.id, { time: upper(x, lang) }, "time"); }}
            onEnter={() => apply(continueAfter(now.current, b.id))} />
          <Remove label="Sahne başlığını kaldır" onClick={() => drop(b.id)} />
        </>
      );
      case "speech": return (
        <>
          <div className="sc-row">
            <Combo main need className="sc-chip-in sc-name" label="Konuşan karakter" placeholder="Kim konuşuyor?" maxLength={60} value={b.name}
              options={names.characters.map((x) => upper(x, lang))}
              onChange={(x) => set(b.id, { name: x }, "name")} onDone={(x) => { if (x !== cueText(x, lang)) set(b.id, { name: cueText(x, lang) }, "name"); }}
              onEnter={(el) => el.closest("[data-block]")?.querySelector("textarea")?.focus()} />
            <Combo className="sc-chip-in sc-hint" label="Duygu" placeholder="duygu" value={b.hint} options={HINTS[lang]}
              onChange={(x) => set(b.id, { hint: x }, "hint")} onEnter={(el) => el.closest("[data-block]")?.querySelector("textarea")?.focus()} />
            <Remove label="Konuşmayı kaldır" onClick={() => drop(b.id)} />
          </div>
          <Grow label="Replik" placeholder="Ne söylüyor?" need value={b.text} pieces={added(b)} onChange={(x) => set(b.id, { text: x }, "text")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); apply(continueAfter(now.current, b.id)); }
              else if (e.key === "Backspace" && !b.text) { e.preventDefault(); if (b.name || b.hint) e.currentTarget.closest("[data-block]")?.querySelector("input")?.focus(); else drop(b.id); }
              else arrows(e, b.id);
            }} />
        </>
      );
      case "action": {
        const pending = marking?.id === b.id ? marking.kind : null;
        const chips = b.characters.length + b.props.length > 0 || pending;
        return (
          <>
            {chips && (
              <div className="sc-row">
                {(["characters", "props"] as const).flatMap((kind) => b[kind].map((name) => (
                  <span key={kind + name} className={`sc-mark ${kind}`}>
                    <i>{kind === "characters" ? "Karakter" : "Nesne"}</i>{name}
                    <button type="button" aria-label={`${name} işaretini kaldır`} onClick={() => commit(patch(now.current, b.id, { [kind]: b[kind].filter((x) => x !== name) }))}><Icon.close /></button>
                  </span>
                )))}
                {pending && <MarkInput kind={pending} options={names[pending].filter((x) => !b[pending].includes(x))}
                  onDone={(x, stay) => { finishMark(b, pending, x); if (stay) { go(b.id); refocus(); } }} />}
                {!b.text.trim() && !pending && <span className="sc-note">Paragraf yazılmazsa bu sahnenin tamamında görünür</span>}
              </div>
            )}
            {b.text.trim() && <TranslationMark text={b.text} source={source} onSave={onSave} />}
            <Grow main label="Paragraf" value={b.text} pieces={added(b)} onChange={(x) => set(b.id, { text: x }, "text")}
              placeholder={blocks.length === 1 || (i === blocks.length - 1 && !blocks.some((x) => x.type === "action" && x.text)) ? "Sahnede ne oluyor? Yazmaya başla; her paragraf ayrı bir çekim olur." : active === b.id ? "Yaz ya da bir biçim seç" : ""}
              onBlur={() => { const next = settle(now.current, b.id); if (next !== now.current) commit(next, `${b.id}:text`); }}
              onPaste={(e) => {
                const text = e.clipboardData.getData("text/plain");
                if (!/\n/.test(text.trim())) return;
                e.preventDefault();
                const el = e.currentTarget, rest = now.current.length - indexOf(now.current, b.id);
                const next = settle(patch(now.current, b.id, { text: b.text.slice(0, el.selectionStart) + text.replace(/\r\n?/g, "\n") + b.text.slice(el.selectionEnd) }), b.id);
                go(next[next.length - rest].id);
                commit(next);
              }}
              onKeyDown={(e) => {
                const el = e.currentTarget;
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (el.selectionStart !== el.selectionEnd) commit(patch(now.current, b.id, { text: b.text.slice(0, el.selectionStart) + b.text.slice(el.selectionEnd) }));
                  const r = enter(now.current, b.id, el.selectionStart);
                  apply({ ...r, pos: r.blocks[indexOf(r.blocks, r.focus)].type === "action" ? 0 : -1 });
                } else if (e.key === "Backspace" && el.selectionStart === 0 && el.selectionEnd === 0) {
                  const r = backspace(now.current, b.id);
                  if (r) { e.preventDefault(); apply(r); }
                } else arrows(e, b.id);
              }} />
          </>
        );
      }
    }
  };

  return (
    <div className="sc" onKeyDown={keys}>
      {/* Düğmeler odağı almaz: imleç yazılan paragrafta kalır. */}
      {toolbox && createPortal(
        <section className="pnl" data-tour="script-format" onMouseDown={(e) => e.preventDefault()}>
          <header className="pnl-h">
            <h2>Biçim</h2><span className="grow" />
            <button type="button" className="btn ghost icon-btn" title="Geri al (⌘Z)" aria-label="Geri al" disabled={!past.current.length} onClick={() => travel(past, future)}><Icon.undo /></button>
            <button type="button" className="btn ghost icon-btn" title="Yinele (⇧⌘Z)" aria-label="Yinele" disabled={!future.current.length} onClick={() => travel(future, past)}><Icon.redo /></button>
          </header>
          <div className="sc-tools" role="toolbar" aria-label="Senaryo biçimleri">
            {tools.map((t) => <button key={t.label} type="button" title={t.title} aria-pressed={t.on} onClick={t.run}>{t.icon}{t.label}</button>)}
          </div>
        </section>, toolbox)}
      {summary && head && createPortal(
        <>
          <button type="button" className="sc-sum" title="Sıradaki değişikliğe git" disabled={!showChanges} onClick={nextChange}>{summary}</button>
          <button type="button" className="btn ghost" onClick={() => setShowChanges(!showChanges)}
            title="İşlenmiş senaryodan bu yana yapılan değişiklikler">{showChanges ? "Değişiklikleri gizle" : "Değişiklikleri göster"}</button>
        </>, head)}
      <div className="sc-doc" ref={doc}>
        {blocks.map((b, i) => {
          const m = changes?.marks.get(b.id);
          return (
            <Fragment key={b.id}>
              {gone(b.id)}
              <div data-block={b.id} className={["sc-b", b.type, numbers[i] && "in-scene", m?.kind, issue?.id === b.id && "issue"].filter(Boolean).join(" ")} onFocus={() => setActive(b.id)}>
                {row(b, i)}
                {m?.kind === "new" && b.type !== "scene" && b.type !== "transition" && <span className="sc-flag">Yeni</span>}
                {m?.kind === "changed" && <Was old={m.old} now={b} onRevert={() => { go(b.id); commit(now.current.map((x) => (x.id === b.id ? { ...m.old, id: b.id } : x))); }} />}
              </div>
            </Fragment>
          );
        })}
        {gone(null)}
        <div className="sc-rest" aria-hidden="true" onMouseDown={(e) => {
          e.preventDefault();
          const tail = now.current[now.current.length - 1];
          if (isBlank(tail)) { go(tail.id); refocus(); } else apply({ ...continueAfter(now.current, tail.id) });
        }} />
      </div>
    </div>
  );
}

/** Paragrafın yanındaki çeviri simgesi: üstüne gelince video modeline gidecek İngilizce metin. */
function TranslationMark({ text, source, onSave }: { text: string; source: Source; onSave: () => void }) {
  const [open, setOpen] = useState(false);
  const view = useTranslation(open, text, source);
  return (
    <span className="sc-tr" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <button type="button" aria-label="İngilizce çevirisini göster" aria-expanded={open}><Icon.translate /></button>
      {open && (
        <span className="sc-tr-pop" role="status">
          {view.kind === "loading" && <i>Claude çeviriyor…</i>}
          {view.kind === "text" && <><i>Video modeline giden İngilizce</i>{view.english}</>}
          {view.kind === "english" && <i>Bu paragraf zaten İngilizce; video modeline olduğu gibi gider.</i>}
          {view.kind === "unavailable" && <i>Claude bu paragrafı üretimden önce İngilizceye çevirir. Şimdi gösterilemiyor: {view.reason}.</i>}
          {view.kind === "unsaved" && <><i>Çeviri, filmin bütçesinden yapılır. Önce film kaydedilmeli; üretim başlamaz.</i>
            <button type="button" className="btn" onClick={onSave}>Filmi kaydet</button></>}
          {view.kind === "error" && <i className="warn">{view.reason}</i>}
        </span>
      )}
    </span>
  );
}

const tags = (b: Block) => (b.type === "action" ? [...b.characters, ...b.props].join(", ") : "");

/** Değişen bloğun işlenmiş hâli: çıkan kelimeler üstü çizili; tek tıkla eskisine dönülür. */
function Was({ old, now, onRevert }: { old: Block; now: Block; onRevert: () => void }) {
  const was = plain(old), is = plain(now);
  return (
    <div className="sc-was">
      <b>Eskisi</b>
      <span>{was === is ? `İşaretler: ${tags(old) || "yok"}` : wordDiff(was, is).before.map((p, i) => (p.changed ? <s key={i}>{p.text}</s> : p.text))}</span>
      <button type="button" onClick={onRevert}>Eskisine dön</button>
    </div>
  );
}

function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="sc-x" title={label} aria-label={label} onClick={onClick}><Icon.close /></button>;
}

/** İçeriği kadar büyüyen metin alanı: görünmez kopyası (data-value) yüksekliği verir. */
function Grow({ value, onChange, label, main, need, pieces, ...rest }: {
  /** Verilirse değişen parçalar metnin arkasında boyanır. */
  pieces?: Piece[];
  value: string; onChange: (x: string) => void; label: string; placeholder: string; main?: boolean; need?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>; onPaste?: ClipboardEventHandler<HTMLTextAreaElement>; onBlur?: () => void;
}) {
  return (
    <div className="sc-grow" data-value={value || rest.placeholder}>
      {pieces && <div className="sc-hl" aria-hidden="true">{pieces.map((p, i) => (p.changed ? <mark key={i}>{p.text}</mark> : p.text))}</div>}
      <textarea rows={1} aria-label={label} value={value} data-main={main || undefined} data-need={need || undefined} spellCheck={false}
        onChange={(e) => onChange(e.target.value)} {...rest} />
    </div>
  );
}

/** Metin girdisi + öneri listesi (yerler, adlar, duygular). İçeriği kadar genişler; listede olmayan değer de yazılır. */
function Combo({ value, onChange, onDone, onEnter, onEscape, options = [], label, placeholder, className, main, need, maxLength = 120, autoFocus }: {
  value: string; onChange: (x: string) => void; onDone?: (x: string) => void; onEnter?: (el: HTMLInputElement) => void; onEscape?: () => void;
  options?: string[]; label: string; placeholder: string; className: string; main?: boolean; need?: boolean; maxLength?: number; autoFocus?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const [at, setAt] = useState(-1);
  const el = useRef<HTMLInputElement>(null);
  const latest = useRef(value);                    // listeden seçim odağı hemen taşır: blur eski değeri yazmasın
  useLayoutEffect(() => { latest.current = value; });
  const low = (s: string) => s.toLocaleLowerCase("tr");
  const list = (typed && value.trim() ? options.filter((o) => low(o).includes(low(value.trim())) && o !== value) : options).slice(0, 8);
  const pick = (o: string) => { latest.current = o; onChange(o); setOpen(false); setTyped(false); if (el.current) onEnter?.(el.current); };
  return (
    <span className={`sc-in ${className}`} data-value={value || placeholder}>
      <input ref={el} type="text" size={1} autoComplete="off" spellCheck={false} autoFocus={autoFocus} aria-label={label} placeholder={placeholder} maxLength={maxLength}
        role="combobox" aria-expanded={open && list.length > 0} aria-autocomplete="list" data-main={main || undefined} data-need={need || undefined} value={value}
        onFocus={() => { setOpen(true); setTyped(false); setAt(-1); }}
        onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); onDone?.(latest.current); }}
        onChange={(e) => { setOpen(true); setTyped(true); setAt(-1); onChange(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();                              // form gönderilmesin
            if (e.nativeEvent.isComposing) return;
            if (open && at >= 0 && list[at]) pick(list[at]); else onEnter?.(e.currentTarget);
          } else if (e.key === "Escape") { if (onEscape) onEscape(); else setOpen(false); }
          else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && list.length) {
            e.preventDefault();
            setOpen(true);
            setAt((x) => (e.key === "ArrowDown" ? (x + 1) % list.length : (x <= 0 ? list.length : x) - 1));
          }
        }} />
      {open && list.length > 0 && (
        <span className="sc-list" role="listbox" aria-label={label} onMouseDown={(e) => e.preventDefault()}>
          {list.map((o, i) => <button key={o} type="button" role="option" tabIndex={-1} aria-selected={i === at} onClick={() => pick(o)}>{o}</button>)}
        </span>
      )}
    </span>
  );
}

/** Karakter ya da nesne adı: Enter ya da listeden seçim ekler ve paragrafa döner; Esc vazgeçer. */
function MarkInput({ kind, options, onDone }: { kind: MarkKind; options: string[]; onDone: (name: string, stay: boolean) => void }) {
  const [name, setName] = useState("");
  const typed = useRef(""), closed = useRef(false);
  const done = (x: string, stay: boolean) => { if (!closed.current) { closed.current = true; onDone(x, stay); } };
  return <Combo autoFocus className={`sc-chip-in sc-mark-in ${kind}`} label={kind === "characters" ? "Karakterin adı" : "Nesnenin adı"}
    placeholder={kind === "characters" ? "Karakterin adı" : "Nesnenin adı"} value={name} options={options}
    onChange={(x) => { typed.current = x; setName(x); }} onEnter={() => done(typed.current, true)} onEscape={() => done("", true)} onDone={(x) => done(x, false)} />;
}
