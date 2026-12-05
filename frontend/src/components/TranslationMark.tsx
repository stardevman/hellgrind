"use client";
/* Metnin yanındaki çeviri simgesi (Senaryo paragrafları, Üret sekmesindeki çekim tarifi): üstüne gelince video modeline
   gidecek İngilizce. Gösterilen, arka uçta saklanan ve modele giden çeviridir (lib/translation.ts). */
import { useState } from "react";
import { useTranslation, type Source } from "@/lib/translation";
import { Icon } from "./icons";

/** Paragrafın yanındaki çeviri simgesi: üstüne gelince video modeline gidecek İngilizce metin. */
export function TranslationMark({ text, source, onSave, inline }: { text: string; source: Source; onSave?: () => void; inline?: boolean }) {
  const [open, setOpen] = useState(false);
  const view = useTranslation(open, text, source);
  return (
    <span className={`sc-tr${inline ? " inline" : ""}`} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <button type="button" aria-label="İngilizce çevirisini göster" aria-expanded={open}><Icon.translate /></button>
      {open && (
        <span className="sc-tr-pop" role="status">
          {view.kind === "loading" && <i>Çevriliyor…</i>}
          {view.kind === "text" && <><i>Video modeline giden İngilizce</i>{view.english}</>}
          {view.kind === "english" && <i>Bu paragraf zaten İngilizce; video modeline olduğu gibi gider.</i>}
          {view.kind === "unavailable" && <i>Bu paragraf üretimden önce İngilizceye çevrilir. Şimdi gösterilemiyor: {view.reason}.</i>}
          {view.kind === "unsaved" && <><i>Çeviri, filmin bütçesinden yapılır. Önce film kaydedilmeli; üretim başlamaz.</i>
            {onSave && <button type="button" className="btn" onClick={onSave}>Filmi kaydet</button>}</>}
          {view.kind === "error" && <i className="warn">{view.reason}</i>}
        </span>
      )}
    </span>
  );
}
