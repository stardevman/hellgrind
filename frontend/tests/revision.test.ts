/* Senaryoda eski ile yeni: eklenen, değişen ve silinen bloklar; kelime farkı. */
import { describe, expect, it } from "vitest";
import { compareScripts, revisionText, wordDiff } from "@/lib/revision";
import { parseScript, type Block } from "@/lib/screenplay";

const PAGES = ["Sincap sağa doğru yürür.", "Mamut karda ağır ağır ilerler.", "Yağmur yağar, gemi sallanır."];
const script = (...p: string[]) => parseScript(p.map((x) => `DIŞ.\n\n${x}`).join("\n\n"));
const diff = (a: Block[], b: Block[]) => {
  const r = compareScripts(a, b);
  return { r, marks: b.map((x) => r.marks.get(x.id)?.kind ?? "-").join(" ") };
};

describe("script revision", () => {
  it("marks nothing in an unchanged script, even when every block is parsed again", () => {
    const { r, marks } = diff(script(...PAGES), script(...PAGES));
    expect(marks).toBe("- - - - - -");
    expect(revisionText(r)).toBe("");
  });

  it("marks only the inserted scene, with its own heading, not the ones after it", () => {
    const { r, marks } = diff(script(...PAGES), script(PAGES[0], "Kırmızı bir balon yükselir.", PAGES[1], PAGES[2]));
    expect(marks).toBe("- - new new - - - -");
    expect(revisionText(r)).toBe("2 yeni");
  });

  it("keeps the old version of an edited paragraph and tells a rewritten one from it", () => {
    const { r, marks } = diff(script(...PAGES), script(PAGES[0], "Mamut karda ağır ağır ilerler ve durur.", "Kadın kapıyı açar."));
    expect(marks).toBe("- - - changed - new");
    expect([...r.marks.values()].find((m) => m.kind === "changed")).toMatchObject({ old: { text: PAGES[1] } });
    expect(r.removed.map((x) => x.block.type === "action" && x.block.text)).toEqual([PAGES[2]]);
  });

  it("says where a deleted paragraph stood", () => {
    const now = script(PAGES[0], PAGES[2]), { r } = diff(script(...PAGES), now);
    expect(r.gone).toBe(2);
    expect(r.removed.every((x) => x.before === now[2].id || x.before === now[3].id)).toBe(true);
    expect(compareScripts(script(...PAGES), script(PAGES[0])).removed.every((x) => x.before === null)).toBe(true);
  });

  it("notices a changed character mark, emotion and heading", () => {
    const a = parseScript("DIŞ. ORMAN - GECE\n\nSincap bakar. [KARAKTER: Sincap]\n\nSİNCAP\n(üzgün)\nGel.");
    const b = parseScript("DIŞ. ORMAN - SABAH\n\nSincap bakar. [KARAKTER: Sincap, Mamut]\n\nSİNCAP\n(neşeyle)\nGel.");
    expect(diff(a, b).marks).toBe("changed changed changed");
  });

  it("finds a change in a long script quickly", () => {
    const pages = Array.from({ length: 400 }, (_, i) => `${i}. sayfada karakter ${i * 7} adım atar.`), t = performance.now();
    expect(revisionText(compareScripts(script(...pages), script(...pages.slice(0, 5), "Yeni bir olay başlar.", ...pages.slice(5, 390))))).toBe("2 yeni · 20 silindi");
    expect(performance.now() - t).toBeLessThan(2000);
  });
});

describe("word diff", () => {
  it("marks only the words that differ and loses no character", () => {
    const d = wordDiff("Sincap sağa doğru yürür.", "Sincap sola doğru hızla yürür.");
    expect(d.before.filter((x) => x.changed).map((x) => x.text.trim())).toEqual(["sağa"]);
    expect(d.after.filter((x) => x.changed).map((x) => x.text.trim())).toEqual(["sola", "hızla"]);
    expect(d.after.map((x) => x.text).join("")).toBe("Sincap sola doğru hızla yürür.");
    expect(d.before.map((x) => x.text).join("")).toBe("Sincap sağa doğru yürür.");
  });
});
