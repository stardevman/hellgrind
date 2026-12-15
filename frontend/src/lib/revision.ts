/* Senaryonun işlenmiş hâli ile düzenlenen hâli arasındaki fark: hangi blok yeni, hangisi değişti, hangisi silindi. Eşleme
   arka uçtakiyle aynı benzerlik kuralını kullanır (backend/app/hermes/revise.py), böylece "yeni" görünen paragraf gerçekten
   yeni bir çekim olur ve araya eklenen paragraf sonrakileri "değişmiş" göstermez. */
import { isBlank, type Block } from "./screenplay";

export interface Piece { text: string; changed: boolean }
export interface Revision {
  /** Blok kimliği -> işareti; değişmeyen blok yoktur. */
  marks: Map<number, { kind: "new" } | { kind: "changed"; old: Block }>;
  /** Silinen bloklar ve önünde durdukları blok (null: sonda). */
  removed: { before: number | null; block: Block }[];
  added: number; changed: number; gone: number;
}

const SIMILAR = 0.2;
const squash = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");

/** Bloğun okunur metni (eskisini göstermek ve karşılaştırmak için). */
export function plain(b: Block): string {
  switch (b.type) {
    case "sequence": return squash(b.title);
    case "transition": return squash(b.text);
    case "scene": return squash(`${b.prefix} ${b.place}${b.time ? ` - ${b.time}` : ""}`);
    case "speech": return squash(`${b.name}${b.hint ? ` (${b.hint})` : ""}: ${b.text}`);
    case "action": return squash(b.text);
  }
}
const marksOf = (b: Block) => (b.type === "action" ? [...b.characters.map((x) => `k:${x}`), ...b.props.map((x) => `n:${x}`)].sort().join("|") : "");
const words = (s: string) => s.toLocaleLowerCase("tr").match(/[\p{L}\p{N}]+/gu) ?? [];
const same = (a: Block, b: Block) => a.type === b.type && plain(a) === plain(b) && marksOf(a) === marksOf(b);
/** Karşılaştırma için önceden hesaplanmış hâl (uzun senaryoda her çift için metin yeniden kurulmasın). */
const prepare = (b: Block) => { const text = plain(b), list = words(text), count = new Map<string, number>(); for (const w of list) count.set(w, (count.get(w) ?? 0) + 1); return { type: b.type, text, marks: marksOf(b), list, count }; };
type Prepared = ReturnType<typeof prepare>;

function dice(a: Prepared, b: Prepared): number {
  let both = 0;
  for (const [w, n] of a.count) both += Math.min(n, b.count.get(w) ?? 0);
  return a.list.length + b.list.length ? (2 * both) / (a.list.length + b.list.length) : 0;
}

/** Sırayı bozmadan toplam puanı en yüksek eşleme {yeni: eski}. Eşitlikte geç gelen eşleşir: araya eklenen sahnenin kendi
    başlığı "yeni" görünür, ondan sonrakininki değil. */
function align(n: number, m: number, score: (i: number, j: number) => number): Map<number, number> {
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1)), s = Array.from({ length: n }, () => new Float64Array(m));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      s[i][j] = score(i, j);
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], s[i][j] > 0 ? s[i][j] + best[i + 1][j + 1] : 0);
    }
  }
  const out = new Map<number, number>();
  for (let i = 0, j = 0; i < n && j < m;) {
    if (best[i][j] === best[i + 1][j]) i += 1;
    else if (best[i][j] === best[i][j + 1]) j += 1;
    else { out.set(i, j); i += 1; j += 1; }
  }
  return out;
}

export function compareScripts(before: Block[], after: Block[]): Revision {
  const old = before.filter((b) => !isBlank(b)), now = after.filter((b) => !isBlank(b));
  const marks: Revision["marks"] = new Map(), removed: Revision["removed"] = [];
  let head = 0, tail = 0;                                  // ortak baş ve son: uzun senaryoda yalnızca değişen aralık hizalanır
  while (head < old.length && head < now.length && same(old[head], now[head])) head += 1;
  while (head > 0 && now[head - 1].type !== "action" && now[head - 1].type !== "speech") head -= 1;     // başlık, altındaki paragrafla birlikte eşlensin
  while (tail < old.length - head && tail < now.length - head && same(old[old.length - 1 - tail], now[now.length - 1 - tail])) tail += 1;
  const a = now.slice(head, now.length - tail), b = old.slice(head, old.length - tail);
  const pa = a.map(prepare), pb = b.map(prepare);
  const pairs = align(a.length, b.length, (i, j) => {
    const x = pa[i], y = pb[j];
    if (x.type !== y.type) return 0;
    if (x.text === y.text) return x.marks === y.marks ? 3 : 2;       // 2: yalnızca işaretleri (karakter, nesne) değişti
    const d = dice(x, y);
    return d >= SIMILAR ? d : 0;
  });
  const used = new Set(pairs.values());
  a.forEach((x, i) => {
    const j = pairs.get(i);
    if (j === undefined) marks.set(x.id, { kind: "new" });
    else if (!same(x, b[j])) marks.set(x.id, { kind: "changed", old: b[j] });
  });
  b.forEach((x, j) => {
    if (used.has(j)) return;
    const next = [...pairs].filter(([, k]) => k > j).sort((p, q) => p[1] - q[1])[0];
    removed.push({ block: x, before: (next ? a[next[0]] : now[now.length - tail])?.id ?? null });
  });
  const kinds = [...marks.values()];
  return { marks, removed, added: kinds.filter((x) => x.kind === "new").length, changed: kinds.filter((x) => x.kind === "changed").length, gone: removed.length };
}

/** Kelime farkı: eski metnin parçaları (changed: yenisinde yok) ve yeninin parçaları (changed: eskisinde yok). */
export function wordDiff(before: string, after: string): { before: Piece[]; after: Piece[] } {
  const x = before.split(/(\s+)/), y = after.split(/(\s+)/);
  const gap = (w: string) => !w.trim();
  const pairs = align(y.length, x.length, (i, j) => (gap(y[i]) ? (gap(x[j]) ? 0.001 : 0) : y[i] === x[j] ? 1 : 0));
  const kept = new Set(pairs.values());
  const merge = (parts: string[], known: (i: number) => boolean) => parts.reduce<Piece[]>((out, text, i) => {
    if (!text) return out;
    const last = out[out.length - 1], changed = gap(text) ? Boolean(last?.changed) && !known(i + 1) && i + 1 < parts.length : !known(i);
    if (last && last.changed === changed) last.text += text; else out.push({ text, changed });
    return out;
  }, []);
  return { before: merge(x, (i) => kept.has(i)), after: merge(y, (i) => pairs.has(i)) };
}

/** "1 yeni · 2 değişti · 1 silindi"; değişiklik yoksa boş. */
export const revisionText = (r: Revision) =>
  [r.added && `${r.added} yeni`, r.changed && `${r.changed} değişti`, r.gone && `${r.gone} silindi`].filter(Boolean).join(" · ");
