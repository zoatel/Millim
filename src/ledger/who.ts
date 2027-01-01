/**
 * Who the people you exchange money with probably are, from their names and which way the money goes. Only suggestions: you
 * confirm them (web/src/meet.tsx), and nothing counts differently until then. No AI, and no name leaves your Millim.
 *
 *  - Your own name: an account of yours at another bank.
 *  - Egyptian names go on with the father's: "MONA ADEL SAMY" is the daughter of "ADEL SAMY" and the sister of "OMAR ADEL SAMY".
 *  - Money that goes both ways, in amounts of about the same size: a friend.
 *  - Money that only comes in says nothing: it's asked.
 */
import { titleCase } from '../categorize/merchants.ts';
import { inEnglish } from './english.ts';
import { bareName, mayBeCut, nameLetters, personFor, type PersonRule } from './rules.ts';

// ---------- the same name, spelled another way ----------

const ARABIC = /[ء-ي]/, JOINS = /^(?:abd|abdel|abdul|abdal|abdol|el|al|abo|abou|abu|عبد|ابو|ال)$/;
/** A name's words, small letters, one spelling of each Arabic letter; "Abd El Rahman" and "Abdelrahman" are one word. */
const split = new Map<string, string[]>();   // every name is compared with every other one
export function wordsIn(name: string): string[] {
  const had = split.get(name); if (had) return had;
  const out: string[] = [];
  let open = '';
  for (const w of bareName(name).normalize('NFKC').toLowerCase().replace(/[أإآٱ]/g, 'ا').replace(/ـ/g, '').split(/[^\p{L}*]+/u).filter(Boolean)) {
    if (/^(?:[au]llah|الله)$/.test(w) && out.length && !open) { out.push(out.pop() + w); continue; }   // "Heba Allah"
    if (JOINS.test(w)) { open += w; continue; }
    out.push(open + (w === 'عبدا' ? 'عبدالله' : w)); open = '';   // (a PDF loses the one sign that "لله" is printed with)
  }
  if (open) out.push(open);
  if (split.size > 5000) split.clear();
  split.set(name, out);
  return out;
}

const heard = new Map<string, string>();
/** A word in Latin letters, by its sound: Mohammad and Mohamed, Yasser and Yaser, Abdul- and Abdel-. "w" and "y" are long vowels; an "e" can be an a or an i. */
function latin(w: string): string {
  let s = heard.get(w);
  if (s === undefined) {
    s = w.replace(/^ab[dt][aeou]?l/, 'abdl').replace(/^(?:el|al)(?=..)/, 'l').replace(/(.)\1+/g, (_, c) => (c === 'e' ? 'y' : c === 'o' ? 'w' : c)).replace(/ine$/, 'in')
      .replace(/ph/g, 'f').replace(/kh/g, 'x').replace(/ou|ow(?![aeiou])/g, 'w').replace(/[ae]i|ie|[ae]?y(?![aeiou])/g, 'y').replace(/o/g, 'u').replace(/[qc]/g, 'k').replace(/j/g, 'g').replace(/(?<=..)h$/, '');
    if (heard.size > 5000) heard.clear();
    heard.set(w, s);
  }
  return s;
}
const near = (a: string, b: string) => a === b || ['ea', 'ei', 'uw', 'iy', 'ey'].some(p => p === a + b || p === b + a);
// what each Arabic letter can look like in Latin ones (after `latin`)
const SOUND: Record<string, string> = { ب: '[bp]', ت: 't', ث: '(?:th|s|t)', ج: 'g', ح: 'h', خ: '(?:x|k)', د: 'd', ذ: '(?:z|th|d)', ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: '[zd]', غ: 'gh?', ف: '[fv]', ق: 'k', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', ة: 't',
  ا: '[ae]', ع: '[aeiuwy]*', ء: '', ئ: '[aeiy]?', ؤ: '[aeuw]?', و: '(?:[uw]|[ae]w|w[ae])', ي: '(?:[iey]|[ae][iy]|ay[ae]|[iy][ae])' };
const spoken = new Map<string, RegExp>();
/** An Arabic word as a pattern: its short vowels aren't written, its long ones are ("محمد" isn't Mahmoud, "محمود" is). */
function arabic(w: string): RegExp {
  let re = spoken.get(w);
  if (!re) {
    const s = w.replace(/^ال(?=..)/, 'ل').replace(/^(عبد)ال/, '$1ل').replace(/^عا/, 'ع').replace(/^ا[يو]/, 'ا').replace(/(.)\1+/g, '$1'), last = s.length - 1; let out = '';
    for (let i = 0; i <= last; i++) {
      const c = s[i], vowel = /[اعويءئؤ]/.test(c);
      if (i === last && /[ةهىايو]/.test(c)) { out += c === 'ه' ? '[aeh]{0,2}' : c === 'ي' || c === 'ى' ? '[aiey]{1,2}' : '[aeiuw]?'; continue; }
      if (i === 0 && /[اع]/.test(c)) { out += '[aeiuwy]{1,2}'; continue; }
      out += SOUND[c] ?? '.?';
      if (!vowel && i < last && !/[اويع]/.test(s[i + 1])) out += '[aeiu]?';
    }
    if (spoken.size > 2000) spoken.clear();
    spoken.set(w, re = new RegExp(`^${out}$`));
  }
  return re;
}
const masked = (a: string, b: string) => a.length === b.length && [...a].every((c, i) => c === b[i] || c === '*' || b[i] === '*');
/** One word of a name in two spellings, or in two alphabets. `cut`: the bank may have cut one of them short. */
export function sameWord(a: string, b: string, cut = false): boolean {
  if (a === b) return true;
  if (a.includes('*') || b.includes('*')) return masked(a, b);
  if (cut && Math.min(a.length, b.length) < Math.max(a.length, b.length) && (a.startsWith(b) || b.startsWith(a))) return true;
  const x = ARABIC.test(a), y = ARABIC.test(b);
  if (x && y) return nameLetters(a) === nameLetters(b);
  if (x !== y) {
    const ar = x ? a : b, en = latin(x ? b : a);
    if (arabic(ar).test(en)) return true;
    for (let k = cut ? 1 : ar.length; k < ar.length; k++) if (arabic(ar.slice(0, k)).test(en)) return true;   // the Latin one is cut
    return false;
  }
  const s = latin(a), t = latin(b), bare = (w: string) => w[0] + w.slice(1).replace(/[ae]/g, '');
  return (s.length === t.length && [...s].every((c, i) => near(c, t[i])))
    || (Math.min(s.length, t.length) > 3 && s.length !== t.length && bare(s) === bare(t));   // a vowel left out
}

/** How many words in a row agree from the start, when none of them disagrees until one of the names ends. 0: they aren't the same. */
function agree(a: string[], b: string[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (!sameWord(a[i], b[i], i === a.length - 1 || i === b.length - 1)) return 0;
  return n;
}

// Half of Egypt has one of these: two of them in a row prove nothing.
const COMMON = ['mohamed', 'ahmed', 'mahmoud', 'mostafa', 'moustafa', 'ali', 'hassan', 'hussein', 'ibrahim', 'sayed', 'abdallah', 'abdelrahman', 'khaled', 'omar', 'youssef', 'محمد', 'احمد', 'محمود', 'مصطفي', 'علي', 'حسن', 'حسين', 'ابراهيم', 'سيد', 'عبدالله', 'عبدالرحمن', 'خالد', 'عمر', 'يوسف'];
const isCommon = (w: string) => COMMON.some(c => sameWord(c, w));
/** Enough words agree to go by: three, or two that aren't both on everyone's papers. */
const telling = (words: string[], n: number) => n >= 3 || (n === 2 && !words.slice(0, 2).every(isCommon));

/** Two names of one person: every word agrees, and there are enough of them. */
export function samePerson(a: string, b: string): boolean {
  const x = wordsIn(a), y = wordsIn(b), n = agree(x, y);
  return n >= 2 && telling(x, n);
}

// ---------- who is it? ----------

/** Your own name, as the bank writes it on what you send ("Payer Name: …", cut at 23 letters, with the purpose right after it). */
export function ownName(descriptions: string[]): string | undefined {
  const seen = new Map<string, number>();
  for (const d of descriptions) {
    const name = bareName((d.match(/Payer\s*Name:\s*(.+)$/i)?.[1] ?? '').slice(0, 23)).replace(/\s+(?:Living|نفقات|مصاريف).*$/i, '').trim();
    if (wordsIn(name).length > 1) seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  return [...seen].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0];
}

export type Relation = PersonRule['as'];
export interface Seen { name: string; in: number; inCount: number; out: number; outCount: number; last: string }
export type Why = 'you' | 'family' | 'both';
/** One person, by all their names. `call`: what to call them. `as` and `why`: what they probably are (none: ask). `known`: a person you already have, under another spelling. */
export interface Someone extends Seen { names: string[]; call: string; as?: Relation; why?: Why; known?: string }

/** The name that says most: nothing hidden, and the longest. */
const nicer = (a: string, b: string) => Number(/\*/.test(a)) - Number(/\*/.test(b)) || b.length - a.length;
/** The words of these names that are in English letters, whole ones only. */
const latinWords = (names: string[]): string[] => [...new Set(names.filter(n => !ARABIC.test(n)).flatMap(n => { const w = wordsIn(n); return (mayBeCut(n) ? w.slice(0, -1) : w).filter(x => x.length > 2 && !x.includes('*')); }))];
/**
 * What to call them, always in English letters and without a last word the bank cut short. A word is spelled as it is in
 * another of their names, when the bank has one in English letters, or as it is in someone else's (`others`).
 */
export function callThem(names: string | string[], others: string[] = []): string {
  const all = [names].flat().sort(nicer), mine = latinWords(all), spelling = (list: string[]) => (w: string) => { const [x] = wordsIn(w), same = x && list.find(y => sameWord(x, y)); return same ? titleCase(same) : undefined; };
  return inEnglish(all[0], { cut: true, own: spelling(mine), like: spelling(others) });
}

/** What to call each of these names: the same, and where two would be called the same, as the bank has them. */
export function callEach(names: string[]): (name: string) => string {
  const spelled = latinWords(names), calls = new Map(names.map(n => [n, callThem(n, spelled)])), times = new Map<string, number>();
  for (const c of calls.values()) times.set(c, (times.get(c) ?? 0) + 1);
  return n => { const c = calls.get(n) ?? callThem(n, spelled); return times.get(c)! > 1 ? inEnglish(n) : c; };
}

/** Put the names of one person together. A name that fits two different people stays on its own. */
function together(seen: Seen[]): Someone[] {
  const out: Someone[] = [];
  for (const s of [...seen].sort((a, b) => nicer(a.name, b.name))) {
    const fit = out.filter(p => samePerson(p.name, s.name));
    if (fit.length !== 1) { out.push({ ...s, names: [s.name], call: '' }); continue; }
    const p = fit[0];
    p.names.push(s.name); p.in += s.in; p.inCount += s.inCount; p.out += s.out; p.outCount += s.outCount; if (s.last > p.last) p.last = s.last;
  }
  return out;
}

/** `usual`: what people send you at a time. Someone who sends far more isn't splitting bills (a parent, a client): that's asked. */
function relation(p: Someone, me: string[], usual: number): Pick<Someone, 'as' | 'why'> {
  const w = wordsIn(p.name), mine = me.length > 1 ? agree(w, me) : 0;
  if (mine >= 2 && (mine === me.length || telling(w, mine))) return { as: 'own', why: 'you' };
  const related = (a: string[], b: string[]) => { const n = agree(a, b); return n >= 2 && telling(a, n); };
  // your father, a brother or sister, a child
  if (me.length > 2 && (related(w, me.slice(1)) || related(w.slice(1), me.slice(1))) || (me.length > 1 && related(w.slice(1), me))) return { as: 'family', why: 'family' };
  if (p.inCount && p.outCount && p.in / p.inCount <= usual * 5) return { as: 'friend', why: 'both' };
  return {};
}

/**
 * Everyone without a rule who could change your numbers: they sent you money, or they're probably you or your family. Those you
 * only ever paid are left alone: what you sent them is spending, whoever they are. `skipped`: names you didn't want to be asked
 * about. `seen`: everyone, also those you already have (default: only the unknown ones).
 */
export function whoIsWho(unknown: Seen[], people: PersonRule[], { me, skipped = [], seen = unknown }: { me?: string; skipped?: string[]; seen?: Seen[] } = {}): { guesses: Someone[]; ask: Someone[] } {
  const no = new Set(skipped), mine = me ? wordsIn(me) : [], list = together(unknown.filter(s => !no.has(nameLetters(s.name)) && !personFor({ people, overrides: [] }, s.name)));
  const sizes = [...seen].filter(s => s.inCount).map(s => s.in / s.inCount).sort((a, b) => a - b), usual = sizes[sizes.length >> 1] ?? 0;
  const spelled = latinWords([...seen, ...unknown].map(s => s.name));
  for (const p of list) {
    const had = people.filter(x => [x.match].flat().some(m => samePerson(m, p.name)));
    p.call = callThem(p.names, spelled);
    Object.assign(p, had.length === 1 ? { as: had[0].as, known: had[0].label } : relation(p, mine, usual));
  }
  const weight = (a: Someone, b: Someone) => b.inCount + b.outCount - (a.inCount + a.outCount) || b.in + b.out - (a.in + a.out);
  return { guesses: list.filter(p => p.as).sort(weight), ask: list.filter(p => !p.as && p.inCount).sort((a, b) => b.in - a.in) };
}
