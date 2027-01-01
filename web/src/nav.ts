// Moving between screens the way a phone app does: going back returns to the same place with the same filters,
// opening something slides in, and a screen opened by a link in another one knows the way back to it.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export const path = () => location.hash.replace(/^#/, '') || '/';
export const go = (to: string) => { location.hash = to; };
/** A screen chosen from the list of screens: a fresh start there, with nothing to go back to. */
export const jump = (to: string) => { if (to === path()) return; chosen = true; go(to); };
let chosen = false;

// each history entry gets a number, and remembers which screen it was opened from (none: chosen from the list, or Overview)
interface Entry { k: number; from?: string }
const stored = (): Entry | null => (typeof history.state?.k === 'number' ? history.state : null);
history.scrollRestoration = 'manual';
let now: Entry = stored() ?? { k: 0 };
if (!stored()) history.replaceState(now, '');
let last = path();
const tops = new Map<number, number>();
const kept = new Map<string, unknown>();

/** Which way the new screen comes in; cleared once it has, so data arriving later doesn't slide again. */
let timer = 0;
function mark(dir: string) {
  document.documentElement.dataset.nav = dir;
  clearTimeout(timer); timer = window.setTimeout(() => { delete document.documentElement.dataset.nav; }, 320);
}

export function useRoute() {
  const [r, setR] = useState({ path: path(), k: now.k, from: now.from });
  const first = useRef(true);
  useEffect(() => {
    let swiped = false; // the iPhone already animated its own swipe back
    const pop = (e: PopStateEvent) => { swiped = !!(e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition; };
    const change = () => {
      const to = path(), old = stored();
      const back = !!old && old.k < now.k, was = now;
      if (old) now = old;
      else {
        now = { k: now.k + 1, from: chosen || to === '/' ? undefined : last };
        history.replaceState(now, '');
        tops.delete(now.k); for (const key of kept.keys()) if (key.startsWith(`${now.k}:`)) kept.delete(key);
      }
      // only a screen opened from another slides in, and out again; the ones in the list are side by side, so they fade
      mark(swiped ? 'none' : !(back ? was : now).from ? 'tab' : back ? 'pop' : 'push');
      swiped = chosen = false; last = to;
      setR({ path: to, k: now.k, from: now.from });
    };
    const scroll = () => tops.set(now.k, scrollY);
    addEventListener('popstate', pop); addEventListener('hashchange', change); addEventListener('scroll', scroll, { passive: true });
    return () => { removeEventListener('popstate', pop); removeEventListener('hashchange', change); removeEventListener('scroll', scroll); };
  }, []);
  useLayoutEffect(() => { if (first.current) first.current = false; else scrollTo(0, tops.get(r.k) ?? 0); }, [r.k]);
  return r;
}

/** State that's still there when you come back to this screen (a filter, an opened list); a fresh visit starts clean. */
export function useKept<T>(name: string, initial: T): [T, (v: T) => void] {
  const key = useRef(`${now.k}:${name}`).current;
  const [v, set] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  return [v, (x: T) => { kept.set(key, x); set(x); }];
}
