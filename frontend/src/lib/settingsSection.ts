/* Başka bir sayfadan Ayarlar'ın belli bir bölümünü açmak için: bölüm, Ayarlar sayfası açılırken bir kez okunur. */
let wanted: string | null = null;
export const openSettings = (section: string) => { wanted = section; };
export const takeSection = (): string | null => { const x = wanted; wanted = null; return x; };
