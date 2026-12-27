// Settings kept on this device (not on the server): the theme and hiding amounts.
// index.html applies them before the first paint too, so the app never flashes the wrong theme.
export type Theme = 'system' | 'light' | 'dark';
const THEME = 'millim.theme', PRIVATE = 'millim.private';

export const getTheme = (): Theme => { const t = localStorage.getItem(THEME); return t === 'light' || t === 'dark' ? t : 'system'; };
export const getPrivate = () => localStorage.getItem(PRIVATE) === '1';

export function applyPrefs() {
  const root = document.documentElement, t = getTheme();
  if (t === 'system') delete root.dataset.theme; else root.dataset.theme = t;
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  // the browser bar and the iPhone's status area take the app's ground
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', dark ? '#0b0b0c' : '#f2f4f7'));
  root.classList.toggle('private', getPrivate());
}

export function setTheme(t: Theme) {
  if (t === 'system') localStorage.removeItem(THEME); else localStorage.setItem(THEME, t);
  applyPrefs();
  dispatchEvent(new Event('millim:refresh')); // charts read their colours when drawn
}
export function setPrivate(on: boolean) {
  if (on) localStorage.setItem(PRIVATE, '1'); else localStorage.removeItem(PRIVATE);
  applyPrefs();
}
