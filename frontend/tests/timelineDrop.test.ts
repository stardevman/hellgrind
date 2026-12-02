import { describe, expect, it } from "vitest";
import { layout } from "@/lib/timeline";
import { dropTarget, edgeSeconds, fileKind, insertAt, visualTarget } from "@/lib/timelineDrop";
import type { Scene, Sequence } from "@/lib/types";

const scene = (id: string, code: string, dur: number, seq: string) =>
  ({ id, scene_code: code, duration_s: dur, sequence_id: seq, tracks: [], variations: [] } as unknown as Scene);
const seq = (id: string, code: string) => ({ id, code, title: code, tracks: [] } as unknown as Sequence);

// 0–4 S001_SH01 · 4–8 S001_SH02 (SEQ01) · 8–12 S002_SH01 (SEQ02); 10 px/sn → kenar bölgesi 1 sn
const lay = layout([scene("a", "S001_SH01", 4, "q1"), scene("b", "S001_SH02", 4, "q1"), scene("c", "S002_SH01", 4, "q2")],
                   [seq("q1", "SEQ01"), seq("q2", "SEQ02")]);
const PPS = 10;

describe("fileKind", () => {
  it("reads the kind from the extension first, then the MIME type", () => {
    expect(fileKind({ name: "kovalama.MP4", type: "" })).toBe("video");
    expect(fileKind({ name: "kart.jpeg", type: "image/jpeg" })).toBe("image");
    expect(fileKind({ name: "tema.flac", type: "" })).toBe("audio");
    expect(fileKind({ name: "", type: "audio/wav" })).toBe("audio");
    expect(fileKind({ name: "notlar.txt", type: "text/plain" })).toBeNull();
    expect(fileKind({ name: "x.gif", type: "image/gif" })).toBeNull();   // arka uç kabul etmez
  });
});

describe("visualTarget", () => {
  it("replaces the shot when dropped inside it", () => {
    const t = visualTarget(6, lay, PPS);
    expect(t.kind).toBe("replace");
    expect(t.kind === "replace" && t.scene.scene_code).toBe("S001_SH02");
    expect(t.label).toBe("S001_SH02 klibinin yerine");
  });

  it("inserts between shots near an edge, at the start and at the end", () => {
    expect(edgeSeconds(4, PPS)).toBeCloseTo(1);
    expect(visualTarget(4.5, lay, PPS)).toMatchObject({ kind: "insert", index: 1, at: 4, label: "S001_SH01 ile S001_SH02 arasına yeni çekim" });
    expect(visualTarget(7.6, lay, PPS)).toMatchObject({ kind: "insert", index: 2, at: 8 });
    expect(visualTarget(0.2, lay, PPS)).toMatchObject({ kind: "insert", index: 0, at: 0, label: "Başa yeni çekim" });
    expect(visualTarget(20, lay, PPS)).toMatchObject({ kind: "insert", index: 3, at: 12, label: "S002_SH01 çekiminden sonra yeni çekim" });
  });

  it("keeps short clips replaceable when zoomed out (edge is at most a quarter of the clip)", () => {
    expect(visualTarget(6, lay, 1).kind).toBe("replace");
  });

  it("clamps an insert index into the timeline", () => {
    expect(insertAt(99, lay)).toMatchObject({ index: 3, at: 12 });
    expect(insertAt(-1, lay)).toMatchObject({ index: 0, at: 0 });
  });
});

describe("dropTarget", () => {
  it("puts audio on its lane at the drop time, relative to the sequence", () => {
    expect(dropTarget("mus", "audio", 9.5, lay, PPS)).toMatchObject({ kind: "track", track: "music", sequenceId: "q2", startS: 1.5 });
    expect(dropTarget("dlg", "audio", 2, lay, PPS)).toMatchObject({ kind: "track", track: "dialogue", sequenceId: "q1", startS: 2 });
    expect(dropTarget("sfx", null, 5, lay, PPS)).toMatchObject({ kind: "track", track: "sfx", startS: 5 });
  });

  it("refuses a file on the wrong lane and audio past the last shot", () => {
    expect(dropTarget("vid", "audio", 2, lay, PPS)).toMatchObject({ kind: "none" });
    expect(dropTarget("mus", "video", 2, lay, PPS)).toMatchObject({ kind: "none" });
    expect(dropTarget("mus", "image", 2, lay, PPS).label).toContain("V1");
    expect(dropTarget("sfx", "audio", 30, lay, PPS)).toMatchObject({ kind: "none" });
  });
});
