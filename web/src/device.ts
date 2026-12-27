// Where Millim is running: Safari on an iPhone and the Home Screen app keep separate storage, so a sign-in in one is
// unknown to the other. That's why the Home Screen comes before signing in (AddHome in setupParts.tsx).
import { api } from './api.ts';

export const onIphone = () => /iPhone|iPod/.test(navigator.userAgent);
export const standalone = () => (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;
/** An iPhone's browser, where Millim can still be put on the Home Screen. */
export const canAddHome = () => onIphone() && !standalone();

/**
 * Take this sign-in along to the Home Screen: a one-time code in the address. The page is loaded again with it, because
 * the iPhone reads the manifest once per page (index.html picks the one without a start address, which keeps this one).
 */
export async function startAddHome() {
  const { code } = await api<{ code: string }>('pair', { body: {} });
  history.replaceState(null, '', `#/pair/${code}/home`);
  location.reload();
}
