/* Geçiş önizlemesi: montajdaki FFmpeg xfade geçişlerinin aynısı, küçük bir karede (vf_xfade.c'nin formülleri). Geçiş
   menüsünde iki çekimin gerçek kareleriyle anında oynar; film yeniden birleşince aynı görüntü filme girer. Saf fonksiyon
   (tests/xfade.test.ts). */
import type { TransitionType } from "./types";

const smoothstep = (lo: number, hi: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};
const f32 = Math.fround;
/** FFmpeg'in dağılma dokusu (32 bit kayan noktayla: aynı noktalar aynı anda değişir). */
const noise = (x: number, y: number) => {
  const r = f32(f32(Math.sin(f32(f32(x * f32(12.9898)) + f32(y * f32(78.233))))) * f32(43758.545));
  return r - Math.floor(r);
};

/** Önceki (a) ve sonraki (b) kareyi `p` anında (0 = geçişin başı, 1 = sonu) karıştırıp `out`'a yazar; hepsi w×h RGBA. */
export function xfade(type: TransitionType, a: Uint8ClampedArray, b: Uint8ClampedArray, out: Uint8ClampedArray, w: number, h: number, p: number): void {
  const g = 1 - Math.min(1, Math.max(0, p));          // FFmpeg'in "progress"i: 1 (yalnızca a) → 0 (yalnızca b)
  const bg = type === "fadewhite" ? 255 : 0;
  const zoom = smoothstep(0.5, 1, g), zoomMix = smoothstep(0, 0.5, g);
  const radius = Math.hypot(Math.trunc(w / 2), Math.trunc(h / 2));
  const wipe = Math.trunc(w * (type === "wiperight" ? p : g)), slide = Math.trunc((type === "slideright" ? 1 : -1) * g * w);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      let ka = 0, kb = 0, kbg = 0;                                              // a, b ve zemin renginin payı
      let ia = i, ib = i;                                                       // karelerden okunan nokta
      switch (type) {
        case "fadeblack": case "fadewhite":                                     // ilk yarıda a söner, ikinci yarıda b açılır (join.py, DIPS)
          ka = Math.max(0, 2 * g - 1); kb = Math.max(0, 1 - 2 * g); kbg = 1 - ka - kb; break;
        case "dissolve": kb = noise(x, y) * 2 + g * 2 - 1.5 >= 0.5 ? 0 : 1; ka = 1 - kb; break;
        case "wipeleft": kb = x > wipe ? 1 : 0; ka = 1 - kb; break;
        case "wiperight": ka = x > wipe ? 1 : 0; kb = 1 - ka; break;
        case "slideleft": case "slideright": {
          const zx = slide + x;
          if (zx >= 0 && zx < w) { kb = 1; ib = (y * w + zx) * 4; }
          else { ka = 1; ia = (y * w + ((zx % w) + w) % w) * 4; }
          break;
        }
        case "smoothleft": kb = smoothstep(0, 1, 1 + x / w - g * 2); ka = 1 - kb; break;
        case "circleopen": ka = smoothstep(0, 1, Math.hypot(x - Math.trunc(w / 2), y - Math.trunc(h / 2)) / radius + (g - 0.5) * 3); kb = 1 - ka; break;
        case "zoomin": {
          const u = Math.ceil((0.5 + (x / w - 0.5) * zoom) * (w - 1)), v = Math.ceil((0.5 + (y / h - 0.5) * zoom) * (h - 1));
          ia = (v * w + u) * 4; ka = zoomMix; kb = 1 - ka; break;
        }
        default: ka = g; kb = 1 - g;                                            // fade
      }
      for (let c = 0; c < 3; c++) out[i + c] = ka * a[ia + c] + kb * b[ib + c] + kbg * bg;
      out[i + 3] = 255;
    }
  }
}
