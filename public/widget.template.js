// Millim — the spending widget, for Scriptable (iPhone). Sizes: small, medium, large, and the Lock Screen's three.
// Run it once inside Scriptable: it asks for your token, tries it, and keeps it in the iPhone's Keychain.
//
// One number (spent this month) · a bar against your usual month or your budget, with a tick where it would be by today · the
// biggest categories · the latest payments. Status is an icon and words, never colour alone. A quieter colour is the same colour
// with less opacity: a clear or tinted Home Screen shows every colour as white, and only opacity still tells things apart.

// Your Millim's address. Copied from Millim (https://<your Millim>/widget.js) it's already filled in; a copy of the template asks for it.
const FILLED = '__MILLIM_SERVER__';
const SERVER_KEY = 'millim.server', KEY = 'millim.api-token';
const inWidget = config.runsInWidget, family = config.widgetFamily ?? 'medium', home = !family.startsWith('accessory');

/** A value from the Keychain, or ''. The iPhone may refuse to open it while it's locked. */
function saved(key) { try { return Keychain.contains(key) ? Keychain.get(key) : ''; } catch (e) { return ''; } }
for (const [k, old] of [[SERVER_KEY, 'mon.server'], [KEY, 'mon.api-token']]) { // saved before the app was renamed
  const was = saved(old);
  if (!was) continue;
  if (!saved(k)) Keychain.set(k, was);
  Keychain.remove(old);
}
let API = FILLED.startsWith('https://') ? FILLED : saved(SERVER_KEY);

// ---------- asking the server ----------
/** status 0: no connection. data: null when the answer isn't JSON (a Wi-Fi sign-in page, a server that's down). */
async function ask(path, token, at = API) {
  const r = new Request(at + path);
  if (token) r.headers = { Authorization: `Bearer ${token}` };
  r.timeoutInterval = 15;
  try {
    const raw = await r.loadString(), status = r.response ? r.response.statusCode : 0;
    try { return { status, data: JSON.parse(raw) }; } catch (e) { return { status, data: null }; }
  } catch (e) { return { status: 0, data: null }; }
}
const readable = d => !!d && typeof d === 'object' && /^\d{4}-(0[1-9]|1[0-2])$/.test(d.month) && Number.isFinite(d.spent);

// the last good answer, for when there's no connection
const fm = FileManager.local(), KEPT = fm.joinPath(fm.documentsDirectory(), 'millim-summary.json');
function kept() {
  try { const d = JSON.parse(fm.readString(KEPT)); return readable(d) ? { d, at: fm.modificationDate(KEPT) ?? new Date(0) } : null; } catch (e) { return null; }
}

// when there are no numbers to show: a sentence, two words for the Lock Screen, and what a tap opens
const RUN = { say: 'Open Scriptable and run Millim once, to connect this widget.', short: 'Open Scriptable', open: 'script' };
const SIGNED_OUT = { ...RUN, say: 'Millim no longer accepts this widget’s token. Open Scriptable, run Millim, and give it a new one.' };
const OUTDATED = { say: 'Your Millim is newer than this widget. In Millim, open Settings, iPhone shortcut, Add the widget, and copy its code again.', short: 'Copy it again', open: '/#/settings/phone' };
const STOPPED = { ...RUN, say: 'This widget stopped. Open Scriptable and run Millim to see why.' };

/** { d }: the numbers, with `old: { why, at }` when they're the last ones it got. Or one of the sentences above. */
async function numbers() {
  const token = saved(KEY), last = kept();
  // no token, but numbers from today: the iPhone is probably locked, and it will find it next time
  if (!token || !API) return API && last && Date.now() - last.at < 864e5 ? { d: last.d, old: { why: '', at: last.at } } : RUN;
  const { status, data } = await ask('/api/summary', token);
  if (status === 401) { try { fm.remove(KEPT); } catch (e) { /* there were none */ } return SIGNED_OUT; }   // signed out from another device: the last numbers go too
  if (status === 200 && readable(data)) { try { fm.writeString(KEPT, JSON.stringify(data)); } catch (e) { /* no room: it's only for later */ } return { d: data }; }
  if (status === 200 && data) return OUTDATED;
  const why = status ? 'No answer' : 'Offline';
  if (last) return { d: last.d, old: { why, at: last.at } };
  return status ? { say: 'Millim didn’t answer. The widget tries again by itself.', short: 'No answer', open: '' }
    : { say: 'No connection. Your numbers come back with it.', short: 'Offline', open: '' };
}

// ---------- the first run, inside Scriptable ----------
async function question(title, message, buttons, { field, sheet } = {}) {
  const a = new Alert();
  a.title = title; a.message = message;
  if (field) a.addTextField(field, '');
  for (const b of buttons) a.addAction(b);
  a.addCancelAction(buttons.length ? 'Cancel' : 'OK');
  const i = sheet ? await a.presentSheet() : await a.presentAlert();
  return { pressed: buttons[i] ?? null, typed: field ? a.textFieldValue(0) ?? '' : '' };
}

/** Ends with a widget to show (true), or with nothing changed (false). */
async function connect() {
  while (!API) {
    const q = await question('Your Millim’s address', 'As your browser shows it, for example https://millim.your-name.workers.dev', ['Save'], { field: 'https://' });
    if (!q.pressed) return false;
    const url = `https://${q.typed.trim().replace(/^https?:\/\//i, '').replace(/[/#?].*$/, '')}`, r = url.length > 11 ? await ask('/api/health', '', url) : null;
    if (r && r.data && r.data.ok) { Keychain.set(SERVER_KEY, url); API = url; }
    else if (!(await question('Millim isn’t there', r && r.status === 0 ? 'There’s no connection, or the address isn’t right.' : 'Check the address, and copy it from your browser if you can.', ['Try again'])).pressed) return false;
  }
  const token = saved(KEY);
  const now = token ? (await ask('/api/summary', token)).status : 401;
  if (now !== 401) {
    const q = await question('Millim', now === 200 ? 'This widget is connected.' : 'Millim can’t be reached right now.', ['Preview widget', 'Change token'], { sheet: true });
    if (q.pressed !== 'Change token') return q.pressed !== null;
  }
  for (;;) {
    const q = await question('Connect this widget', `${token ? 'Millim no longer accepts the old token, or you’re changing it. ' : ''}In Millim, open Settings, iPhone shortcut, Add the widget, and copy the token. Then tap “Use copied token”, or paste it here.`, ['Use copied token', 'Save'], { field: 'Token' });
    if (!q.pressed) return false;
    // read from the clipboard itself: some iOS versions hand back nothing from the field
    const t = String((q.pressed === 'Save' ? q.typed : Pasteboard.pasteString()) ?? '').trim().replace(/^Bearer\s+/i, '');
    const status = /^[0-9a-f]{64}$/i.test(t) ? (await ask('/api/summary', t)).status : -1;
    if (status === 200) {
      Keychain.set(KEY, t);                    // the old one stays until a new one works
      await question('Connected', 'Add a Scriptable widget to your Home Screen, hold it, tap Edit Widget, and choose Millim as the script.', ['Show me']);
      return true;
    }
    const why = !t ? 'Nothing was copied or pasted.' : status === -1 ? `That isn’t the token: it has 64 letters and digits, and this has ${t.length} characters.`
      : status === 401 ? 'Millim doesn’t accept this token. Copy it again.' : status ? 'Millim didn’t answer, so the token couldn’t be tried. Wait a minute.' : 'There’s no connection, so the token couldn’t be tried.';
    if (!(await question('Not connected yet', why, ['Try again'])).pressed) return false;
  }
}

// ---------- how things look ----------
const dyn = (l, d, a = 1) => Color.dynamic(new Color(l, a), new Color(d, a));
const INK = ['#0b0b0b', '#f0efec'], ACCENT = ['#2a78d6', '#3987e5'], WARN = ['#fab219', '#fab219'], BAD = ['#d03b3b', '#dd4a4a'];
const C = { surface: dyn('#fcfcfb', '#1a1a19'), ink: dyn(...INK), ink2: dyn(...INK, 0.78), muted: dyn(...INK, 0.62), hair: dyn(...INK, 0.14), chip: dyn(...INK, 0.08),
  accent: dyn(...ACCENT), good: new Color('#0ca30c'), income: dyn('#006300', '#0ca30c'), white: Color.white(), quiet: new Color('#ffffff', 0.3), dark: new Color('#000000', 0.8) };
const TEXT = s => Font.systemFont(s), MEDIUM = s => Font.mediumSystemFont(s), SEMI = s => Font.semiboldSystemFont(s);
const FIGURE = s => Font.semiboldRoundedSystemFont(s), FIGURE2 = s => Font.mediumRoundedSystemFont(s);

// SF Symbol per category (same mapping as the web app)
const SYMBOL = {
  'Food & Drinks': 'fork.knife', 'Food Delivery': 'takeoutbag.and.cup.and.straw', Groceries: 'cart', Transport: 'car', Shopping: 'bag', Clothing: 'tshirt', Subscriptions: 'repeat',
  'Bills & Phone': 'iphone', Entertainment: 'film', Shipping: 'shippingbox', 'Government & Fees': 'building.columns', 'Bank Fees': 'creditcard', Cash: 'banknote', Health: 'cross.case', 'Beauty & Care': 'scissors', Education: 'graduationcap', Travel: 'airplane', Charity: 'heart',
  'Sent via InstaPay': 'arrow.up.right', 'Received via InstaPay': 'arrow.down.left', 'Paid back by friends': 'arrow.down.left', 'Other income': 'arrow.down.left', 'Wallet top-ups': 'wallet.pass',
  'Settled with people': 'arrow.left.arrow.right', Family: 'person.2', Household: 'house', Investing: 'chart.line.uptrend.xyaxis', Salary: 'briefcase', 'Extra work': 'briefcase', Interest: 'percent',
};
const SHORT = { 'Sent via InstaPay': 'InstaPay sent', 'Received via InstaPay': 'InstaPay received', 'Government & Fees': 'Government' };

// Widget sizes in points, from Apple's Human Interface Guidelines: a small one is S by S, a medium one M by S, a large one M by L.
const PAD = 16;
const [S, M, L] = (() => {
  const { width, height } = Device.screenSize(), w = Math.min(width, height), tall = Math.max(width, height) / w > 2;
  if (Device.isPad()) return [141, 305, 305];
  if (!tall) return w >= 414 ? [159, 348, 357] : w >= 375 ? [148, 321, 324] : [141, 292, 311];
  return w >= 428 ? [170, 364, 382] : w === 414 ? [169, 360, 379] : w >= 402 ? [162, 344, 366] : w >= 390 ? [158, 338, 354] : [155, 329, 345];
})();
// how much room things take, from comfortable to tight: the first that fits is used
const FITS = [{ hero: 34, gap: 10, after: 8, foot: 12 }, { hero: 30, gap: 8, after: 6, foot: 8 }, { hero: 27, gap: 6, after: 5, foot: 6 }];
const line = size => size * 1.2, BAR = 10, NOTE = 2 + line(11);

// ---------- numbers and words ----------
const digits = (n, places = 0) => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places });
const full = n => { const a = Math.round(Math.abs(n)); return (n < 0 && a ? '−' : '') + digits(a); };
const compact = n => { const a = Math.abs(n); return a < 9999.5 ? full(n) : (n < 0 ? '−' : '') + (a < 999950 ? `${digits(a / 1e3, 1)}k` : `${digits(a / 1e6, 2)}M`); };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const date = day => `${MON[+day.slice(5, 7) - 1] ?? ''} ${+day.slice(8, 10)}`;
/** A name you typed or the bank wrote, kept apart from the numbers after it: an Arabic one would pull them to its other side. */
const name = s => `\u2068${s}\u2069`;
const localDay = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5;

const n = x => (Number.isFinite(x) ? x : 0), str = x => (typeof x === 'string' ? x : ''), part = x => (x && typeof x === 'object' ? x : {}), list = x => (Array.isArray(x) ? x.filter(y => y && typeof y === 'object') : []);
const isDay = x => /^\d{4}-\d{2}-\d{2}/.test(x) && !Number.isNaN(Date.parse(x.slice(0, 10)));
/** What the widget uses of the server's answer. Anything missing (an older or newer Millim) is left out, never drawn wrong. */
function tidy({ d, old }) {
  const accounts = part(d.accounts), current = part(accounts.current), credit = part(accounts.credit), st = part(credit.statement);
  // the day where your Millim is, also when these numbers are from an earlier one
  const days = old ? Math.max(0, localDay(new Date()) - localDay(old.at)) : 0, today = new Date(Date.parse((isDay(d.updatedAt) ? d.updatedAt : `${d.month}-01`).slice(0, 10)) + days * 864e5).toISOString().slice(0, 10);
  const target = n(d.target ?? d.typical), due = !st.paid && isDay(st.due) ? n(st.unpaid ?? st.amount) : 0;
  return {
    today, mon: MON[+d.month.slice(5, 7) - 1], monthName: str(d.monthName) || MON[+d.month.slice(5, 7) - 1], currency: str(d.currency) || 'EGP', spent: d.spent, target, budget: d.targetKind === 'budget', pace: n(d.pace),
    left: !old && d.daysInMonth >= d.day ? d.daysInMonth - d.day : null, old: old ? [old.why, stamp(old.at)].filter(Boolean).join(' · ') : '', oldDay: old ? (days ? date(stampDay(old.at)) : clock(old.at)) : '',
    categories: list(d.categories).filter(c => c.amount > 0 && str(c.name)), recent: list(d.recent).filter(e => isDay(e.date) && Number.isFinite(e.amount)), review: n(d.review),
    balance: Number.isFinite(current.balance) && (current.at || current.balance) ? `Balance ${compact(current.balance)}` : '',
    card: d.hasCard === false ? '' : due > 0 ? `Card ${full(due)} ${st.due < today ? 'was due' : 'due'} ${date(st.due)}` : credit.at ? `Card owed ${compact(n(credit.owed))}` : '',
    notes: notes(d, old),
  };
}
const two = n => String(n).padStart(2, '0'), clock = at => `${two(at.getHours())}:${two(at.getMinutes())}`, stampDay = at => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
const stamp = at => `${date(stampDay(at))}, ${clock(at)}`;

/** The quiet line at the end: [in full, in short], what matters most first. */
function notes(d, old) {
  const out = [], miss = part(d.missing), groups = list(d.groups).filter(g => Number.isFinite(g.amount)), owed = part(d.widget).showOwed ? n(part(d.household).dueNow) : 0;
  if (old) { const s = [old.why, stamp(old.at)].filter(Boolean).join(' · '); out.push([s, s]); }
  if (isDay(miss.from) && isDay(miss.to)) { const s = `${date(miss.from)}${miss.to > miss.from ? ` to ${date(miss.to)}` : ''} missing`; out.push([s, s]); }
  // what you grouped and kept out of the month (a car deposit, cash you kept)
  if (groups.length) out.push([`Kept out: ${groups.map(g => `${name(str(g.name) || 'a group')} ${compact(g.amount)}`).join(' · ')}`, groups.length === 1 ? `Kept out: ${compact(groups[0].amount)}` : `${groups.length} things kept out`]);
  // what others owe you, only if you turned it on (Settings → More settings)
  if (owed > 0) { const s = `Owed by ${name(str(d.household.who) || 'family')}: ${compact(owed)}`; out.push([s, s]); }
  return out;
}

/** Against your budget or your usual month, by today. The same limits as the app's Overview. */
function status(d) {
  if (!(d.target > 0)) return { words: 'spent so far', short: 'spent so far', color: ACCENT };
  const over = d.spent - d.target, diff = d.spent - d.pace, by = Math.abs(diff), off = d.pace > 0 ? diff / d.pace : 0, usual = !d.budget;
  if (d.budget && over >= 0.5) return { icon: '▲', color: BAD, words: `${full(over)} over budget`, short: `${compact(over)} over budget` };
  if (Math.abs(off) <= 0.05) return { icon: '●', color: ACCENT, words: usual ? 'As usual by today' : 'On pace', short: usual ? 'as usual' : 'on pace' };
  if (diff < 0) return { icon: '▼', color: ACCENT, tint: C.good, words: `${full(by)} ${usual ? 'under usual' : 'under pace'}`, short: `${compact(by)} under ${usual ? 'usual' : 'pace'}` };
  return { icon: '▲', color: off <= 0.25 ? WARN : BAD, words: `${full(by)} ${usual ? 'over usual' : 'over pace'}`, short: `${compact(by)} over ${usual ? 'usual' : 'pace'}` };
}

function when(iso, today) {
  const day = iso.slice(0, 10), ago = Math.round((Date.parse(today) - Date.parse(day)) / 864e5);
  if (ago === 0) return iso.length > 10 ? `Today ${iso.slice(11, 16)}` : 'Today';
  return ago === 1 ? 'Yesterday' : ago > 1 && ago < 7 ? WEEK[new Date(`${day}T12:00:00Z`).getUTCDay()] : date(day);
}

// ---------- building blocks ----------
function text(parent, s, size, color = C.ink, font = TEXT, smallest = 0.7) {
  const t = parent.addText(String(s));
  t.font = font(size); t.textColor = color; t.lineLimit = 1; t.minimumScaleFactor = smallest;
  return t;
}
function row(parent, spacing = 0) { const s = parent.addStack(); s.layoutHorizontally(); s.spacing = spacing; s.centerAlignContent(); return s; }
function column(parent, spacing = 0) { const s = parent.addStack(); s.layoutVertically(); s.spacing = spacing; return s; }
// in Scriptable a size of 0 means "as wide as it likes", so an empty piece isn't drawn at all
function block(parent, w, h, color) { if (w < 0.5) return; const b = parent.addStack(); b.size = new Size(w, h); b.backgroundColor = color; return b; }
const gap = (parent, w) => { if (w >= 0.5) parent.addSpacer(w); };
function symbol(parent, category, size, color) {
  const s = SFSymbol.named(SYMBOL[category] ?? 'tag') ?? SFSymbol.named('tag');
  s.applyFont(Font.mediumSystemFont(size));
  const img = parent.addImage(s.image);
  img.imageSize = new Size(size + 2, size + 2); img.tintColor = color;
}

/** The bar is a usual month, or your budget: filled up to what you spent, with a tick where that would be by today. */
function meter(parent, d, width, h, fill, track, tick) {
  const m = row(parent);
  m.size = new Size(width, h); m.cornerRadius = h / 2; m.backgroundColor = track;
  const spent = Math.min(Math.max(d.spent / d.target, 0), 1) * width, at = Math.min(Math.max((d.pace / d.target) * width, 2), width - 4);
  // a hair of space on both sides, so the tick is there in white on white too
  if (spent <= at) { block(m, spent, h, fill); gap(m, at - spent); block(m, 2, h, tick); gap(m, width - at - 2); }
  else { block(m, at - 1, h, fill); gap(m, 1); block(m, 2, h, tick); gap(m, 1); block(m, spent - at - 3, h, fill); gap(m, width - Math.max(spent, at + 3)); }
}

/** The month, the number, the bar and how it compares. */
function hero(parent, d, k, width, big = k.hero) {
  const st = status(d);
  const month = row(parent, 4), number = row(parent, 3);
  text(month, d.monthName, 11, C.muted, SEMI); if (d.left !== null) text(month, `· ${d.left === 0 ? 'last day' : d.left === 1 ? '1 day left' : `${d.left} days left`}`, 11, C.muted);
  number.bottomAlignContent();
  text(number, Math.abs(d.spent) < 1e7 ? full(d.spent) : compact(d.spent), big, C.ink, FIGURE, 0.6);
  const unit = column(number); text(unit, d.currency, 11, C.muted, SEMI, 1); unit.addSpacer(big * 0.14);
  if (d.target > 0) { parent.addSpacer(k.gap); meter(parent, d, width, BAR, dyn(...st.color), dyn(...st.color, 0.22), C.ink); parent.addSpacer(k.after); }
  else row(parent).size = new Size(width, 4);  // as wide as the bar would be: a column narrower than its size would be centred in it
  const how = row(parent, 4);
  if (st.icon) text(how, st.icon, 9, st.tint ?? dyn(...st.color), SEMI, 1); text(how, st.words, 12, C.ink2, MEDIUM);
}
const heroHeight = (d, k, big = k.hero) => line(11) + line(big) + (d.target > 0 ? k.gap + BAR + k.after : 4) + line(12);

/** The biggest categories, each bar measured against the first. */
function categories(parent, d, n, width) {
  const col = column(parent, 6), list = d.categories.slice(0, n);
  col.size = new Size(width, 0);
  if (!list.length) { const t = text(col, 'What you spend shows up here by category.', 11, C.muted, TEXT, 1); t.lineLimit = 3; return; }
  for (const c of list) {
    const r = column(col, 3), top = row(r, 5), w = Math.max((c.amount / list[0].amount) * width, 4), b = row(r);
    top.size = new Size(width, 0);
    symbol(top, c.name, 10, C.ink2); text(top, SHORT[c.name] ?? c.name, 11, C.ink2, MEDIUM, 0.85); top.addSpacer(); text(top, compact(c.amount), 11, C.ink, FIGURE2, 1);
    block(b, w, 4, C.accent).cornerRadius = 2; gap(b, width - w);
  }
}
const categoriesHeight = n => n * (line(11) + 7) + (n - 1) * 6;

function footer(w, d) { const r = row(w, 8); text(r, d.balance, 11, C.muted); r.addSpacer(); text(r, d.card, 11, C.muted); }
const note = (w, s) => { w.addSpacer(2); text(w, s, 11, C.muted, TEXT, 0.8); };
/** All of them on one line, in short when there's more than one. */
const oneLine = d => (d.notes.length > 1 ? d.notes.map(n => n[1]).join(' · ') : d.notes.length ? d.notes[0][0] : '');

// ---------- the widgets ----------
function small(w, d) {
  const height = S - 2 * PAD, base = k => heroHeight(d, k, k.hero - 4) + (d.target > 0 ? 2 + line(11) : 0);
  let n = Math.min(d.notes.length, 2), k = FITS.find(k => base(k) + n * NOTE <= height);
  if (!k) { n = Math.min(n, 1); k = FITS.find(k => base(k) + n * NOTE <= height) ?? FITS[2]; }
  hero(w, d, k, S - 2 * PAD, k.hero - 4);
  if (d.target > 0) { w.addSpacer(2); text(w, `${d.budget ? 'Budget' : 'Usual month'} ${full(d.target)}`, 11, C.muted); }
  for (const [, short] of d.notes.slice(0, n)) note(w, short);
}

function top(w, d, k, n) {
  const all = M - 2 * PAD, right = Math.round((all - 16) * 0.49), left = all - 16 - right, r = row(w, 16);
  r.topAlignContent();
  const l = column(r);
  l.size = new Size(left, 0);
  hero(l, d, k, left); categories(r, d, n, right);
}

function medium(w, d) {
  const height = S - 2 * PAD, last = oneLine(d), foot = d.balance || d.card, rest = k => (foot ? k.foot + line(11) : 0) + (last ? NOTE : 0);
  const [k, n] = FITS.flatMap(k => [[k, 4], [k, 3]]).find(([k, n]) => Math.max(heroHeight(d, k), categoriesHeight(n)) + rest(k) <= height) ?? [FITS[2], 3];
  top(w, d, k, n);
  if (foot) { w.addSpacer(k.foot); footer(w, d); }
  if (last) note(w, last);
}

function large(w, d) {
  const height = L - 2 * PAD, last = oneLine(d), rowHeight = 30, want = Math.min(d.recent.length, 5);
  const rest = air => Math.max(heroHeight(d, FITS[0]), categoriesHeight(4)) + 3 * air + 1 + line(11) + line(11) + (last ? NOTE : 0) + 2, rows = air => Math.floor((height - rest(air)) / rowHeight);
  const air = rows(11) >= want ? 11 : 8;
  top(w, d, FITS[0], 4);
  w.addSpacer(air); block(w, M - 2 * PAD, 1, C.hair); w.addSpacer(air);
  const head = row(w, 4);
  text(head, 'Latest', 11, C.muted, SEMI); head.addSpacer();
  if (d.review > 0) { text(head, '●', 8, dyn(...WARN)); text(head, `${d.review} to review`, 11, C.ink2, MEDIUM); }
  w.addSpacer(air - 2);
  if (!d.recent.length) text(w, 'Your next bank message shows up here.', 11, C.muted);
  for (const e of d.recent.slice(0, Math.min(rows(air), 5))) {
    const r = row(w, 9), chip = row(r), back = e.type === 'income' || e.amount < 0, places = Math.abs(e.amount) < 1 ? 2 : 0;
    r.size = new Size(M - 2 * PAD, rowHeight);
    chip.size = new Size(24, 24); chip.cornerRadius = 7; chip.backgroundColor = C.chip;
    chip.addSpacer(); symbol(chip, e.category, 11, C.ink2); chip.addSpacer();
    const mid = column(r), who = row(mid, 4);
    text(who, str(e.merchant) || 'A payment', 12, C.ink, MEDIUM, 0.9); if (e.needsReview) text(who, '●', 7, dyn(...WARN), TEXT, 1);
    // what it is, or what it still needs from you
    const what = !e.needsReview ? SHORT[e.category] ?? str(e.category) : e.category === 'Sent via InstaPay' ? 'who was it for?' : 'pick a category';
    text(mid, [when(e.date, d.today), what].filter(Boolean).join(' · '), 10.5, C.muted, TEXT, 0.9);
    r.addSpacer();
    text(r, `${back ? '+' : '−'}${digits(places ? e.amount : Math.round(Math.abs(e.amount)), places)}${e.currency && e.currency !== d.currency ? ` ${e.currency}` : ''}`, 13, back ? C.income : C.ink, FIGURE2, 1);
  }
  w.addSpacer();
  footer(w, d); if (last) note(w, last);
}

// Lock Screen: the iPhone colours these itself, so shape and words carry the meaning
function lockRect(w, d) {
  const st = status(d), r = row(w, 4);
  r.bottomAlignContent();
  text(r, d.mon, 13, C.white, SEMI); text(r, full(d.spent), 18, C.white, FIGURE);
  w.addSpacer(4);
  if (d.target > 0) { meter(w, d, 150, 6, C.white, C.quiet, C.dark); w.addSpacer(4); }
  text(w, d.old || (st.icon ? `${st.icon} ${st.short}` : st.short), 12, C.white, MEDIUM);
}
function lockCircle(w, d) {
  const size = 64, lw = 6, share = d.target > 0 ? d.spent / d.target : 0, ctx = new DrawContext();
  ctx.size = new Size(size, size); ctx.opaque = false; ctx.respectScreenScale = true;
  const arc = (to, color) => {
    const p = new Path(), r = (size - lw) / 2, c = size / 2, steps = 60;
    for (let i = 0; i <= steps; i++) { const a = (-90 + 360 * to * (i / steps)) * Math.PI / 180, pt = new Point(c + r * Math.cos(a), c + r * Math.sin(a)); if (i) p.addLine(pt); else p.move(pt); }
    ctx.addPath(p); ctx.setStrokeColor(color); ctx.setLineWidth(lw); ctx.strokePath();
  };
  arc(1, C.quiet); if (share > 0) arc(Math.min(share, 1), C.white);
  const s = d.target > 0 ? `${Math.max(0, Math.round(share * 100))}%` : compact(d.spent);
  ctx.setTextColor(C.white); ctx.setTextAlignedCenter();
  ctx.setFont(FIGURE(s.length > 5 ? 12 : 15)); ctx.drawTextInRect(s, new Rect(0, size / 2 - 11, size, 20));
  ctx.setFont(MEDIUM(8)); ctx.drawTextInRect(d.oldDay || (!(d.target > 0) ? 'spent' : d.budget ? 'of budget' : 'of usual'), new Rect(0, size / 2 + 7, size, 12));
  w.addImage(ctx.getImage()).imageSize = new Size(size, size);
}
function lockLine(w, d) { const st = status(d); text(w, `${d.mon} ${full(d.spent)} · ${d.oldDay ? `from ${d.oldDay}` : st.short}`, 12, C.white); }

/** No numbers: what to do about it. */
function sentence(w, m) {
  if (family === 'accessoryInline') { text(w, `Millim: ${m.short}`, 12, C.white); return; }
  if (home) { text(w, 'Millim', 13, C.ink, SEMI); w.addSpacer(6); }
  const t = text(w, home ? m.say : family === 'accessoryCircular' ? m.short : `Millim\n${m.short}`, home ? 12 : 11, home ? C.ink2 : C.white, home ? TEXT : MEDIUM);
  t.lineLimit = home ? 7 : 3; t.minimumScaleFactor = 0.8;
  if (family === 'accessoryCircular') t.centerAlignText();
}

function draw(answer) {
  const w = new ListWidget();
  if (home) { w.backgroundColor = C.surface; w.setPadding(PAD, PAD, PAD, PAD); }
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  if (!answer.d) { sentence(w, answer); if (answer.open === 'script') w.url = URLScheme.forRunningScript(); else if (API) w.url = API + answer.open; return w; }
  const d = tidy(answer);
  w.url = API;                                 // a tap opens Millim in Safari
  ({ small, large, extraLarge: large, accessoryInline: lockLine, accessoryRectangular: lockRect, accessoryCircular: lockCircle }[family] ?? medium)(w, d);
  return w;
}

// ---------- run ----------
try {
  if (inWidget) Script.setWidget(draw(await numbers()));
  else if (await connect()) await draw(await numbers()).presentMedium();
} catch (e) {
  console.error(e);
  if (inWidget) Script.setWidget(draw(STOPPED));
  else await question('Millim’s widget stopped', `${e.message}\n\nCopy the widget’s code again from Millim. If that doesn’t help, please report it: github.com/zoatel/Millim/issues`, []);
}
Script.complete();
