/* Senaryo düzenleyicisinin modeli: metin ⇄ blok dönüşümü arka uç ayrıştırıcısıyla aynı, düzenleme işlemleri saf. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  addScene, addSequence, addSpeech, backspace, cueText, enter, firstIssue, languageOf, markTarget, namesIn, paragraph, parseScript, patch, sceneNumbers, scriptText, sequenceScenes,
  settle, toggleCut, type Block,
} from "@/lib/screenplay";

const RULES = readFileSync(join(__dirname, "..", "..", "backend", "app", "hermes", "rules.py"), "utf8");
const SAMPLE = RULES.slice(RULES.indexOf('SAMPLE_SCRIPT = """') + 19).split('"""')[0];
const types = (b: Block[]) => b.map((x) => x.type).join(" ");
const touch = (b: Block[]) => b.map((x) => ({ ...x, raw: undefined }) as Block);

describe("parse and serialize", () => {
  it("reads the sample script and writes it back unchanged, touched or not", () => {
    const b = parseScript(SAMPLE);
    expect(types(b)).toBe("sequence scene action speech action speech sequence scene action speech action speech");
    expect(b[1]).toMatchObject({ prefix: "İÇ.", place: "TERK EDİLMİŞ DÖKÜMHANE", time: "GECE" });
    expect(b[3]).toMatchObject({ name: "KEREM", hint: "tedirgin", text: "Burada kimse yok mu?" });
    expect(scriptText(b)).toBe(SAMPLE);
    expect(scriptText(touch(b))).toBe(SAMPLE);
  });

  it("keeps untouched blocks verbatim when another block changes (their shots are not re-rendered)", () => {
    const src = "dış.  Eski köprü – şafak\n\nAyşe bekler [NESNE: Fener] ve bakar.\n\nKerem gelir.\n";
    const b = parseScript(src);
    expect(b[1]).toMatchObject({ text: "Ayşe bekler ve bakar.", props: ["Fener"] });
    expect(scriptText(patch(b, b[2].id, { text: "Kerem koşar." }))).toBe(src.replace("gelir", "koşar"));
  });

  it("moves marks out of the text into chips, and back", () => {
    const b = parseScript("[KARAKTER: Ponpon, Nine]\n\nKedi oturur. [NESNE: Top]\n");
    expect(b[0]).toMatchObject({ text: "", characters: ["Ponpon", "Nine"] });
    expect(scriptText(touch(b))).toBe("[KARAKTER: Ponpon, Nine]\n\nKedi oturur. [NESNE: Top]\n");
  });

  it("reads transitions, English scripts and lone uppercase lines like the backend", () => {
    expect(types(parseScript("INT. ROOM - DAY\nCUT TO:\nIris waits.\nIRIS\nHello.\n\nKOŞ!\nHadi.\n\nSESSİZLİK"))).toBe("scene transition action speech action action");
    const en = parseScript("INT. ROOM - DAY\n\nIRIS\nHello.");
    expect(languageOf(en)).toBe("en");
    expect(cueText("iris (v.o.)", "en")).toBe("IRIS (v.o.)");
    expect(cueText("işıl ışık:", "tr")).toBe("İŞIL IŞIK");
    expect(scriptText(addSequence(en, en[1].id).blocks.map((b) => (b.type === "sequence" ? { ...b, title: "Home" } : b)))).toContain("# SEQUENCE: Home");
  });

  it("leaves half-written speech out of the text and says what is missing", () => {
    const { blocks, focus } = addSpeech([paragraph()], null);
    expect(scriptText(blocks)).toBe("");
    expect(firstIssue(blocks)).toBeNull();
    const named = patch(blocks, focus, { name: "Kerem" });
    expect(scriptText(named)).toBe("");                          // tek başına "KEREM" satırı çekim olurdu
    expect(firstIssue(named)?.text).toContain("replik yazılmadı");
    const said = patch(named, focus, { text: "Gel.\n\nHadi.", hint: "öfkeyle" });
    expect(scriptText(said)).toBe("KEREM\n(öfkeyle)\nGel.\nHadi.\n");
    expect(firstIssue(said)).toBeNull();
  });
});

describe("format buttons", () => {
  const forest = () => [paragraph("Gece. Ormandaki ışıklar parlayıp söner."), paragraph("Sincap sağa yürür.")];

  it("CUT TO: goes above the paragraph and toggles off", () => {
    const b = forest(), on = toggleCut(b, b[1].id);
    expect(types(on.blocks)).toBe("action transition action");
    expect(on.focus).toBe(b[1].id);
    expect(toggleCut(on.blocks, b[1].id).blocks).toEqual(b);
  });

  it("a scene goes above the paragraph and its cut; a second press returns to the same heading", () => {
    const b = forest(), cut = toggleCut(b, b[1].id).blocks, one = addScene(cut, b[1].id);
    expect(types(one.blocks)).toBe("action scene transition action");
    expect(addScene(one.blocks, b[1].id)).toEqual({ blocks: one.blocks, focus: one.focus });
  });

  it("a scene without a place is still a scene of its own, typed or edited", () => {
    const b = forest(), one = addScene(b, b[1].id).blocks;
    expect(firstIssue(one)).toBeNull();
    expect(scriptText(one)).toBe("Gece. Ormandaki ışıklar parlayıp söner.\n\nİÇ.\n\nSincap sağa yürür.\n");
    expect(types(parseScript(scriptText(one)))).toBe("action scene action");
    const pasted = parseScript("DIŞ.\n\nBir.\n\nDIŞ.\n\nİki.\n");
    expect(scriptText(patch(pasted, pasted[2].id, { prefix: "İÇ." }))).toBe("DIŞ.\n\nBir.\n\nİÇ.\n\nİki.\n");
  });

  it("a time without a place stays a time", () => {
    const b = parseScript("DIŞ.\n\nBir.\n"), night = scriptText(patch(b, b[0].id, { time: "GECE" }));
    expect(night).toBe("DIŞ. - GECE\n\nBir.\n");
    expect(parseScript(night)[0]).toMatchObject({ place: "", time: "GECE" });
  });

  it("numbers scenes in the backend's order; paragraphs before the first heading are scene 1", () => {
    expect(sceneNumbers(parseScript("# SEKANS: Yuva\n\nDIŞ.\n\nBir.\n\nİki.\n\n# SEKANS: Yol\n\nDIŞ.\n\nÜç."))).toEqual([null, 1, 1, 1, null, 2, 2]);
    expect(sceneNumbers(parseScript("Bir.\n\nDIŞ.\n\nİki."))).toEqual([1, 2, 2]);
    expect(sceneNumbers(forest())).toEqual([null, null]);
  });

  it("a sequence heading says which scenes it covers", () => {
    const b = parseScript("# SEKANS: Yuva\n\nDIŞ.\n\nBir.\n\nDIŞ.\n\nİki.\n\n# SEKANS: Yol\n\nDIŞ.\n\nÜç.\n\n# SEKANS: Boş");
    const at = b.flatMap((x, i) => (x.type === "sequence" ? [i] : []));
    expect(at.map((i) => sequenceScenes(b, sceneNumbers(b), i))).toEqual(["Sahne 1–2", "Sahne 3", ""]);
  });

  it("a sequence always sits before a scene heading, otherwise the parser would not apply it", () => {
    const first = forest();
    expect(types(addSequence(first, first[0].id).blocks)).toBe("sequence action action");
    const b = parseScript("DIŞ. ORMAN - GECE\n\nIşıklar söner.\n\nSincap yürür.");
    expect(types(addSequence(b, b[1].id).blocks)).toBe("sequence scene action action");
    const mid = addSequence(b, b[2].id).blocks;
    expect(types(mid)).toBe("scene action sequence scene action");
    expect(mid[3]).toMatchObject({ prefix: "DIŞ.", place: "ORMAN", time: "GECE" });
  });

  it("speech replaces an empty paragraph or follows a written one", () => {
    const b = [...forest(), paragraph()];
    expect(types(addSpeech(b, b[2].id).blocks)).toBe("action action speech");
    expect(types(addSpeech(b, b[0].id).blocks)).toBe("action speech action action");
  });

  it("character and prop marks go to the paragraph, or to the whole scene from its heading", () => {
    const b = parseScript("DIŞ. ORMAN - GECE\n\nSincap yürür.");
    expect(markTarget(b, b[1].id)).toEqual({ blocks: b, focus: b[1].id });
    const whole = markTarget(b, b[0].id);
    expect(types(whole.blocks)).toBe("scene action action");
    expect(whole.focus).toBe(whole.blocks[1].id);
    expect(scriptText(patch(whole.blocks, whole.focus, { props: ["Bohça"] }))).toBe("DIŞ. ORMAN - GECE\n\n[NESNE: Bohça]\n\nSincap yürür.\n");
  });
});

describe("typing", () => {
  it("Enter splits a paragraph; Backspace at its start joins it again", () => {
    const b = [paragraph("Sincap yürür. Kuyruğu sallanır.")], r = enter(b, b[0].id, 13);
    expect(r.blocks.map((x) => x.type === "action" && x.text)).toEqual(["Sincap yürür.", "Kuyruğu sallanır."]);
    expect(backspace(r.blocks, r.focus)).toMatchObject({ focus: b[0].id, pos: 14, blocks: [{ text: "Sincap yürür. Kuyruğu sallanır." }] });
  });

  it.each([["dış. orman - gece", "scene action"], ["CUT TO:", "transition action"], ["# SEKANS: Orman", "sequence action"], ["KEREM", "speech"]])("%s + Enter becomes a chip", (text, want) => {
    const b = [paragraph(text)];
    expect(types(enter(b, b[0].id, text.length).blocks)).toBe(want);
  });

  it("a pasted script becomes blocks; a plain paragraph stays as it is", () => {
    const b = [paragraph(SAMPLE)];
    expect(scriptText(settle(b, b[0].id))).toBe(SAMPLE);
    const plain = [paragraph("Kerem bekler.")];
    expect(settle(plain, plain[0].id)).toBe(plain);
    const typed = [paragraph("Kerem bekler. [NESNE: Fener]")];
    expect(settle(typed, typed[0].id)[0]).toMatchObject({ id: typed[0].id, text: "Kerem bekler.", props: ["Fener"] });
  });

  it("suggests names from the script once", () => {
    expect(namesIn(parseScript(SAMPLE + "\n[KARAKTER: Ayşe, Işıl] [NESNE: taksi]"))).toEqual({
      characters: ["Kerem", "Ayşe", "Işıl"], props: ["Taksi"], places: ["TERK EDİLMİŞ DÖKÜMHANE", "ÇÖKEN KÖPRÜ"],
    });
  });
});
