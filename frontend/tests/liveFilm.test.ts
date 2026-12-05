import { describe, expect, it } from "vitest";
import { clipTime, keepPlace, liveAt, liveCut } from "@/lib/liveFilm";
import { livePlan, sameShots } from "@/lib/liveMix";
import type { Scene, Sequence } from "@/lib/types";

const edit = (over = {}) => ({ transition: null, trim_in: 0, trim_out: 0, speed: 1, gain_db: 0, muted: false, ...over });
const shot = (id: string, duration_s: number, over = {}) => ({ id, scene_code: id, sequence_id: "q", duration_s, tracks: [], final_url: `/${id}.mp4`, draft_url: null,
  in_cut: true, edit: edit(), ...over }) as unknown as Scene;
const seqs = [{ id: "q", code: "SEQ01", title: "", tracks: [] }] as unknown as Sequence[];
const fade = { transition: { type: "fade", duration: 1 } };

describe("liveCut", () => {
  it("plays what the next film will have: order, trims, speed and transitions", () => {
    const c = liveCut([shot("A", 6), shot("B", 8, { edit: edit({ ...fade, trim_in: 1, speed: 2 }) }), shot("C", 4)], seqs, "final")!;
    expect(c.shots.map((s) => [s.id, s.start, s.end, s.from, s.speed])).toEqual([["A", 0, 6, 0, 1], ["B", 5, 8.5, 1, 2], ["C", 8.5, 12.5, 0, 1]]);
    expect(c.shots[1].trans).toEqual({ type: "fade", duration: 1 });
    expect(c.duration).toBe(12.5);
    expect(sameShots(c.lay, c.film)).toBe(true);                             // sesler ve üst izler aynı saatten
    expect(livePlan(c.lay, c.film, new Set()).clock(7)).toBe(7);
  });
  it("leaves out shots without a clip or taken out of the film, and uses drafts in the rough cut", () => {
    const list = [shot("A", 6), shot("B", 8, { final_url: null }), shot("C", 4, { in_cut: false }), shot("D", 5, { draft_url: "/d.mp4" })];
    expect(liveCut(list, seqs, "final")!.shots.map((s) => s.url)).toEqual(["/A.mp4", "/D.mp4"]);
    expect(liveCut(list, seqs, "draft")!.shots[1].url).toBe("/d.mp4");
    expect(liveCut([list[1]], seqs, "final")).toBeNull();
  });
});

describe("the moment on screen", () => {
  const { shots } = liveCut([shot("A", 6), shot("B", 8, { edit: edit(fade) })], seqs, "final")!;
  it("mixes two shots only inside the transition", () => {
    expect(liveAt(shots, 4.9)).toEqual({ i: 0 });
    expect(liveAt(shots, 5.25)).toEqual({ i: 1, mix: { type: "fade", p: 0.25 } });
    expect(liveAt(shots, 6)).toEqual({ i: 1 });
    expect([clipTime(shots[0], 5.25), clipTime(shots[1], 5.25), clipTime(shots[1], 2)]).toEqual([5.25, 0.25, 0]);
  });
  it("keeps the watched frame when the cut changes under it", () => {
    const plain = liveCut([shot("A", 6), shot("B", 8)], seqs, "final")!.shots;
    expect(keepPlace(8, plain, shots)).toBe(7);
    expect(keepPlace(3, plain, shots)).toBe(3);
    expect(keepPlace(13.9, plain, plain.slice(0, 1))).toBe(6);                // çekim çıktı: filmin sonunu aşmaz
  });
});
