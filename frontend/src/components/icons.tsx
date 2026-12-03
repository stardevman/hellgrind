/* Satır içi SVG simgeleri (dış kaynak yok). Hepsi currentColor ile boyanır. */
import type { ReactElement } from "react";

const S = (d: ReactElement) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);

export const Icon = {
  logo: () => (
    <svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#e8783a" />
      <path d="M16 5c1 5 7 7 7 13.5a7 7 0 0 1-14 0c0-3 2-4.2 3-7 1 2 2 3 3 3 0-3 0-6 1-9.5z" fill="#24100a" /></svg>
  ),
  script: () => S(<><path d="M6 3h9l4 4v14H6z" /><path d="M15 3v4h4M9 11h6M9 14h6M9 17h4" /></>),
  voice: () => S(<><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8" /></>),
  style: () => S(<><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>),
  images: () => S(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M3 17l5-4 4 3 3-2 6 5" /><path d="M18 2v4M16 4h4" /></>),
  assets: () => S(<><path d="M12 2l9 5v10l-9 5-9-5V7z" /><path d="M3 7l9 5 9-5M12 12v10" /></>),
  board: () => S(<><rect x="3" y="4" width="8" height="6" rx="1" /><rect x="13" y="4" width="8" height="6" rx="1" /><rect x="3" y="14" width="8" height="6" rx="1" /><rect x="13" y="14" width="8" height="6" rx="1" /></>),
  edit: () => S(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M2 14h20M7 14v6M12 14v6M17 14v6M10 7.5l4 2-4 2z" /></>),
  compare: () => S(<><rect x="2" y="5" width="9" height="14" rx="1" /><rect x="13" y="5" width="9" height="14" rx="1" /><path d="M12 2v20" /></>),
  color: () => S(<><circle cx="8" cy="9" r="5" /><circle cx="16" cy="9" r="5" /><circle cx="12" cy="15" r="5" /></>),
  deliver: () => S(<><path d="M12 15V3M7 8l5-5 5 5" /><path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" /></>),
  play: () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>,
  pause: () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" fill="currentColor" /></svg>,
  stepBack: () => S(<><path d="M6 5v14" /><path d="M18 5l-9 7 9 7z" fill="currentColor" /></>),
  stepFwd: () => S(<><path d="M18 5v14" /><path d="M6 5l9 7-9 7z" fill="currentColor" /></>),
  toStart: () => S(<><path d="M5 5v14" /><path d="M19 5l-8 7 8 7z" fill="currentColor" /><path d="M12 5l-6 7 6 7" /></>),
  loop: () => S(<><path d="M17 2l4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" /></>),
  film: () => S(<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4" /></>),
  file: () => S(<><path d="M6 3h9l4 4v14H6z" /><path d="M15 3v4h4" /></>),
  zip: () => S(<><path d="M6 3h12v18H6z" /><path d="M12 3v2M12 7v2M12 11v2M10 15h4v3h-4z" /></>),
  list: () => S(<><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></>),
  plus: () => S(<path d="M12 5v14M5 12h14" />),
  chevron: () => S(<path d="M6 9l6 6 6-6" />),
  arrow: () => S(<path d="M5 12h14M13 6l6 6-6 6" />),
  check: () => S(<path d="M5 12.5l4.5 4.5L19 7.5" />),
  trash: () => S(<><path d="M4 7h16M10 3h4M6 7l1 13h10l1-13M10 11v6M14 11v6" /></>),
  receipt: () => S(<><path d="M6 2h12v20l-3-2-3 2-3-2-3 2z" /><path d="M9 7h6M9 11h6M9 15h4" /></>),
  download: () => S(<><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></>),
  stop: () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></svg>,
  lock: () => S(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>),
  copy: () => S(<><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>),
  chat: () => S(<><path d="M4 5h16v11H10l-6 4z" /><path d="M8 9h8M8 12h5" /></>),
  help: () => S(<><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01" /></>),
  home: () => S(<><path d="M3 11l9-7 9 7" /><path d="M5 10v10h5v-6h4v6h5V10" /></>),
  tasks: () => S(<><path d="M9 6h12M9 12h12M9 18h12" /><path d="M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17" /></>),
  search: () => S(<><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>),
  close: () => S(<path d="M6 6l12 12M18 6L6 18" />),
  /* Kurgu ekranı: araçlar ve iz başlıkları */
  pointer: () => S(<path d="M5 3l14 7-6 2-2 6z" />),
  razor: () => S(<><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M8.6 7.5L20 18M8.6 16.5L20 6" /></>),
  magnet: () => S(<><path d="M6 3v8a6 6 0 0 0 12 0V3" /><path d="M6 7h4M14 7h4" /></>),
  /* Senaryo biçimleri */
  bookmark: () => S(<path d="M6 3h12v18l-6-5-6 5z" />),
  clapper: () => S(<><path d="M3 10h18v10H3zM3 10l-.7-3.6L19.6 3l.7 3.6z" /><path d="M7.5 5.4l2.6 3.3M13 4.3l2.6 3.3" /></>),
  person: () => S(<><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" /></>),
  translate: () => S(<><path d="M3 5h10M8 3v2M11 5c-1 4-4 7-8 9" /><path d="M5 9c1 2 4 4 6 5" /><path d="M12 21l4.5-10L21 21M13.6 17.5h5.8" /></>),
  undo: () => S(<><path d="M9 14L4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></>),
  redo: () => S(<><path d="M15 14l5-5-5-5" /><path d="M20 9H9a5 5 0 0 0 0 10h3" /></>),
  text: () => S(<path d="M5 5h14M12 5v14M9 19h6" />),
  marker: () => S(<path d="M6 21V4h11l-2 4 2 4H6" />),
  split: () => S(<><path d="M12 2v20" /><path d="M4 7h5v10H4zM15 7h5v10h-5z" /></>),
  eye: () => S(<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>),
  eyeOff: () => S(<><path d="M3 3l18 18" /><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>),
  speaker: () => S(<><path d="M4 9h4l5-4v14l-5-4H4z" /><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></>),
  speakerOff: () => S(<><path d="M4 9h4l5-4v14l-5-4H4z" /><path d="M17 9l5 6M22 9l-5 6" /></>),
  unlock: () => S(<><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.5-2" /></>),
  zoomIn: () => S(<><circle cx="11" cy="11" r="7" /><path d="M21 21l-5-5M8 11h6M11 8v6" /></>),
  zoomOut: () => S(<><circle cx="11" cy="11" r="7" /><path d="M21 21l-5-5M8 11h6" /></>),
  transition: () => S(<path d="M3 5l9 7-9 7zM21 5l-9 7 9 7z" />),
  gear: () => S(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>),
};
