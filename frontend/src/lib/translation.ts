/* Senaryo çevirisi: yönetmen Türkçe görür, video modeline Claude'un İngilizcesi gider. Simgenin gösterdiği metin, arka
   uçta saklanan ve modele giden metindir (hermes/translate.py). Çağrı yalnızca simge açılınca ve film kaydedilmişse
   yapılır; bir açılış çevrilmemiş bütün paragrafları birlikte çevirir. */
import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { Lang } from "./screenplay";

export interface Translated { state: "english" | "done" | "missing"; english: string | null }
interface Answer { items: Translated[]; unavailable: string | null }

export type View =
  | { kind: "loading" }
  | { kind: "text"; english: string }
  | { kind: "english" }                       // paragraf zaten İngilizce
  | { kind: "unavailable"; reason: string }   // ücretsiz mod ya da anahtar yok
  | { kind: "unsaved" }                       // film henüz yok: çeviri bir filmin bütçesinden yapılır
  | { kind: "error"; reason: string };

/** Arka ucun çekim tarifiyle aynı metin (rules.take_marks): tek boşluk, noktalamadan önce boşluk yok. */
export const tidy = (s: string) => s.split(/\s+/).filter(Boolean).join(" ").replace(/\s+([.,;:!?…])/g, "$1");

export interface Source { projectId: string | null; texts: string[]; names: string[]; lang: Lang }

/** Bir paragrafın görünümü: önce saklanan çeviri, yoksa (film kayıtlıysa) Claude. */
export async function translateView(text: string, src: Source): Promise<View> {
  const texts = [...new Set(src.texts.map(tidy).filter(Boolean))], at = texts.indexOf(tidy(text));
  const body = { texts, names: src.names, lang: src.lang };
  const view = (a: Answer): View | null => {
    const x = a.items[at];
    return x.state === "english" ? { kind: "english" } : x.english ? { kind: "text", english: x.english } : null;
  };
  try {
    const stored = await api.post<Answer>("/translations/lookup", body);
    const known = view(stored);
    if (known) return known;
    if (stored.unavailable) return { kind: "unavailable", reason: stored.unavailable };
    if (!src.projectId) return { kind: "unsaved" };
    return view(await api.post<Answer>(`/projects/${src.projectId}/translations`, body)) ?? { kind: "error", reason: "Çeviri gelmedi." };
  } catch (e) {
    return { kind: "error", reason: (e as Error).message };
  }
}

/** Açıkken paragrafın çevirisi; yazı değişirse kısa bir beklemeden sonra yenilenir. */
export function useTranslation(open: boolean, text: string, source: Source): View {
  const [view, setView] = useState<View>({ kind: "loading" });
  const src = useRef(source);
  src.current = source;
  useEffect(() => {
    if (!open) return;
    let live = true;
    setView({ kind: "loading" });
    const timer = setTimeout(() => {
      void translateView(text, src.current).then((v) => { if (live) setView(v); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [open, text, source.projectId]);
  return view;
}
