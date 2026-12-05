"use client";
/* Ortak küçük parçalar: panel, akordeon bölümü, durum noktası, not, yükleme formu, senkron yerel durum. */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { STATUS_TR, WORKING } from "@/lib/i18n";
import { usePanel } from "@/lib/panel";
import { Icon } from "./icons";

/** Açılır pencere (menü, bütçe, yapılacaklar): dışarı tıklama ve Esc kapatır. */
export function useDismiss(open: boolean, close: () => void, box: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open, close, box]);
}

/** Panel başlığındaki ikincil eylemler için açılır menü ("Diğer"): başlık ekrana sığsın diye seyrek kullanılan düğmeler
    burada toplanır. `children` menüyü kapatma işleviyle çizer; dışarı tıklama ve Esc kapatır. Menü sağa yaslı, aşağı açılır. */
export function ToolMenu({ label = "Diğer", title, tour, primary, disabled, children }: {
  label?: string; title?: string; tour?: string; primary?: boolean; disabled?: boolean; children: (close: () => void) => ReactNode;
}) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setPos(null), []);
  useDismiss(pos !== null, close, box);
  useEffect(() => {
    if (!pos) return;
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, [pos, close]);
  // Panel gövdesi taşanı kırptığı için menü sabit konumla, düğmenin hemen altına çizilir.
  const toggle = () => {
    const r = btn.current?.getBoundingClientRect();
    setPos(pos || !r ? null : { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  };
  return (
    <div className="tool-menu" ref={box}>
      <button ref={btn} type="button" className={`btn${primary ? " primary" : ""}`} disabled={disabled} aria-haspopup="menu" aria-expanded={pos !== null} title={title} data-tour={tour} onClick={toggle}>
        {label}<Icon.chevron />
      </button>
      {pos && <div className="menu" role="menu" style={{ top: pos.top, right: pos.right, maxHeight: `calc(100dvh - ${pos.top + 8}px)`, overflowY: "auto" }}>{children(close)}</div>}
    </div>
  );
}

/** Başlıklı panel (kurgu yazılımlarındaki yerleşik pencereler gibi). */
export function Panel({ title, meta, tools, children, className = "", bodyClass = "", id, tour }: {
  title: ReactNode; meta?: ReactNode; tools?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; id?: string;
  /** Rehber turunun hedef adı (data-tour). */
  tour?: string;
}) {
  return (
    <section className={`pnl ${className}`.trim()} aria-labelledby={id} data-tour={tour}>
      <header className="pnl-h">
        <h2 id={id}>{title}</h2>
        {meta != null && meta !== "" && <span className="meta">{meta}</span>}
        <span className="grow" />
        {tools}
      </header>
      <div className={`pnl-b ${bodyClass}`.trim()}>{children}</div>
    </section>
  );
}

/** Açılır-kapanır denetçi bölümü. */
export function Section({ title, meta, open = true, children }: { title: string; meta?: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details className="sec" open={open}>
      <summary>{title}{meta != null && meta !== "" && <span className="meta">{meta}</span>}</summary>
      <div className="sec-b">{children}</div>
    </details>
  );
}

export function statusTone(status: string): string {
  if (WORKING.has(status)) return "work";
  if (status === "done") return "ok";
  if (status === "refined") return "info";
  if (status === "board_review" || status === "plan_review" || status === "awaiting_consent" || status === "pending" || status === "parsed") return "warn";
  if (["failed", "needs_review", "frozen", "blocked"].includes(status)) return "bad";
  return "";
}

export function StatusDot({ status }: { status: string }) {
  return <span className={`st ${statusTone(status)}`}>{STATUS_TR[status] || status}</span>;
}

/** Her eylemden sonra yazılan not (hangi aşamaların çalışacağı ya da hata). */
export function NoteBox({ id, className = "" }: { id: string; className?: string }) {
  const { notes } = usePanel();
  const n = notes[id];
  return (
    <div className={`note ${n?.kind || ""} ${className}`.trim()} role="status" aria-live="polite">
      {n?.text || ""}
    </div>
  );
}

/** Kendiliğinden kapanan bildirim (Kurgu'nun köşesindeki not): 3 sn sonra gider (hata 6 sn), üzerine gelince bekler;
    köşesindeki çarpıyla hemen kapanır. Yeni bildirim süreyi baştan başlatır. */
export const TOAST_MS = 3000;
export function Toast({ id, className = "" }: { id: string; className?: string }) {
  const { notes, note } = usePanel();
  const n = notes[id];
  const [hold, setHold] = useState(false);
  useEffect(() => {
    if (!n?.text || hold) return;
    const t = setTimeout(() => note(id, ""), n.kind === "err" ? 2 * TOAST_MS : TOAST_MS);
    return () => clearTimeout(t);
  }, [n, hold, id, note]);
  useEffect(() => { if (!n?.text) setHold(false); }, [n?.text]);
  return (
    <div className={`note toast ${n?.kind || ""} ${className}`.trim()} role="status" aria-live="polite"
      onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)}>
      {n?.text && <>{n.text}
        <button type="button" className="toast-x" aria-label="Bildirimi kapat" onClick={() => note(id, "")}><Icon.close /></button></>}
    </div>
  );
}

/**
 * Sunucudan gelen değerle başlayan, kullanıcı yazarken yoklamanın ezmediği yerel durum. `sig` (ör. çekim kimliği +
 * sunucudaki değer) değişince yerel değer sunucudakine döner.
 */
export function useSynced<T>(server: T, sig: string): [T, (v: T) => void] {
  const [state, setState] = useState({ sig, value: server });
  if (state.sig !== sig) {
    setState({ sig, value: server });
    return [server, (v) => setState({ sig, value: v })];
  }
  return [state.value, (v) => setState({ sig, value: v })];
}

/** Ham gövdeyle tek dosya yükleyen form: dosya seçilmeden gönderilmez, başarılı olunca temizlenir. Ek alanlar
    (children) denetimsiz girdilerdir ve adlarıyla `fields` üzerinden okunur. */
export function UploadForm({ label, accept, button, onUpload, children, className = "form-row", disabled }: {
  label: string; accept: string; button: string; className?: string; disabled?: boolean;
  onUpload: (file: File, fields: (name: string) => string) => Promise<boolean>; children?: ReactNode;
}) {
  const { busy } = usePanel();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const file = (form.elements.namedItem("file") as HTMLInputElement).files?.[0];
    if (!file) return;
    const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "";
    void onUpload(file, field).then((ok) => { if (ok) form.reset(); });
  };
  return (
    <form className={className} onSubmit={submit}>
      <label className="field">{label}<input type="file" name="file" accept={accept} required /></label>
      {children}
      <button className="btn" type="submit" disabled={busy || disabled}>{button}</button>
    </form>
  );
}

export const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Klavye kısayolu bir yazı alanında basılmadıysa true (kısayollar form doldururken tetiklenmesin). */
export const shortcutTarget = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;                 // belge ya da pencere hedefse closest yoktur
  const typing = typeof el?.closest === "function" && Boolean(el.closest("input, select, textarea, [contenteditable]"));
  return !typing && !e.metaKey && !e.ctrlKey && !e.altKey;
};
