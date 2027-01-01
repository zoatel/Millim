/**
 * "Help improve Millim": a short report of what Millim couldn't read here and what you corrected, for the person who makes it.
 * You read it before you send it, and nothing sends it but you (web/src/report.tsx).
 *
 * What may be in it is a list, not what may not: of a bank message or a statement, only the words of KEEP stay, the ones banks
 * write. Every other word (a name, a shop, a street) is "…", and every number is "#". A word that is also a name stays only
 * where the bank uses it as a word. Shops are in it only when you ask for them. Pure: made on your device.
 */
import { payChoices, payOf, type PayFrom } from './ledger/salary.ts';
import { whoIsWho } from './ledger/who.ts';
import { CATEGORIES } from './categorize/merchants.ts';
import type { DebitTxn } from './statements/cibDebit.ts';
import { plainText } from './statements/text.ts';

// ---------- what banks write ----------

const KEEP = new Set(`
an the of to from by in into at on for with without using and or not no if is are was were been be being has have had this that it its do did does please
you your yours we our us my call dear customer bank banks banking cib account accounts card cards number no. ending ends credit debit prepaid
current savings saving visa mastercard master meeza platinum titanium classic apple pay paying instapay ipn ips ipa ach swift iban bic ft atm pos otp pin code
password sms app mobile internet online electronic ecommerce contactless service services alert
charge charged charges debited deducted credited deposited withdrawn refunded refund refunds reversed reversal reverse returned return returns cancelled canceled
transfer transferred transfers payment payments paid received sent deposit deposits withdrawal withdrawals cash cashback purchase purchases transaction transactions
inward outward incoming outgoing local international domestic foreign exchange rate settlement dir direct standing order clearing cheque cheques check checks
loan loans installment installments instalment instalments principal interest certificate certificates fund funds investment dividend coupon treasury subscription redemption
fee fees commission tax taxes stamp duty insurance solidarity annual yearly monthly quarterly weekly daily administration maintenance minimum maximum late over early penalty
issuance issue issued renewal replacement lost stolen safe box custody membership
limit limits available balance balances total totals amount amounts value date dates time posting posted description details currency branch type name period page statement statements
opening closing brought carried forward summary count before after until due next last previous new old full partial adjustment correction
salary salaries payroll wages bonus allowance payer payee beneficiary sender receiver merchant terminal purpose reference ref living expenses
request requested visit more use used again thank thanks id bnk pur exp payermobno another information contact view approved declined rejected failed unsuccessful successful successfully pending hold released blocked expired valid activation activated confirmed completed processed
points rewards off debits credits dr cr egp usd eur gbp sar aed kwd qar bhd omr jod chf cad aud try le
وتم وقد وفي ومن برقم ورقم بحد القسط القرض الشهر اليوم الفرع البنك بنكك الدفع السحب الخصم بخصم وخصم وسحب ورسوم ودفع لدفع الشيك بشيك البيع حدك
من الي في عن مع بعد قبل خلال حتي لا لم لن ما هو هي ان انه انها بان بانه بانها اذا كان قد لقد او ثم كل اي هذا هذه ذلك تم تمت يتم سيتم سوف ستتم نحيطكم علما العلم يرجي برجاء رجاء عدم فضلك
عميل عميلنا عزيزنا عميلتنا بنك بنوك حساب حسابات بطاقه بطاقات كارت رقم الرقم مرجعي مرجع تاريخ يوم شهر سنه ساعه الساعه دقيقه ايام شهور اشهر سنوات يومي شهري سنوي الشهريه
مبلغ مبالغ جم جنيه جنيها قرش دولار يورو ريال درهم دينار عمله عملات رصيد ارصده متاح متاحه المتبقي حد حدود ادني اقصي
خصم سحب دفع سداد شراء ايداع اضافه استرداد استرجاع تحويل تحويلات حواله حوالات تنفيذ معامله معاملات عمليه عمليات امر بنجاح لحظي لحظيه فوري فوريه
ائتمان ائتمانيه ائتماني مباشر مسبقه مدفوعه مدفوعات المدفوعات منتهيه المنتهيه المنتهي تنتهي انتهاء شبكه شبكات انترنت الانترنت موبايل هاتف تطبيق خدمه خدمات بنكيه البنكيه مصرفيه
كشف قسط اقساط تقسيط بقسط اول اخر مستحق مستحقه مستحقات استحقاق مديونيه مدين دائن اجمالي كامل جزء جزئي
رسوم مصاريف مصروفات عموله عمولات ضريبه ضرائب دمغه تامين اداريه اداري غرامه فائده فوائد عائد عوائد
شهاده شهادات وديعه ودائع قرض قروض تمويل شيك شيكات مقاصه داخلي خارجي دولي دوليه محلي محليه اجنبي اجنبيه صراف ماكينه ماكينات نقطه نقاط بيع نقدي نقديه نقدا كاش فرع فروع
فاتوره فواتير شحن استلام وارد وارده صادر صادره مستفيد المستفيد المحول الراسل مرسل جهه العمل مرتب مرتبات اجر معاش عند لدي لدينا لديكم لصالح عبر طريق بواسطه نتيجه بسبب بناء
رفض فشل الغاء عكس حجز تعليق طلب طلبات غير كاف كافي قيد تعذر ايقاف تفعيل اصدار تجديد استبدال صلاحيه كلمه السر السري تغيير تعديل زياده رفع خفض تخفيض تحديث
اتصل الاتصال اتصال للاستفسار استفسار شروط الشروط احكام الاحكام فيزا ماستركارد ميزه انستاباي المزيد مزيد استخدام بقيمه قيمه نظرا لتخطي تخطي تفاصيل رابط الرابط يمكنك الاطلاع عطله عطلات رسميه حاله الحد رد خاص خاصه الخاص الخاصه بك بكم لك لكم عليه اخري التاليه التالي الحالي الحاليه السابق السابقه جديد جديده
`.trim().split(/\s+/));
/** Words that are also names ("على" is written like Ali): they stay only beside the words the bank puts them with. */
const SOMETIMES: Record<string, { after?: RegExp; before?: RegExp }> = {   // after, before: the word it comes after, or before
  ب: { after: /^(?:ال)?منتهي|^تنتهي|^(?:ال)?اتصال/ }, علي: { before: /^(?:ال|ب|ل)?(?:بطاق|حساب|محفظ|شهاد|قرض|وديع|#)/ }, العزيز: { after: /^عميل/ }, عزيزي: { before: /^ال?عميل/ }, راتب: { before: /^(?:شهر|#)/ }, مصري: { after: /^جني/ },
  will: { before: /^(?:be|not|expire)$/ }, bill: { before: /^(?:payments?|pay)$/ }, bills: { before: /^(?:payments?|pay)$/ },
};
const MONTH = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|يناير|فبراير|مارس|[اأإ]بريل|مايو|يوني[وة]|يولي[وة]|[اأإ]غسطس|سبتمبر|[اأإ]كتوبر|نوفمبر|ديسمبر';
const PIECE = new RegExp([
  String.raw`(?<date>(?<![\d.,])\d{1,4}(?<s>[\/.-])\d{1,2}\k<s>\d{2,4}(?![\d,]))`,
  String.raw`(?<named>(?<![\d.,])\d{1,2}(?<t>[ \/.-]?)(?<m>${MONTH})(?:\k<t>\d{2,4})?(?![\p{L}\p{N}]))`, String.raw`(?<month>(?<![\p{L}\p{N}])(?:${MONTH})(?= ?,? ?20\d\d(?!\d)))`,
  String.raw`(?<time>(?<![\d.,])\d{1,2}:\d{2}(?::\d{2})?(?!\d))`, String.raw`(?<last>[*•#xX]{2,}[*•#xX\s-]{0,6}\d{2,6}(?!\d))`,
  String.raw`(?<ref>(?<![\p{L}\p{N}])(?=\d*\p{L})(?=\p{L}*\d)[\p{L}\p{N}]{4,})`, String.raw`(?<num>\d[\d,]*(?:\.\d+)?|\.\d+)`, String.raw`(?<line>\s*[\n\f]\s*)`, String.raw`(?<gap>\s+)`, String.raw`(?<word>\p{L}[\p{L}\p{M}\p{N}'’]*)`].join('|') + '|(?<other>[^])', 'giu');

const plain = (w: string) => w.toLowerCase().replace(/[\u064b-\u0652\u0670ـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[ىی]/g, 'ي').replace(/ة/g, 'ه').replace(/ک/g, 'ك');
/** Is this a word of the bank's? Arabic ones also with what's written onto them: "وبطاقتكم" is "بطاقة". Never onto a word of three letters: "والي" is a name too. */
function banks(w: string): boolean {
  if (KEEP.has(w)) return true;
  if (!/^[ء-ي]{5,}$/.test(w)) return false;
  for (const head of ['', 'و', 'ال', 'وال', 'ب', 'ل', 'بال', 'لل', 'ولل', 'وب', 'ول']) if (w.startsWith(head)) {
    const rest = w.slice(head.length);
    for (const tail of ['', 'ك', 'كم', 'نا']) if (rest.endsWith(tail)) {
      const base = tail ? rest.slice(0, -tail.length) : rest;
      if (base.length >= 4 && (head || tail) && (KEEP.has(base) || (tail && base.endsWith('ت') && KEEP.has(`${base.slice(0, -1)}ه`)))) return true;
    }
  }
  return false;
}

type Bit = { text: string; is: 'word' | 'hidden' | 'number' | 'gap' | 'line' | 'mark' };
const figure = (n: string) => (/\.\d+$/.test(n) ? `#.${'#'.repeat(n.split('.')[1].length)}` : '#');
/** The shape of a bank's text: its own words, with "…" for the others and "#" for the numbers. `columns`: everything stays under its heading. */
export function mask(raw: string, { columns = false } = {}): string {
  const text = plainText(raw.normalize('NFKC')), bits: (Bit & { size: number })[] = [];
  const add = (is: Bit['is'], t: string, size: number) => bits.push({ is, text: t, size });
  for (const { 0: all, groups: g = {} } of text.matchAll(PIECE)) {
    const size = all.length;
    if (g.date || g.time) add('number', all.replace(/\d/g, '#'), size);
    else if (g.named) add('number', all.replace(g.m, 'MMM').replace(/\d/g, '#'), size);
    else if (g.month) add('number', 'MMM', size);
    else if (g.last) add('number', '****####', size);
    else if (g.ref) {                                                                   // "FT26001ABC", or an amount without its space: "EGP1500"
      const [, left, w, right] = /^(\d*)(\p{L}+)(\d*)$/u.exec(all) ?? [], sum = !!w && !!left !== !!right && !/^ft$/i.test(w) && banks(plain(w));
      if (sum) { if (left) add('number', '#', left.length); add('word', w, w.length); if (right) add('number', '#', right.length); } else add('number', /^ft\d/i.test(all) ? 'FT#' : '#', size);
    }
    else if (g.num) add('number', figure(g.num), size);
    else if (g.line) add('line', all.replace(/[^\n\f]/g, ''), 0), columns && add('gap', all.split(/[\n\f]/).at(-1)!, 0);
    else if (g.gap) add('gap', columns ? ' '.repeat(size) : ' ', size);
    else if (g.word) { const stays = /^[\p{L}\p{M}'’]+$/u.test(all) && (banks(plain(all)) || plain(all) in SOMETIMES); add(stays ? 'word' : 'hidden', stays ? all : '…', size);
    } else add('mark', /[\p{P}\p{S}]/u.test(all) && !/\p{Extended_Pictographic}/u.test(all) ? all : '…', size);
  }
  // a word that is also a name needs the right neighbour
  const said = bits.filter(b => b.is === 'word' || b.is === 'hidden' || b.is === 'number'), near = (b?: Bit) => (!b ? '' : b.is === 'number' ? '#' : b.is === 'hidden' ? '…' : plain(b.text));
  said.forEach((b, i) => { const rule = b.is === 'word' ? SOMETIMES[plain(b.text)] : undefined; if (rule && !(rule.after?.test(near(said[i - 1])) || rule.before?.test(near(said[i + 1])))) Object.assign(b, { is: 'hidden', text: '…' }); });

  // hidden words in a row are one "…": not even how many there were
  const out: (Bit & { size: number })[] = [];
  for (let i = 0; i < bits.length; i++) {
    const b = bits[i], from = out.length - 1;
    if (b.is === 'hidden') {
      let k = from; while (k >= 0 && (out[k].is === 'mark' ? /^[-&'’.,\/\\@_…]$/.test(out[k].text) : out[k].is === 'gap' && out[k].size === 1)) k--;
      if (k >= 0 && out[k].is === 'hidden') { out[k].size += out.splice(k + 1).reduce((t, x) => t + x.size, 0) + b.size; continue; }
    }
    out.push({ ...b });
  }
  const put = (b: Bit & { size: number }) => (!columns || b.is === 'line' || b.is === 'gap' || b.text.length >= b.size ? b.text : b.is === 'number' && /^#/.test(b.text) ? b.text.padStart(b.size) : b.text.padEnd(b.size));
  const t = out.map(put).join('');
  return columns ? t.replace(/[ \t]+$/gm, '') : t.replace(/ +/g, ' ').trim();
}

// ---------- the report ----------

interface Seen { name: string; in: number; inCount: number; out: number; outCount: number; last: string }
export interface ReportInput {
  version: number;
  messages: { text: string; loose?: boolean }[];                        // the ones Millim couldn't read, or only by their parts
  kinds: string[];                                                      // what each message kept was read as
  debit: Record<string, DebitTxn[]>; cards: number;                     // statement lines by month, and how many card statements
  rules: { people?: { as: string }[]; overrides?: { category?: string; type?: string }[]; groups?: unknown[]; places?: PlaceRuleLike[]; salaryFrom?: PayFrom; installments?: unknown[] };
  policy?: { salary?: number } | null; anchors?: unknown[];
  people?: { people: (Seen & { as: string; names: { name: string }[] })[]; unknown: Seen[]; me?: string };
  places?: { category: string; names: string[]; raw: string[]; rule: PlaceRuleLike | null }[];
  subscriptions?: { found: number; added: number; hidden: number };
}
interface PlaceRuleLike { label: string; category?: string; by?: 'ai'; was?: string }

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
/** The same shape once, with how often it came. */
function shapes(texts: string[], most: number, { longest = 700, before = '' } = {}): string[] {
  const n = new Map<string, number>();
  for (const t of texts) { const m = mask(t); n.set(m, (n.get(m) ?? 0) + 1); }
  const all = [...n].sort((a, b) => b[1] - a[1]), rest = all.length - most;
  return [...all.slice(0, most).map(([t, k]) => `- ${before}${k > 1 ? `(${k} times) ` : ''}${t.length > longest ? `${t.slice(0, longest)}…` : t}`), ...(rest > 0 ? [`- and ${rest} more`] : [])];
}
const counted = (xs: string[]) => { const n = new Map<string, number>(); for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1]).map(([x, k]) => `${x} ${k}`).join(', '); };
const ours = new Set<string>([...CATEGORIES, 'Salary', 'Extra work', 'Interest', 'Received via InstaPay', 'Other income', 'Transfer', 'Household payback', 'Settled with people']);
const category = (c?: string) => (!c ? 'no category' : ours.has(c) ? c : 'another category');   // only Millim's own words

/** The report, and the shops you sorted yourself, which are added only if you want. `facts`: what's in it, counted. */
export function report(x: ReportInput): { text: string; shops: string; found: number; facts: [what: string, count: number][] } {
  const lines = Object.values(x.debit).flat(), months = Object.keys(x.debit).length, unread = x.messages.filter(m => !m.loose), loose = x.messages.filter(m => m.loose), strange = lines.filter(t => t.kind === 'unknown');
  const out: string[] = [`Millim report, version ${x.version}`, '', 'WHAT IS HERE',
    `- ${[many(months, 'month of account statements', 'months of account statements'), many(x.cards, 'card statement'), many(x.kinds.length, 'bank message')].join(', ')}`,
    `- Not understood: ${unread.length} of the messages, ${strange.length} of ${many(lines.length, 'statement line')}`];
  const part = (title: string, rows: string[]) => { if (rows.length) out.push('', title, ...rows); };
  part('MESSAGES NOT UNDERSTOOD', shapes(unread.map(m => m.text), 15));
  part('MESSAGES READ BY THEIR PARTS (wording not seen before)', shapes(loose.map(m => m.text), 10));
  part('STATEMENT LINES NOT UNDERSTOOD', [...shapes(strange.filter(t => t.amount < 0).map(t => t.description), 12, { longest: 200, before: 'out: ' }), ...shapes(strange.filter(t => t.amount > 0).map(t => t.description), 12, { longest: 200, before: 'in: ' })]);

  // the salary: what it could have been, and what you said
  const pay = payChoices(x.debit), salary = x.policy?.salary ?? 0, chosen = pay.findIndex(c => payOf(c) === salary && (c.from?.name ?? '') === (x.rules.salaryFrom?.name ?? ''));
  if (months) part('SALARY', [`- ${!salary ? 'None set' : chosen < 0 ? 'Typed by hand' : `Number ${chosen + 1} of ${pay.length} on the list`}`,
    ...pay.map((c, i) => `- ${i + 1}: ${c.said ? 'the bank calls it a salary' : `"${mask(c.label)}"`}, in ${many(c.months, 'month')}${c.parts.length > 1 ? `, ${c.parts.length} parts` : ''}${c.changes ? ', the amount changes' : ''}`)]);

  // places: what the sorting said, and what you made of it
  const rules = x.rules.places ?? [], byAi = rules.filter(r => r.by), fixed = rules.filter(r => !r.by && r.was && r.was !== r.category);
  const list = x.places ?? [], unsorted = list.filter(p => p.category === 'Uncategorized').length;
  part('PLACES', list.length ? [`- ${many(list.length, 'place')}: ${byAi.filter(r => r.category).length} sorted by the AI, ${rules.filter(r => !r.by).length} by you, ${unsorted} with no category`,
    ...(byAi.some(r => !r.category) ? [`- The AI couldn't tell for ${byAi.filter(r => !r.category).length}`] : []),
    ...(fixed.length ? [`- The AI was wrong: ${counted(fixed.map(r => `${category(r.was)} → ${category(r.category)}`))}`] : [])] : []);

  // people: would it have guessed what you said?
  const known = x.people?.people ?? [], rows: string[] = [];
  if (known.length) {
    const seen = known.map(p => ({ name: p.names[0]?.name ?? '', in: p.in, inCount: p.inCount, out: p.out, outCount: p.outCount, last: p.last })), guess = whoIsWho(seen, [], { me: x.people!.me });
    const of = (s: { names: string[] }) => known[seen.findIndex(p => s.names.includes(p.name))]?.as ?? '', compare = guess.guesses.filter(g => of(g));
    const wrong = compare.filter(g => g.as !== of(g));
    rows.push(`- ${known.length} with a name: ${counted(known.map(p => p.as))}`, `- Guessed right ${compare.length - wrong.length}, wrong ${wrong.length}${wrong.length ? ` (${counted(wrong.map(g => `${g.as} → ${of(g)}`))})` : ''}, asked ${guess.ask.length}`);
  }
  if (x.people?.unknown.length) rows.push(`- ${many(x.people.unknown.length, 'name')} not sorted`);
  part('PEOPLE', rows);

  const s = x.subscriptions, changes = x.rules.overrides ?? [], hand = [
    ...(changes.length ? [`- ${many(changes.length, 'payment')} changed: ${counted(changes.map(o => (o.type === 'transfer' ? 'Transfer' : o.category ? category(o.category) : 'only the name')))}`] : []),
    ...(x.rules.groups?.length ? [`- ${many(x.rules.groups.length, 'group')} made`] : []), ...(x.anchors?.length ? [`- A balance fixed ${many(x.anchors.length, 'time')}`] : []),
    ...(s && s.found + s.added + s.hidden ? [`- Subscriptions: ${s.found} found, ${s.added} added, ${s.hidden} hidden`] : [])];
  part('CHANGED BY HAND', hand);

  const sorted = list.filter(p => p.rule && !p.rule.by && p.rule.category).slice(0, 80).map(p => `- ${(p.raw[0] ?? p.names[0] ?? '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()} → ${category(p.rule!.category)}${p.rule!.was ? ` (the AI said ${category(p.rule!.was)})` : ''}`);
  const facts = ([['Messages it couldn\'t read', unread.length], ['Messages in new words', loose.length], ['Statement lines it couldn\'t read', strange.length], ['Places the AI got wrong', fixed.length],
    ['Places you sorted', sorted.length], ['People you named', known.length], ['Payments you changed', changes.length]] as [string, number][]).filter(([, n]) => n);
  return { text: out.join('\n'), shops: sorted.length ? ['', 'SHOPS SORTED BY HAND', ...sorted].join('\n') : '',
    found: facts.reduce((t, [, n]) => t + n, 0), facts };
}

/** A statement file that wasn't used: why (Millim's own sentence, without its numbers), and how its first pages are laid out. */
export function fileReport(version: number, problem: string, text: string): string {
  const rows = mask(text, { columns: true }).split(/[\n\f]/).filter(l => l.trim()).map(l => l.slice(0, 200)), most = 90;
  return [`Millim report, version ${version}`, '', 'A STATEMENT THAT WASN\'T READ', `- ${problem.replace(/\d[\d,]*(?:\.\d+)?/g, '#')}`, '', ...rows.slice(0, most), ...(rows.length > most ? [`(${rows.length - most} more lines)`] : [])].join('\n');
}
