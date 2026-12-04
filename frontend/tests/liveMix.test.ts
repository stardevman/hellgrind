import { describe, expect, it } from "vitest";
import { cleanUrl, fadeAt, liveOverlays, livePlan, overlayLevel, planKey, sameShots, slice } from "@/lib/liveMix";
import { layout, type Overlay } from "@/lib/timeline";
import type { Film, Scene, Sequence, TimelineTrack } from "@/lib/types";

const shot = (code: string, duration_s: number, over = {}) => ({ id: code, scene_code: code, sequence_id: "q2", duration_s, tracks: [], final_url: `/${code}.mp4`,
  in_cut: true, edit: null, ...over } as unknown as Scene);
const track = (id: string, over = {}) => ({ id, sequence_id: "q2", kind: "sfx", source: "upload", mood: null, filename: `${id}.wav`, duration_s: 2, url: `/${id}.wav`,
  start_s: 1, end_s: null, gain_db: -3, fade_in_s: 0, fade_out_s: 0, is_active: true, ...over } as TimelineTrack);
const setup = (tracks: TimelineTrack[], shots = [shot("S001", 6, { sequence_id: "q1" }), shot("S002", 4), shot("S003", 5)]) => layout(shots,
  [{ id: "q1", code: "SEQ01", title: "", tracks: [] }, { id: "q2", code: "SEQ02", title: "", tracks }] as unknown as Sequence[]);
const film = (codes = ["S001", "S002", "S003"]): Film => ({ url: "/f.mp4", cut: {
  clips: [{ scene_code: "S001", in_s: 0, out_s: 6.042 }, { scene_code: "S002", in_s: 6.042, out_s: 10.042 }, { scene_code: "S003", in_s: 10.042, out_s: 15.042 }]
    .filter((c) => codes.includes(c.scene_code)),
  sequences: [{ code: "SEQ01", title: "", in_s: 0, out_s: 6.042 }, { code: "SEQ02", title: "", in_s: 6.042, out_s: 15.042 }] } });
const none = new Set<string>();

describe("livePlan", () => {
  it("puts a sound where the next film will have it, to the frame", () => {
    const p = livePlan(setup([track("laugh", { start_s: 2.5, in_s: 0.4 })]), film(), none);
    expect(p.sounds).toHaveLength(1);
    expect(p.sounds[0]).toMatchObject({ inS: 0.4, gainDb: -3, voice: false });
    expect(p.sounds[0].start).toBeCloseTo(8.542, 3);              // sekansın filmdeki gerçek başı (6,042), yuvarlanmış süre değil
    expect(p.sounds[0].end).toBeCloseTo(10.142, 3);
    expect(p.clock(7)).toBe(7);
  });
  it("leaves out what the film leaves out", () => {
    const lay = setup([track("off", { enabled: false }), track("quiet"), track("mood", { source: "procedural", url: null, kind: "music" }), track("amb", { lane: 4 }), track("talk", { kind: "dialogue" })]);
    const keys = (m: string[]) => livePlan(lay, film(), new Set(m)).sounds.map((s) => s.key).sort();
    expect(keys([])).toEqual(["amb", "quiet", "talk"]);
    expect(keys(["A3", "A4"])).toEqual(["talk"]);
  });
  it("follows the timeline when shots were moved or cut", () => {
    const lay = setup([track("a")]);
    expect(sameShots(lay, film())).toBe(true);
    const old = film(["S001", "S003"]);
    expect(sameShots(lay, old)).toBe(false);
    const p = livePlan(lay, old, none);
    expect(p.sounds[0].start).toBe(7);
    expect(p.clock(11.042)).toBeCloseTo(11, 3);
  });
  it("plays a shot's own sound only when it has one", () => {
    const shots = [shot("S001", 6, { sequence_id: "q1" }), shot("S002", 4, { tracks: [{ id: "d", kind: "dialogue", start_offset_s: 0, text: "x" }] }), shot("S003", 5)];
    const own = livePlan(setup([], shots), film(), none).sounds;
    expect(own.map((s) => [s.key, s.url, s.start, s.voice])).toEqual([["shot:S002", "/S002.mp4", 6.042, true]]);
  });
  it("changes its key when a sound moves", () => {
    const key = (start_s: number) => planKey(livePlan(setup([track("a", { start_s })]), film(), none));
    expect(key(1)).toBe(key(1));
    expect(key(1)).not.toBe(key(1.042));
  });
});

describe("playing a part of a sound", () => {
  const s = { key: "a", url: "/a", start: 10, end: 14, inS: 1, rate: 1, gainDb: 0, fadeIn: 1, fadeOut: 2, voice: false };
  it("waits, joins in the middle, or is over", () => {
    expect(slice(s, 8)).toEqual({ wait: 2, offset: 1, length: 4 });
    expect(slice(s, 11.5)).toEqual({ wait: 0, offset: 2.5, length: 2.5 });
    expect(slice(s, 14)).toBeNull();
  });
  it("fades in and out", () => {
    expect([10, 10.5, 11.5, 13, 14].map((t) => fadeAt(s, t))).toEqual([0, 0.5, 1, 0.5, 0]);
  });
});

describe("upper lanes over the film", () => {
  const clip = (id: string, over = {}) => ({ id, sequence_id: "q2", lane: 2, start_s: 1, duration_s: 2, filename: null, media: "image", url: "/a.png", thumb_url: null,
    props: { opacity: 0.8, x: 0.5, y: 0.5, fade_in_s: 0.5, fade_out_s: 0 }, ...over } as Overlay);
  it("puts a clip where the next film will have it, the higher lane on top", () => {
    const items = liveOverlays(setup([]), film(), [clip("top", { lane: 3 }), clip("a"), clip("off", { enabled: false }), clip("gone", { lane: 4 })], new Set(["V4"]));
    expect(items.map((i) => i.overlay.id)).toEqual(["a", "top"]);
    expect(items[0].start).toBeCloseTo(7.042, 3);
    expect(items[0].end).toBeCloseTo(9.042, 3);
  });
  it("fades like the film, but stays visible while edited on a still frame", () => {
    const c = { overlay: clip("a"), start: 10, end: 12 };
    expect(overlayLevel(c, 9.9)).toBeNull();
    expect(overlayLevel(c, 10.25)).toBeCloseTo(0.4, 3);
    expect(overlayLevel(c, 11)).toBeCloseTo(0.8, 3);
    expect(overlayLevel(c, 10, true)).toBe(0.8);
    expect(overlayLevel(c, 12)).toBeNull();
  });
  it("needs a picture without the old clips", () => {
    const f = film(), old = { ...f, cut: { ...f.cut, overlays: [{ id: "a" }] } };
    expect(cleanUrl(f)).toBe("/f.mp4");
    expect(cleanUrl(old)).toBeNull();
    expect(cleanUrl({ ...old, clean_url: "/v1.mp4" })).toBe("/v1.mp4");
  });
});
