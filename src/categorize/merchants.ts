/**
 * What a payment's place is called, and its category: from the bank's text ("PAYMOB- TheBasi", "KFC 0123 CAIRO E 07").
 * The bank cuts names (15 letters in an SMS, 20 to 25 on a statement), puts the payment company in front and the city
 * behind. Chains are in chains.ts; everything else keeps its own name, tidied, as Uncategorized.
 */
import { CHAINS, PLAIN } from './chains.ts';
import { otherKind, suggestCategory } from './suggest.ts';

export const CATEGORIES = [
  'Food & Drinks', 'Food Delivery', 'Groceries', 'Transport', 'Shopping', 'Clothing', 'Subscriptions',
  'Bills & Phone', 'Entertainment', 'Shipping', 'Government & Fees', 'Bank Fees',
  'Health', 'Beauty & Care', 'Education', 'Travel', 'Charity', 'Investing', 'Cash', 'Sent via InstaPay', 'Wallet top-ups', 'Family', 'Household', 'Paid back by friends', 'Uncategorized',
] as const;
export type Category = (typeof CATEGORIES)[number];

export interface MerchantInfo { name: string; category: Category }

// ---- the bank's extras ----

/** How names were cleaned at first. Saved place rules were made from those names, and rules.ts still looks for them: leave it as it is. */
const FIRST_GATEWAYS = /^(?:(?:PAYMOBS?|GEIDEA|OPAY_PF|FAWRYPF|KASHIER|PAYTABS|Accept)[\s-]*|(?:PAYPAL|PP|DLO|DLOCAL|PADDLE(?:\.NET)?|SQ|SUMUP|EBANX|2CO(?:\.COM)?)\s*\*\s*|WWW\.)/i;
const FIRST_CITIES = 'NEW CAIRO|CAIRO|GIZA|SHEIKH ZAYED|NASR CITY|HELIOPOLIS|HURGHADA|SHARM EL SHEIKH?|LUXOR|ASWAN|MANSOURA|TANTA|ISMAILIA|PORT SAID|SUEZ|ASSIUT|MINYA|ZAGAZIG|DAMIETTA|FAYOUM|BENI SUEF|SOHAG|DUBLIN|LONDON|LUXEMBOURG|SINGAPORE|SAN FRANCISCO|ALEX(?:ANDRIA)?|MAADI|DOWNTOWN|MARSA MATROH|6TH OCT|QENA|MOUNTAIN VIEW|STOCKHOLM|AMSTERDAM|CORK|PHOENIX|GENEVA|NULL|EPP';
const FIRST_LOCATION = new RegExp(`\\s+(?:${FIRST_CITIES})\\b.*$`, 'i');
export const cleanMerchant = (raw: string) => raw.replace(FIRST_GATEWAYS, '').replace(/\s+/g, ' ').trim().replace(FIRST_LOCATION, '').trim();

/** Payment companies that put their own name before the shop's. */
const GATEWAY = /^(?:(?:PAYMOBS?|GEIDEA|OPAY[_ ]PF|FAWRY[_ ]?PF|KASHIER|PAYTABS|ACCEPT|PAYSKY|XPAY|FAWATERK|MYFATOORAH|EASYKASH)(?![\p{L}\p{N}])[\s\-_*.]*|(?:PAYPAL|PP|DLO|DLOCAL|PADDLE(?:\.NET)?|SQ|SUMUP|EBANX|2CO(?:\.COM)?|SP|TST|ZTL|IZ|CKO|FS|FSPRG|LEMSQZY|STRIPE|GOOGLE|ALIPAY|KLARNA)\s*\*\s*|(?:HTTPS?:\/\/)?WWW\.)/iu;
/** The city at the end of a statement line, with the area's code: "CAIRO E 07", "GIZA -12E", "6TH OCT 01". */
const CITY = new RegExp(`\\s+(?:${FIRST_CITIES}|KAFR EL SHEIKH?|DAMANH?OUR|BEN[HI]?HA|BANHA|SH[EI]BIN EL KOM|(?:EL )?MAHALLA(?: EL K[OU]BRA)?|MIT GHAMR|10TH OF RAMADAN|10TH RAMADAN|6TH? (?:OF )?OCT(?:OBER)?|(?:EL )?OBOUR|NORTH COAST|(?:EL )?ALAMEIN|(?:EL )?GOUNA|DAHAB|MARSA ALAM|MARSA MATROUH|MATROUH|AIN SOKHNA|RAS SEDR|(?:EL )?ARISH|SAFAGA|ASYUT|MENOUFIA|SHARQIA|GHARBIA|DAKAHLIA|QALYUBIA|BEHEIRA|LOS GATOS|LOS ANGELES|NEW YORK|SEATTLE|BERLIN|PARIS|DUBAI|RIYADH|ISTANBUL|LIMASSOL|NICOSIA|TALLINN|VILNIUS|HONG KONG)(?![\\p{L}\\p{N}])`, 'giu');
const FIRST_CITY = new RegExp(`^\\s+(?:${FIRST_CITIES})$`, 'i');
/** What follows the city: area codes and the country. */
const AREA = /^(?:[\s.\-]+(?:[NSEW]|D\s?T|\d{1,2}\s?[A-Z]?|EG|EGY|EGYPT|EPP|NULL|US|USA|GB|IE|NL|SE))*[\s.\-]*$/i;
/** A word that needs the next one: in "Bank of Alexandria" and "New Cairo Pharmacy" the city is part of the name. */
export const UNFINISHED = /(?:^|\s)(?:EL|AL|THE|LA|LE|NEW|OLD|OF|IN|FLY|DE|DU|FOR|AND|&|ABOU?|ABU|OM|OMM|DAR|BEIT|BAB|WADI|NORTH|SOUTH|EAST|WEST|GREATER|UPPER|SOUQ|SOUK|KHAN|IBN|BANK|AIR)$/i;

/** The place's own words, without the payment company, the city and the area's code. */
export function ownText(raw: string): string {
  const all = raw.replace(/\s+/g, ' ').trim(), s = all.replace(GATEWAY, '').replace(/\s\d{7,}(?: \p{L}{2,3})?$/u, '').replace(/[\s,*#_\-]+$/, ''); // a phone or reference number, and the country
  if (!/\p{L}{2}/u.test(s) && !/\p{L}\d|\d\p{L}/u.test(s)) return all; // nothing but the payment company
  for (const m of s.matchAll(CITY)) {
    const before = s.slice(0, m.index), after = s.slice(m.index + m[0].length);
    if (!/\p{L}{2}|\d\p{L}|\p{L}\d/u.test(before) || UNFINISHED.test(before)) continue;
    // a city in the middle: a branch ("Test Cafe Cairo Festival"), unless a kind of place follows ("Little London Cafe") or comes first ("Pharmacy Maadi Cairo")
    if (AREA.test(after) || (FIRST_CITY.test(m[0]) && !suggestCategory(after) && !otherKind(after) && !/^\W*(?:the )?\p{L}+\W*$/iu.test(suggestCategory(before) ? before : ''))) return before;
  }
  return s.replace(/\s+(?:(?:[NSEW]\.?|D\s?T)\s*-?\s*|-)\d{2}[A-Z]?$/i, '');
}

// ---- chains ----

interface Chain { name: string; category: Category; own: boolean }
interface Spelling { chain: Chain; how: '' | '^' | '='; words: string[] }

/** A name as words, the same however it's typed: "H&M" and "h & m", "Domino's" and "DOMINOS", "B.TECH" and "B TECH", "BIM10" and "BIM 10". */
export const wordsOf = (s: string): string[] => s.normalize('NFD').replace(/\p{M}|['’`´]/gu, '').toUpperCase().replace(/&/g, ' AND ').replace(/(?<=\p{L})\+/gu, ' PLUS').match(/\p{L}+|\d+/gu) ?? [];
/** An Arabic word by its sound: articles, double letters and the choice of vowels don't matter ("El Ezaby", "Elezabi"). */
const soundOf = (w: string) => (/^(?:[EAIU]L|WA?|WE|W[EA]L|AND)$/.test(w) ? '' : w.replace(/^[EA]L(?=\p{L}{4})/u, '').replace(/H$/, '')
  .replace(/PH/g, 'F').replace(/[SC]H/g, 'X').replace(/([KGTD])H/g, '$1').replace(/[QC]/g, 'K').replace(/J/g, 'G').replace(/V/g, 'F')
  .replace(/[AEIOUYW]+/g, v => (/[OUW]/.test(v) ? 'U' : /[EIY]/.test(v) ? 'I' : 'A')));
const once = (sound: string) => sound.replace(/(.)\1+/g, '$1');

const spelled = new Map<string, Spelling>(), sounds = new Map<string, Spelling>();
for (const [category, text] of CHAINS) for (const line of text.split(/[;\n]/)) {
  const [label, list] = line.trim().split(/:(?=\s)/); if (!label) continue;
  const name = label.replace(/^\*/, ''), chain: Chain = { name, category, own: label !== name };
  for (const x of (list ?? name).split(',')) {
    const [, marks, said] = x.trim().match(/^([\^=~]*)(.*)$/)!, w = /^[a-z ]+$/.test(said) ? said.toUpperCase().split(' ') : wordsOf(said);
    (marks.includes('~') ? sounds : spelled).set(marks.includes('~') ? once(w.map(soundOf).join('')) : w.join(''), { chain, how: marks.includes('=') ? '=' : marks.includes('^') ? '^' : '', words: w });
  }
}
/** Credit for a phone, when the bank doesn't say whose. */
export const RECHARGE = 'Mobile recharge';
const NAMES = new Set([...[...spelled.values(), ...sounds.values()].map(x => x.chain.name), ...Object.values(PLAIN), RECHARGE]);
export const isChain = (name: string) => NAMES.has(name);
/** A whole name by its sound: "Koshary El Test" and "Kushari Altest" are the same. */
export const soundsLike = (words: string[]) => words.map(w => once(soundOf(w))).filter(Boolean).join(' ');
/** Every spelling in order, to find the ones a cut name could be. */
const sorted = [...spelled.keys()].sort();
const LONG = 7;
const soundStarts = new Set([...sounds.keys()].map(x => x.slice(0, 3))); // most names stop here

/** Areas, malls and streets a branch is named after. */
const AREAS = new Set(`CAIRO GIZA ALEX ALEXANDRIA MAADI DEGLA ZAYED OCTOBER OCT NASR HELIOPOLIS ZAMALEK DOKKI MOHANDESSIN MOHANDESEEN MOHANDSEEN MOHANDISEEN AGOUZA HARAM FAISAL FAYSAL TAGAMOA TAGAMO3 TAGAMOU SETTLEMENT SETTL REHAB MADINATY SHOROUK OBOUR
 KATAMEYA KATTAMEYA MOKATTAM MOKATAM ABBASEYA ABBASIA ABBASSIA SHOUBRA SHUBRA HELWAN MANIAL SHERATON ALMAZA KORBA ROXY MERGHANY HEGAZ TAHRIR DOWNTOWN RAMSES RAMSIS GIZEH IMBABA MANSOURA TANTA ZAGAZIG ISMAILIA SUEZ DAMIETTA DUMYAT FAYOUM MINYA MENIA ASSIUT ASYUT
 SOHAG QENA LUXOR ASWAN HURGHADA GOUNA SHARM DAHAB SAFAGA ALAMEIN MARINA MARASSI HACIENDA MATROUH MATROH SAHEL SOKHNA ARISH DAMANHOUR BANHA BENHA MAHALLA RAMADAN SMOUHA SMOHA ROUSHDY GLEEM STANLEY MIAMI MONTAZA MANDARA SPORTING IBRAHIMIA LORAN LOURAN AGAMI STEFANO
 STARS CFC FESTIVAL ARABIA ARKAN TIVOLI WATERWAY MIVIDA GENENA DANDY MIRAGE SODIC WESTOWN EASTOWN GALLERIA ALMAZAH HYDE DUBAI POINT`.split(/\s+/));
const AREA_STARTS = new Set([...AREAS].flatMap(a => Array.from({ length: Math.max(0, a.length - 2) }, (_, i) => a.slice(0, i + 3)))); // an area cut short
const STREETS = new Set('NEW CITY MALL CENTER CENTRE CLUB AIRPORT PLAZA PARK SQUARE ST STREET RD ROAD AVE DISTRICT COMPOUND WALK GATE TOWER EL AL OF THE FIFTH FIRST NORTH SOUTH EAST WEST SHEIKH PORT SAID KAFR BENI SUEF MARSA AIN CROSS DESERT TH'.split(' '));
const BRANCH = /^(?:\d+|\p{L}|BR|BRANCH|POS|NO|UNIT|EG|EGY|EGYPT|SAE|LLC|LTD|INC|CO|COM|ONLINE|APP|WEB)$/u;
// kinds that go together: a clothes shop may say "shoes" or "sports shop", a bus company "travel"
const TOGETHER = [/^(?:Shopping|Clothing|Beauty & Care)$/, /^(?:Transport|Travel)$/];
const near = (a: Category | undefined, b: Category) => a === b || TOGETHER.some(k => k.test(a ?? '') && k.test(b));

const ARTICLE = /^(?:EL|AL|THE|\p{L}{1,2}|\d+)$/u;
/** Company names that come before a chain's own. */
const OWNERS = /^(?:MAF|GOOGLE|FAWRY|VALU|AMERICANA|MANSOUR|ALSHAYA|AZADEA|EGYPT|EGYPTIAN|CAIRO|HYPER|EXPRESS|ONLINE|NEW)$/;
// apps and websites, which aren't inside another shop: "Kiosk Carrefour Maadi" is a kiosk
const ANYWHERE = new Set<Category>(['Subscriptions', 'Food Delivery', 'Bills & Phone', 'Entertainment', 'Shipping', 'Government & Fees', 'Investing', 'Charity', 'Travel', 'Education', 'Uncategorized']);

/** Is this spelling, found at words i to j, really the chain? `cut`: the bank cut the name, so more may have followed. */
function fits({ chain, how }: Spelling, w: string[], i: number, j: number, cut: boolean): boolean {
  const c = chain.category, more = w.slice(j).join(' ');
  const other = (text: string) => (otherKind(text) && suggestCategory(text) !== c && !(c === 'Transport' && suggestCategory(text) === 'Travel')) || (suggestCategory(text) === 'Health' && c !== 'Health' && c !== 'Charity');
  if (!how) return c === 'Uncategorized' || (chain.own && !other(more)) || (!other(more) && (!i || (ANYWHERE.has(c) ? !suggestCategory(w.slice(0, i).join(' ')) || near(suggestCategory(w.slice(0, i).join(' ')), c)
    : w.slice(0, i).every(x => ARTICLE.test(x) || OWNERS.test(x) || near(suggestCategory(x), c)))));
  if (!w.slice(0, i).every(x => (how === '^' ? ARTICLE : /^(?:\p{L}|\d+)$/u).test(x))) return false;
  if (how === '^') return !other(more) && (!suggestCategory(more) || near(suggestCategory(more), c));
  const rest = w.slice(j); if (!rest.length) return !cut;
  const branch = (x: string, last: boolean) => AREAS.has(x) || (last && cut && AREA_STARTS.has(x));
  const plain = rest.filter((x, k) => !BRANCH.test(x) && !branch(x, k === rest.length - 1) && (other(x) || !near(suggestCategory(x), c)));   // (cosmetics go with a clothes shop, a salon doesn't)
  return plain.every(x => STREETS.has(x)) && (!plain.length || rest.some((x, k) => branch(x, k === rest.length - 1)));
}

/** The first spelling, in order, that isn't before these letters. */
function from(letters: string): number {
  let at = 0; for (let hi = sorted.length; at < hi;) { const m = (at + hi) >> 1; if (sorted[m] < letters) at = m + 1; else hi = m; }
  return at;
}

/** The chain a cut name can only be: most of it is there, cut inside a word ("BUFFALO BURG"). Several of one category: the category is certain, the name isn't. */
function cutChain(w: string[], i: number): Chain | undefined {
  const rest = w.slice(i).join(''), last = w.at(-1)!.length, could = new Set<Chain>();
  if (rest.length < 6 || last < 2) return;
  for (let at = from(rest); sorted[at]?.startsWith(rest); at++) {
    const a = spelled.get(sorted[at])!; let n = 0;
    if (a.words.some(x => (n += x.length) === rest.length) || rest.length <= sorted[at].length * (a.words.length > 1 ? 0.7 : 0.75) || (a.how && (last < 3 || i))) continue;
    if (fits({ ...a, how: '' }, w, i, w.length, true)) could.add(a.chain);
  }
  const [first, ...others] = could;
  return first && others.every(c => c.category === first.category) ? (others.length ? { ...first, own: true } : first) : undefined;
}

/** "BUTCHERS", cut there, may be a butcher or Butcher's Burger. */
const doubtful = (key: string, c: Chain) => c.own && sorted.slice(from(key) + 1, from(key) + 9).some(x => x.startsWith(key) && spelled.get(x)!.chain.category !== c.category);

/** The chain a name belongs to: the first and longest spelling that fits. */
function chainOf(text: string, inWord: boolean, atSpace: boolean): Chain | undefined {
  const w = wordsOf(text).slice(0, 12), cut = inWord || atSpace, said = w.map(soundOf);
  for (let i = 0; i < w.length; i++) {
    const rest = w.slice(i).join(''), short = inWord ? cutChain(w, i) : undefined, heard = soundStarts.has(once(said.slice(i).join('')).slice(0, 3));
    for (let j = Math.min(w.length, i + 7); j > i; j--) {
      const part = w.slice(i, j), key = part.join(''), a = spelled.get(key);
      if (a && fits(a, w, i, j, cut) && !(cut && j === w.length && doubtful(key, a.chain))) return short ?? a.chain;
      const b = heard && sounds.get(once(said.slice(i, j).join(''))); if (b && fits(b, w, i, j, cut)) return b.chain;
    }
    if (short) return short;
    // a long one joined to the word after it: "GOMLA MARKETOBOUR"
    for (let n = Math.min(rest.length - 3, 20); n >= LONG; n--) {
      const a = spelled.get(rest.slice(0, n)); if (!a || a.how) continue;
      let j = i, end = 0; while (end < n) end += w[j++].length;
      const joined = w[j - 1].slice(n - end), c = a.chain.category;
      if (end - n > 2 && ((ANYWHERE.has(c) && j === i + 1) || AREAS.has(joined) || near(suggestCategory(joined), c)) && fits(a, [...w.slice(0, j), joined, ...w.slice(j)], i, j, cut)) return a.chain;
    }
  }
}

/** Lengths at which the bank cuts a name. One less: it was cut at a space, so its last word is whole but more may have followed. */
const CUTS = new Set([15, 20, 22, 25]);
/** Did the bank cut this name: maybe inside its last word, or after it? */
function cutOf(raw: string, text = ownText(raw)): { inWord: boolean; atSpace: boolean } {
  const s = raw.replace(/\s+/g, ' ').trim(), at = s.indexOf(text) + text.length;
  return { inWord: CUTS.has(at), atSpace: CUTS.has(at + 1) };
}
export const wasCut = (raw: string) => { const c = cutOf(raw); return c.inWord ? 'word' as const : c.atSpace && 'space'; };
/** A statement prints a name in 20, 22 or 25 letters, then the city: "TEST KITCHEN AND COFF CAIRO E 07". The name as far as it goes, when it fills its space. */
export function filled(raw: string): string | undefined {
  const s = raw.replace(/\s+/g, ' ').trim();
  for (const n of [20, 22, 25]) if (s[n] === ' ') { const [m] = s.slice(n).matchAll(CITY); if (m?.index === 0 && AREA.test(s.slice(n + m[0].length))) return s.slice(0, n).replace(GATEWAY, '').trim(); }
  return s.length === 15 ? ownText(raw) : undefined;            // a message has 15 letters, and nothing after them
}
export const isArea = (word: string) => AREAS.has(word) || STREETS.has(word);

/** The words before a branch's area: "CORNER BAKERY" of "CORNER BAKERY NASR CITY 2". Without an area at the end, nothing. `whole`: no word here was cut short. */
export function beforeArea(words: string[], whole = false): string[] | undefined {
  let k = words.length, area = false;
  for (; k > 1; k--) {
    const x = words[k - 1], cut = !whole && k === words.length && x.length >= 4 && AREA_STARTS.has(x);
    if (AREAS.has(x) || cut) area = true; else if (!STREETS.has(x) && !BRANCH.test(x)) break;
  }
  return area && !AREAS.has(words[k - 1]) ? words.slice(0, k) : undefined;
}

const known = new Map<string, MerchantInfo>();

export function categorize(raw?: string, _amount?: number): MerchantInfo {
  if (!raw?.trim()) return { name: 'Unknown', category: 'Uncategorized' };
  let k = known.get(raw);
  if (!k) {
    const text = ownText(raw), cut = cutOf(raw, text);
    const chain = /^CIB \(/.test(text) ? { name: '', category: 'Bank Fees' as const, own: true } : chainOf(text, cut.inWord, cut.atSpace);
    k = { name: chain && !chain.own ? chain.name : titleCase(text), category: chain?.category ?? 'Uncategorized' };
    if (known.size > 5000) known.clear();
    known.set(raw, k);
  }
  return { ...k };
}

/** A branch or terminal number the bank adds to a name: "9", "07A", "N12". ("Wa2tak" is a word, not a number.) */
const CODE = /[\s\-#*.,]+(?:(?:no|br|branch|pos)\.?\s*)?\p{L}?\d+\p{L}?$/iu;
/** The name without its branch numbers: "Test - Canteen 9" → "Test Canteen". */
export function withoutCodes(name: string): string {
  let s = name.replace(/\s+[-–_*#.]+\s+/g, ' ').replace(/^\d{3,}\s+(?=\p{L})/u, '');
  for (let t = s; ; s = t) { t = s.replace(CODE, ''); if (t === s || !/\p{L}{2}/u.test(t)) return s.trim(); }
}
/**
 * One name for a place that has many branches or terminals. A single word keeps a short number, because it may be the
 * name itself ("Pier 88").
 */
export function tidyName(name: string): string {
  const s = NAMES.has(name) ? name : withoutCodes(name); // "Dream 2000" is a chain
  return s !== name && (/\s/.test(s) || /\d{3,}\p{L}?$/u.test(name)) ? s : name;
}

/** Words with a capital each, accents and apostrophes in place. */
export function titleCase(s: string) {
  return s.toLowerCase().replace(/(?<![\p{L}\p{N}\p{M}]|[\p{L}\p{M}]{2}['’])\p{L}/gu, c => c.toUpperCase()).trim(); // "O'Neill", "Teddy's", "Café"
}
