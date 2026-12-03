/* Senaryo taslağı: yarım kalan parçalarla birlikte saklanır, bozuk kayıt ve kapalı depolama paneli düşürmez. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readDraft, writeDraft } from "@/lib/draft";
import { parseScript, scriptText, speech } from "@/lib/screenplay";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
});
afterEach(() => vi.unstubAllGlobals());

describe("script draft", () => {
  it("brings back every block, half-written speech included, with fresh ids", () => {
    const src = "dış. Orman – gece\n\nSincap yürür. [NESNE: Bohça]\n", blocks = [...parseScript(src), speech("Sincap")];
    expect(writeDraft(null, { blocks, title: "Sincap", budget: "20" })).toBe(true);
    const d = readDraft(null)!;
    expect(d).toMatchObject({ title: "Sincap", budget: "20" });
    expect(d.blocks!.map(({ id: _, ...b }) => b)).toEqual(JSON.parse(JSON.stringify(blocks.map(({ id: _, ...b }) => b))));
    expect(d.blocks!.some((b) => blocks.some((x) => x.id === b.id))).toBe(false);
    expect(scriptText(d.blocks!)).toBe(src);                     // dokunulmamış bloklar harfi harfine
  });

  it("keeps projects apart and deletes on null", () => {
    writeDraft("a", { blocks: parseScript("Bir."), base: "x" });
    expect(readDraft("b")).toBeNull();
    expect(readDraft("a")?.base).toBe("x");
    writeDraft("a", null);
    expect(readDraft("a")).toBeNull();
  });

  it("survives broken records and blocked storage", () => {
    store.set("hg-script-draft:new", "{");
    expect(readDraft(null)).toBeNull();
    store.set("hg-script-draft:new", JSON.stringify({ title: "Ad", blocks: [{ type: "action", text: 3 }, null] }));
    expect(readDraft(null)).toMatchObject({ title: "Ad", blocks: null });
    vi.stubGlobal("localStorage", { getItem() { throw new Error(); }, setItem() { throw new Error(); } });
    expect(readDraft(null)).toBeNull();
    expect(writeDraft(null, { blocks: null })).toBe(false);
  });
});
