import { describe, expect, it } from "vitest";
import { assembleQuery, filmBadge, filmLine } from "@/lib/filmState";
import { sameFrame, shotLength, shotWindow } from "@/lib/timeline";
import type { FilmState, Scene } from "@/lib/types";

const idle: FilmState = { updating: false, since: null, error: null, waiting: false };
const shots = [{ scene_code: "S001_SH01", status: "done" }, { scene_code: "S002_SH01", status: "generating" }] as unknown as Scene[];

describe("filmLine", () => {
  it("says nothing when the film matches the cut", () => {
    expect(filmLine(idle, "final", shots)).toBeNull();
    expect(filmLine(undefined, "final", shots)).toBeNull();
  });

  it("shows the film being rebuilt and for how long", () => {
    expect(filmLine({ ...idle, updating: true, since: 1000 }, "final", shots, 1_067_000)).toEqual({ tone: "work", text: "Film güncelleniyor", detail: "1:07" });
    expect(filmLine({ ...idle, updating: true, since: 1000 }, "draft", shots, 999_000)).toMatchObject({ text: "Kaba kurgu güncelleniyor", detail: "0:00" });
  });

  it("tells why the last change did not reach the film", () => {
    const x = filmLine({ ...idle, error: "FFmpeg: hata" }, "final", shots)!;
    expect(x).toMatchObject({ tone: "bad", detail: "FFmpeg: hata" });
    expect(x.text).toContain("filme girmedi");
  });

  it("names the unfinished shots the film is waiting for, a few of them", () => {
    const x = filmLine({ ...idle, waiting: true }, "final", shots)!;
    expect(x).toMatchObject({ tone: "wait", detail: "S002_SH01" });
    expect(x.text).toContain("1 çekim bitmedi");
    expect(filmLine({ ...idle, waiting: true }, "final", [shots[0]])).toEqual({ tone: "wait", text: "Son değişiklikler henüz filmde değil" });
    const many = Array.from({ length: 30 }, (_, i) => ({ scene_code: `S${i}`, status: "generating", in_cut: i !== 0 })) as unknown as Scene[];
    expect(filmLine({ ...idle, waiting: true }, "final", many)!.detail).toBe("S1, S2, S3, S4, S5, S6 ve 23 çekim daha");      // S0 filmde değil
  });
});

describe("filmBadge", () => {
  const at = (st: Partial<FilmState>) => filmLine({ ...idle, ...st }, "final", shots);
  it("is one short line in the edit page's header", () => {
    expect(filmBadge(null, "final", 12)).toEqual({ tone: "", text: "Film 00:00:12:00" });
    expect(filmBadge(null, "final", null)).toEqual({ tone: "", text: "Film henüz yok" });
    expect(filmBadge(at({ waiting: true }), "final", null)).toEqual({ tone: "", text: "Film henüz yok" });
    expect(filmBadge(at({ waiting: true }), "final", 12)).toEqual({ tone: "wait", text: "Film eski" });
    expect(filmBadge(at({ error: "FFmpeg: hata" }), "final", null)).toEqual({ tone: "bad", text: "Film birleştirilemedi" });
    expect(filmBadge(at({ updating: true, since: 1 }), "final", 12)).toEqual({ tone: "work", text: "Film güncelleniyor" });
  });
});

describe("assembleQuery", () => {
  const wait = filmLine({ ...idle, waiting: true }, "final", shots);
  it("does not re-grade the shots when a change is only being brought into the film that exists", () => {
    expect(assembleQuery("final", wait, true)).toBe("?rematch=false");
    expect(assembleQuery("final", wait, false)).toBe("");
    expect(assembleQuery("final", null, true)).toBe("");
    expect(assembleQuery("draft", wait, true)).toBe("?kind=draft");
  });
});

describe("the shot's window in its own clip", () => {
  const sc = (edit?: Partial<NonNullable<Scene["edit"]>>) => ({ duration_s: 4, edit: edit && { transition: null, trim_in: 0, trim_out: 0, speed: 1, gain_db: 0, muted: false, ...edit } }) as unknown as Scene;
  it("follows trims and speed like the film does", () => {
    expect(shotWindow(sc())).toEqual({ from: 0, to: 4, speed: 1 });
    expect(shotWindow(sc({ trim_in: 1, trim_out: 0.5, speed: 2 }))).toEqual({ from: 1, to: 3.5, speed: 2 });
    expect(shotWindow(sc({ trim_in: 1 }), 6)).toEqual({ from: 1, to: 6, speed: 1 });                // klibin gerçek süresi
    expect(shotLength(sc({ trim_in: 1, trim_out: 0.5, speed: 2 }))).toBe(1.25);
    expect(shotLength(sc({ trim_in: 9 }))).toBeCloseTo(0.2);
  });
});

describe("sameFrame", () => {
  const before = [{ scene_code: "A", in_s: 0, out_s: 4 }, { scene_code: "B", in_s: 4, out_s: 8 }, { scene_code: "C", in_s: 8, out_s: 12 }];
  it("keeps the watched frame when the film is rebuilt", () => {
    const faded = [{ scene_code: "A", in_s: 0, out_s: 4 }, { scene_code: "B", in_s: 3.5, out_s: 7.5 }, { scene_code: "C", in_s: 7.5, out_s: 11.5 }];
    expect(sameFrame(9, before, faded)).toBe(8.5);                                  // C'nin 1. saniyesi
    expect(sameFrame(2, before, faded)).toBe(2);
    expect(sameFrame(12.5, before, faded)).toBeCloseTo(11.499);                     // filmin sonunda kalır
  });
  it("stays at the same second when that shot left the film", () => {
    expect(sameFrame(5, before, [before[0], { scene_code: "C", in_s: 4, out_s: 8 }])).toBe(5);
    expect(sameFrame(5, [], [])).toBe(5);
  });
});
