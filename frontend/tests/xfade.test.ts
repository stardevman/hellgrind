import { describe, expect, it } from "vitest";
import { TRANSITIONS } from "@/components/timeline/TransitionMenu";
import type { TransitionType } from "@/lib/types";
import { xfade } from "@/lib/xfade";

/* Formüller FFmpeg 7.1'in xfade'iyle piksel piksel karşılaştırıldı (256×144, 11 geçiş, 10 an: en büyük fark 1/255). Burada o
   davranışın bozulmadığı küçük karelerle sınanır. */
const W = 32, H = 18, N = W * H * 4;
const fill = (f: (x: number, y: number) => [number, number, number]) => {
  const d = new Uint8ClampedArray(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d.set([...f(x, y), 255], (y * W + x) * 4);
  return d;
};
const A = fill((x) => [200, x * 4, 0]), B = fill((x, y) => [0, y * 8, 180]);
const at = (type: TransitionType, p: number) => { const out = new Uint8ClampedArray(N); xfade(type, A, B, out, W, H, p); return out; };
const px = (d: Uint8ClampedArray, x: number, y: number) => [...d.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
const gap = (p: Uint8ClampedArray, q: Uint8ClampedArray) => p.reduce((s, v, i) => s + Math.abs(v - q[i]), 0) / N;       // ortalama fark

describe("xfade preview", () => {
  it.each(TRANSITIONS.map((t) => t.id))("%s starts on the outgoing shot and moves towards the incoming one", (type) => {
    expect(gap(at(type, 0), A)).toBeLessThan(4);             // sağa silme ilk sütunu baştan değiştirir (FFmpeg de öyle)
    const end = at(type, 0.999);
    expect(gap(end, B)).toBeLessThan(gap(end, A) * 0.2);
    expect(end[3]).toBe(255);
  });

  it("mixes linearly in a cross fade and passes through black or white", () => {
    expect(px(at("fade", 0.25), 10, 9)).toEqual([150, 30, 45].map((v, i) => (i === 1 ? Math.round(0.75 * 40 + 0.25 * 72) : v)));
    expect(px(at("fadeblack", 0.25), 10, 9)).toEqual([100, 20, 0]);      // montaj: ilk yarıda söner, ortada zemin, sonra açılır
    expect(px(at("fadeblack", 0.5), 10, 9)).toEqual([0, 0, 0]);
    expect(px(at("fadewhite", 0.5), 10, 9)).toEqual([255, 255, 255]);
    expect(px(at("fadeblack", 0.75), 10, 9)).toEqual([0, 36, 90]);
  });

  it("wipes, slides and zooms where the film does", () => {
    const wipe = at("wipeleft", 0.5);
    expect(px(wipe, 4, 9)).toEqual(px(A, 4, 9));                       // sınır sağdan sola gider
    expect(px(wipe, 28, 9)).toEqual(px(B, 28, 9));
    const slide = at("slideleft", 0.5);
    expect(px(slide, 0, 9)).toEqual(px(A, 16, 9));                     // önceki sola kayar, sonraki arkasından gelir
    expect(px(slide, 20, 9)).toEqual(px(B, 4, 9));
    expect(px(at("zoomin", 0.49), 0, 0)).toEqual(px(A, 16, 9));        // önceki karenin ortasına yakınlaşır
  });
});
