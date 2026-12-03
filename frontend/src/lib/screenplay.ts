/* Senaryo düzenleyicisinin modeli: senaryo metni ⇄ bloklar. Satır sınıflandırması arka uçtaki ayrıştırıcının
   (backend/app/hermes/rules.py) aynısıdır; arka uca giden hep düz senaryo metnidir. Dokunulmayan blok kaynak satırlarını
   (`raw`) harfi harfine geri yazar: düzenlenmemiş çekimin özeti değişmez, yeniden üretilmez. */

export type Block = { id: number; raw?: string } & (
  | { type: "sequence"; title: string }
  | { type: "scene"; prefix: string; place: string; time: string }
  | { type: "transition"; text: string }
  /** Paragraf = çekim. Metni boş, işareti olan paragraf sahnenin bütün çekimlerine uygulanır. */
  | { type: "action"; text: string; characters: string[]; props: string[] }
  | { type: "speech"; name: string; hint: string; text: string }
);
export type BlockType = Block["type"];
export type Of<T extends BlockType> = Extract<Block, { type: T }>;
export type Lang = "tr" | "en";
export type MarkKind = "characters" | "props";

let seq = 0;
const uid = () => ++seq;
export const paragraph = (text = ""): Of<"action"> => ({ id: uid(), type: "action", text, characters: [], props: [] });
export const speech = (name = ""): Of<"speech"> => ({ id: uid(), type: "speech", name, hint: "", text: "" });

/** Saklanan taslağın blokları: yeni kimliklerle; biçimi bozuksa null. */
export function restoreBlocks(x: unknown): Block[] | null {
  const text = (b: Record<string, unknown>, ...keys: string[]) => keys.every((k) => typeof b[k] === "string");
  const names = (v: unknown) => Array.isArray(v) && v.every((n) => typeof n === "string");
  const valid = (b: Record<string, unknown> | null) => Boolean(b) && typeof b === "object" && (b!.raw === undefined || typeof b!.raw === "string") && (
    b!.type === "sequence" ? text(b!, "title") : b!.type === "scene" ? text(b!, "prefix", "place", "time") : b!.type === "transition" ? text(b!, "text")
      : b!.type === "speech" ? text(b!, "name", "hint", "text") : b!.type === "action" && text(b!, "text") && names(b!.characters) && names(b!.props));
  return Array.isArray(x) && x.length > 0 && x.every(valid) ? x.map((b) => ({ ...b, id: uid() }) as Block) : null;
}

/** Aynı içerikle yeni kimlikli blok (silinen paragrafı geri getirmek için). */
export const copyOf = (b: Block): Block => ({ ...b, id: uid() });

export const PREFIXES: Record<Lang, string[]> = { tr: ["İÇ.", "DIŞ.", "İÇ/DIŞ."], en: ["INT.", "EXT.", "INT/EXT."] };
export const TIMES: Record<Lang, string[]> = {
  tr: ["GÜNDÜZ", "GECE", "SABAH", "ŞAFAK", "GÜN BATIMI", "AKŞAM"],
  en: ["DAY", "NIGHT", "MORNING", "DAWN", "SUNSET", "EVENING"],
};
/** Ayrıştırıcının duygu köklerine uyan ipuçları (neşe, öfke, korku, hüzün, şaşkınlık, tiksinti, gerilim). */
export const HINTS: Record<Lang, string[]> = {
  tr: ["neşeyle", "öfkeyle", "korkuyla", "üzgün", "şaşkın", "tiksinerek", "tedirgin", "fısıldayarak"],
  en: ["happily", "angrily", "afraid", "sadly", "surprised", "disgusted", "nervous", "whispering"],
};
export const CUT = "CUT TO:";
export const CONTINUOUS = "CONTINUOUS:";

// ---------- satır sınıflandırma (rules.py ile aynı) ----------

const TRANSITIONS = ["kesme", "geçiş", "kararma", "açılış", "cut to", "fade", "dissolve", "continuous", "devam", "kesintisiz"];
const CONTINUES = ["continuous", "devam", "kesintisiz"];
const SEQUENCE = /^#\s*(?:SEKANS|SEQUENCE)\s*:\s*(.*?)\s*$/i;
const PROP = /\[\s*(?:NESNE|PROP)\s*:\s*([^\]]*)\]/gi;
const CHARACTER = /\[\s*(?:KARAKTER|CHARACTER)\s*:\s*([^\]]*)\]/gi;
const PAREN = /\([^)]*\)/g;
const TIME_SEP = /\s+[-–—]\s+/;
const TR_LETTERS = /[çğıöşüÇĞİÖŞÜ]/;

const trLower = (s: string) => s.replace(/I/g, "ı").replace(/İ/g, "i").toLowerCase();
const starts = (s: string, words: string[]) => words.some((w) => trLower(s).startsWith(w) || s.toLowerCase().startsWith(w));
const hasLower = (s: string) => /\p{Ll}/u.test(s);

function slugPrefix(line: string): string | null {
  const s = line.trim();
  const match = (list: string[], low: (x: string) => string) =>
    [...list].sort((a, b) => b.length - a.length).find((p) => low(s).startsWith(low(p))) ?? null;
  return match(PREFIXES.tr, trLower) ?? match(PREFIXES.en, (x) => x.toLowerCase());
}
const sequenceTitle = (line: string) => SEQUENCE.exec(line.trim())?.[1].split(/\s+/).filter(Boolean).join(" ") ?? null;
const breaks = (line: string) => slugPrefix(line) !== null || sequenceTitle(line) !== null;
export const isTransition = (line: string) => {
  const s = line.trim();
  return Boolean(s) && !hasLower(s) && (s.endsWith(":") || starts(s, TRANSITIONS));
};
export const isContinuous = (text: string) => starts(text.replace(/^[ :.]+/, ""), CONTINUES);
export function isCue(line: string): boolean {
  const name = line.replace(PAREN, "").trim();
  return Boolean(name) && slugPrefix(name) === null && !isTransition(name) && /\p{L}/u.test(name) && !hasLower(name)
    && !/[!?:,;…]$|[!?]/.test(name) && name.split(/\s+/).length <= 4 && name.length <= 40;
}

// ---------- metin -> bloklar ----------

function marked(pattern: RegExp, text: string): string[] {
  const names: string[] = [];
  for (const m of text.matchAll(pattern)) {
    for (const part of m[1].split(",")) {
      const name = part.split(/\s+/).filter(Boolean).join(" ");
      if (name && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

function actionOf(raw: string): Of<"action"> {
  const characters = marked(CHARACTER, raw), props = marked(PROP, raw);
  const stripped = raw.replace(PROP, " ").replace(CHARACTER, " ");
  const text = stripped === raw ? raw
    : stripped.replace(/[ \t]{2,}/g, " ").replace(/\s+([.,;:!?…])/g, "$1").split("\n").map((x) => x.trim()).filter(Boolean).join("\n");
  return { id: uid(), raw, type: "action", text, characters, props };
}

function sceneOf(raw: string, prefix: string): Of<"scene"> {
  const tail = raw.slice(prefix.length), rest = tail.replace(/^[ \-–—.]+|[ \-–—.]+$/g, "");
  const [place, ...time] = /^[ .]*[-–—]/.test(tail) ? ["", rest] : rest.split(TIME_SEP);      // "DIŞ. - GECE": yer yok, yalnızca zaman
  return { id: uid(), raw, type: "scene", prefix, place, time: time.join(" - ") };
}

export function parseScript(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n").map((x) => x.trim());
  const startsDialogue = (i: number) => isCue(lines[i]) && Boolean(lines[i + 1]) && slugPrefix(lines[i + 1]) === null;
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i], from = i, title = sequenceTitle(line), prefix = slugPrefix(line);
    i += 1;
    if (title !== null) out.push({ id: uid(), raw: line, type: "sequence", title });
    else if (!line) continue;
    else if (isTransition(line)) out.push({ id: uid(), raw: line, type: "transition", text: line });
    else if (prefix !== null) out.push(sceneOf(line, prefix));
    else if (startsDialogue(from)) {
      const hints: string[] = [], said: string[] = [];
      for (; i < lines.length && lines[i] && !breaks(lines[i]); i += 1) {
        if (/^\(.*\)$/.test(lines[i])) hints.push(lines[i].slice(1, -1).trim());
        else said.push(lines[i]);
      }
      if (said.length) out.push({ id: uid(), raw: lines.slice(from, i).join("\n"), type: "speech", name: line, hint: hints.filter(Boolean).join(", "), text: said.join("\n") });
    } else {
      while (i < lines.length && lines[i] && !breaks(lines[i]) && !startsDialogue(i)) i += 1;
      out.push(actionOf(lines.slice(from, i).join("\n")));
    }
  }
  return out;
}

// ---------- bloklar -> metin ----------

/** Senaryonun dili: ayrıştırıcı gibi, Türkçe harf ya da Türkçe sahne başlığı varsa Türkçe. Boş senaryo Türkçedir. */
export function languageOf(blocks: Block[]): Lang {
  const text = blocks.map((b) => (b.type === "scene" ? b.place + b.time : b.type === "action" ? [b.text, ...b.characters, ...b.props].join(" ")
    : b.type === "speech" ? b.name + b.hint + b.text : b.type === "sequence" ? b.title : "")).join(" ");
  if (TR_LETTERS.test(text)) return "tr";
  const prefixes = blocks.flatMap((b) => (b.type === "scene" ? [b.prefix] : []));
  return prefixes.length && prefixes.every((p) => PREFIXES.en.includes(p)) ? "en" : "tr";
}

const squash = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");
export const upper = (s: string, lang: Lang) => squash(s).toLocaleUpperCase(lang);
/** Konuşan karakter satırı: büyük harf, sonunda noktalama yok; "(D.S.)" gibi uzantılar olduğu gibi kalır. */
export const cueText = (name: string, lang: Lang) =>
  squash(name).split(/(\([^)]*\))/).map((p) => (p.startsWith("(") ? p : p.toLocaleUpperCase(lang))).join("").replace(/[!?:,;…\s]+$/, "");

function blockText(b: Block, lang: Lang): string {
  if (b.raw !== undefined) return b.raw;
  const en = lang === "en";
  switch (b.type) {
    case "sequence": return `# ${en ? "SEQUENCE" : "SEKANS"}: ${squash(b.title)}`.trim();
    case "transition": return b.text;
    case "scene": {
      const place = squash(b.place), time = squash(b.time);
      return `${b.prefix}${place && ` ${place}`}${time && ` - ${time}`}`;       // yer boş kalabilir: başlık yine yeni sahne açar
    }
    case "speech": {
      const said = b.text.split("\n").map((x) => x.trim()).filter(Boolean).join("\n");
      const name = cueText(b.name, lang), hint = squash(b.hint.replace(/[()]/g, " "));
      return name && said ? `${name}\n${hint ? `(${hint})\n` : ""}${said}` : "";
    }
    case "action": {
      const mark = (word: string, names: string[]) => (names.length ? `[${word}: ${names.join(", ")}]` : "");
      return [b.text.trim(), mark(en ? "CHARACTER" : "KARAKTER", b.characters), mark(en ? "PROP" : "NESNE", b.props)].filter(Boolean).join(" ");
    }
  }
}

export function scriptText(blocks: Block[]): string {
  const lang = languageOf(blocks);
  const parts = blocks.map((b) => blockText(b, lang)).filter(Boolean);
  return parts.length ? `${parts.join("\n\n")}\n` : "";
}

/** Senaryo işlenmeden düzeltilmesi gereken ilk eksik: yarım bırakılmış konuşma. */
export function firstIssue(blocks: Block[]): { id: number; text: string } | null {
  const lang = languageOf(blocks);
  for (const b of blocks) {
    if (b.raw !== undefined) continue;
    if (b.type === "speech") {
      const name = cueText(b.name, lang);
      if (name && !b.text.trim()) return { id: b.id, text: `${name} için replik yazılmadı. Repliği yaz ya da konuşmayı kaldır.` };
      if (!name && b.text.trim()) return { id: b.id, text: "Bir repliği kimin söylediği yazılmadı. Karakterin adını yaz." };
      if (name && !isCue(name)) return { id: b.id, text: `"${name}" konuşan karakter adı olamaz: en çok 4 kelime ve 40 harf, noktalama işareti olmadan.` };
    }
  }
  return null;
}

// ---------- düzenleme işlemleri (değiştirmez, yeni dizi döner) ----------

/** Filmde çekime dönüşen blok: metni olan paragraf ya da replik. */
export const isShot = (b: Block) => (b.type === "action" || b.type === "speech") && Boolean(b.text.trim());
/** Her bloğun sahne numarası (arka uçtaki sırayla): başlıktan önce çekim varsa onlar 1. sahnedir. Sekans satırı ve sahnesiz
    senaryo null. */
export function sceneNumbers(blocks: Block[]): (number | null)[] {
  const first = blocks.findIndex((b) => b.type === "scene");
  let n = first > 0 && blocks.slice(0, first).some(isShot) ? 1 : 0;
  return blocks.map((b) => {
    if (b.type === "scene") n += 1;
    return first < 0 || n === 0 || b.type === "sequence" ? null : n;
  });
}
/** Sekansın kapsadığı sahneler: "Sahne 7–18"; altında sahne başlığı yoksa boş. */
export function sequenceScenes(blocks: Block[], numbers: (number | null)[], at: number): string {
  const end = blocks.findIndex((b, i) => i > at && b.type === "sequence");
  const own = numbers.slice(at, end < 0 ? undefined : end).filter((_, i) => blocks[at + i].type === "scene");
  return own.length ? `Sahne ${own[0]}${own.length > 1 ? `–${own[own.length - 1]}` : ""}` : "";
}
export const isBlank = (b?: Block) => b?.type === "action" && !b.text.trim() && !b.characters.length && !b.props.length;
const splice = (blocks: Block[], at: number, remove: number, ...add: Block[]) => [...blocks.slice(0, at), ...add, ...blocks.slice(at + remove)];
export const indexOf = (blocks: Block[], id: number) => blocks.findIndex((b) => b.id === id);

/** Alan değişikliği: blok artık kaynak satırlarından değil alanlarından yazılır. */
export const patch = (blocks: Block[], id: number, fields: object): Block[] =>
  blocks.map((b) => (b.id === id ? ({ ...b, ...fields, raw: undefined } as Block) : b));

/** Bloğu verilen bloğun önüne koyar (before null: sona). */
export function insertBefore(blocks: Block[], before: number | null, block: Block): Block[] {
  const at = before == null ? -1 : indexOf(blocks, before);
  return at < 0 ? [...blocks, block] : splice(blocks, at, 0, block);
}

export function remove(blocks: Block[], id: number): Block[] {
  const next = blocks.filter((b) => b.id !== id);
  return next.length ? next : [paragraph()];
}

/** Biçimin uygulanacağı paragraf ya da replik: imleç başlıktaysa ondan sonraki; yoksa boş bir paragraf eklenir. */
export function anchor(blocks: Block[], id: number | null): { blocks: Block[]; at: number } {
  let at = id == null ? -1 : indexOf(blocks, id);
  if (at < 0) at = blocks.length - 1;
  while (at < blocks.length && blocks[at].type !== "action" && blocks[at].type !== "speech") at += 1;
  return at < blocks.length ? { blocks, at } : { blocks: [...blocks, paragraph()], at: blocks.length };
}

/** `at`teki paragrafın üstündeki biçimler (önceki çekimden sonrakiler). */
export function leadOf(blocks: Block[], at: number): { cut?: Of<"transition">; scene?: Of<"scene">; sequence?: Of<"sequence"> } {
  const lead: ReturnType<typeof leadOf> = {};
  for (let i = at - 1; i >= 0 && blocks[i].type !== "action" && blocks[i].type !== "speech"; i -= 1) {
    const b = blocks[i];
    if (b.type === "transition") lead.cut ??= b;
    if (b.type === "scene") lead.scene ??= b;
    if (b.type === "sequence") lead.sequence ??= b;
  }
  return lead;
}

const beforeCut = (blocks: Block[], at: number) => (at > 0 && blocks[at - 1].type === "transition" ? at - 1 : at);

export interface Edit { blocks: Block[]; focus: number }

/** Paragrafın üstündeki geçişi ekler; varsa kaldırır. */
export function toggleCut(source: Block[], id: number | null): Edit {
  const { blocks, at } = anchor(source, id);
  const cut = leadOf(blocks, at).cut, focus = blocks[at].id;
  return { focus, blocks: cut ? remove(blocks, cut.id) : splice(blocks, at, 0, { id: uid(), type: "transition", text: CUT }) };
}

export function addScene(source: Block[], id: number | null): Edit {
  const { blocks, at } = anchor(source, id);
  const there = leadOf(blocks, at).scene;
  if (there) return { blocks, focus: there.id };
  const scene: Block = { id: uid(), type: "scene", prefix: PREFIXES[languageOf(blocks)][0], place: "", time: "" };
  return { blocks: splice(blocks, beforeCut(blocks, at), 0, scene), focus: scene.id };
}

/** Sekans, kendisinden sonraki sahne başlıklarını kapsar: sahnenin ortasındaki paragrafa eklenince aynı yerde yeni bir
    sahne başlığı da açılır (yoksa ayrıştırıcı sekansı bir sonraki başlığa kadar uygulamazdı). */
export function addSequence(source: Block[], id: number | null): Edit {
  const { blocks, at } = anchor(source, id);
  const lead = leadOf(blocks, at);
  if (lead.sequence) return { blocks, focus: lead.sequence.id };
  const title: Block = { id: uid(), type: "sequence", title: "" };
  if (lead.scene) return { blocks: splice(blocks, indexOf(blocks, lead.scene.id), 0, title), focus: title.id };
  const to = beforeCut(blocks, at);
  if (!blocks.slice(0, to).some((b) => !isBlank(b))) return { blocks: splice(blocks, to, 0, title), focus: title.id };
  const last = blocks.slice(0, to).reverse().find((b) => b.type === "scene") as Of<"scene"> | undefined;
  const scene: Block = { id: uid(), type: "scene", prefix: last?.prefix ?? PREFIXES[languageOf(blocks)][0], place: last?.place ?? "", time: last?.time ?? "" };
  return { blocks: splice(blocks, to, 0, title, scene), focus: title.id };
}

/** Konuşma: boş paragrafın yerine, doluysa altına. */
export function addSpeech(source: Block[], id: number | null): Edit {
  const { blocks, at } = anchor(source, id);
  const line = speech();
  return { blocks: isBlank(blocks[at]) ? splice(blocks, at, 1, line) : splice(blocks, at + 1, 0, line), focus: line.id };
}

/** Karakter ve nesne işaretinin ekleneceği paragraf; imleç sahne başlığındaysa sahnenin tamamı için ayrı bir satır. */
export function markTarget(source: Block[], id: number | null): Edit {
  const i = id == null ? -1 : indexOf(source, id);
  if (i >= 0 && source[i].type === "scene") {
    const next = source[i + 1];
    if (next?.type === "action" && !next.text.trim() && !isBlank(next)) return { blocks: source, focus: next.id };
    const row = paragraph();
    return { blocks: splice(source, i + 1, 0, row), focus: row.id };
  }
  const { blocks, at } = anchor(source, id);
  if (blocks[at].type === "action") return { blocks, focus: blocks[at].id };
  const row = paragraph();                                   // replikten sonra: yeni paragraf
  return { blocks: splice(blocks, at + 1, 0, row), focus: row.id };
}

/** Bloktan sonra yazmaya devam: sıradaki paragraf boşsa o, değilse yeni bir paragraf. */
export function continueAfter(blocks: Block[], id: number): Edit {
  const at = indexOf(blocks, id), next = blocks[at + 1];
  if (next && (isBlank(next) || blocks[at].type !== "speech")) return { blocks, focus: next.id };
  const row = paragraph();
  return { blocks: splice(blocks, at + 1, 0, row), focus: row.id };
}

/** Enter: paragraf imleçten ikiye bölünür (yeni paragraf = yeni çekim). Satır bir biçimse ("İÇ. EV - GECE", "CUT TO:",
    "KEREM") o biçime dönüşür. */
export function enter(blocks: Block[], id: number, pos: number): Edit {
  const at = indexOf(blocks, id), b = blocks[at];
  if (b?.type !== "action") return continueAfter(blocks, id);
  const text = b.text.trim();
  if (pos >= b.text.trimEnd().length && text && !b.characters.length && !b.props.length) {
    if (isCue(text)) {
      const line = speech(text);
      return { blocks: splice(blocks, at, 1, line), focus: line.id };
    }
    const parsed = parseScript(text);
    if (parsed.length && parsed.some((x) => x.type !== "action")) {
      const next = splice(blocks, at, 1, ...parsed);
      return continueAfter(next, parsed[parsed.length - 1].id);
    }
  }
  const tail = paragraph(b.text.slice(pos).trimStart());
  const head: Block = { ...b, text: b.text.slice(0, pos).trimEnd(), raw: undefined };
  return { blocks: splice(blocks, at, 1, head, tail), focus: tail.id };
}

/** Paragrafın başında geri silme: üstteki geçişi kaldırır, paragrafla birleştirir ya da boş paragrafı siler. */
export function backspace(blocks: Block[], id: number): (Edit & { pos: number }) | null {
  const at = indexOf(blocks, id), b = blocks[at], prev = blocks[at - 1];
  if (!prev || b.type !== "action") return null;
  if (prev.type === "transition") return { blocks: remove(blocks, prev.id), focus: id, pos: 0 };
  if (prev.type === "action") {
    const gap = prev.text && b.text ? " " : "";
    const merged: Block = { ...prev, raw: undefined, text: prev.text + gap + b.text,
      characters: [...new Set([...prev.characters, ...b.characters])], props: [...new Set([...prev.props, ...b.props])] };
    return { blocks: splice(blocks, at - 1, 2, merged), focus: prev.id, pos: prev.text.length + gap.length };
  }
  return isBlank(b) ? { blocks: remove(blocks, id), focus: prev.id, pos: -1 } : null;
}

/** Paragrafa yapıştırılan ya da elle yazılan biçimli metni bloklara ayırır; metin tek paragrafsa değişmez. */
export function settle(blocks: Block[], id: number): Block[] {
  const at = indexOf(blocks, id), b = blocks[at];
  if (b?.type !== "action" || b.raw !== undefined || !b.text.trim()) return blocks;
  const parsed = parseScript(blockText(b, languageOf(blocks)));
  if (!parsed.length || (parsed.length === 1 && parsed[0].type === "action" && !/\[\s*(?:KARAKTER|CHARACTER|NESNE|PROP)\s*:/i.test(b.text))) return blocks;
  return splice(blocks, at, 1, { ...parsed[0], id: b.id } as Block, ...parsed.slice(1));
}

/** Senaryoda geçen adlar (öneri listeleri için), yazılış sırasıyla ve büyük/küçük harf ayırmadan tek. */
export function namesIn(blocks: Block[]): { characters: string[]; props: string[]; places: string[] } {
  const lang = languageOf(blocks);
  const title = (s: string) => squash(s.replace(PAREN, "")).toLocaleLowerCase(lang).replace(/(^|[\s'’-])(\p{L})/gu, (_, a: string, c: string) => a + c.toLocaleUpperCase(lang));
  const uniq = (xs: string[]) => [...new Map(xs.filter(Boolean).map((x) => [x.toLocaleLowerCase(lang), x])).values()];
  return {
    characters: uniq(blocks.flatMap((b) => (b.type === "speech" ? [title(b.name)] : b.type === "action" ? b.characters.map(title) : []))),
    props: uniq(blocks.flatMap((b) => (b.type === "action" ? b.props.map(title) : []))),
    places: uniq(blocks.flatMap((b) => (b.type === "scene" ? [squash(b.place)] : []))),
  };
}
