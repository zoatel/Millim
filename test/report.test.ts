// The report someone can send to improve Millim (src/report.ts): nothing private may be in it. Every name and number here is made up.
import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileReport, mask, report, type ReportInput } from '../src/report.ts';
import { layoutPage } from '../src/statements/pdfLayout.ts';
import { debitPages, lines, random, toPdfItems } from './fakeStatements.ts';
import { parseCib } from '../src/parser/cib.ts';
import { setClock, startServer } from './server.ts';

const NAMES = `mona adel samy tarek omar karim wael nader lina gamal fady hany salma fouad dina nour hassan hussein ali ahmed mohamed mahmoud mostafa ibrahim sayed khaled youssef amr
  amal eman iman hoda hala heba aya alaa asmaa esraa doaa donia farida farah fatma gehad hend israa jana kareem kamal laila magdy maged malak maryam mariam marwa may mervat mina mira nada nadia nagla nermine noha ola rana rania
  ramy reem rehab sahar said salah salem samar seif shaimaa shady sohaila soha tamer wafaa waleed walid yara yasmin yasser youmna zeyad ziad girgis george bishoy kirollos fekry fawzy lotfy eid mabrouk tolba ward rateb aziz bill will mark grace rose
  منى عادل سامي طارق عمر كريم وائل نادر لينا جمال فادي هاني سلمى فؤاد دينا نور حسن حسين علي أحمد محمد محمود مصطفى إبراهيم سيد خالد يوسف شريف عمرو أمل إيمان هدى هالة هبة آية علاء أسماء إسراء دعاء دنيا فريدة فرح فاطمة جهاد هند جنى كمال ليلى مجدي ماجد ملك مريم
  مروة مي ميرفت مينا ميرا ندى نادية نجلاء نرمين نهى علا رنا رانيا رامي ريم رحاب سحر صلاح سالم سمر سيف شيماء شادي سهيلة سها تامر وفاء وليد يارا ياسمين ياسر يمنى زياد جرجس جورج بيشوي كيرلس فكري فوزي لطفي عيد مبروك طلبة ورد راتب عزيز   نجاح صباح هنا وديع سند نصر رسمي علمي بكر والي فهد بدر لبنى تمام سعد فضل وسام بهي حمدي شوقي صادق أمين الرحمن العزيز الله المصري الشحات`.trim().split(/\s+/);
const letters = (t: string) => new Set(t.toLowerCase().match(/\p{L}+/gu) ?? []);

test('no name gets through, alone or in a message', () => {
  for (const n of NAMES) for (const t of [n, n.toUpperCase(), `${n} ${n}`, `تم تنفيذ تحويل لحظي بمبلغ 500.00 جم إلى حسابك المنتهي بـ 1111 من ${n} برقم مرجعي 123456`, `من ${n} محمد بتاريخ 01-02-2026`, `من محمد ${n} الى ${n}`,
    `Payer Name: ${n} ADEL Living Expenses`, `charged for EGP 12.00 at ${n} on 01/02/26`, `from ${n}-${n} to ${n}.`, `${n}1990`, `@${n}`]) assert.ok(!letters(mask(t)).has(n.toLowerCase()), `${n}: ${mask(t)}`);
});
test('no number gets through: amounts, digits of a card, references, dates, in any alphabet', () => {
  for (const t of ['EGP 1,234.50', '1234', '.93', '١٢٣٤٫٥٠ جم', '۱۲۳', '01-02-2026 10:15', '05JAN2026', '1 March 2026', '**** 1111', 'xxxx1111', 'FT26005ABC12', 'AB12CD34', '2026-01-05T10:00', 'EGP1500', '1500EGP', '½ ² ①', '+20 100 000 0000'])
    assert.doesNotMatch(mask(t), /\p{N}/u, mask(t));
  assert.equal(mask('EGP 12.00'), mask('EGP 1,234,512.00'));   // not even how big it was
});
test('the bank\'s own words stay, so the wording can be learned from', () => {
  assert.equal(mask('Your credit card ending with#3333 using Apple Pay was charged for EGP 123.45 at BIG SHOP MAADI on 12/06/26  at 18:34. Available limit is EGP 12345.67.'),
    'Your credit card ending with## using Apple Pay was charged for EGP #.## at … on ##/##/## at ##:##. Available limit is EGP #.##.');
  assert.equal(mask('عميلنا العزيز، تم خصم مبلغ 1,500.00 جم على بطاقتكم المنتهية بـ ****1111 لصالح علي محمود برقم مرجعي FT26001ABC بتاريخ 01-02-2026 10:15'),
    'عميلنا العزيز، تم خصم مبلغ #.## جم على بطاقتكم المنتهية بـ ****#### لصالح … برقم مرجعي FT# بتاريخ ##-##-#### ##:##');
  assert.equal(mask('سيتم خصم القسط على 12 شهر'), 'سيتم خصم القسط على # شهر');
  assert.equal(mask('MONA ADEL SAMY'), '…'); assert.equal(mask('MONA'), '…');   // not how many words there were
});
test('a file\'s layout: everything stays under its heading, and nobody\'s name or money is in it', () => {
  const pages = debitPages('2026-01-01', '2026-01-31', 54321.5, lines(random(7), '2026-01-01', '2026-01-31', 20)), text = pages.map(p => layoutPage(toPdfItems(p))).join('\f'), r = fileReport(5, 'It doesn\'t add up. January 2026: the lines end at 1,234.00.', text);
  assert.doesNotMatch(r.replace('version 5', ''), /\d/); assert.doesNotMatch(r, /TEST|OWNER|MONA|CAIRO/i); assert.match(r, /OPENING BALANCE/); assert.match(r, /Account Number/);
  const at = (t: string, l: string) => t.split('\n').find(x => x.includes(l))!, was = at(text, 'OPENING BALANCE'), now = at(r, 'OPENING BALANCE');
  assert.equal(now.indexOf('OPENING'), was.indexOf('OPENING')); assert.equal(now.trimEnd().length, was.trimEnd().length);   // amounts end in the same column
});

const nothing: ReportInput = { version: 5, messages: [], kinds: [], debit: {}, cards: 0, rules: {} };
test('the report says what wasn\'t understood and what was changed, in counts and shapes', () => {
  const strange = 'Dear MONA ADEL, 250.00 EGP was locked on account **1111 for SAMY BIG STORE';
  const r = report({ ...nothing, kinds: ['unknown', 'unknown', 'instapay_in'], messages: [{ text: strange }, { text: strange.replace('250.00', '99.50').replace('ADEL', 'SAMY') }, { text: 'تم خصم 20.00 جم من حسابك رقم **1111 نظير كارتة', loose: true }],
    debit: { '2026-10': [{ date: '2026-10-03', amount: -350, description: 'Safe Box Rent HANY STORE 350.00', kind: 'unknown' }, { date: '2026-10-25', amount: 9000, description: 'SALARY', kind: 'salary' }], '2026-11': [{ date: '2026-11-25', amount: 9000, description: 'SALARY', kind: 'salary' }] },
    policy: { salary: 9000 }, anchors: [{}], rules: { overrides: [{ category: 'Shopping' }, { category: 'Shopping' }, { type: 'transfer' }, { category: 'Mona\'s things' }, {}], people: [], places: [{ label: 'Nour Cafe', category: 'Food & Drinks', was: 'Shopping' }, { label: 'X', category: 'Health', by: 'ai' }] },
    places: [{ category: 'Food & Drinks', names: ['Nour Cafe'], raw: ['NOUR  CAFE 12 MAADI'], rule: { label: 'Nour Cafe', category: 'Food & Drinks', was: 'Shopping' } }, { category: 'Uncategorized', names: ['Y'], raw: [], rule: null }],
    people: { me: 'MONA ADEL SAMY', people: [{ label: 'Dad', as: 'friend', name: 'x', in: 500, inCount: 2, out: 0, outCount: 0, last: '2026-10-01', names: [{ name: 'ADEL SAMY TAREK' }] }] as never, unknown: [{ name: 'LINA GAMAL', in: 5, inCount: 1, out: 0, outCount: 0, last: '2026-10-01' }] },
    subscriptions: { found: 3, added: 1, hidden: 0 } });
  assert.match(r.text, /^Millim report, version 5\n/); assert.match(r.text, /2 months of account statements, 0 card statements, 3 bank messages/); assert.match(r.text, /Not understood: 2 of the messages, 1 of 3 statement lines/);
  assert.match(r.text, /- \(2 times\) Dear …, #\.## EGP was … on account \*\*\*\*#### for …/); assert.match(r.text, /NOT SEEN BEFORE|READ BY THEIR PARTS/); assert.match(r.text, /- out: Safe Box …/);
  assert.match(r.text, /Number 1 of 1 on the list\n- 1: the bank calls it a salary, in 2 months/); assert.match(r.text, /The AI was wrong: Shopping → Food & Drinks 1/); assert.match(r.text, /1 sorted by the AI, 1 by you, 1 with no category/);
  assert.match(r.text, /Guessed right 0, wrong 1 \(family → friend 1\)/); assert.match(r.text, /5 payments changed: Shopping 2, Transfer 1, another category 1, only the name 1/); assert.match(r.text, /A balance fixed 1 time/); assert.match(r.text, /3 found, 1 added, 0 hidden/);
  assert.doesNotMatch(r.text, /mona|adel|samy|lina|hany|nour|dad|350|9,?000|250|maadi/i);
  assert.match(r.shops, /- NOUR CAFE # MAADI → Food & Drinks \(the AI said Shopping\)/); assert.ok(r.found > 0);          // shops only apart, for who wants to add them
  assert.deepEqual(r.facts.slice(0, 2), [['Messages it couldn\'t read', 2], ['Messages in new words', 1]]); assert.equal(r.facts.reduce((t, [, n]) => t + n, 0), r.found); assert.ok(r.facts.every(([, n]) => n > 0));
});
test('nothing to say, or an empty Millim', () => { const r = report(nothing); assert.equal(r.found, 0); assert.equal(r.shops, ''); });

test('the server: what couldn\'t be read, only for you; and what the AI had said stays when you change it', async () => {
  setClock('2026-10-05T12:00:00+02:00');
  const s = await startServer(); await s.call('POST', 'config', { accounts: [{ id: 'current', numbers: ['1111'] }, { id: 'credit', numbers: ['3333'], creditLimit: 50000, cycleStartDay: 11, dueDay: 5 }] });
  const odd = 'Dear customer, EGP 250.00 has moved on your account **1111. CIB';
  assert.equal(parseCib(odd).kind, 'unknown');
  await s.call('POST', 'sms', { text: odd }); await s.call('POST', 'sms', { text: 'Your credit card ending with#3333 was charged for EGP 123.45 at X SHOP on 04/10/26 at 18:34. Card available limit is EGP 12345.67.' });
  assert.deepEqual((await s.call('GET', 'report')).j.messages.map((m: any) => m.text), [odd]);
  await s.call('POST', 'places/sorted', { items: [{ label: 'X Shop', names: ['X Shop'], category: 'Shopping' }] });
  const rule = async () => (await s.call('GET', 'places')).j.places.find((p: any) => p.name === 'X Shop').rule;
  assert.equal((await rule()).by, 'ai');
  await s.call('POST', 'places', { previousLabel: 'X Shop', label: 'X Shop', names: ['X Shop'], category: 'Health' }); assert.deepEqual([(await rule()).by, (await rule()).was, (await rule()).category], [undefined, 'Shopping', 'Health']);
  await s.call('POST', 'places', { previousLabel: 'X Shop', label: 'X Shop', names: ['X Shop'], category: 'Clothing' }); assert.equal((await rule()).was, 'Shopping');
  await s.call('POST', 'places', { previousLabel: 'X Shop', label: 'X Shop', names: ['X Shop'], category: 'Shopping' }); assert.equal((await rule()).was, undefined);   // it was right after all
  setClock();
});
