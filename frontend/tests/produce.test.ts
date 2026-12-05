import { describe, expect, it } from "vitest";
import { cameraPatch, isStill, motionPatch, produceState } from "@/lib/produce";
import type { Scene } from "@/lib/types";

const cam = { shot: "wide", side: 0, angle: "high", lens_mm: 24, movement: "pan", manual: true };
const shot = (x: Partial<Scene> = {}) => ({ camera: cam, video_opts: null, status: "pending", missing: [], final_url: null, method: "generate", ...x }) as unknown as Scene;

describe("Durağan / Hareketli", () => {
  it("still means both: the camera is fixed and the video ends on the uploaded picture", () => {
    expect(isStill(shot())).toBe(false);
    expect(isStill(shot({ camera: { ...cam, movement: "static" } }))).toBe(false);
    expect(isStill(shot({ camera: { ...cam, movement: "static" }, video_opts: { end_frame: "start" } } as Partial<Scene>))).toBe(true);
  });

  it("changes only the movement of the camera", () => {
    expect(motionPatch(shot(), true)).toEqual({ camera: { shot: "wide", angle: "high", lens_mm: 24, movement: "static" }, video_end_frame: "start" });
    expect(cameraPatch(shot({ camera: { ...cam, side: -30 } }), "tilt").camera).toEqual({ shot: "wide", angle: "high", lens_mm: 24, side: -30, movement: "tilt" });
  });

  it("goes back to the movement the shot had before", () => {
    const still = shot({ camera: { ...cam, movement: "static" } });
    expect(motionPatch(still, false, "pan")).toMatchObject({ camera: { movement: "pan" }, video_end_frame: "auto" });
    expect(motionPatch(still, false)).toMatchObject({ camera: { movement: "dolly_in" } });
    expect(motionPatch(shot(), false)).toMatchObject({ camera: { movement: "pan" } });
  });
});

describe("produceState", () => {
  const on = { frozen: false, lint: "block" };
  const asset = (status: string) => ({ id: "a", type: "character", name: "Sincap", status });
  it("is one enabled button when nothing is in the way", () => {
    expect(produceState(shot(), on)).toEqual({ label: "Videoyu üret", enabled: true, stop: null, text: "" });
    expect(produceState(shot({ status: "done", final_url: "/x" }), on).label).toBe("Bu sahneyi baştan üret");
    expect(produceState(shot({ status: "generating" }), on)).toMatchObject({ label: "Üretiliyor…", enabled: false });
    expect(produceState(shot({ status: "pending", queued: true, final_url: "/x" } as Partial<Scene>), on)).toMatchObject({ label: "Üretiliyor…", enabled: false });
    expect(produceState(shot({ status: "pending", queued: false } as Partial<Scene>), on).enabled).toBe(true);
    expect(produceState(shot({ status: "done", final_url: "/x", upscaling: true } as Partial<Scene>), on)).toMatchObject({ label: "Büyütülüyor…", enabled: false });
  });
  it("tells an approved but unlocked picture from a missing one", () => {
    expect(produceState(shot({ missing: [asset("still_approved")] } as Partial<Scene>), on)).toMatchObject({ enabled: false, stop: "still" });
    expect(produceState(shot({ missing: [asset("still_approved"), asset("draft")] } as Partial<Scene>), on)).toMatchObject({ enabled: false, stop: "asset" });
    expect(produceState(shot({ missing: [asset("draft")] } as Partial<Scene>), { ...on, lint: "warn" }).enabled).toBe(true);
  });
  it("never offers the normal button while production is stopped or the engine is gone", () => {
    expect(produceState(shot({ method: "external", final_url: "/x" } as Partial<Scene>), on)).toMatchObject({ enabled: false, stop: "detail", text: "Bu çekim yüklediğin hazır videoyu kullanıyor." });
    expect(produceState(shot(), { ...on, frozen: true })).toMatchObject({ enabled: false, stop: "frozen" });
    expect(produceState(shot({ engine_disabled: true } as Partial<Scene>), on)).toMatchObject({ enabled: false, stop: "detail" });
  });
});
