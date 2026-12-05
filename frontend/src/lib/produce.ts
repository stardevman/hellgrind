/* Denetçinin Üret sekmesi: görsel, "Durağan / Hareketli" seçimi ve tek düğme. Durağan iki ayarı birlikte yazar: kamera
   sabit ve video yüklenen görselde biter (end_frame). Saf fonksiyonlar (tests/produce.test.ts). */
import { WORKING } from "./i18n";
import type { Scene } from "./types";

type Shot = Pick<Scene, "camera" | "camera_effective" | "video_opts">;
const cameraOf = (sc: Shot) => sc.camera_effective || sc.camera || {};

export const isStill = (sc: Shot) => cameraOf(sc).movement === "static" && sc.video_opts?.end_frame === "start";

/** Hareketliye dönünce kullanılan kamera: biliniyorsa durağandan önceki, bilinmiyorsa yavaş yaklaşma. */
export const DEFAULT_MOVE = "dolly_in";

/** PATCH /scenes/{id} kamerası: yalnızca hareket değişir; kadraj, açı ve mercek aynı kalır. */
export function cameraPatch(sc: Shot, movement: string) {
  const { shot, angle, lens_mm, side } = cameraOf(sc);
  return { camera: { ...(shot && { shot }), ...(angle && { angle }), ...(lens_mm && { lens_mm }), ...(side && { side }), movement } };
}

export function motionPatch(sc: Shot, still: boolean, before?: string) {
  const now = cameraOf(sc).movement;
  const back = now && now !== "static" ? now : before && before !== "static" ? before : DEFAULT_MOVE;
  return { ...cameraPatch(sc, still ? "static" : back), video_end_frame: still ? "start" : "auto" };
}

export interface ProduceState {
  /** Düğmenin metni (fiyatsız). */
  label: string;
  enabled: boolean;
  /** Çekimi üretmekten alıkoyan: kilitsiz ama onaylı görsel (still), görseli onaylanmamış varlık (asset), durdurulmuş
      üretim (frozen) ya da Ayrıntı sekmesinde verilecek bir karar (detail). */
  stop: "still" | "asset" | "frozen" | "detail" | null;
  text: string;
}

export function produceState(sc: Pick<Scene, "status" | "missing" | "final_url" | "engine_disabled" | "method" | "queued" | "upscaling">,
  x: { frozen: boolean; lint: string }): ProduceState {
  const label = sc.final_url ? "Bu sahneyi baştan üret" : "Videoyu üret";
  const no = (stop: ProduceState["stop"], text: string): ProduceState => ({ label, enabled: false, stop, text });
  if (sc.method === "external") return no("detail", "Bu çekim yüklediğin hazır videoyu kullanıyor.");      // logo, kapanış kartı: üretilmez
  if (WORKING.has(sc.status) || sc.queued) return { label: "Üretiliyor…", enabled: false, stop: null, text: "" };
  if (sc.upscaling) return { label: "Büyütülüyor…", enabled: false, stop: null, text: "" };
  if (sc.status === "awaiting_consent") return no(null, "Ücretli ek işlem için iznini bekliyor.");
  if (sc.engine_disabled) return no("detail", "Bu çekimin video motoru kaldırıldı: Ayrıntı'dan başka bir motor seç.");
  if (sc.missing.length && x.lint === "block") {
    return sc.missing.every((m) => m.status === "still_approved" || m.status === "motion_tested")
      ? no("still", "görseli onaylı ama kilitli değil. Kilitlemeden de üretebilirsin.")
      : no("asset", "için onaylı görsel yok. Adına tıkla, görselini yükle ve onayla.");
  }
  if (x.frozen) return no("frozen", "Üretim durduruldu: alt banttan \"Üretime devam et\" de ya da yalnızca bu çekimi üret.");
  if (sc.status === "plan_review") return { label, enabled: true, stop: "detail", text: "Plan onayını bekliyor." };
  if (sc.status === "board_review") return { label, enabled: true, stop: "detail", text: "Çizilen kare onayını bekliyor. Kendi görselini de yükleyebilirsin." };
  if (sc.method !== "generate") return { label, enabled: true, stop: "detail", text: "Bu çekim yüklediğin rehber videodan üretiliyor." };
  return { label, enabled: true, stop: null, text: "" };
}
