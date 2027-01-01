// Shared pieces: data loading, amounts, category icons, the edit sheet, states.
import { render, type ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  ArrowDownLeft, ArrowLeftRight, HeartHandshake, HeartPulse, ArrowUpRight, Banknote, Briefcase, Car, Check, ChevronDown, ChevronRight, CloudOff, CreditCard, CupSoda, Film, HandCoins, House, Landmark,
  GraduationCap, Package, Percent, Plane, Repeat, Scissors, Shirt, ShoppingBag, ShoppingCart, Smartphone, Sparkles, Tag, TrendingUp, Users, Utensils, Wallet, X,
} from 'lucide-preact';
import { api, loaded, onLoaded } from './api.ts';
import { useKept } from './nav.ts';
import { MINUS, money, SHORT } from './format.ts';

// ---------- data ----------
interface Loaded<T> { data: T | null; error: string | null; loading: boolean; reload: () => void }

/** One thing from the server: what was loaded before, at once, then the fresh copy when it arrives. */
export function useApi<T>(path: string): Loaded<T> {
  const [s, set] = useState<{ path: string; data: T | null; error: string | null; loading: boolean }>(() => ({ path, data: loaded<T>(path) ?? null, error: null, loading: true }));
  const live = useRef(path); live.current = path;
  const reload = useCallback(() => {
    api<T>(path).then(data => { if (live.current === path) set({ path, data, error: null, loading: false }); })
      .catch(e => {
        if (live.current !== path) return;
        const old = loaded<T>(path) ?? null;
        if (old && !toastEl?.querySelector('button')) toast("Couldn't refresh. These are the last numbers."); // never in place of an Undo
        set({ path, data: old, error: old ? null : String(e?.message ?? e), loading: false });
      });
  }, [path]);
  useEffect(() => {
    reload();
    // pull to refresh, or coming back to the app after a while; and whatever another part of the app loads
    const off = onLoaded(p => { if (p === path && live.current === path) set({ path, data: loaded<T>(path) ?? null, error: null, loading: false }); });
    addEventListener('millim:refresh', reload);
    return () => { off(); removeEventListener('millim:refresh', reload); };
  }, [reload]);
  const cur = s.path === path ? s : { data: loaded<T>(path) ?? null, error: null, loading: true };
  return { data: cur.data, error: cur.error, loading: cur.loading, reload };
}

// ---------- icons (one outline set; same mapping as the iPhone widget's SF Symbols) ----------
const ICONS: Record<string, typeof Utensils> = {
  'Food & Drinks': Utensils, 'Food Delivery': CupSoda, Groceries: ShoppingCart, Transport: Car, Shopping: ShoppingBag, Clothing: Shirt,
  Subscriptions: Repeat, 'Bills & Phone': Smartphone, Entertainment: Film, Shipping: Package, 'Government & Fees': Landmark,
  'Bank Fees': CreditCard, Cash: Banknote, 'Sent via InstaPay': ArrowUpRight, 'Received via InstaPay': ArrowDownLeft, Family: Users,
  Household: House, Investing: TrendingUp, Salary: Briefcase, 'Extra work': Briefcase, 'Paid back by friends': HandCoins,
  'Wallet top-ups': Wallet, Transfer: ArrowLeftRight, 'Household payback': ArrowLeftRight, 'Settled with people': ArrowLeftRight,
  Interest: Percent, 'Other income': ArrowDownLeft, Charity: HeartHandshake, Health: HeartPulse, 'Beauty & Care': Scissors, Education: GraduationCap, Travel: Plane,
};
const AUTO = '__auto';
// each category keeps one hue, on a pale tile: recognised by colour before it's read. Money the bank moves stays grey.
const HUES: Record<string, number> = {
  'Food & Drinks': 28, 'Food Delivery': 8, Groceries: 140, Transport: 212, Shopping: 322, Clothing: 286, Subscriptions: 255, 'Bills & Phone': 190,
  Entertainment: 345, Shipping: 40, 'Government & Fees': 225, Cash: 100, 'Sent via InstaPay': 268, 'Received via InstaPay': 160, Family: 14, Household: 172,
  Investing: 200, Salary: 152, 'Extra work': 152, 'Paid back by friends': 125, Interest: 165, 'Other income': 160, Charity: 350, Health: 0, 'Beauty & Care': 304, Education: 62, Travel: 182, 'Wallet top-ups': 238,
};
export function CatIcon({ category, size = 18 }: { category: string; size?: number }) {
  const I = category === AUTO ? Sparkles : ICONS[category] ?? Tag;
  return <I size={size} strokeWidth={1.8} aria-hidden="true" />;
}
export function Tile({ category, lg, children }: { category: string; lg?: boolean; children?: ComponentChildren }) {
  const h = HUES[category];
  return <span class={`ic${lg ? ' lg' : ''}${h === undefined ? ' plain' : ''}`} style={h === undefined ? undefined : { '--h': h } as Record<string, number>}>{children ?? <CatIcon category={category} size={lg ? 24 : 18} />}</span>;
}

/** The screen's main number: the piastres are there, but quieter. */
export function Figure({ value, unit, sign = '' }: { value: number; unit?: string; sign?: string }) {
  const [w, p] = money(value).split('.');
  return <span class="hero-figure"><span class="num figure">{sign || (value < 0 ? MINUS : '')}{w}<small>.{p}</small></span>{unit && <span class="unit">{unit}</span>}</span>;
}

/** Things most people never need, one tap away. */
export function Fold({ title, children, open }: { title: string; children: ComponentChildren; open?: boolean }) {
  return <details class="fold" open={open}><summary>{title}<ChevronRight size={16} aria-hidden="true" /></summary><div class="fold-body">{children}</div></details>;
}

/** A long list, a few rows at a time. */
export function Rows<T>({ items, first, noun, children }: { items: T[]; first: number; noun: string; children: (x: T, i: number) => ComponentChildren }) {
  const [all, setAll] = useKept(`all ${noun}`, false);
  const cut = !all && items.length > first + 2; // never hide just one or two
  const list = useRef<HTMLUListElement>(null);
  // the button goes away: the keyboard carries on at the first row it brought
  const show = () => { setAll(true); setTimeout(() => list.current?.children[first]?.querySelector<HTMLElement>('button, a')?.focus({ preventScroll: true })); };
  return (
    <>
      <ul class="rows" ref={list}>{(cut ? items.slice(0, first) : items).map(children)}</ul>
      {cut && <button class="more-btn" onClick={show}>Show all {items.length} {noun}</button>}
    </>
  );
}

// ---------- amounts: ink for spending with a minus, green with a plus for money in or back ----------
export function Amount({ value, type, big }: { value: number; type: string; big?: boolean }) {
  const back = type === 'income' || (type === 'expense' && value < 0);
  const sign = type === 'transfer' ? '' : back ? '+' : MINUS;
  return <span class={`num amount${back ? ' in' : ''}${type === 'transfer' ? ' transfer' : ''}${big ? ' big' : ''}`}>{sign}{money(value)}</span>;
}

// ---------- states ----------
export const Skeleton = ({ w = '60%', h = 14 }: { w?: string; h?: number }) => <span class="skeleton" style={{ width: w, height: `${h}px` }} />;
export const SkeletonRows = ({ n = 5 }: { n?: number }) => <div class="skeleton-rows" aria-hidden="true">{Array.from({ length: n }, (_, i) => <div class="tx static" key={i}><Skeleton w="36px" h={36} /><span class="tx-main"><Skeleton w={['46%', '34%', '52%', '40%', '30%'][i % 5]} /><Skeleton w="24%" h={11} /></span><Skeleton w="58px" /></div>)}</div>;
export function ErrorLine({ error, retry }: { error: string; retry: () => void }) {
  return <div class="error-box" role="alert"><span class="ic lg plain"><CloudOff size={24} aria-hidden="true" /></span><b>{error === 'No connection' ? 'No connection' : "Couldn't load this"}</b>
    <p class="hint">{error === 'No connection' ? 'Check your internet, then try again.' : error}</p><button class="btn" onClick={retry}>Try again</button></div>;
}
/** A screen or list with nothing in it yet: what will be here, and how. */
export const Empty = ({ icon, title, hue = 212, children }: { icon: ComponentChildren; title: string; hue?: number; children?: ComponentChildren }) => (
  <div class="all-done"><span class="ic lg" style={{ '--h': hue } as Record<string, number>}>{icon}</span><h2>{title}</h2>{children && <p class="hint">{children}</p>}</div>
);
export const EmptyLine = ({ children }: { children: ComponentChildren }) => <p class="empty-line">{children}</p>;
/** A screen before its data: the title is already in place, so nothing jumps when the numbers arrive. */
export function Blank({ title, error, retry, figure }: { title: string; error: string | null; retry: () => void; figure?: boolean }) {
  return (
    <div class="screen narrow" aria-busy={!error}>
      <header class="title-row"><h1>{title}</h1></header>
      {error ? <ErrorLine error={error} retry={retry} /> : <section class="card">{figure && <div class="skeleton-figure"><Skeleton w="96px" /><Skeleton w="190px" h={38} /></div>}<SkeletonRows n={4} /></section>}
    </div>
  );
}

// ---------- a word at the bottom of the screen: "Saved", or what went wrong ----------
let toastEl: HTMLElement | null = null, toastTimer = 0, toastAt = 0;
// a screen reader only says what changes in an element that was already there
const spoken = Object.assign(document.createElement('div'), { className: 'sr-only spoken' }); spoken.setAttribute('role', 'status'); document.body.append(spoken);
export function toast(words: string, action?: { name: string; run: () => void }) {
  const again = toastEl?.textContent === words && performance.now() - toastAt < 1000; // several requests failed at once: said once
  clearTimeout(toastTimer);
  if (!again) {
    toastEl?.remove(); spoken.textContent = '';
    const el = toastEl = document.createElement('div');
    el.className = 'toast'; el.append(Object.assign(document.createElement('span'), { textContent: words }));
    if (action) el.append(Object.assign(document.createElement('button'), { textContent: action.name, onclick: () => { end(); action.run(); } }));
    // it waits while you're on it
    for (const t of ['pointerenter', 'focusin']) el.addEventListener(t, () => clearTimeout(toastTimer));
    for (const t of ['pointerleave', 'focusout']) el.addEventListener(t, () => { if (toastEl === el) { clearTimeout(toastTimer); toastTimer = window.setTimeout(end, 2400); } });
    document.body.append(el); toastAt = performance.now();
    setTimeout(() => { spoken.textContent = action ? `${words.replace(/\.$/, '')}. ${action.name} is available.` : words; }, 100);
  }
  const mine = toastEl!;
  function end() { mine.classList.add('leaving'); setTimeout(() => mine.remove(), 200); if (toastEl === mine) toastEl = null; }
  toastTimer = window.setTimeout(end, action ? 6000 : words.length > 40 ? 3600 : 2400);
}

// ---------- "are you sure?", in the app's own words ----------
export function ask(q: { title: string; text?: string; yes: string; danger?: boolean }): Promise<boolean> {
  return new Promise(done => {
    const root = document.createElement('div'); document.body.append(root);
    const end = (yes: boolean) => { removeEventListener('hashchange', left); render(null, root); root.remove(); done(yes); };
    const left = () => end(false); addEventListener('hashchange', left); // gone back to another screen: the question goes too
    render(<Sheet title={q.title} plain onClose={() => end(false)}>
      {q.text && <p class="ask-text" id="ask-text">{q.text}</p>}
      <div class="ask-actions"><button class={`btn full ${q.danger ? 'primary red' : 'primary'}`} onClick={() => end(true)}>{q.yes}</button><button class="btn full ghost" onClick={() => end(false)}>Cancel</button></div>
    </Sheet>, root);
  });
}

// ---------- the edit sheet (bottom sheet on a phone, dialog on a computer) ----------
export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => matchMedia('(max-width: 760px)').matches;
const stack: symbol[] = [];                                  // open sheets, the top one last
let leaving: { at: number; el: HTMLElement } | null = null;  // the one that has just closed

// what was pressed last: an iPhone doesn't put the focus on a button you tap, and a closing sheet gives it back there.
// The ring around it is for the keyboard, so not after a tap or a click.
let pressed: HTMLElement | null = null;
addEventListener('click', e => { pressed = (e.target as Element).closest<HTMLElement>('button, a, summary'); }, true);
addEventListener('pointerdown', () => { document.documentElement.dataset.touch = ''; }, true);
addEventListener('keydown', e => { if (e.key === 'Tab' || e.key.startsWith('Arrow')) delete document.documentElement.dataset.touch; }, true);

/** Everything but this sheet can't be reached, by the keyboard or a screen reader, until it closes. */
const covered = new Map<Element, number>();                  // under how many sheets
export function cover(sheet: HTMLElement) {
  const mine: Element[] = [];
  for (let el: Element = sheet; el !== document.body && el.parentElement; el = el.parentElement)
    for (const x of el.parentElement.children) if (x !== el && !x.matches('.toast, .spoken, script')) mine.push(x);
  for (const x of mine) { covered.set(x, (covered.get(x) ?? 0) + 1); x.setAttribute('inert', ''); }
  return () => { for (const x of mine) { const n = covered.get(x)! - 1; if (n) covered.set(x, n); else { covered.delete(x); x.removeAttribute('inert'); } } };
}

/** A closing sheet is gone from the app at once; a copy of it slides away, so every way of closing looks the same. */
function slideAway(scrim: HTMLElement, sheet: HTMLElement) {
  if (still()) return;
  const el = scrim.cloneNode(true) as HTMLElement, copy = el.querySelector<HTMLElement>('.sheet')!;
  const was = scrim.querySelectorAll<HTMLInputElement>('input, select');
  el.querySelectorAll<HTMLInputElement>('input, select').forEach((x, i) => { x.removeAttribute('name'); if (x.type !== 'file') { x.value = was[i].value; x.checked = was[i].checked; } });
  el.className = 'scrim leaving'; el.setAttribute('inert', ''); copy.removeAttribute('role'); copy.style.transform = '';
  document.body.append(el);
  copy.querySelector('.sheet-body')!.scrollTop = sheet.querySelector('.sheet-body')!.scrollTop;
  const from = sheet.style.transform || 'none', t = { duration: phone() ? 240 : 140, easing: 'cubic-bezier(.4, 0, .9, .6)', fill: 'forwards' as const };
  copy.animate(phone() ? [{ transform: from }, { transform: 'translateY(102%)' }] : [{ opacity: 1 }, { opacity: 0, transform: 'scale(.98)' }], t);
  el.animate([{ backgroundColor: getComputedStyle(scrim).backgroundColor }, { backgroundColor: 'transparent' }], t);
  leaving = { at: performance.now(), el };
  setTimeout(() => el.remove(), t.duration);
}

export function Sheet({ title, onClose, children, footer, plain }: { title: string; onClose: () => void; children: ComponentChildren; footer?: ComponentChildren; plain?: boolean }) {
  const ref = useRef<HTMLDivElement>(null), scrim = useRef<HTMLDivElement>(null);
  const close = useRef(onClose); close.current = onClose;
  useLayoutEffect(() => {
    const me = Symbol(), el = ref.current!, back = scrim.current!, active = document.activeElement as HTMLElement | null, opener = active && active !== document.body ? active : pressed;
    const uncover = cover(back);
    stack.push(me);
    // one sheet taking the place of another: only the content changes
    if (leaving && performance.now() - leaving.at < 80) { leaving.el.remove(); back.classList.add('swap'); }
    leaving = null;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing && stack.at(-1) === me) close.current(); };
    document.addEventListener('keydown', key);
    document.body.classList.add('sheet-open');
    el.focus({ preventScroll: true });

    // on a phone the sheet follows a finger pulling it down, from its header or from the top of its content
    let y = 0, x = 0, dy = 0, at = 0, state: 'no' | 'maybe' | 'drag' = 'no';
    const down = (e: TouchEvent) => {
      const body = el.querySelector('.sheet-body')!, inBody = body.contains(e.target as Node);
      state = phone() && e.touches.length === 1 && (!inBody || body.scrollTop <= 0) ? 'maybe' : 'no';
      y = e.touches[0].clientY; x = e.touches[0].clientX; dy = 0; at = e.timeStamp;
    };
    const move = (e: TouchEvent) => {
      if (state === 'no') return;
      dy = e.touches[0].clientY - y;
      if (state === 'maybe') {
        const dx = Math.abs(e.touches[0].clientX - x);
        if (dy < -4 || dx > Math.max(8, dy)) { state = 'no'; return; }
        if (dy < 8) return;
        state = 'drag'; el.style.transition = 'none'; el.style.animation = 'none';
      }
      if (e.cancelable) e.preventDefault();
      el.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
    };
    const up = (e: TouchEvent) => {
      if (state !== 'drag') return;
      state = 'no'; el.style.transition = '';
      const flick = dy / Math.max(1, e.timeStamp - at) > 0.5 && dy > 30;
      if (dy > 110 || flick) close.current(); else el.style.transform = '';
    };
    el.addEventListener('touchstart', down, { passive: true }); el.addEventListener('touchmove', move, { passive: false }); el.addEventListener('touchend', up); el.addEventListener('touchcancel', up);

    // the keyboard covers the bottom of the page: keep the sheet, and its Save button, above it
    const vv = window.visualViewport;
    const fit = () => {
      const open = !!vv && Math.abs(vv.scale - 1) < 0.01 && innerHeight - vv.height > 120;
      back.style.height = open ? `${vv!.height}px` : ''; back.style.top = open ? `${vv!.offsetTop}px` : ''; back.style.bottom = open ? 'auto' : '';
      back.classList.toggle('typing', open);
    };
    vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit);
    return () => {
      stack.splice(stack.indexOf(me), 1);
      document.removeEventListener('keydown', key); vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit);
      if (!stack.length) document.body.classList.remove('sheet-open');
      slideAway(back, el);
      uncover();
      // back to what opened it; if that's gone (a row that was removed), to the screen
      const to = opener?.isConnected ? opener : document.querySelector<HTMLElement>(stack.length ? '.sheet' : '.canvas');
      if (!to?.closest('[inert]')) to?.focus({ preventScroll: true });
    };
  }, []);
  // return on the keyboard saves, like tapping the button
  const enter = (e: KeyboardEvent) => {
    const t = e.target as HTMLInputElement;
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || t.tagName !== 'INPUT' || ['checkbox', 'radio', 'search'].includes(t.type)) return;
    const save = ref.current?.querySelector<HTMLButtonElement>('.sheet-foot .btn.primary:not(:disabled)');
    if (save) { e.preventDefault(); save.click(); }
  };
  return (
    <div class="scrim" ref={scrim} onClick={e => e.target === e.currentTarget && onClose()}>
      <div class={`sheet${plain ? ' plain' : ''}`} role={plain ? 'alertdialog' : 'dialog'} aria-modal="true" aria-label={title} aria-describedby={plain ? 'ask-text' : undefined} tabIndex={-1} ref={ref} onKeyDown={enter}>
        <header class="sheet-head"><span class="grabber" aria-hidden="true" /><h2>{title}</h2>{!plain && <button class="icon-btn close" onClick={onClose} aria-label="Close"><X size={18} /></button>}</header>
        <div class="sheet-body">{children}</div>
        {footer && <footer class="sheet-foot">{footer}</footer>}
      </div>
    </div>
  );
}

// ---------- one of a few: the highlight slides to the one you choose ----------
export function Seg<T extends string>({ value, options, onChange, label, compact }: { value: T; options: { id: T; name: string; count?: number }[]; onChange: (v: T) => void; label: string; compact?: boolean }) {
  return (
    <div class={`segmented${compact ? ' compact' : ''}`} role="group" aria-label={label} style={{ '--n': options.length, '--i': options.findIndex(o => o.id === value) } as Record<string, number>}>
      {options.map(o => <button type="button" key={o.id} class={o.id === value ? 'on' : ''} aria-pressed={o.id === value} onClick={() => onChange(o.id)}>{o.name}{!!o.count && <span class="count num">{o.count}</span>}</button>)}
    </div>
  );
}

// ---------- choosing a category: by its picture, not from a long menu ----------
const TINY: Record<string, string> = { 'Wallet top-ups': 'Wallet', Uncategorized: 'None', 'Paid back by friends': 'Paid back', 'Received via InstaPay': 'InstaPay' };
/** Every category as a picture: one tap chooses. */
export const CatPicks = ({ label, value, options, onPick }: { label: string; value?: string; options: string[]; onPick: (c: string) => void }) => (
  <div class="picks cats" role="group" aria-label={label}>{options.map(c => (
    <button type="button" key={c} class={`pick${c === value ? ' on' : ''}`} aria-pressed={value === undefined ? undefined : c === value} onClick={() => onPick(c)}>
      <Tile category={c || AUTO}>{c === value && c ? <Check size={18} strokeWidth={2.4} /> : undefined}</Tile><span>{c ? TINY[c] ?? SHORT[c] ?? c : 'Automatic'}</span></button>))}</div>
);
export function CatField({ label, value, options, auto, onChange }: { label: string; value: string; options: string[]; auto?: string; onChange: (c: string) => void }) {
  const [open, setOpen] = useState(!value && auto === undefined);
  const button = useRef<HTMLButtonElement>(null);
  const all = [...(auto !== undefined ? [''] : []), ...(value && !options.includes(value) ? [value] : []), ...options];
  const name = (c: string) => (c ? SHORT[c] ?? c : auto !== undefined ? `Automatic${auto ? ` (${SHORT[auto] ?? auto})` : ''}` : 'Choose one');
  return (
    <div class="field"><span>{label}</span>
      <button type="button" class="control cat-field" ref={button} aria-expanded={open} aria-label={`${label}: ${name(value)}`} onClick={() => setOpen(!open)}>
        <Tile category={value || auto || AUTO} /><span class="t">{name(value)}</span><ChevronDown size={18} class={open ? 'up' : ''} aria-hidden="true" /></button>
      {open && <CatPicks label={label} value={value} options={all} onPick={c => { onChange(c); setOpen(false); button.current?.focus({ preventScroll: true }); }} />}
    </div>
  );
}

// ---------- a task on a screen of its own: one step at a time, with what to do next always at the bottom ----------
/** Leaving is on the left, going on is on the right. The navigation button makes room for it (`flow` in main.tsx). */
export const ActBar = ({ children }: { children: ComponentChildren }) => <div class="act-bar">{children}</div>;
/** Which question this is. */
export const Progress = ({ at, of }: { at: number; of: number }) => <div class="share"><p class="sub num">Question {at} of {of}</p><span class="bar" aria-hidden="true"><i style={{ width: `${Math.round(100 * (at - 1) / of)}%` }} /></span></div>;
/** A row to tick. The whole row is the button. */
export const TickRow = ({ on, onFlip, lead, name, sub }: { on: boolean; onFlip: () => void; lead?: ComponentChildren; name: string; sub: ComponentChildren }) => (
  <li><button class="tx" role="checkbox" aria-checked={on} onClick={onFlip}>{lead}
    <span class="tx-main"><span class="name" dir="auto">{name}</span><span class="sub wrap" dir="auto">{sub}</span></span>
    <span class={`tick${on ? ' on' : ''}`}>{on && <Check size={16} strokeWidth={3} aria-hidden="true" />}</span></button></li>
);

// ---------- person avatar: a stable initial on a pale tint of its own hue ----------
export function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  const initial = [...name.trim()][0]?.toUpperCase() ?? '?';
  return <span class="avatar" style={{ width: `${size}px`, height: `${size}px`, minWidth: `${size}px`, fontSize: `${Math.max(13, Math.round(size * .38))}px`, '--h': h } as Record<string, string | number>} aria-hidden="true">{initial}</span>;
}
