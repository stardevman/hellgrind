"use client";
/* Anında dinlemenin çalan tarafı (plan: lib/liveMix.ts): filmin görüntüsü sessiz oynar, sesler Web Audio ile aynı saate dizilir.
   Anlatım sürerken müzik ve efektler kısılır (montajdaki ducking'in yaklaşığı); kesin düzey yeni film hazır olunca duyulur. */
import { useEffect, useRef, type RefObject } from "react";
import { fadeAt, planKey, slice, type LivePlan, type LiveSound } from "@/lib/liveMix";
import type { Playback } from "./LivePlayer";

const AHEAD = 12;                        // bu kadar saniye ilerideki sesler yüklenir ve dizilir
const DRIFT = 0.07;                      // görüntüyle ses bundan çok ayrılırsa (takılma, sarma) yeniden dizilir
const DUCK = 10 ** (-7 / 20);            // konuşurken fon
const MASTER = 10 ** (-3 / 20);          // bitmiş filmin düzeyine yakın
const CACHE_BYTES = 350 * 2 ** 20;       // çözülmüş sesler; aşılınca en uzun süredir çalınmayan atılır

interface Buf { data: Promise<AudioBuffer | null>; ready?: AudioBuffer | null; used: number }
let ctx: AudioContext | null = null;
const buffers = new Map<string, Buf>();

function load(c: AudioContext, url: string): Buf {
  let b = buffers.get(url);
  if (!b) {
    b = { used: 0, data: fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((x) => c.decodeAudioData(x)).catch(() => null) };     // sesi olmayan ya da okunamayan dosya sessiz geçer
    const own = b;
    void own.data.then((x) => { own.ready = x; });
    buffers.set(url, own);
  }
  b.used = Date.now();
  return b;
}

function trim() {
  const size = (b: Buf) => (b.ready ? b.ready.length * b.ready.numberOfChannels * 4 : 0);
  let total = [...buffers.values()].reduce((n, b) => n + size(b), 0);
  for (const [url, b] of [...buffers].sort((a, z) => a[1].used - z[1].used)) {
    if (total <= CACHE_BYTES || Date.now() - b.used < 30_000) return;
    total -= size(b);
    buffers.delete(url);
  }
}

/** on: film eski ve izleyicide açık. Görüntü öğesi `on` iken sessiz olmalı (Viewer). */
export function useLiveMix(video: RefObject<Playback | null>, playing: boolean, on: boolean, plan: LivePlan) {
  const key = on ? planKey(plan) : "";
  const latest = useRef(plan);
  useEffect(() => { latest.current = plan; });

  useEffect(() => {                                        // durarken de sıradaki sesler hazırlanır: oynata basınca gecikmesin
    if (!on || playing) return;
    const v = video.current;
    if (!v) return;
    const prepare = () => {
      const c = (ctx ??= new AudioContext()), p = latest.current, at = p.clock(v.currentTime);
      for (const s of p.sounds) if (s.end > at && s.start < at + AHEAD) load(c, s.url);
    };
    prepare();
    v.addEventListener("seeked", prepare);
    return () => v.removeEventListener("seeked", prepare);
  }, [on, playing, key, video]);

  useEffect(() => {
    if (!on || !playing) return;
    const c = (ctx ??= new AudioContext());
    void c.resume();
    const master = c.createGain(), bed = c.createGain(), limit = c.createDynamicsCompressor();
    master.gain.value = MASTER;
    limit.threshold.value = -3; limit.ratio.value = 20; limit.attack.value = 0.003; limit.release.value = 0.1;
    bed.connect(master); master.connect(limit); limit.connect(c.destination);
    let live = new Map<string, AudioBufferSourceNode>();
    let base: { at: number; time: number } | null = null;   // saatin `at` anı = ses saatinin `time` anı

    const stop = () => {
      for (const n of live.values()) { try { n.stop(); } catch { /* başlamadan durdu */ } n.disconnect(); }
      live = new Map();
      base = null;
    };
    const start = (s: LiveSound, buffer: AudioBuffer, at: number, now: number) => {
      const part = slice(s, at);
      if (!part || part.offset >= buffer.duration) return;
      const node = c.createBufferSource(), gain = c.createGain(), level = 10 ** (s.gainDb / 20);
      node.buffer = buffer; node.playbackRate.value = s.rate;
      const t0 = now + part.wait, from = s.end - part.length;
      gain.gain.setValueAtTime(level * fadeAt(s, from), t0);
      if (s.fadeIn > 0 && from < s.start + s.fadeIn) gain.gain.linearRampToValueAtTime(level, t0 + (s.start + s.fadeIn - from));
      if (s.fadeOut > 0 && from < s.end - s.fadeOut) gain.gain.setValueAtTime(level, t0 + (s.end - s.fadeOut - from));
      if (s.fadeOut > 0) gain.gain.linearRampToValueAtTime(0, t0 + part.length);
      node.connect(gain); gain.connect(s.voice ? master : bed);
      node.start(t0, part.offset, part.length * s.rate);
      node.onended = () => gain.disconnect();
      live.set(s.key, node);
    };
    const tick = () => {
      const v = video.current, p = latest.current;
      if (!v || v.paused || v.seeking || v.readyState < 3 || c.state !== "running") { if (base) stop(); return; }
      const now = c.currentTime + 0.02, at = p.clock(v.currentTime) + 0.02 + (c.outputLatency || 0);   // kulaklık gecikmesi kadar önden
      if (base && Math.abs(at - (base.at + now - base.time)) > DRIFT) stop();
      base ??= { at, time: now };
      const pos = base.at + now - base.time;
      for (const s of p.sounds) {
        if (live.has(s.key) || s.end <= pos || s.start > pos + AHEAD) continue;
        const b = load(c, s.url);
        if (b.ready) start(s, b.ready, pos, now);          // yüklenmemişse sonraki turda, kaldığı yerden
      }
      const talking = p.sounds.some((s) => s.voice && live.has(s.key) && pos >= s.start - 0.05 && pos < s.end);
      bed.gain.setTargetAtTime(talking ? DUCK : 1, now, talking ? 0.03 : 0.12);
      trim();
    };
    tick();
    const timer = setInterval(tick, 50);
    return () => { clearInterval(timer); stop(); limit.disconnect(); master.disconnect(); bed.disconnect(); };
  }, [on, playing, key, video]);
}
