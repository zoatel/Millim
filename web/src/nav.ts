// Moving between screens the way a phone app does: going back returns to the same place with the same filters,
// opening something slides in, and a screen under More knows what "back" is called.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export const TAB_PATHS = ['/', '/activity', '/review', '/budgets', '/more'];
export const path = () => location.hash.replace(/^#/, '') || '/';
export const go = (to: string) => { location.hash = to; };

// each history entry gets a number, and remembers which screen it was opened from
interface Entry { k: number; from?: string }
const stored = (): Entry | null => (typeof history.state?.k === 'number' ? history.state : null);
history.scrollRestoration = 'manual';
let now: Entry = stored() ?? { k: 0 };
if (!stored()) history.replaceState(now, '');
let last = path();
const tops = new Map<number, number>();
const kept = new Map<string, unknown>();

const isRoot = (p: string) => TAB_PATHS.includes(p);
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
      let dir = 'push';
      if (old) { dir = old.k < now.k ? 'pop' : 'push'; now = old; }
      else {
        now = { k: now.k + 1, from: last };
        history.replaceState(now, '');
        tops.delete(now.k); for (const key of kept.keys()) if (key.startsWith(`${now.k}:`)) kept.delete(key);
      }
      mark(swiped ? 'none' : isRoot(to) && isRoot(last) ? 'tab' : isRoot(to) && !old ? 'tab' : dir);
      swiped = false; last = to;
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
