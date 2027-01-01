// Millim web app: shell, routes, sign-in.
import { Fragment, render, type ComponentChildren } from 'preact';
import { useEffect, useErrorBoundary, useRef, useState } from 'preact/hooks';
import { ChartColumn, CreditCard, ChevronLeft, ChevronRight, Ellipsis, FileText, Gauge, Inbox, LayoutDashboard, List, Repeat, Settings as Gear, Store, TrendingUp, UsersRound } from 'lucide-preact';
import { allLoaded, api, forget, getToken, openLast, setToken, type Summary } from './api.ts';
import { go, useRoute } from './nav.ts';
import { ErrorLine, still, useApi } from './ui.tsx';
import { cairoToday, MONTHS } from './format.ts';
import { Overview } from './screens/Overview.tsx';
import { Activity } from './screens/Activity.tsx';
import { Card } from './screens/Card.tsx';
import { Review } from './screens/Review.tsx';
import { MeetScreen, People } from './screens/People.tsx';
import { History } from './screens/History.tsx';
import { Budgets } from './screens/Budgets.tsx';
import { Subscriptions } from './screens/Subscriptions.tsx';
import { Investments } from './screens/Investments.tsx';
import { Statements } from './screens/Statements.tsx';
import { sortQuietly } from './sorting.ts';
import { NameScreen, Places } from './screens/Places.tsx';
import { Settings } from './screens/Settings.tsx';
import { applyPrefs } from './prefs.ts';
import { canAddHome } from './device.ts';
import { AddHome } from './setupParts.tsx';
import { config, hasCard, isSetUp, useConfig, type AppConfig } from '../../src/config.ts';
import { sayAfterReload } from './copy.tsx';
import { useUpdate } from './update.tsx';
import { Setup, SignIn } from './screens/Setup.tsx';

// Sidebar groups; the phone's tab bar shows the first four and "More".
const NAV = [
  { path: '/', name: 'Overview', icon: LayoutDashboard, group: '' },
  { path: '/activity', name: 'Activity', icon: List, group: '' },
  { path: '/review', name: 'Review', icon: Inbox, group: '' },
  { path: '/budgets', name: 'Budgets', icon: Gauge, group: '' },
  { path: '/card', name: 'Credit card', icon: CreditCard, group: 'Your money' },
  { path: '/subscriptions', name: 'Subscriptions', icon: Repeat, group: 'Your money' },
  { path: '/investments', name: 'Investments', icon: TrendingUp, group: 'Your money' },
  { path: '/people', name: 'People', icon: UsersRound, group: 'Records' },
  { path: '/places', name: 'Places', icon: Store, group: 'Records' },
  { path: '/history', name: 'History', icon: ChartColumn, group: 'Records' },
  { path: '/statements', name: 'Statements', icon: FileText, group: 'Records' },
  { path: '/settings', name: 'Settings', icon: Gear, group: 'App' },
];
/** The screens this setup has: no credit card, no Credit card screen. */
const screens = () => NAV.filter(n => n.path !== '/card' || hasCard());
const TABS = [...NAV.slice(0, 4), { path: '/more', name: 'More', icon: Ellipsis, group: '' }];

const HINTS: Record<string, string> = { '/card': "What's due, and your installments", '/subscriptions': 'What repeats, and what it costs', '/investments': 'What your shares are worth', '/people': 'Friends, family and new names', '/places': 'Shop names and categories',
  '/history': 'Every month side by side', '/statements': "Add the bank's PDFs", '/settings': 'Salary, accounts, theme' };
const TINT: Record<string, number> = { '/card': 268, '/subscriptions': 255, '/investments': 152, '/people': 14, '/places': 40, '/history': 212, '/statements': 190 };
function More() {
  const newer = !!useUpdate()?.fresh.length;
  const groups = ['Your money', 'Records', 'App'].map(g => screens().filter(n => n.group === g));
  return (
    <div class="screen narrow">
      <header class="title-row"><h1>More</h1></header>
      {groups.map(g => <section class="card more-list" key={g[0].path}>
        {g.map(n => <a key={n.path} href={`#${n.path}`} class="more-row"><span class={`ic${TINT[n.path] ? '' : ' plain'}`} style={{ '--h': TINT[n.path] ?? 0 } as Record<string, number>}><n.icon size={18} strokeWidth={1.8} aria-hidden="true" /></span>
          <span class="tx-main"><span class="name">{n.name}</span><span class="sub">{n.path === '/settings' && newer ? 'A new version of Millim is ready' : HINTS[n.path]}</span></span><ChevronRight size={16} aria-hidden="true" /></a>)}
      </section>)}
    </div>
  );
}

/** The product's mark: the pace meter itself — a track, its fill, and today's tick. */
function Mark() {
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
      <rect x="1" y="8" width="20" height="6" rx="3" fill="var(--chart-track)" />
      <rect x="1" y="8" width="12" height="6" rx="3" fill="var(--accent)" />
      <rect x="15" y="5" width="2" height="12" rx="1" fill="var(--text)" />
    </svg>
  );
}

function App() {
  const { path: r, k, from } = useRoute();
  const summary = useApi<Summary>('summary'), reviewCount = summary.data?.review ?? null, refreshCount = summary.reload;
  // what the other tabs need, fetched quietly once the first screen is up, so they open at once
  useEffect(() => {
    const t = setTimeout(async () => { await allLoaded(); for (const x of [`entries?month=${cairoToday().slice(0, 7)}`, 'history', 'groups', 'review', 'budgets']) await api(x).catch(() => {}); sortQuietly(); }, 400);
    return () => clearTimeout(t);
  }, []);
  useEffect(sayAfterReload, []);
  usePhoneGestures();
  const month = useToday().slice(0, 7);
  const { scrolled, lifted, compact } = useScrolled();
  useEffect(() => { applyPrefs(); const m = matchMedia('(prefers-color-scheme: dark)'); m.addEventListener('change', applyPrefs); return () => m.removeEventListener('change', applyPrefs); }, []);

  const [base, arg, only] = ['/' + (r.split('/')[1] ?? ''), r.split('/')[2], r.split('/')[3]];
  const screen = base === '/activity' ? <Activity key={`${k} ${month}`} month={arg} only={only && decodeURIComponent(only)} />
    : base === '/review' ? <Review onDone={refreshCount} />
    : base === '/people' ? arg === 'meet' ? <MeetScreen key={k} onChange={refreshCount} /> : <People onChange={refreshCount} />
    : base === '/places' ? arg === 'name' || arg === 'same' ? <NameScreen key={k} find={arg === 'same'} /> : <Places onChange={refreshCount} />
    : base === '/settings' ? <Settings key={k} start={arg} onChange={refreshCount} />
    : base === '/history' ? <History go={go} />
    : base === '/budgets' ? <Budgets onChange={refreshCount} />
    : base === '/card' && hasCard() ? <Card key={k} start={arg && decodeURIComponent(arg)} />
    : base === '/subscriptions' ? <Subscriptions />
    : base === '/investments' ? <Investments onChange={refreshCount} />
    : base === '/statements' ? <Statements onDone={refreshCount} />
    : base === '/more' ? <More />
    : <Overview go={go} />;
  const active = screens().find(n => n.path === base) ?? (base === '/more' ? TABS[4] : NAV[0]);
  const activeTab = TABS.includes(active) ? active : TABS[4];
  // a screen that isn't one of the tabs can go back to where it was opened from
  const deep = !TABS.some(t => t.path === r) && active !== NAV[0];
  const nameOf = (p: string) => (p === '/more' ? 'More' : NAV.find(n => n.path === '/' + (p.split('/')[1] ?? ''))?.name ?? 'Back');
  // a task with steps of its own, like sorting places: the tab bar makes room for what to do next
  const flow = (base === '/places' && !!arg) || (base === '/people' && arg === 'meet');
  const back = flow ? (from === '/review' ? 'Review' : from === '/' ? 'Overview' : active.name) : from && nameOf(from) !== active.name ? nameOf(from) : base === '/activity' ? 'Overview' : 'More';
  // the browser's tab and a screen reader say where you are; what was pressed to get here is gone, so the keyboard starts at the new screen
  const canvas = useRef<HTMLElement>(null), first = useRef(true);
  useEffect(() => {
    document.title = active === NAV[0] ? 'Millim' : `${active.name} · Millim`;
    if (first.current) first.current = false; else if (!document.activeElement || document.activeElement === document.body) canvas.current?.focus({ preventScroll: true });
  }, [k, active]);
  const goBack = () => (from ? history.back() : go(base === '/activity' ? '/' : flow ? base : '/more'));

  return (
    <div class={`app${deep ? ' deep' : ''}${flow ? ' flow' : ''}`}>
      <aside class="sidebar">
        <a class="brand" href="#/"><Mark /><span><b>Millim</b><span class="scope">{config().bank} · personal</span></span></a>
        <nav aria-label="Main">
          {screens().map((n, i, all) => (
            <Fragment key={n.path}>
              {n.group && n.group !== all[i - 1]?.group && <span class="nav-group">{n.group}</span>}
              <a href={`#${n.path}`} class={`nav-item${n === active ? ' active' : ''}`} aria-current={n === active ? 'page' : undefined}>
                <n.icon size={16} strokeWidth={1.6} aria-hidden="true" /><span>{n.name}</span>
                {n.path === '/review' && !!reviewCount && <span class="nav-count num" aria-label={`${reviewCount} to review`}>{reviewCount}</span>}
              </a>
            </Fragment>
          ))}
        </nav>
      </aside>

      <header class={`phone-bar${scrolled ? ' scrolled' : ''}${lifted ? ' lifted' : ''}`}>
        {deep && <button class="back" onClick={goBack} aria-label={`Back to ${back}`}><ChevronLeft size={24} aria-hidden="true" />{back}</button>}
        <span class="bar-title" aria-hidden="true">{base === '/' ? MONTHS[+month.slice(5, 7) - 1] : flow ? (base === '/people' ? "Who's who" : 'Sort your places') : active.name}</span>
      </header>
      <div class="pull" aria-hidden="true"><span /></div>
      <main class="canvas" ref={canvas} tabIndex={-1}><Safe key={k}>{screen}</Safe></main>

      <nav class={`tabbar${compact ? ' compact' : ''}`} aria-label="Main" style={{ '--i': TABS.indexOf(activeTab) } as Record<string, number>}>
        {TABS.map(n => (
          <a key={n.path} href={`#${n.path}`} class={n === activeTab ? 'active' : ''} aria-current={n === activeTab ? 'page' : undefined}
            aria-label={n.path === '/review' && reviewCount ? `Review, ${reviewCount} waiting` : undefined}
            onClick={e => { if (n === activeTab && base === n.path) { e.preventDefault(); scrollTo({ top: 0, behavior: still() ? 'auto' : 'smooth' }); } }}>
            <span class="tab-icon"><n.icon size={21} strokeWidth={n === activeTab ? 2.1 : 1.6} aria-hidden="true" />{n.path === '/review' && !!reviewCount && <span class="tab-count num">{reviewCount}</span>}</span>
            <span class="tab-label">{n.name}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

/**
 * scrolled: the screen's title has gone under the phone's top bar.
 * lifted: anything at all has, so the bar with the back button frosts over.
 * compact: scrolling down a long screen, so the tab bar shrinks to its icons (back as soon as you scroll up), like iOS 26.
 */
function useScrolled() {
  const [s, setS] = useState({ scrolled: false, lifted: false, compact: false });
  useEffect(() => {
    let last = scrollY;
    const f = () => {
      const y = scrollY, dy = y - last;
      setS(prev => {
        const compact = y < 80 || y + innerHeight >= document.documentElement.scrollHeight - 4 ? false : dy > 6 ? true : dy < -6 ? false : prev.compact;
        const scrolled = y > 44, lifted = y > 4;
        return compact === prev.compact && scrolled === prev.scrolled && lifted === prev.lifted ? prev : { scrolled, lifted, compact };
      });
      if (Math.abs(dy) > 6) last = y;
    };
    f(); addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f);
  }, []);
  return s;
}

const refreshAll = () => dispatchEvent(new Event('millim:refresh'));

/** The day, also when it changes while Millim is open: a new day (or month) loads by itself. Never under an open sheet. */
function useToday() {
  const [today, setToday] = useState(cairoToday);
  useEffect(() => {
    const t = setInterval(() => { const d = cairoToday(); if (d !== today && !document.hidden && !document.body.classList.contains('sheet-open')) { setToday(d); refreshAll(); } }, 20_000);
    return () => clearInterval(t);
  }, [today]);
  return today;
}

/**
 * Phone gestures for the Home Screen app, which has no browser reload: pull down at the top of a screen to refresh it.
 * Data also refreshes by itself when you come back after a minute, and when the connection does.
 */
function usePhoneGestures() {
  useEffect(() => {
    const el = () => document.querySelector<HTMLElement>('.pull');
    let start: number | null = null, dy = 0;
    const set = (h: number, ready = false, dragging = false) => { const p = el(); if (p) { p.style.height = `${h}px`; p.classList.toggle('ready', ready); p.classList.toggle('drag', dragging); } };
    const stop = () => { if (start !== null) set(0); start = null; };
    const down = (e: TouchEvent) => { if (e.touches.length > 1) return stop(); start = scrollY <= 0 && !document.body.classList.contains('sheet-open') ? e.touches[0].clientY : null; dy = 0; };
    const drag = (e: TouchEvent) => { if (start === null) return; dy = Math.max(0, e.touches[0].clientY - start); if (scrollY > 0) return stop(); set(Math.min(72, dy * 0.45), dy * 0.45 >= 56, true); };
    const up = () => {
      if (start === null || dy * 0.45 < 56) return stop();
      start = null;
      const p = el(); p?.classList.add('busy'); set(44);
      refreshAll();
      // the spinner stays until the numbers are really here
      Promise.all([allLoaded(), new Promise(r => setTimeout(r, 500))]).then(() => { p?.classList.remove('busy'); set(0); });
    };
    let hiddenAt = 0;
    const vis = () => { if (document.hidden) hiddenAt = Date.now(); else if (hiddenAt && Date.now() - hiddenAt > 60_000) { refreshAll(); setTimeout(sortQuietly, 1500); } };
    const passive = { passive: true };
    addEventListener('touchstart', down, passive); addEventListener('touchmove', drag, passive); addEventListener('touchend', up); addEventListener('touchcancel', stop);
    document.addEventListener('visibilitychange', vis); addEventListener('online', refreshAll);
    return () => { removeEventListener('touchstart', down); removeEventListener('touchmove', drag); removeEventListener('touchend', up); removeEventListener('touchcancel', stop); document.removeEventListener('visibilitychange', vis); removeEventListener('online', refreshAll); };
  }, []);
}

/**
 * Opened with a one-time code, from the QR code (#/pair/<code>) or on the way to the Home Screen (…/home): swap it for a
 * token of this device's own. In an iPhone's browser the code isn't used yet: it goes along to the Home Screen app.
 */
const PAIR = /^#\/pair\/([0-9a-f]{32})(\/home)?$/;
function usePair() {
  const [s, setS] = useState<{ busy: boolean; adding: boolean; error?: string }>(() => { const code = PAIR.test(location.hash), adding = code && canAddHome(); return { busy: code && !adding, adding }; });
  const use = async () => {
    const [, code, home] = location.hash.match(PAIR) ?? [];
    if (!code) return;
    const then = home ? '#/' : '#/settings/phone';
    setS({ busy: true, adding: false });
    if (getToken()) { history.replaceState(null, '', then); location.reload(); return; } // already signed in here
    const j = await fetch('/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }), signal: AbortSignal.timeout(25_000) })
      .then(r => (r.status < 500 ? r.json() as Promise<{ token?: string; error?: string }> : null)).catch(() => null);
    if (!j) { setS({ busy: false, adding: false, error: "Couldn't reach your Millim. Check your connection, then open this again." }); return; } // the code is still good: keep it
    history.replaceState(null, '', j.token ? then : '#/'); // the code doesn't stay in the address
    if (j.token) { setToken(j.token); localStorage.setItem('millim.start', '1'); location.reload(); return; }
    setS({ busy: false, adding: false, error: j.error });
  };
  useEffect(() => {
    if (!s.adding) use();
    const again = () => { if (PAIR.test(location.hash)) location.reload(); }; // a new page, so that it gets the right manifest
    addEventListener('hashchange', again); return () => removeEventListener('hashchange', again);
  }, []);
  return { ...s, use };
}

/** One screen that can't be drawn doesn't take the others with it. The kept copy of the numbers goes, in case that was the reason. */
function Safe({ children }: { children: ComponentChildren }) {
  const [broken, again] = useErrorBoundary(e => { console.error(e); forget(); });
  return broken ? <div class="screen narrow"><ErrorLine error="This screen can't be shown right now. Your data is safe." retry={() => { again(); refreshAll(); }} /></div> : <>{children}</>;
}
function Guard() {
  const [broken] = useErrorBoundary(e => { console.error(e); forget(); });
  if (broken) return <main class="signin"><div class="signin-box"><h1>Something went wrong</h1><p class="subline">Your data is safe. Reload to carry on.</p><div class="row-actions"><button class="btn primary" onClick={() => location.reload()}>Reload</button></div></div></main>;
  return <Root />;
}

/** What to show first: signing in, the first-time setup (no card digits yet), or the app. */
function Root() {
  const [screen, setScreen] = useState<'loading' | 'signin' | 'setup' | 'app' | 'lost'>(getToken() && isSetUp() ? 'app' : 'loading');
  const [ways, setWays] = useState({ password: false, token: true });
  const pair = usePair();
  const [here, setHere] = useState(false); // "use the browser instead"
  const [out] = useState(() => { const o = sessionStorage.getItem('millim.out'); sessionStorage.removeItem('millim.out'); return o ? 'This device was signed out. Sign in again.' : undefined; });
  const start = () => {
    if (screen === 'lost') setScreen('loading');
    if (!getToken()) {
      fetch('/api/setup', { signal: AbortSignal.timeout(25_000) }).then(r => r.json()).then(w => { if (typeof w.password !== 'boolean') throw w; setWays(w); setScreen('signin'); }).catch(() => setScreen('lost'));
      return;
    }
    // the last copy of the setup is used at once (above); this is the fresh one from the server
    api<AppConfig>('config').then(c => {
      const fresh = JSON.stringify(c), changed = fresh !== localStorage.getItem('millim.config');
      useConfig(c);
      if (changed) { localStorage.setItem('millim.config', fresh); refreshAll(); }
      setScreen(isSetUp(c) ? 'app' : 'setup');
    }).catch(() => { if (getToken()) setScreen(isSetUp() ? 'app' : 'lost'); }); // offline: keep the last copy
  };
  useEffect(start, []);
  if (pair.busy) return <main class="signin" aria-busy="true"><p class="subline">Signing in…</p></main>;
  if (pair.adding) return <AddHome signedIn skip={getToken() ? 'Not now' : 'Use this browser instead'} onSkip={pair.use} />;
  if (screen === 'signin' && canAddHome() && !here && !pair.error && (ways.password || ways.token)) return <AddHome signedIn={false} skip="Use this browser instead" onSkip={() => setHere(true)} />;
  return screen === 'app' ? <App /> : screen === 'signin' ? <SignIn ways={ways} note={pair.error ?? out} /> : screen === 'setup' ? <Setup onDone={() => { location.hash = '#/'; setScreen('app'); }} />
    : <main class="signin" aria-busy={screen === 'loading'}>{screen === 'lost' && <div class="signin-box"><ErrorLine error="Couldn't reach your Millim. Check your internet, then try again." retry={start} /></div>}</main>;
}

// your bank, time zone and accounts: the last copy at once (no wait), then a fresh one from the server
try { useConfig(JSON.parse(localStorage.getItem('millim.config') ?? 'null')); } catch { /* first run */ }
openLast();
render(<Guard />, document.getElementById('app')!);
