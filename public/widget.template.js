// Millim — spending widget for Scriptable (iOS).
// Sizes: small, medium, large, and Lock Screen (rectangular, circular, inline).
// First run inside the Scriptable app: paste your API token once; it is kept in the iOS Keychain.
//
// Design: one hero number (spent this month) · a meter against your usual month with a tick for
// "where a usual month is by today" · ranked category bars in one hue with SF Symbols · status as
// icon + words, never color alone. Bars are built from stacks so they follow light/dark mode.

// Your Millim server. Opened from https://<your app>/widget.js, the server fills in its own address here;
// a copy of the template asks for it once and keeps it in the iOS Keychain.
const FILLED = '__MILLIM_SERVER__';
const SERVER_KEY = 'millim.server';
const KEY = 'millim.api-token';
for (const [k, old] of [[SERVER_KEY, 'mon.server'], [KEY, 'mon.api-token']]) { // saved before the app was renamed
  if (!Keychain.contains(old)) continue;
  if (!Keychain.contains(k)) Keychain.set(k, Keychain.get(old));
  Keychain.remove(old);
}
let API = FILLED.startsWith('https://') ? FILLED : (Keychain.contains(SERVER_KEY) ? Keychain.get(SERVER_KEY) : '');
const NUMBERS = 'rounded'; // 'rounded' (SF Pro Rounded) or 'default' (SF Pro) for the figures

// ---------- server and token ----------
async function server() {
  if (API || config.runsInWidget) return API;
  const a = new Alert();
  a.title = 'Your Millim address';
  a.message = 'The web address of your Millim app, e.g. https://millim.yourname.workers.dev';
  a.addTextField('https://', '');
  a.addAction('Save');
  a.addCancelAction('Cancel');
  if ((await a.presentAlert()) === -1) return '';
  const url = (a.textFieldValue(0) || '').trim().replace(/\/+$/, '');
  if (url.startsWith('https://')) { Keychain.set(SERVER_KEY, url); API = url; }
  return API;
}

async function token() {
  if (Keychain.contains(KEY)) {
    if (config.runsInWidget) return Keychain.get(KEY);
    const m = new Alert();
    m.title = 'Millim';
    m.addAction('Preview widget');
    m.addAction('Change token');
    if ((await m.presentSheet()) === 0) return Keychain.get(KEY);
    Keychain.remove(KEY);
  }
  if (config.runsInWidget) return null;

  const a = new Alert();
  a.title = 'Millim API token';
  a.message = 'Scan the QR code on your laptop and copy the token, then tap "Use copied token". Or paste it in the field and tap "Save".';
  a.addTextField('token', '');
  a.addAction('Use copied token');
  a.addAction('Save');
  a.addCancelAction('Cancel');
  const choice = await a.presentAlert();
  if (choice === -1) return null;
  // Read the clipboard directly; some iOS versions hand back nothing from alert text fields.
  const raw = choice === 0 ? Pasteboard.pasteString() : a.textFieldValue(0);
  const t = (raw ?? '').replace(/^Bearer\s+/i, '').trim();

  const problem = !t ? 'Nothing was copied or pasted.'
    : !/^[0-9a-f]{64}$/i.test(t) ? `That isn't the token (it should be 64 letters and digits; this has ${t.length} characters).`
    : (await check(t)) ? null : 'The server refused this token. Copy it again from the QR code.';
  if (problem) {
    const e = new Alert();
    e.title = 'Token not saved';
    e.message = problem;
    e.addAction('OK');
    await e.presentAlert();
    return null;
  }
  Keychain.set(KEY, t);
  return t;
}

/** true when the server accepts the token (offline counts as accepted; the widget will retry). */
async function check(t) {
  try {
    const r = new Request(`${API}/api/summary`);
    r.headers = { Authorization: `Bearer ${t}` };
    r.timeoutInterval = 15;
    await r.load();
    return r.response.statusCode !== 401;
  } catch (e) {
    return true;
  }
}

// ---------- data (falls back to the last good copy when offline) ----------
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), 'millim-summary.json');
async function load(t) {
  try {
    const r = new Request(`${API}/api/summary`);
    r.headers = { Authorization: `Bearer ${t}` };
    r.timeoutInterval = 15;
    const d = await r.loadJSON();
    if (d.error) throw new Error(d.error);
    fm.writeString(cachePath, JSON.stringify(d));
    return { d, stale: false };
  } catch (e) {
    if (fm.fileExists(cachePath)) return { d: JSON.parse(fm.readString(cachePath)), stale: true };
    throw e;
  }
}

// ---------- tokens ----------
const dyn = (l, d, a = 1) => Color.dynamic(new Color(l, a), new Color(d, a));
const C = {
  surface: dyn('#fcfcfb', '#1a1a19'),
  chip: dyn('#f0efec', '#2a2a28'),
  ink: dyn('#0b0b0b', '#f0efec'),
  ink2: dyn('#52514e', '#c3c2b7'),
  muted: dyn('#898781', '#898781'),
  hair: dyn('#e1e0d9', '#2c2c2a'),
  accent: dyn('#2a78d6', '#3987e5'),
  accentTrack: dyn('#cde2fb', '#1c3350'),
  warn: new Color('#fab219'), warnTrack: dyn('#fdeac2', '#3d3218'),
  bad: new Color('#d03b3b'), badTrack: dyn('#f6d3d3', '#3f1f1f'),
  good: new Color('#0ca30c'),
  income: dyn('#006300', '#0ca30c'),
};

const F = {
  text: s => Font.systemFont(s),
  textMedium: s => Font.mediumSystemFont(s),
  textSemibold: s => Font.semiboldSystemFont(s),
  figure: s => (NUMBERS === 'rounded' ? Font.semiboldRoundedSystemFont(s) : Font.semiboldSystemFont(s)),
  figureMedium: s => (NUMBERS === 'rounded' ? Font.mediumRoundedSystemFont(s) : Font.mediumSystemFont(s)),
};

// SF Symbol per category (same mapping as the web app)
const SYMBOL = {
  'Food & Drinks': 'fork.knife', 'Food Delivery': 'takeoutbag.and.cup.and.straw', Groceries: 'cart', Transport: 'car',
  Shopping: 'bag', Clothing: 'tshirt', Subscriptions: 'repeat', 'Bills & Phone': 'iphone', Entertainment: 'film',
  Shipping: 'shippingbox', 'Government & Fees': 'building.columns', 'Bank Fees': 'creditcard', Cash: 'banknote',
  'Sent via InstaPay': 'arrow.up.right', 'Received via InstaPay': 'arrow.down.left', Family: 'person.2', Household: 'house',
  Investing: 'chart.line.uptrend.xyaxis', Salary: 'briefcase', 'Extra work': 'briefcase',
};

// ---------- numbers & status ----------
const full = n => Math.round(n).toLocaleString('en-US');
const compact = n => (Math.abs(n) >= 10000 ? `${(n / 1000).toFixed(1)}k` : full(n));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SHORT = { 'Sent via InstaPay': 'InstaPay sent', 'Government & Fees': 'Government' };

function status(d) {
  if (!(target(d) > 0)) return { icon: '●', color: C.accent, track: C.accentTrack, fill: C.accent, words: 'spent so far', short: 'spent so far', none: true };
  const diff = d.spent - d.pace;
  const ratio = d.pace ? diff / d.pace : 0;
  if (Math.abs(ratio) <= 0.05) return { icon: '●', color: C.accent, track: C.accentTrack, fill: C.accent, words: 'On pace', short: 'on pace' };
  if (diff < 0) return { icon: '▼', color: C.good, track: C.accentTrack, fill: C.accent, words: `${full(-diff)} under pace`, short: `${compact(-diff)} under` };
  if (ratio <= 0.25) return { icon: '▲', color: C.warn, track: C.warnTrack, fill: C.warn, words: `${full(diff)} over pace`, short: `${compact(diff)} over` };
  return { icon: '▲', color: C.bad, track: C.badTrack, fill: C.bad, words: `${full(diff)} over pace`, short: `${compact(diff)} over` };
}
// second line of a recent item: what it is, or what it still needs from you
const subtitle = e => (!e.needsReview ? SHORT[e.category] ?? e.category : e.category === 'Sent via InstaPay' ? 'who was it for?' : 'pick a category');
// the month's target: your budget if you set one, otherwise your usual month
const target = d => d.target ?? d.typical;
const daysLeft = d => { const n = d.daysInMonth - d.day; return n === 0 ? 'last day' : n === 1 ? '1 day left' : `${n} days left`; };

function when(iso, today) {
  const day = iso.slice(0, 10);
  if (day === today) return iso.length > 10 ? `Today ${iso.slice(11, 16)}` : 'Today';
  const y = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
  if (day === y) return 'Yesterday';
  return `${MON[+day.slice(5, 7) - 1]} ${+day.slice(8, 10)}`;
}

// ---------- building blocks ----------
function text(stack, s, size, color = C.ink, font = F.text) {
  const t = stack.addText(s);
  t.font = font(size);
  t.textColor = color;
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  return t;
}
function hstack(parent, spacing = 0) { const s = parent.addStack(); s.layoutHorizontally(); s.spacing = spacing; s.centerAlignContent(); return s; }
function vstack(parent, spacing = 0) { const s = parent.addStack(); s.layoutVertically(); s.spacing = spacing; return s; }
// In Scriptable a 0 size means "flexible", so empty segments are skipped instead of drawn at 0.
function block(parent, w, h, color) {
  if (w < 0.5) return null;
  const b = parent.addStack(); b.size = new Size(w, h); b.backgroundColor = color; return b;
}
function symbol(parent, category, size, color) {
  const s = SFSymbol.named(SYMBOL[category] ?? 'tag') ?? SFSymbol.named('tag');
  s.applyFont(Font.mediumSystemFont(size));
  const img = parent.addImage(s.image);
  img.imageSize = new Size(size + 2, size + 2);
  img.tintColor = color;
  return img;
}

/** Meter: the bar is a usual month; fill = spent; a 2pt ink tick = where a usual month is today. */
function meter(parent, d, width, h = 10) {
  if (!(target(d) > 0)) return;                       // no usual month or budget yet: nothing to measure against
  const st = status(d);
  const m = hstack(parent);
  m.size = new Size(width, h);
  m.cornerRadius = h / 2;
  m.backgroundColor = st.track;
  const fill = Math.min(d.spent / (target(d) || 1), 1) * width;
  const tick = Math.min(Math.max((d.pace / (target(d) || 1)) * width, 1), width - 2);
  if (fill <= tick) { block(m, fill, h, st.fill); block(m, tick - fill, h, st.track); block(m, 2, h, C.ink); }
  else { block(m, tick, h, st.fill); block(m, 2, h, C.ink); block(m, fill - tick - 2, h, st.fill); }
  m.addSpacer();
}

function statusLine(parent, d, size = 12) {
  const st = status(d);
  const row = hstack(parent, 4);
  text(row, st.icon, size - 3, st.color, F.textSemibold);
  text(row, st.words, size, C.ink2, F.textMedium);
}

function hero(parent, d, size) {
  const h = vstack(parent, 0);
  const top = hstack(h, 0);
  text(top, d.monthName, 11, C.muted, F.textSemibold);
  top.addSpacer(4);
  text(top, `· ${daysLeft(d)}`, 11, C.muted);
  const row = hstack(h, 3);
  row.bottomAlignContent();
  text(row, full(d.spent), size, C.ink, F.figure);
  const egp = vstack(row); egp.addSpacer(size * 0.14);
  text(egp, d.currency || 'EGP', 11, C.muted, F.textSemibold);
  return h;
}

/** Ranked category bars, one hue, widths relative to the largest. */
function categories(parent, d, n, width) {
  const list = d.categories.filter(c => c.amount > 0).slice(0, n);
  const max = list[0]?.amount || 1;
  const col = vstack(parent, 6);
  for (const c of list) {
    const r = vstack(col, 3);
    const top = hstack(r, 5);
    top.size = new Size(width, 0);
    symbol(top, c.name, 10, C.ink2);
    text(top, SHORT[c.name] ?? c.name, 11, C.ink2, F.textMedium);
    top.addSpacer();
    text(top, compact(c.amount), 11, C.ink, F.figureMedium);
    const b = hstack(r);
    b.size = new Size(width, 4);
    block(b, Math.max((c.amount / max) * width, 4), 4, C.accent).cornerRadius = 2;
    b.addSpacer();
  }
}

function cardText(d) {
  if (d.hasCard === false) return '';
  const st = d.accounts.credit.statement;
  return st && !st.paid ? `Card ${full(st.amount)} due ${MON[+st.due.slice(5, 7) - 1]} ${+st.due.slice(8)}` : `Card owed ${compact(d.accounts.credit.owed)}`;
}
function footer(w, d) {
  const f = hstack(w, 4);
  text(f, `Balance ${compact(d.accounts.current.balance)}`, 11, C.muted);
  f.addSpacer();
  text(f, cardText(d), 11, C.muted);
}

// what you grouped and kept out of this month's spending (a car deposit, cash you kept): one quiet line at the end
// what the household owes you: only if you turned it on (Settings → Widget)
function owed(w, d, size = 10) {
  if (!d.widget || !d.widget.showOwed || !d.household || !(d.household.dueNow > 0)) return;
  w.addSpacer(3);
  text(w, `Owed by ${d.household.who || 'family'}: ${compact(d.household.dueNow)}`, size, C.muted);
}
function keptOut(w, d, size = 10) {
  if (!d.groups || !d.groups.length) return;
  w.addSpacer(3);
  text(w, `Kept out: ${d.groups.map(g => `${g.name} ${compact(g.amount)}`).join(' · ')}`, size, C.muted);
}

// ---------- widgets ----------
function small(w, d) {
  hero(w, d, 30);
  w.addSpacer(10);
  meter(w, d, 126);
  w.addSpacer(8);
  statusLine(w, d, 12);
  w.addSpacer(2);
  if (target(d) > 0) text(w, `${d.targetKind === 'budget' ? 'Budget' : 'Usual month'} ${full(target(d))}`, 10, C.muted);
  keptOut(w, d, 9);
  owed(w, d, 9);
}

function mediumTop(w, d) {
  const row = hstack(w, 16);
  row.topAlignContent();
  const left = vstack(row);
  left.size = new Size(148, 0);
  hero(left, d, 34);
  left.addSpacer(10);
  meter(left, d, 148);
  left.addSpacer(8);
  statusLine(left, d, 12);
  categories(row, d, 4, 142);
}

function medium(w, d) {
  mediumTop(w, d);
  w.addSpacer(12);
  footer(w, d);
  keptOut(w, d);
  owed(w, d);
}

function large(w, d) {
  mediumTop(w, d);
  w.addSpacer(12);
  block(w, 306, 1, C.hair);
  w.addSpacer(10);
  const head = hstack(w, 4);
  text(head, 'Recent', 11, C.muted, F.textSemibold);
  head.addSpacer();
  if (d.review > 0) { text(head, '●', 8, C.warn); text(head, `${d.review} to review`, 11, C.ink2, F.textMedium); }
  w.addSpacer(8);
  const today = d.updatedAt.slice(0, 10);
  for (const e of d.recent.slice(0, 5)) {
    const r = hstack(w, 9);
    const chip = hstack(r);
    chip.size = new Size(24, 24);
    chip.cornerRadius = 7;
    chip.backgroundColor = C.chip;
    chip.addSpacer(); symbol(chip, e.category, 11, C.ink2); chip.addSpacer();
    const mid = vstack(r, 1);
    const name = hstack(mid, 4);
    text(name, e.merchant, 12, C.ink, F.textMedium);
    if (e.needsReview) text(name, '●', 7, C.warn);
    text(mid, `${when(e.date, today)} · ${subtitle(e)}`, 10, C.muted);
    r.addSpacer();
    const income = e.type === 'income' || e.amount < 0;
    text(r, `${income ? '+' : '−'}${full(Math.abs(e.amount))}`, 13, income ? C.income : C.ink, F.figureMedium);
    w.addSpacer(4);
  }
  w.addSpacer();
  footer(w, d);
  keptOut(w, d);
  owed(w, d);
}

// Lock Screen: iOS tints these; shape and words carry the meaning.
function lockRect(w, d) {
  const st = status(d);
  const top = hstack(w, 4);
  top.bottomAlignContent();
  text(top, MON[+d.month.slice(5, 7) - 1], 13, Color.white(), F.textSemibold);
  text(top, full(d.spent), 18, Color.white(), F.figure);
  w.addSpacer(4);
  const m = hstack(w);
  m.size = new Size(150, 6); m.cornerRadius = 3; m.backgroundColor = new Color('#ffffff', 0.3);
  const fill = (target(d) > 0 ? Math.min(d.spent / target(d), 1) : 0) * 150, tick = Math.min((d.pace / (target(d) || 1)) * 150, 148);
  if (fill <= tick) { block(m, fill, 6, Color.white()); block(m, tick - fill, 6, new Color('#ffffff', 0.3)); block(m, 2, 6, new Color('#000000', 0.8)); }
  else { block(m, tick, 6, Color.white()); block(m, 2, 6, new Color('#000000', 0.8)); block(m, fill - tick - 2, 6, Color.white()); }
  m.addSpacer();
  w.addSpacer(4);
  text(w, st.none ? st.short : `${st.icon} ${st.short} pace`, 12, Color.white(), F.textMedium);
}
function lockCircle(w, d) {
  const size = 64, lw = 6, ratio = target(d) > 0 ? Math.min(d.spent / target(d), 1) : 0;
  const ctx = new DrawContext();
  ctx.size = new Size(size, size); ctx.opaque = false; ctx.respectScreenScale = true;
  const arc = (from, to, color) => {
    const p = new Path(), r = (size - lw) / 2, c = size / 2, steps = 60;
    for (let i = 0; i <= steps; i++) {
      const a = (-90 + 360 * (from + (to - from) * (i / steps))) * Math.PI / 180;
      const pt = new Point(c + r * Math.cos(a), c + r * Math.sin(a));
      i ? p.addLine(pt) : p.move(pt);
    }
    ctx.addPath(p); ctx.setStrokeColor(color); ctx.setLineWidth(lw); ctx.strokePath();
  };
  arc(0, 1, new Color('#ffffff', 0.3));
  if (ratio > 0) arc(0, ratio, Color.white());
  ctx.setFont(F.figure(15)); ctx.setTextColor(Color.white()); ctx.setTextAlignedCenter();
  ctx.drawTextInRect(target(d) > 0 ? `${Math.round((d.spent / target(d)) * 100)}%` : compact(d.spent), new Rect(0, size / 2 - 11, size, 20));
  ctx.setFont(Font.mediumSystemFont(8));
  ctx.drawTextInRect(!(target(d) > 0) ? 'spent' : d.targetKind === 'budget' ? 'of budget' : 'of usual', new Rect(0, size / 2 + 7, size, 12));
  w.addImage(ctx.getImage()).imageSize = new Size(size, size);
}

// ---------- main ----------
await server();
const t = await token();
const w = new ListWidget();
w.url = API; // tap: open the Millim web app
const family = config.widgetFamily ?? 'medium';
const home = !family.startsWith('accessory');
if (home) { w.backgroundColor = C.surface; w.setPadding(16, 16, 16, 16); }
w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

if (!t) {
  text(w, 'Run this script in Scriptable once to add your token', 12, C.ink2);
} else {
  try {
    const { d, stale } = await load(t);
    const st = status(d);
    if (family === 'accessoryInline') text(w, `${MON[+d.month.slice(5, 7) - 1]} ${full(d.spent)} · ${st.icon} ${st.short}`, 12);
    else if (family === 'accessoryRectangular') lockRect(w, d);
    else if (family === 'accessoryCircular') lockCircle(w, d);
    else if (family === 'small') small(w, d);
    else if (family === 'large' || family === 'extraLarge') large(w, d);
    else medium(w, d);
    if (stale && home) { w.addSpacer(4); text(w, `Offline · updated ${d.updatedAt.slice(11, 16)}`, 9, C.muted); }
  } catch (e) {
    text(w, `Millim: ${e.message}`, 11, C.bad);
  }
}

if (config.runsInWidget) Script.setWidget(w);
else if (family === 'small') await w.presentSmall();
else if (family === 'large') await w.presentLarge();
else await w.presentMedium();
Script.complete();
