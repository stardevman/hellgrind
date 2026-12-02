"use client";
/* Ses klibinin dalga biçimi: GET /peaks?key=… (saniyede 40 tepe değeri, sunucuda önbellekli). Klibin kaynaktaki
   penceresi (giriş noktası + süre) çizilir; sütun sayısı en çok 400 (uzun dosyada en büyük değer alınır). */
import { useMemo } from "react";
import useSWR from "swr";
import { fetcher } from "@/lib/api";

interface Peaks { rate: number; duration: number; peaks: number[] }

/** Medya adresinden (/api/media?key=…) depo anahtarı. */
export const mediaKey = (url?: string | null) => {
  if (!url) return null;
  try { return new URL(url, "http://panel").searchParams.get("key"); } catch { return null; }
};

export function wavePath(peaks: number[], rate: number, inS: number, length: number, maxCols = 400): { d: string; cols: number } | null {
  const from = Math.max(0, Math.floor(inS * rate)), to = Math.min(peaks.length, Math.ceil((inS + length) * rate));
  if (to - from < 1) return null;
  const cols = Math.min(maxCols, to - from), step = (to - from) / cols;
  let d = "";
  for (let c = 0; c < cols; c++) {
    let p = 0;
    for (let i = Math.floor(from + c * step); i < Math.min(to, Math.floor(from + (c + 1) * step) + 1); i++) p = Math.max(p, peaks[i] ?? 0);
    const h = Math.max(2, p * 0.96);
    d += `M${c + 0.5} ${(50 - h / 2).toFixed(1)}V${(50 + h / 2).toFixed(1)}`;
  }
  return { d, cols };
}

export function Waveform({ url, inS = 0, length }: { url?: string | null; inS?: number; length: number }) {
  const key = mediaKey(url);
  const { data } = useSWR<Peaks>(key ? `/peaks?key=${encodeURIComponent(key)}` : null, fetcher,
    { revalidateOnFocus: false, revalidateIfStale: false, dedupingInterval: 3_600_000 });
  const path = useMemo(() => (data ? wavePath(data.peaks, data.rate, inS, length) : null), [data, inS, length]);
  if (!path) return null;
  return (
    <svg className="wave" viewBox={`0 0 ${path.cols} 100`} preserveAspectRatio="none" aria-hidden="true">
      <path d={path.d} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
