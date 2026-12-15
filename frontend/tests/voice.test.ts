/* Ses-önce: toplu yüklemede dosya adı eşleştirme, elle atama listesi ve kaynak rozeti (saf fonksiyonlar). */
import { describe, expect, it } from "vitest";
import type { VoiceLine, VoiceState } from "@/lib/types";
import { assignable, checkBadge, matchFiles, mismatchText, needsMatch, parseLineFile, proposalTarget, sourceBadge, targets, uploadBody } from "@/lib/voice";

const line = (n: number, over: Partial<VoiceLine> = {}): VoiceLine => ({ track_id: `t${n}`, n, character_id: "c", character: "Kerem", text: `replik ${n}`,
  emotion: null, source: "tts", final: false, engine: "espeak", url: "/u", duration_s: 1.2, start_offset_s: 0.4, slot_s: 1.5, drift: false,
  filename: null, version: 1, check: null, ...over });
const shot = (code: string, lines: VoiceLine[]) => ({ scene_id: `s-${code}`, scene_code: code, heading: "", description: null, duration_s: 4,
  duration_source: "script" as const, voice_s: null, voice_clamped: null, has_video: false, status: "pending", drift: false, drift_text: null, lines });
const state = (locked = false): VoiceState => ({
  sequences: [{ id: "q1", code: "SEQ01", title: "Döküm", locked, locked_at: null, lines: 3, final: 0,
    shots: [shot("S001_SH01", [line(1), line(2)]), shot("S001_SH02", [line(3, { track_id: "t3", n: 1 })])] }],
  voice_first: false, checker: true, counts: { lines: 3, final: 0, temp: 3, unmeasured: 0, drift: 0, unlocked: 1, mismatch: 0, unchecked: 0 },
  pads: { in: 0.4, gap: 0.35, out: 0.6, drift: 0.5 }, drift_text: "" });
const file = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: "audio/wav" });

describe("voice", () => {
  it("parses S001_SH01_2.wav names and rejects everything else", () => {
    expect(parseLineFile("S001_SH01_2.wav")).toEqual({ code: "S001_SH01", n: 2 });
    expect(parseLineFile("s001_sh01-1.MP3")).toEqual({ code: "S001_SH01", n: 1 });
    for (const bad of ["S001_SH01.wav", "S001_SH01_0.wav", "S1_SH01_1.wav", "notlar.txt"]) expect(parseLineFile(bad)).toBeNull();
  });

  it("matches files to lines and lists the rest with a Turkish reason", () => {
    const { matched, unmatched } = matchFiles([file("S001_SH01_2.wav"), file("S001_SH02_1.wav"), file("S001_SH01_2.wav"),
      file("S009_SH01_1.wav"), file("S001_SH01_5.wav"), file("tema.wav"), file("liste.txt")], state());
    expect(matched.map((m) => `${m.shot.scene_code}:${m.line.n}`)).toEqual(["S001_SH01:2", "S001_SH02:1"]);
    expect(unmatched.map((u) => u.reason)).toEqual(["S001_SH01 2. replik için ikinci dosya", "S009_SH01 çekimi yok",
      "S001_SH01 çekiminde 5. replik yok", "adı S001_SH01_2 biçiminde değil", "ses dosyası değil"]);
  });

  it("a locked sequence takes no files and offers no lines for manual assignment", () => {
    const { matched, unmatched } = matchFiles([file("S001_SH01_1.wav")], state(true));
    expect(matched).toEqual([]);
    expect(unmatched[0].reason).toBe("SEQ01 sekansının sesi kilitli");
    expect(assignable(state(true))).toEqual([]);
    expect(assignable(state()).map((o) => o.label)).toEqual(["S001_SH01 · 1 · Kerem: replik 1", "S001_SH01 · 2 · Kerem: replik 2", "S001_SH02 · 1 · Kerem: replik 3"]);
  });

  it("badges final and temporary voices and keeps the line identity in the upload body", () => {
    expect(sourceBadge(line(1, { final: true, source: "upload", filename: "a.wav" }))).toMatchObject({ text: "Final", tone: "ok" });
    expect(sourceBadge(line(1))).toMatchObject({ text: "Geçici: espeak", tone: "warn" });
    expect(sourceBadge(line(1, { engine: "elevenlabs" })).text).toBe("Geçici: ElevenLabs");
    expect(sourceBadge(line(1, { engine: "okur" })).text).toBe("Geçici: Okur");
    expect(sourceBadge(line(1, { engine: null, url: null })).text).toBe("Seslendirilmedi");
    expect(sourceBadge(line(1, { engine: "elevenlabs", outdated: true }))).toMatchObject({ text: "Eski model: ElevenLabs", tone: "warn" });
    expect(uploadBody(line(2), "k", "S001_SH01_2.wav")).toEqual({ kind: "dialogue", source: "upload", file_key: "k", replaces: "t2",
      character_id: "c", text: "replik 2", emotion: null, start_offset_s: 0.4, params: { filename: "S001_SH01_2.wav" } });
  });

  it("the voice check shows a badge and warns when the heard text does not match the line", () => {
    expect(checkBadge(line(1))).toBeNull();
    expect(mismatchText(line(1))).toBeNull();
    const ok = line(1, { check: { ok: true, cer: 0.04, heard: "Replik bir." } });
    expect(checkBadge(ok)).toMatchObject({ text: "Uyuşuyor", tone: "ok" });
    expect(checkBadge(ok)?.title).toContain("harf hatası %4");
    expect(mismatchText(ok)).toBeNull();
    const bad = line(2, { final: true, source: "upload", check: { ok: false, cer: 0.8, heard: "başka bir cümle" } });
    expect(checkBadge(bad)).toMatchObject({ text: "Uyuşmuyor", tone: "warn" });
    expect(mismatchText(bad)).toBe("Kayıt replikle uyuşmuyor; duyulan: “başka bir cümle”. Yanlış repliğe yüklenmiş ya da metinden sapmış olabilir.");
    expect(mismatchText(line(3, { check: { ok: false, cer: 1, heard: "" } }))).toContain("(konuşma duyulmadı)");
  });
  it("offers whole shots and scenes as targets for a take and turns a server proposal into a target", () => {
    const t = targets(state());
    expect(t.map((x) => x.value)).toEqual(["t1", "t2", "t3", "take:S001_SH01", "take:S001"]);
    expect(t.find((x) => x.value === "take:S001")!.lines.map((x) => x.line.track_id)).toEqual(["t1", "t2", "t3"]);
    expect(targets(state(true))).toEqual([]);
    const p = (ids: string[]) => ({ key: "k", filename: "f.wav", kind: "take" as const, sure: true, via: "voice" as const, cer: 0.1,
      heard: "", reason: null, lines: ids.map((id) => ({ track_id: id, scene_id: "", scene_code: "", n: 1, character: null, text: "" })) });
    const take = proposalTarget(p(["t2", "t3"]), state())!;
    expect(take.lines.map((x) => x.line.track_id)).toEqual(["t2", "t3"]);
    expect(take.label).toBe("S001_SH01 · 2 – S001_SH02 · 1 (2 replik)");
    expect(proposalTarget(p(["t1"]), state())!.value).toBe("t1");
    expect(proposalTarget(p(["t1", "gone"]), state())).toBeNull();
    expect(proposalTarget(p(["t1"]), state(true))).toBeNull();
    expect([needsMatch(file("ayse_03.wav")), needsMatch(file("S001.wav")), needsMatch(file("S001_SH01_2.wav")), needsMatch(file("x.txt"))])
      .toEqual([true, true, false, false]);
  });
});
