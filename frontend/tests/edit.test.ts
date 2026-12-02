import { describe, expect, it } from "vitest";
import {
  bandAt, editClips, kindForLane, laneAccepts, moveBy, overlayPayload, snapPoints, snapTo, splitAt, trackBefore, trackLaneId,
  trackPayload, trimBy, type EditClip,
} from "@/lib/edit";
import { compose, History } from "@/lib/history";
import { layout, overlayClips, shotLength, type Overlay } from "@/lib/timeline";
import { BASE_AUDIO, V1 } from "@/lib/timelineDrop";
import type { Scene, Sequence, TimelineTrack } from "@/lib/types";

const scene = (id: string, code: string, dur: number, seq: string, edit?: Scene["edit"]) =>
  ({ id, scene_code: code, duration_s: dur, sequence_id: seq, tracks: [], variations: [], edit } as unknown as Scene);
const track = (over: Partial<TimelineTrack>): TimelineTrack => ({
  id: "t1", sequence_id: "q1", kind: "sfx", source: "upload", mood: null, filename: "zil.wav", duration_s: 4, url: "/api/media?key=uploads/x.wav",
  start_s: 1, end_s: null, gain_db: 0, fade_in_s: 0, fade_out_s: 0, is_active: true, ...over,
});
const seq = (id: string, code: string, tracks: TimelineTrack[] = []) => ({ id, code, title: code, tracks } as unknown as Sequence);
// 0–4 S001_SH01 · 4–8 S001_SH02 (SEQ01) · 8–12 S002_SH01 (SEQ02)
const lay = layout([scene("a", "S001_SH01", 4, "q1"), scene("b", "S001_SH02", 4, "q1"), scene("c", "S002_SH01", 4, "q2")],
                   [seq("q1", "SEQ01", [track({}), track({ id: "m", kind: "music", source: "procedural", duration_s: null, filename: null, start_s: 0 })]),
                    seq("q2", "SEQ02")]);
const ov = (over: Partial<Overlay>): Overlay => ({ id: "o1", sequence_id: "q2", lane: 2, start_s: 1, duration_s: 2, filename: "a.mp4",
  media: "video", url: null, thumb_url: null, source_s: 5, props: { opacity: 1, x: 0.5, y: 0.5, fade_in_s: 0, fade_out_s: 0, in_s: 1 }, ...over });
const clips = editClips(lay, overlayClips([ov({}), ov({ id: "t", media: "text", kind: "text", source_s: null, props: { opacity: 1, x: 0.5, y: 0.8, fade_in_s: 0, fade_out_s: 0, text: "Merhaba" } })], lay));
const byId = (id: string) => clips.find((c) => c.ref.id === id)!;

describe("editClips", () => {
  it("lists sequence tracks and overlay clips with their lane, source and in-point", () => {
    expect(byId("t1")).toMatchObject({ lane: "A3", start: 1, end: 5, inS: 0, sourceS: 4, media: "audio", openEnd: true, seq: "q1" });
    expect(byId("m")).toMatchObject({ lane: "A2", start: 0, end: 8, sourceS: null });          // prosedürel müzik: sekans boyu
    expect(byId("o1")).toMatchObject({ lane: "V2", start: 9, end: 11, inS: 1, sourceS: 5, media: "video" });
    expect(byId("t")).toMatchObject({ media: "text", label: "Merhaba", sourceS: null });
  });

  it("names a track's lane by its own lane number or its kind", () => {
    expect([trackLaneId({ kind: "dialogue" }), trackLaneId({ kind: "music" }), trackLaneId({ kind: "ambience" }), trackLaneId({ kind: "sfx", lane: 5 })])
      .toEqual(["A1", "A2", "A3", "A5"]);
  });

  it("only lets audio go to audio lanes and pictures to upper video lanes", () => {
    expect(laneAccepts({ media: "audio" }, BASE_AUDIO[1])).toBe(true);
    expect(laneAccepts({ media: "audio" }, V1)).toBe(false);
    expect(laneAccepts({ media: "image" }, V1)).toBe(false);
    expect(laneAccepts({ media: "text" }, { id: "V2", video: true, n: 2 })).toBe(true);
  });
});

describe("snapping, moving and trimming", () => {
  const pts = snapPoints(lay, clips, [6.5], new Set(["track:t1"]));
  const c = byId("t1");

  it("collects shot cuts, band edges, other clips and the playhead", () => {
    expect(pts).toEqual(expect.arrayContaining([0, 4, 8, 12, 6.5, 9, 11]));
    expect(pts).not.toContain(5);                                     // sürüklenen klibin kendi kenarı değil
    expect(snapTo(3.93, pts, 0.1)).toEqual({ t: 4, at: 4 });
    expect(snapTo(3.5, pts, 0.1)).toEqual({ t: 3.5, at: null });
  });

  it("moves a clip and snaps whichever edge is closer", () => {
    expect(moveBy(c, 1.45, pts, 0.1)).toEqual({ start: 2.5, end: 6.5, at: 6.5 });   // son kenar oynatma kafasına
    expect(moveBy(c, 2.95, pts, 0.1)).toEqual({ start: 4, end: 8, at: 4 });
    expect(moveBy(c, -5).start).toBe(0);
  });

  it("trims within the source and keeps a minimum length", () => {
    expect(trimBy(c, "l", -2)).toMatchObject({ start: 1, inS: 0 });                    // kaynağın başından öteye uzamaz
    expect(trimBy(c, "l", 1)).toMatchObject({ start: 2, inS: 1, end: 5 });
    expect(trimBy(c, "r", 3).end).toBe(5);                                             // 4 sn'lik dosyanın sonu
    expect(trimBy(c, "r", -10).end).toBeCloseTo(1.1);
    const text = byId("t");
    expect(trimBy(text, "r", 5).end).toBe(16);                                         // metin kaynağa bağlı değil
    expect(trimBy(text, "l", -3)).toMatchObject({ start: 6, inS: 0 });
  });

  it("splits a clip so the second half continues the source", () => {
    expect(splitAt(byId("o1"), 10)).toEqual({ left: { end: 10 }, right: { start: 10, end: 11, inS: 2 } });
    expect(splitAt(byId("t"), 10)?.right.inS).toBe(0);
    expect(splitAt(byId("o1"), 9.05)).toBeNull();
  });
});

describe("payloads", () => {
  const t = track({});

  it("turns a timeline position into a sequence-relative track change", () => {
    const body = trackPayload(t, { start: 9, end: 11, inS: 0.5 }, { id: "A4", video: false, n: 4, track: "music" }, lay);
    expect(body).toEqual({ start_s: 1, end_s: 3, in_s: 0.5, sequence_id: "q2", lane: 4, kind: "music" });
    expect(trackPayload(t, { start: 2, end: 6, inS: 0, openEnd: true }, BASE_AUDIO[2], lay)).toEqual({ start_s: 2, end_s: null, in_s: 0 });
    expect(trackBefore(t)).toEqual({ start_s: 1, end_s: null, in_s: 0, sequence_id: "q1", lane: null, kind: "sfx" });
    expect(kindForLane("ambience", BASE_AUDIO[2])).toBe("ambience");
  });

  it("turns a position into an overlay change", () => {
    expect(overlayPayload("q2", { start: 2, end: 3.5, inS: 1 }, { id: "V3", video: true, n: 3 }, lay, "video"))
      .toEqual({ start_s: 2, duration_s: 1.5, lane: 3, in_s: 1, sequence_id: "q1" });
    expect(bandAt(30, lay)?.id).toBe("q2");
  });
});

describe("edited shots on V1", () => {
  it("shortens a trimmed or sped-up shot and overlaps a transition", () => {
    const e = { transition: null, trim_in: 1, trim_out: 0.5, speed: 2, gain_db: 0, muted: false };
    expect(shotLength(scene("x", "S", 4, "q", e))).toBe(1.25);
    const withFade = layout([scene("a", "A", 4, "q"), scene("b", "B", 4, "q", { ...e, trim_in: 0, trim_out: 0, speed: 1, transition: { type: "fade", duration: 1 } })], []);
    expect(withFade.shots.map((s) => [s.start, s.end])).toEqual([[0, 4], [3, 7]]);
    expect(withFade.shots[1].trans).toEqual({ type: "fade", duration: 1 });
  });
});

describe("history", () => {
  it("undoes and redoes in order and clears the redo stack on a new change", async () => {
    const log: string[] = [];
    const cmd = (n: string) => ({ label: n, undo: async () => { log.push(`-${n}`); }, redo: async () => { log.push(`+${n}`); } });
    const h = new History();
    h.push(cmd("a")); h.push(cmd("b"));
    expect(h.nextUndo).toBe("b");
    await h.undo(); await h.undo(); await h.redo();
    expect(log).toEqual(["-b", "-a", "+a"]);
    expect(h.nextRedo).toBe("b");
    h.push(cmd("c"));
    expect(h.canRedo).toBe(false);
    expect(await new History().undo()).toBeNull();
  });

  it("undoes a composed command in reverse", async () => {
    const log: string[] = [];
    const c = compose("böl", [
      { label: "kısalt", undo: async () => { log.push("uzat"); }, redo: async () => { log.push("kısalt"); } },
      { label: "kopya", undo: async () => { log.push("sil"); }, redo: async () => { log.push("geri"); } },
    ]);
    await c.undo(); await c.redo();
    expect(log).toEqual(["sil", "uzat", "kısalt", "geri"]);
  });
});

export type { EditClip };

describe("waveform", async () => {
  const { wavePath, mediaKey } = await import("@/components/timeline/Waveform");
  it("draws the clip's window of the source, at most maxCols columns", () => {
    const peaks = Array.from({ length: 400 }, (_, i) => (i < 200 ? 10 : 90));    // 10 sn, 40/sn
    const first = wavePath(peaks, 40, 0, 2)!;                                        // ilk 2 sn: sessiz kısım
    expect(first.cols).toBe(80);
    expect(first.d.startsWith("M0.5 45.2V54.8")).toBe(true);
    const later = wavePath(peaks, 40, 6, 2, 20)!;                                     // giriş noktası 6 sn: yüksek kısım
    expect(later.cols).toBe(20);
    expect(later.d).toContain("V93.2");
    expect(wavePath(peaks, 40, 20, 1)).toBeNull();                                   // kaynağın dışında
    expect(mediaKey("/api/media?key=uploads/tracks/p/a.wav")).toBe("uploads/tracks/p/a.wav");
    expect(mediaKey(null)).toBeNull();
  });
});
