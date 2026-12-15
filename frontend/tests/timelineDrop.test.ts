import { describe, expect, it } from "vitest";
import { layout, overlayClips, type Overlay } from "@/lib/timeline";
import {
  BASE_AUDIO, V1, addLane, dropTarget, edgeSeconds, fileKind, insertAt, lanesOf, removeLane, visualTarget, type LaneInfo,
} from "@/lib/timelineDrop";
import type { Scene, Sequence, TimelineTrack } from "@/lib/types";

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

const [A1, A2, A3] = BASE_AUDIO;
const V2: LaneInfo = { id: "V2", video: true, n: 2 };
const A4: LaneInfo = { id: "A4", video: false, n: 4, track: "music" };

describe("dropTarget", () => {
  it("puts audio on its lane at the drop time, relative to the sequence", () => {
    expect(dropTarget(A2, "audio", 9.5, lay, PPS)).toMatchObject({ kind: "track", track: "music", sequenceId: "q2", startS: 1.5 });
    expect(dropTarget(A1, "audio", 2, lay, PPS)).toMatchObject({ kind: "track", track: "dialogue", sequenceId: "q1", startS: 2 });
    expect(dropTarget(A3, null, 5, lay, PPS)).toMatchObject({ kind: "track", track: "sfx", startS: 5 });
    expect(dropTarget(A3, "audio", 5, lay, PPS)).not.toHaveProperty("lane");          // sabit izler: türün izi
  });

  it("keeps an extra audio lane's number and kind", () => {
    expect(dropTarget(A4, "audio", 1, lay, PPS)).toMatchObject({ kind: "track", track: "music", lane: 4, sequenceId: "q1", startS: 1 });
  });

  it("lays a picture over the film on an upper video lane", () => {
    expect(dropTarget(V2, "image", 9.25, lay, PPS)).toMatchObject({ kind: "overlay", lane: 2, sequenceId: "q2", startS: 1.25 });
    expect(dropTarget(V2, "video", 30, lay, PPS)).toMatchObject({ kind: "none" });
    expect(dropTarget(V1, "video", 6, lay, PPS)).toMatchObject({ kind: "replace" });
  });

  it("refuses a file on the wrong lane and audio past the last shot", () => {
    expect(dropTarget(V1, "audio", 2, lay, PPS)).toMatchObject({ kind: "none" });
    expect(dropTarget(V2, "audio", 2, lay, PPS)).toMatchObject({ kind: "none" });
    expect(dropTarget(A2, "video", 2, lay, PPS)).toMatchObject({ kind: "none" });
    expect(dropTarget(A2, "image", 2, lay, PPS).label).toContain("V1");
    expect(dropTarget(A3, "audio", 30, lay, PPS)).toMatchObject({ kind: "none" });
  });
});

describe("lanes", () => {
  const none = { overlays: [], audio: [] };

  it("shows V1 and A1–A3 by default, upper video lanes on top", () => {
    const l = lanesOf(undefined, none);
    expect(l.video.map((x) => x.id)).toEqual(["V1"]);
    expect(l.audio.map((x) => x.id)).toEqual(["A1", "A2", "A3"]);
    expect(lanesOf({ video: 2 }, none).video.map((x) => x.id)).toEqual(["V3", "V2", "V1"]);
  });

  it("adds a lane above the top video lane or below the last audio lane", () => {
    const v = addLane(undefined, none, "video");
    expect(v.lane).toMatchObject({ id: "V2", n: 2, video: true });
    const a = addLane(v.cfg, none, "music");
    expect(a.lane).toMatchObject({ id: "A4", track: "music" });
    const b = addLane(a.cfg, none, "dialogue");
    expect(b.lane.id).toBe("A5");
    expect(lanesOf(b.cfg, none).audio.map((x) => `${x.id}:${x.track}`)).toEqual(["A1:dialogue", "A2:music", "A3:sfx", "A4:music", "A5:dialogue"]);
  });

  it("shows lanes that hold clips even if the setting lacks them", () => {
    const l = lanesOf({}, { overlays: [3], audio: [{ n: 6, kind: "sfx" }] });
    expect(l.video.map((x) => x.id)).toEqual(["V3", "V2", "V1"]);
    expect(l.audio.at(-1)).toMatchObject({ id: "A6", track: "sfx" });
  });

  it("removes an empty lane", () => {
    expect(lanesOf(removeLane({ video: 2 }, { id: "V3", video: true, n: 3 }), none).video.map((x) => x.id)).toEqual(["V2", "V1"]);
    expect(removeLane({ audio: [{ n: 4, kind: "music" }, { n: 5, kind: "sfx" }] }, A4).audio).toEqual([{ n: 5, kind: "sfx" }]);
  });
});

describe("timeline layout of new lanes", () => {
  const t = (over: Partial<TimelineTrack> & { lane?: number }) => ({
    id: "t", sequence_id: "q1", kind: "sfx", source: "upload", mood: null, filename: "zil.wav", duration_s: 1, url: null,
    start_s: 1, end_s: null, gain_db: 0, fade_in_s: 0, fade_out_s: 0, is_active: true, ...over,
  }) as TimelineTrack;
  const withTracks = layout([scene("a", "S001_SH01", 4, "q1")],
                            [{ id: "q1", code: "SEQ01", title: "A", tracks: [t({ id: "x" }), t({ id: "y", lane: 4 })] } as unknown as Sequence]);

  it("puts a track with a lane number on its own lane", () => {
    expect(withTracks.effects.map((c) => c.id)).toEqual(["x"]);
    expect(withTracks.extra[4].map((c) => [c.id, c.start, c.end])).toEqual([["y", 1, 2]]);
  });

  it("places overlay clips from their sequence start, inside the film", () => {
    const o = (over: Partial<Overlay>): Overlay => ({ id: "o", sequence_id: "q2", lane: 2, start_s: 1, duration_s: 2, filename: "a.png",
      media: "image", url: null, thumb_url: null, ...over });
    const clips = overlayClips([o({}), o({ id: "late", start_s: 3, duration_s: 5 }), o({ id: "gone", sequence_id: "qx" })], lay);
    expect(clips.map((c) => [c.overlay.id, c.start, c.end])).toEqual([["o", 9, 11], ["late", 11, 12]]);
  });
});
