/* Canlı filmin oynatıcısı (plan: lib/liveFilm.ts). İzleyicinin <video> öğesi gibi davranır (Playback), içinde üç video taşır:
   ekrandaki, geçişteki öteki ve sıradaki. Sıradaki klip önceden yüklenip ilk karesinde bekler, böylece kesmede takılmaz. Geçişte iki
   video montajın formülüyle (lib/xfade) tuvalde karışır. Sessizdir: sesleri useLiveMix aynı saatten çalar. */
import { clipTime, keepPlace, LIVE, liveAt, type LiveShot } from "@/lib/liveFilm";
import { xfade } from "@/lib/xfade";
import type { TransitionType } from "@/lib/types";

/** İzleyicinin, seslerin ve üst izlerin videodan kullandığı kısım: <video> öğesi de canlı film de buna uyar. */
export interface Playback {
  currentTime: number;
  readonly duration: number; readonly paused: boolean; readonly seeking: boolean; readonly readyState: number;
  play(): Promise<void>; pause(): void;
  getAttribute(name: string): string | null;
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

const W = 960, H = 540;                 // geçişin hesaplandığı kare
const STEP = 1 / 24;                    // geçiş film karesi kadar sık hesaplanır
const DRIFT = 0.15;                     // oynarken klip saatten bundan çok ayrılırsa sarılır
const NEAR = 0.02;                      // dururken aranan kare

interface Slot { v: HTMLVideoElement; id: string | null; url: string | null; used: number; broken: boolean }

export class LivePlayer implements Playback {
  readonly root = document.createElement("div");
  private slots: Slot[] = [];
  private canvas = document.createElement("canvas");
  private view: CanvasRenderingContext2D | null;
  private pad: CanvasRenderingContext2D | null;
  private out: ImageData | null;
  private bus = new EventTarget();
  private shots: LiveShot[] = [];
  private pos = 0;
  private last = 0;
  private raf = 0;
  private drawn = "";                   // tuvaldeki karenin kimliği
  private shown: CanvasImageSource | null = null;
  private ready = false;                // saatin karesi ekranda
  private fresh = true;                 // ilk kare daha gelmedi
  duration = 0;
  paused = true;
  seeking = false;

  constructor() {
    this.root.className = "live-film";
    for (let i = 0; i < 3; i++) {
      const v = document.createElement("video");
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.tabIndex = -1;
      const slot: Slot = { v, id: null, url: null, used: 0, broken: false };
      v.addEventListener("error", () => { if (slot.url) slot.broken = true; });
      v.addEventListener("loadedmetadata", () => {      // montajla aynı: çok yakın oran kareyi doldurur (app/post/join.py, fit)
        v.style.objectFit = Math.abs(v.videoWidth / v.videoHeight / (16 / 9) - 1) <= 0.04 ? "cover" : "contain";
      });
      this.slots.push(slot);
      this.root.append(v);
    }
    this.canvas.width = W; this.canvas.height = H;
    this.root.append(this.canvas);
    const pad = document.createElement("canvas");
    pad.width = W; pad.height = H;
    this.view = this.canvas.getContext("2d");
    this.pad = pad.getContext("2d", { willReadFrequently: true });
    this.out = this.view?.createImageData(W, H) ?? null;
  }

  // ---------- <video> gibi ----------
  get currentTime() { return this.pos; }
  set currentTime(t: number) { this.pos = Math.max(0, Math.min(t, this.duration)); this.seeking = true; this.ready = false; }
  get readyState() { return this.ready ? 4 : this.shots.length ? 1 : 0; }
  getAttribute(name: string) { return name === "src" ? LIVE : null; }
  addEventListener(type: string, fn: () => void) { this.bus.addEventListener(type, fn); }
  removeEventListener(type: string, fn: () => void) { this.bus.removeEventListener(type, fn); }
  private emit(type: string) { this.bus.dispatchEvent(new Event(type)); }
  async play() {
    if (!this.paused) return;
    if (this.pos >= this.duration - 0.05) this.currentTime = 0;
    this.paused = false;
    this.emit("play");
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.emit("pause");
  }
  /** Ekrandaki kare (video değişirken altta tutulur). */
  frame(): CanvasImageSource | null { return this.shown; }

  // ---------- kurgu ----------
  setShots(shots: LiveShot[], duration: number) {
    const first = !this.shots.length;
    if (!first) this.pos = keepPlace(this.pos, this.shots, shots);
    this.shots = shots;
    this.duration = duration;
    this.drawn = "";
    if (!first) this.emit("durationchange");
  }

  private unload = 0;
  attach(parent: HTMLElement) {
    window.clearTimeout(this.unload);
    parent.append(this.root);
    this.last = performance.now();
    document.addEventListener("visibilitychange", this.hide);
    const tick = (now: number) => { this.raf = requestAnimationFrame(tick); this.tick(now); };
    this.raf = requestAnimationFrame(tick);
  }
  /** Ekrandan kalkar; yeniden bağlanmazsa klipler kısa süre sonra bırakılır (son kare o ana dek tutulabilir). */
  detach() {
    cancelAnimationFrame(this.raf);
    document.removeEventListener("visibilitychange", this.hide);
    for (const s of this.slots) s.v.pause();
    this.root.remove();
    this.unload = window.setTimeout(() => {
      for (const s of this.slots) { s.id = s.url = null; s.v.removeAttribute("src"); s.v.load(); }
      this.fresh = true; this.ready = false;
    }, 1000);
  }
  private hide = () => { if (document.hidden) this.pause(); };      // gizli sekmede kare çizilmez: ses tek başına ilerlemesin

  private slot(shot: LiveShot, keep: ReadonlySet<string>): Slot {
    let s = this.slots.find((x) => x.id === shot.id && x.url === shot.url);
    if (!s) {
      s = this.slots.filter((x) => !x.id || !keep.has(x.id) || x.id === shot.id).sort((a, b) => a.used - b.used)[0];
      s.v.pause();
      s.id = shot.id; s.url = shot.url; s.broken = false;
      s.v.src = shot.url;
    }
    s.used = performance.now();
    return s;
  }
  /** Klibi saatteki karesine getirir; karesi ekrana konabiliyorsa true. */
  private follow(s: Slot, shot: LiveShot, run: boolean): boolean {
    const v = s.v;
    if (s.broken) return true;                          // açılamayan klip filmi durdurmaz
    if (v.readyState < 1) return false;
    const want = Math.min(clipTime(shot, this.pos), Math.max(0, (v.duration || Infinity) - 0.03));
    const over = v.ended || v.currentTime >= (v.duration || Infinity) - 0.04;
    if (v.playbackRate !== shot.speed) v.playbackRate = shot.speed;
    if (!v.seeking && Math.abs(v.currentTime - want) > (run ? DRIFT * Math.max(1, shot.speed) : NEAR)) v.currentTime = want;
    if (run && v.paused && !v.seeking && !over) void v.play().catch(() => {});
    else if (!run && !v.paused) v.pause();
    return v.readyState >= 2 && !v.seeking;
  }

  private tick(now: number) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (!this.shots.length) return;
    if (!this.paused && this.ready) this.pos = Math.min(this.duration, this.pos + dt);
    const { i, mix } = liveAt(this.shots, this.pos);
    const cur = this.shots[i], prev = mix ? this.shots[i - 1] : null, next = this.shots[i + 1];
    const keep = new Set([cur.id, ...(prev ? [prev.id] : []), ...(next ? [next.id] : [])]);
    const a = this.slot(cur, keep), b = prev && this.slot(prev, keep);
    const run = !this.paused && this.ready;
    const okA = this.follow(a, cur, run), okB = !b || this.follow(b, prev!, run);
    if (next) this.follow(this.slot(next, keep), next, false);       // sıradaki ilk karesinde bekler
    this.ready = okA && okB;
    if (this.ready) {
      this.draw(a.v, b?.v ?? null, mix);
      for (const s of this.slots) if (s !== a && s !== b && !s.v.paused) s.v.pause();
      if (this.fresh) { this.fresh = false; this.seeking = false; this.emit("loadeddata"); this.emit("seeked"); }
      else if (this.seeking) { this.seeking = false; this.emit("seeked"); }
    }
    if (!this.paused && this.pos >= this.duration - 1e-3) { this.paused = true; this.emit("pause"); this.emit("ended"); }
  }

  private draw(a: HTMLVideoElement, b: HTMLVideoElement | null, mix?: { type: string; p: number }) {
    if (!mix || !b || !this.view || !this.pad || !this.out) {
      this.show(a);
      return;
    }
    const at = this.paused ? `${this.pos}` : `${Math.floor(this.pos / STEP)}`, key = `${a.src}|${mix.type}|${at}`;
    if (key !== this.drawn) {
      this.drawn = key;
      xfade(mix.type as TransitionType, this.pixels(b), this.pixels(a), this.out.data, W, H, mix.p);
      this.view.putImageData(this.out, 0, 0);
    }
    this.show(this.canvas);
  }
  private pixels(v: HTMLVideoElement): Uint8ClampedArray {
    const pad = this.pad!, fit = v.style.objectFit === "cover" ? Math.max : Math.min;
    pad.fillStyle = "#000";
    pad.fillRect(0, 0, W, H);
    if (v.videoWidth) {
      const k = fit(W / v.videoWidth, H / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k;
      pad.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
    }
    return pad.getImageData(0, 0, W, H).data;
  }
  private show(el: HTMLVideoElement | HTMLCanvasElement) {
    if (this.shown === el) return;
    this.shown = el;
    for (const x of [...this.slots.map((s) => s.v), this.canvas]) x.style.visibility = x === el ? "visible" : "hidden";
  }
}

/** Oynatıcının şu anki karesi: tuvale çizilecek öğe ve boyu; kare yoksa null. */
export function frameOf(p: Playback): { image: CanvasImageSource; w: number; h: number } | null {
  const el = p instanceof LivePlayer ? p.frame() : p as unknown as HTMLVideoElement;
  if (el instanceof HTMLCanvasElement) return { image: el, w: el.width, h: el.height };
  return el instanceof HTMLVideoElement && el.readyState >= 2 && el.videoWidth ? { image: el, w: el.videoWidth, h: el.videoHeight } : null;
}
