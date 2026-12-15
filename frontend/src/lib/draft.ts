/* Senaryo taslağı: yazılanlar işlenene dek bu tarayıcıda saklanır (sayfa değişse, yenilense, kapansa da). Metin değil
   bloklar saklanır: yarım kalan konuşma gibi henüz senaryo metnine girmeyen parçalar da geri gelsin. */
import { restoreBlocks, type Block } from "./screenplay";

export interface Draft {
  blocks: Block[] | null;
  /** Yeni proje formu. */
  title?: string; budget?: string;
  /** Mevcut projede taslağın başladığı senaryo: sonradan değiştiyse uyarılır. */
  base?: string;
}

const key = (project: string | null) => `hg-script-draft:${project ?? "new"}`;

export function readDraft(project: string | null): Draft | null {
  try {
    const raw = JSON.parse(localStorage.getItem(key(project)) ?? "null") as Draft | null;
    if (!raw || typeof raw !== "object") return null;
    const str = (x: unknown) => (typeof x === "string" ? x : undefined);
    return { blocks: restoreBlocks(raw.blocks), title: str(raw.title), budget: str(raw.budget), base: str(raw.base) };
  } catch { return null; }                                   // bozuk kayıt ya da kapalı depolama
}

/** null taslağı siler. Yazılamadıysa (depolama kapalı ya da dolu) false. */
export function writeDraft(project: string | null, draft: Draft | null): boolean {
  try {
    if (draft) localStorage.setItem(key(project), JSON.stringify(draft)); else localStorage.removeItem(key(project));
    return true;
  } catch { return false; }
}
