// Who the people in your transfers probably are (src/ledger/who.ts). Every name here is made up.
import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callEach, callThem, ownName, samePerson, whoIsWho, type Seen } from '../src/ledger/who.ts';
import { applyPeople, mayBeCut, type Rules } from '../src/ledger/rules.ts';
import { finalize, reapply } from '../src/ledger/finalize.ts';
import type { Entry } from '../src/ledger/build.ts';
import { startServer } from './server.ts';

const seen = (name: string, inCount: number, sent: number, outCount = 0, out = 0): Seen => ({ name, in: sent, inCount, out, outCount, last: '2026-10-05T10:00' });
const entry = (o: Partial<Entry>): Entry => ({ id: 'x', date: '2026-10-05', account: 'current', type: 'expense', amount: 100, currency: 'EGP', merchant: 'X', category: 'Sent via InstaPay', source: 'statement', needsReview: false, ...o });

test('one person in two spellings, two alphabets, or cut short', () => {
  for (const [a, b] of [['MOHAMED ADEL SAMY', 'MOHAMMAD ADEL SAMY'], ['محمود عادل سامي', 'MAHMOUD ADEL SAMY'], ['KHALED WAEL TAREK', 'KHALID WAEL TAREK'], ['عبد الرحمن طارق نور', 'ABDELRAHMAN TAREK NOUR'], ['ABD EL RAHMAN TAREK NOUR', 'ABDULRAHMAN TAREK NOUR'],
    ['شريف جمال فادي', 'SHEREEF GAMAL FADY'], ['هبة الله وائل', 'HEBATALLAH WAEL'], ['مريم أيمن', 'MARIAM AYMAN'], ['Mona S*** W***', 'MONA SAMY WAEL'], ['MONA SAMY WAEL TAR', 'MONA SAMY WAEL TAREK'], ['عبدﷲ وائل فادي', 'ABDALLAH WAEL FADY']])
    assert.ok(samePerson(a, b) && samePerson(b, a), `${a} | ${b}`);
});
test('...but not two people', () => {
  for (const [a, b] of [['MAHMOUD ADEL SAMY', 'MOHAMED ADEL SAMY'], ['محمد عادل سامي', 'MAHMOUD ADEL SAMY'], ['HASSAN SAMY WAEL', 'HUSSEIN SAMY WAEL'], ['AMR TAREK SAMY', 'OMAR TAREK SAMY'], ['SAID GAMAL FADY', 'SAYED GAMAL FADY'], ['AHMED HAMED NOUR', 'HAMED AHMED NOUR'],
    ['MONA SAMY WAEL', 'DINA MONA SAMY'], ['MOHAMED AHMED', 'MOHAMED AHMED TAREK'], ['MONA', 'MONA SAMY'], ['MONA SAMY WAEL', 'MONA SAMY TAREK']])   // two everyday names say nothing
    assert.ok(!samePerson(a, b) && !samePerson(b, a), `${a} | ${b}`);
});
test('your own name is read from what you sent, however it was cut', () => {
  assert.equal(ownName(['IPN Outward FT1 Payee Name: X Payer Name: MONA ADEL SAMY TAREK NO Living Expenses', 'IPN Outward FT2 Payee Name: Y Payer Name: MONA ADEL SAMY TAREK NO Liv', 'POS PURCHASE']), 'MONA ADEL SAMY TAREK NO');
  assert.equal(ownName(['x Payer Name: MONA ADEL Living Expenses', 'x Payer Name: MONA ADEL Living Exp', 'x Payer Name: MONA ADEL Li']), 'MONA ADEL');
  assert.equal(ownName(['POS PURCHASE']), undefined);
});
test('yourself, your family and your friends are suggested; who only sent money is asked; who you only paid is left alone', () => {
  const { guesses, ask } = whoIsWho([
    seen('MONA ADEL SAMY TAREK', 1, 500, 2, 7000),     // me, at another bank
    seen('ADEL SAMY TAREK', 4, 8000), seen('عمر عادل سامي طارق', 1, 90),   // a father, a brother
    seen('LINA GAMAL FADY', 3, 300, 2, 250), seen('LINA GAMAL', 1, 50), seen('لينا جمال فادي', 0, 0, 1, 60),   // one friend, three names
    seen('WAEL HANY NADER', 2, 400), seen('THE PLUMBER GUY', 0, 0, 3, 900),
    seen('BIG CLIENT COMPANY', 2, 20000, 1, 10),       // both ways, but far more than anyone else sends: not splitting bills
  ], [], { me: 'MONA ADEL SAMY TAREK NO' });
  assert.deepEqual(guesses.map(g => [g.as, g.names.length]).sort(), [['family', 1], ['family', 1], ['friend', 3], ['own', 1]]);
  const lina = guesses.find(g => g.as === 'friend')!; assert.deepEqual([lina.in, lina.inCount, lina.out, lina.outCount], [350, 4, 310, 3]);
  assert.deepEqual(ask.map(a => a.name), ['BIG CLIENT COMPANY', 'WAEL HANY NADER']);
});
test('a name two people fit stays on its own, and two everyday names make nobody family', () => {
  const g = whoIsWho([seen('LINA GAMAL FADY', 1, 10, 1, 10), seen('LINA GAMAL NOUR', 1, 10, 1, 10), seen('LINA GAMAL', 1, 10, 1, 10)], []);
  assert.deepEqual(g.guesses.map(x => x.names.length), [1, 1, 1]);
  assert.equal(whoIsWho([seen('AHMED MOHAMED', 1, 10)], [], { me: 'DINA AHMED MOHAMED ALI' }).guesses.length, 0);
});
test('a new spelling of someone you have is offered as them; skipped names stay away', () => {
  const people = [{ label: 'Lina', as: 'friend' as const, match: ['LINA GAMAL FADY'] }];
  const { guesses, ask } = whoIsWho([seen('لينا جمال فادي', 1, 40), seen('WAEL HANY NADER', 2, 400)], people, { skipped: ['WAELHANYNADER'] });
  assert.deepEqual(guesses.map(g => [g.known, g.as]), [['Lina', 'friend']]); assert.equal(ask.length, 0);
});
test('what to call them: in English letters, without the word the bank cut', () => {
  assert.equal(callThem('LINA GAMAL FADY TARE'), 'Lina Gamal Fady Tarek'); assert.equal(callThem('LINA GAMAL'), 'Lina Gamal'); assert.equal(callThem('LINA GAMAL FADY HANY N'), 'Lina Gamal Fady Hany');
  for (const [name, english] of [['لينا جمال فادي', 'Lina Gamal Fady'], ['أحمد هاني', 'Ahmed Hany'], ['عبد الرحمن نادر', 'Abdelrahman Nader'], ['عبدالحميد سامى', 'Abdelhamid Samy'], ['هبة الله وائل', 'Hebatallah Wael'], ['ابو بكر نادر', 'Abou Bakr Nader'], ['سيف الدين تامر', 'Seif Eldin Tamer'],
    ['السيد نادر', 'El Sayed Nader'], ['لينا ج**** ف***', 'Lina G. F.'], ['LINA G**** F***', 'Lina G. F.'], ['وائل الششتاوى', 'Wael El Shashtawy'], ['فاطمة نفقات المعيشة', 'Fatma']]) assert.equal(callThem(name), english, name);
  // the last word cut: finished when it can only be one name, left out when it can't
  assert.equal(callThem('لينا تامر ياسين ابراهي'), 'Lina Tamer Yassin Ibrahim'); assert.equal(callThem('لينا تامر ياسين نادر حم'), 'Lina Tamer Yassin Nader');
  // spelled as the bank does elsewhere, for them first and then for anyone; never with letters nobody can read
  assert.equal(callThem(['يوسف نادر وائل', 'YOUSEF NADER']), 'Yousef Nader Wael'); assert.equal(callThem('لينا قلشاني', ['qalshany']), 'Lina Qalshany'); assert.equal(callThem('لينا قلشاني'), 'Lina Kalshany');
  const all = whoIsWho([seen('لينا جمال فادي', 2, 200, 1, 50), seen('وائل تادرس', 1, 90)], []); assert.deepEqual([...all.guesses, ...all.ask].map(p => p.call), ['Lina Gamal Fady', 'Wael Tadros']);
  // the same in English letters: a whole name stays however long the line is, a piece goes, and "Ibrahi" can only be Ibrahim
  for (const [name, english] of [['LINA GAMAL FADY TAWFEK', 'Lina Gamal Fady Tawfek'], ['LINA GAMAL TAMER IBRAHI', 'Lina Gamal Tamer Ibrahim'], ['HANA TEST ADEL FAD SHAH', 'Hana Test Adel Fad'], ['LINA GAMAL TAMER ELSAYE', 'Lina Gamal Tamer Elsayed'],
    ['LINA GAMAL HEBA ABDAL W', 'Lina Gamal Heba Abdal'], ['LINA GAMAL ABDELRAHMAN', 'Lina Gamal Abdelrahman'], ['BLUE RIVE CARE HOSPITAL', 'Blue Rive Care Hospital']]) { assert.ok(mayBeCut(name), name); assert.equal(callThem(name), english, name); }
  // one name each in a list: two that would be called the same keep what the bank has of them
  const call = callEach(['HANA TEST ADEL NADER K', 'HANA TEST ADEL NADER S', 'LINA GAMAL FADY HANY N', 'هاني نادر']);
  assert.deepEqual(['HANA TEST ADEL NADER K', 'HANA TEST ADEL NADER S', 'LINA GAMAL FADY HANY N', 'هاني نادر'].map(call), ['Hana Test Adel Nader K', 'Hana Test Adel Nader S', 'Lina Gamal Fady Hany', 'Hany Nader']);
});

test('your own account: money you move is neither spending nor income, and taking it back restores both', () => {
  const rules: Rules = { people: [{ label: 'My other account', as: 'own', match: ['MONA ADEL SAMY'] }], overrides: [] }, none: Rules = { people: [], overrides: [] };
  const list = () => [entry({ id: 'a', counterparty: 'MONA ADEL SAMY', direction: 'out', amount: 7000, merchant: 'Mona Adel Samy', needsReview: true }), entry({ id: 'b', type: 'income', category: 'Received via InstaPay', counterparty: 'MONA ADEL SAMY', direction: 'in', amount: 300, date: '2026-10-20' })];
  const e = list(); finalize(e, rules);
  assert.deepEqual(e.map(x => [x.type, x.amount, x.category, x.merchant, x.needsReview]), [['transfer', 7000, 'Transfer', 'To my other account', false], ['transfer', 300, 'Transfer', 'From my other account', false]]);
  reapply(e, none);      // a closed month, and the rule is gone: sent and received again (and settled with each other, like anyone)
  assert.equal(e.filter(x => x.category === 'Settled with people').length, 2); assert.equal(e.find(x => x.source === 'derived')?.amount, 6700);
  reapply(e, rules); assert.deepEqual(e.map(x => x.type), ['transfer', 'transfer']);
  const back = list(); applyPeople(back, rules); applyPeople(back, none); assert.deepEqual(back.map(x => [x.type, x.category]), [['expense', 'Sent via InstaPay'], ['income', 'Received via InstaPay']]);
});

test('the server: several people at once, another spelling for one you have, two with one name, skipping and undoing', async () => {
  const s = await startServer(), people = async () => (await s.call('GET', 'people')).j;
  assert.equal((await s.call('POST', 'people', { people: [{ label: 'Lina', as: 'friend', match: ['LINA GAMAL FADY'] }, { label: 'Lina', as: 'own', match: ['LINA OTHER PERSON'] }] })).status, 200);
  assert.deepEqual((await people()).people.map((p: any) => [p.label, p.as]), [['Lina', 'friend'], ['Lina 2', 'own']]);
  await s.call('POST', 'people', { people: [{ into: 'Lina', match: ['لينا جمال فادي'] }], skip: ['WAEL HANY'] });
  let now = await people(); assert.deepEqual(now.people[0].match, ['LINA GAMAL FADY', 'لينا جمال فادي']); assert.deepEqual(now.skipped, ['WAELHANY']);
  await s.call('POST', 'people', { people: [{ previousLabel: 'Lina', label: 'Lina', as: 'friend', match: ['LINA GAMAL FADY'] }], remove: ['Lina 2'], ask: ['Wael Hany'] });
  now = await people(); assert.deepEqual([now.people.length, now.people[0].match.length, now.skipped.length], [1, 1, 0]);
  for (const bad of [{ people: 'x' }, { people: [{ label: '', as: 'friend', match: ['A'] }] }, { people: [{ label: 'A', as: 'boss', match: ['A'] }] }, { people: [null] }]) assert.equal((await s.call('POST', 'people', bad)).status, 400);
  assert.equal((await people()).people.length, 1);
});
