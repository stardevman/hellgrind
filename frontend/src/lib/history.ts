/* Kurgu ekranında geri al / yinele (Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z). Her komut sunucudaki değişikliği ve tersini bilir:
   değişiklik için önceki ve sonraki değerler, ekleme için sil/geri getir, silme için geri getir/sil. Saf (tests/history.test.ts). */

export interface Command {
  label: string;
  undo: () => Promise<unknown>;
  redo: () => Promise<unknown>;
}

export const HISTORY_LIMIT = 100;

export class History {
  past: Command[] = [];
  future: Command[] = [];

  push(c: Command) {
    this.past.push(c);
    if (this.past.length > HISTORY_LIMIT) this.past.shift();
    this.future = [];
  }

  /** Son komutu geri alır. Geri alma başarısız olursa komut atılır (sunucudaki durum belirsiz kalmasın). */
  async undo(): Promise<Command | null> {
    const c = this.past.pop();
    if (!c) return null;
    await c.undo();
    this.future.push(c);
    return c;
  }

  async redo(): Promise<Command | null> {
    const c = this.future.pop();
    if (!c) return null;
    await c.redo();
    this.past.push(c);
    return c;
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  get nextUndo() { return this.past.at(-1)?.label ?? null; }
  get nextRedo() { return this.future.at(-1)?.label ?? null; }
}

/** Birden çok komutu tek adımda geri alır (ör. bölme = kısaltma + kopya). Geri alma ters sırayla. */
export function compose(label: string, parts: Command[]): Command {
  return {
    label,
    undo: async () => { for (const p of [...parts].reverse()) await p.undo(); },
    redo: async () => { for (const p of parts) await p.redo(); },
  };
}
