// What's coming up: the salary's day, what's free, what ticks itself off, and what the month will come to. All made up.
import './setup.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ahead, dailySpending, dueFrom, duesOf, monthEnd, monthlyParts, openDue, paidOnTime, payCame, paydays, settle, type Habit, type Known, type Pay, type Planned, type Untied } from '../src/ledger/coming.ts';
import type { Entry } from '../src/ledger/build.ts';

const payday = (pays: Pay[], today: string, salaryParts?: number[]) => paydays(pays, today, { salaryParts })[0] ?? null;
const pays = (...days: string[]) => days.map(date => ({ date, amount: 9000 }));
const entry = (date: string, amount: number, more: Partial<Entry> = {}): Entry => ({ id: date + amount, date, account: 'current', type: 'expense', amount, currency: 'EGP', merchant: 'Somewhere', category: 'Shopping', source: 'sms', needsReview: false, ...more });

test('the salary is expected on its usual day, also around the end of a month', () => {
  assert.deepEqual(payday(pays('2026-03-25', '2026-04-26', '2026-05-25'), '2026-06-10'), { day: '2026-06-25', amount: 9000, late: false });
  // between the 27th and the 3rd: never the middle of the month
  assert.equal(payday(pays('2026-01-28', '2026-03-02', '2026-03-31', '2026-04-30', '2026-06-03'), '2026-06-10')!.day, '2026-06-30');
  // one that came late says little about the next
  assert.equal(payday(pays('2026-02-20', '2026-03-20', '2026-04-20', '2026-05-28'), '2026-06-10')!.day, '2026-06-20');
  // the 31st, in a short month
  assert.equal(payday(pays('2026-01-31'), '2026-02-10')!.day, '2026-02-28');
});
test('a salary that has come moves to next month; one that is late can come any day; a month later nobody knows', () => {
  assert.equal(payday(pays('2026-04-25', '2026-05-25', '2026-06-22'), '2026-06-23')!.day, '2026-07-25');
  assert.deepEqual(payday(pays('2026-04-25', '2026-05-25'), '2026-06-29'), { day: '2026-06-25', amount: 9000, late: true });
  assert.equal(payday(pays('2026-04-25', '2026-05-25'), '2026-07-20'), null);
  assert.equal(payday([], '2026-07-20'), null);
});
test('a salary in parts: the next part counts, and parts that come together are one', () => {
  const two = ['2026-03', '2026-04', '2026-05'].flatMap(m => [{ date: `${m}-10`, amount: 3000 }, { date: `${m}-25`, amount: 6000 }]);
  assert.deepEqual(payday(two, '2026-06-01', [6000, 3000]), { day: '2026-06-10', amount: 3000, late: false });
  assert.deepEqual(payday([...two, { date: '2026-06-11', amount: 3000 }], '2026-06-12', [6000, 3000]), { day: '2026-06-25', amount: 6000, late: false });
  const close = ['2026-04', '2026-05'].flatMap(m => [{ date: `${m}-25`, amount: 6000 }, { date: `${m}-27`, amount: 3000 }]);
  assert.deepEqual(payday(close, '2026-06-01', [6000, 3000]), { day: '2026-06-25', amount: 9000, late: false });
  assert.deepEqual(payday(close, '2026-06-01'), { day: '2026-06-25', amount: 9000, late: false });
  // the other parts are known too
  assert.deepEqual(paydays(two, '2026-06-01', { salaryParts: [6000, 3000] }).map(p => [p.day, p.amount]), [['2026-06-10', 3000], ['2026-06-25', 6000]]);
  assert.deepEqual(payCame(two, '2026-05-20').map(p => p.date), ['2026-05-10', '2026-04-25', '2026-04-10', '2026-03-25', '2026-03-10']);
});
test('a day you set is the day, whatever the days before it say', () => {
  const on = (day: number, list: Pay[], today: string) => { const p = paydays(list, today, { salary: 8000, salaryDays: [day] }); assert.equal(p.length, 1); return [p[0].day, p[0].late]; };
  const came = pays('2026-04-23', '2026-05-26');
  assert.deepEqual(paydays(came, '2026-06-10', { salary: 8000, salaryDays: [25] }), [{ day: '2026-06-25', amount: 9000, late: false, on: 25 }]);
  assert.deepEqual(on(25, came, '2026-06-25'), ['2026-06-25', false]);                              // today
  // early, before a holiday: that was June's. Late: still that month's
  assert.deepEqual(on(25, [...came, ...pays('2026-06-16')], '2026-06-17'), ['2026-07-25', false]);
  assert.deepEqual(on(25, [...came, ...pays('2026-07-02')], '2026-07-03'), ['2026-07-25', false]);
  // not here yet: any day now, for two weeks. Then the next month's, and never "nobody knows"
  assert.deepEqual(on(25, came, '2026-06-27'), ['2026-06-25', true]);
  assert.deepEqual(on(25, came, '2026-07-10'), ['2026-06-25', true]);
  assert.deepEqual(on(25, came, '2026-07-11'), ['2026-07-25', false]);
  assert.deepEqual(on(25, came, '2026-10-02'), ['2026-10-25', false]);
  // a new job pays on another day: the last salary wasn't for this one
  assert.deepEqual(on(25, pays('2026-05-10', '2026-06-10'), '2026-06-12'), ['2026-06-25', false]);
  // the last day of the month, whatever its length
  assert.deepEqual(on(31, pays('2026-01-29'), '2026-02-10'), ['2026-02-28', false]);
  assert.deepEqual(on(31, pays('2026-02-28'), '2026-03-01'), ['2026-03-31', false]);
  assert.deepEqual(on(30, pays('2026-03-30'), '2026-04-20'), ['2026-04-30', false]);
});
test('a day you set needs no salary from before, only an amount', () => {
  assert.deepEqual(paydays([], '2026-06-10', { salary: 8000, salaryDays: [25] }), [{ day: '2026-06-25', amount: 8000, late: false, on: 25 }]);
  assert.deepEqual(paydays([], '2026-06-26', { salary: 8000, salaryDays: [25] }).map(p => p.day), ['2026-07-25']);
  assert.deepEqual(paydays([], '2026-06-10', { salary: 0, salaryDays: [25] }), []);
  assert.deepEqual(paydays([], '2026-06-10', { salary: 8000, salaryDays: [0] }), []);
});
test('each part of a salary can have its own day, set or not', () => {
  const two = ['2026-04', '2026-05'].flatMap(m => [{ date: `${m}-11`, amount: 3000 }, { date: `${m}-24`, amount: 6000 }]), salaryParts = [6000, 3000];
  const next = (salaryDays: number[], list = two) => paydays(list, '2026-06-01', { salary: 9000, salaryParts, salaryDays }).map(p => `${p.day} ${p.amount}${p.on ? '' : ' about'}`);
  assert.deepEqual(next([25, 10]), ['2026-06-10 3000', '2026-06-25 6000']);
  assert.deepEqual(next([25, 0]), ['2026-06-11 3000 about', '2026-06-25 6000']);
  assert.deepEqual(next([25, 10], []), ['2026-06-10 3000', '2026-06-25 6000']);
  // on two days you set, they're two payments, however close. On the same day they're one
  const close = two.map(p => (p.amount === 3000 ? { ...p, date: `${p.date.slice(0, 8)}26` } : p));
  assert.deepEqual(next([25, 27], close), ['2026-06-25 6000', '2026-06-27 3000']);
  assert.deepEqual(next([25, 25], close), ['2026-06-25 9000']);
  assert.deepEqual(next([0, 0], close), ['2026-06-24 9000 about']);
});

const plan = (more: Partial<Planned> = {}): Planned => ({ id: 'a', name: 'Car insurance', amount: 4200, date: '2026-06-20', added: '2026-06-01', ...more });
test('something you added is paid by a payment of its amount, around its day', () => {
  const paid = (p: Planned, ...list: Entry[]) => settle([p], list)[0].done;
  assert.deepEqual(paid(plan(), entry('2026-06-18T12:00', 4200.5, { merchant: 'Insurance Co' })), { day: '2026-06-18', by: 'Insurance Co' });
  assert.equal(paid(plan(), entry('2026-06-18T12:00', 4190)), undefined);                                  // another amount
  assert.equal(paid(plan(), entry('2026-05-30T12:00', 4200)), undefined);                                  // from before it was added
  assert.equal(paid(plan({ date: '2026-08-20' }), entry('2026-06-18T12:00', 4200)), undefined);            // two months early
  assert.equal(paid(plan(), entry('2026-06-18T12:00', 4200, { category: 'Cash' })), undefined);            // an ATM
  assert.equal(paid(plan(), entry('2026-06-18T12:00', 4200, { type: 'income', direction: 'in' })), undefined);
  assert.equal(paid(plan({ not: ['2026-06-18'] }), entry('2026-06-18T12:00', 4200)), undefined);           // you said it isn't
  assert.equal(paid(plan(), entry('2026-06-14T12:00', 4200)), undefined);                                  // six days early: ask, don't guess
  assert.ok(paid(plan(), entry('2026-06-15T12:00', 4200)) && paid(plan(), entry('2026-06-27T12:00', 4200)));
  assert.equal(paid(plan(), entry('2026-06-28T12:00', 4200)), undefined);                                  // eight days late
  assert.ok(paid(plan(), entry('2026-06-18T12:00', 4200, { type: 'transfer', direction: 'out', category: 'Transfer' })));
  assert.ok(paid(plan(), entry('2026-06-18T12:00', 4200, { type: 'transfer', group: 'g', groupBase: { type: 'expense', category: 'Shopping' } })));
  assert.deepEqual(paid(plan({ paid: '2026-06-02' })), { day: '2026-06-02' });
});
test('one payment pays one thing', () => {
  const list = settle([plan(), plan({ id: 'b', date: '2026-06-22' })], [entry('2026-06-21T12:00', 4200)]);
  assert.deepEqual(list.map(p => !!p.done), [true, false]);
});
test('the day something repeating is due', () => {
  assert.equal(dueFrom('2026-06-10', { cadence: 'monthly', day: 10 }), '2026-06-10');
  assert.equal(dueFrom('2026-06-11', { cadence: 'monthly', day: 10 }), '2026-07-10');
  assert.equal(dueFrom('2026-02-10', { cadence: 'monthly', day: 31 }), '2026-02-28');
  assert.equal(dueFrom('2026-12-20', { cadence: 'monthly', day: 5 }), '2027-01-05');
  assert.equal(dueFrom('2026-06-11', { cadence: 'yearly', day: 3, month: 3 }), '2027-03-03');
  assert.equal(dueFrom('2026-01-11', { cadence: 'yearly', day: 3, month: 3 }), '2026-03-03');
});
const rent = (more: Partial<Untied> = {}): Untied => ({ id: 'rent', name: 'Rent', amount: 2500, cadence: 'monthly', day: 1, from: '2026-05-01', added: '2026-04-20', ...more });
const next = (m: Untied, today: string, ...list: Entry[]) => openDue(m, settle(duesOf(m, today), list), today);
test('rent stays open for two weeks after its day, until it is paid', () => {
  assert.equal(next(rent(), '2026-06-04'), '2026-06-01');
  assert.equal(next(rent(), '2026-06-04', entry('2026-06-02T12:00', 2500)), '2026-07-01');
  assert.equal(next(rent(), '2026-05-31', entry('2026-05-30T12:00', 2500)), '2026-07-01');                 // paid a little early
  assert.equal(next(rent(), '2026-06-15'), '2026-06-01');
  assert.equal(next(rent(), '2026-06-16'), '2026-07-01');
  assert.equal(next(rent({ from: '2026-07-01' }), '2026-06-04'), '2026-07-01');
  assert.equal(next(rent({ from: undefined, added: undefined }), '2026-06-04'), '2026-07-01');             // from before its first day was kept
  assert.equal(next(rent({ cadence: 'yearly', month: 3, from: '2027-03-01' }), '2026-06-04'), '2027-03-01');
  assert.equal(next(rent({ day: 31, from: '2026-01-31' }), '2026-02-20'), '2026-02-28');
});
test('one time of it can be said to be paid, or a payment not to be it; the next time is not touched', () => {
  const paid = rent({ paid: [{ due: '2026-06-01', on: '2026-06-03' }] });
  assert.equal(next(paid, '2026-06-04'), '2026-07-01');
  assert.equal(next(rent({ paid: [{ due: '2026-07-01', on: '2026-06-20' }] }), '2026-06-20'), '2026-08-01'); // long before its day
  assert.equal(next(rent({ day: 4, paid: [{ due: '2026-06-01', on: '2026-06-03' }] }), '2026-06-05'), '2026-07-04');   // its day was changed after
  assert.equal(next(rent({ not: ['2026-06-02'] }), '2026-06-04', entry('2026-06-02T12:00', 2500)), '2026-06-01');
  const a = ahead(known({ today: '2026-06-04', planned: settle(duesOf(paid, '2026-06-04'), []) }));
  assert.deepEqual(a.paid.map(p => [p.name, p.date, p.done!.day, p.repeats]), [['Rent', '2026-06-01', '2026-06-03', 'monthly']]);
});
test('one payment pays one thing, also when one of them repeats', () => {
  const list = settle([plan({ amount: 2500, date: '2026-06-03', added: '2026-05-01' }), ...duesOf(rent(), '2026-06-04')], [entry('2026-06-02T12:00', 2500)]);
  assert.deepEqual(list.filter(p => p.done).map(p => p.name), ['Rent']);
});

const known = (more: Partial<Known> = {}): Known => ({
  today: '2026-06-02', balance: 20000, card: { known: true, bill: { amount: 3000, due: '2026-06-05' }, next: { amount: 1500, due: '2026-07-05' } }, pays: [{ day: '2026-06-25', amount: 9000, late: false }],
  repeating: [{ name: 'Films', amount: 200, fee: 6, cadence: 'monthly', dayOfMonth: 9, next: '2026-06-09', account: 'credit' }, { name: 'Music', amount: 100, fee: 0, cadence: 'monthly', dayOfMonth: 28, next: '2026-06-28' }],
  planned: [plan(), plan({ id: 'far', name: 'School fees', amount: 7000, date: '2026-11-01' })], ...more,
});
test('free until the salary: the balance, without the bills and what comes before it', () => {
  const a = ahead(known());
  assert.deepEqual(a.free, { left: 20000 - 3000 - 1500 - 206 - 4200, balance: 20000, bill: 3000, next: 1500, before: 4406 });
  assert.deepEqual(a.before.map(i => i.name), ['Card bill', 'Films', 'Car insurance']);
  assert.deepEqual(a.after.map(i => i.name), ['Salary', 'Music', 'Card bill, so far', 'School fees']);
  // what the list shows before the salary, and the next bill, is exactly what is taken off
  assert.equal(a.free!.balance - a.before.reduce((t, i) => t + i.amount, 0) - a.after.find(i => i.kind === 'next')!.amount, a.free!.left);
});
test('the bill after the salary is taken off too, and nothing twice', () => {
  const a = ahead(known({ card: { known: true, bill: { amount: 3000, due: '2026-07-05' }, next: { amount: 1500, due: '2026-08-05' } } }));
  assert.deepEqual([a.free!.bill, a.free!.next, a.free!.before], [3000, 1500, 4406]);
  assert.equal(a.before.length, 2);
});
test('something due that has not been paid stays, and a weekly charge comes every week', () => {
  const a = ahead(known({ planned: [plan({ date: '2026-06-01', added: '2026-05-01' })], repeating: [{ name: 'Lessons', amount: 50, fee: 0, cadence: 'weekly', dayOfMonth: 4, next: '2026-06-04' }] }));
  assert.equal(a.before[0].name, 'Car insurance');
  assert.deepEqual(a.before.filter(i => i.name === 'Lessons').map(i => i.date), ['2026-06-04', '2026-06-11', '2026-06-18', '2026-06-25']);
});
test('no salary known: until the end of the month. A late one: what is due in the next week is still to be paid without it', () => {
  const none = ahead(known({ pays: [] }));
  assert.deepEqual(none.until, { day: '2026-06-30', salary: false });
  assert.ok(none.before.some(i => i.name === 'Music') && !none.after.some(i => i.kind === 'salary'));
  assert.equal(ahead(known({ pays: [], today: '2026-06-27' })).until.day, '2026-07-31');                   // three days say nothing
  const late = ahead(known({ today: '2026-06-28', pays: [{ day: '2026-06-25', amount: 9000, late: true }], planned: [plan({ date: '2026-07-05' }), plan({ id: 'b', date: '2026-07-06' })], repeating: [] }));
  assert.equal(late.until.late, true);
  assert.equal(late.free!.left, 15500 - 4200);
  assert.deepEqual(late.after.map(i => i.date), ['2026-06-25', '2026-07-06']);
});
test('a salary in parts: the list and the line have every part', () => {
  const a = ahead(known({ pays: [{ day: '2026-06-10', amount: 3000, late: false }, { day: '2026-06-25', amount: 6000, late: false }], planned: [], repeating: [] }));
  assert.deepEqual(a.until, { day: '2026-06-10', salary: true });
  assert.deepEqual(a.after.map(i => [i.kind, i.date, i.amount]), [['salary', '2026-06-10', 3000], ['salary', '2026-06-25', 6000], ['next', '2026-07-05', 1500]]);
  assert.deepEqual(a.line!.steps.map(x => [x.day, x.amount]), [['2026-06-05', -3000], ['2026-06-10', 3000], ['2026-06-25', 6000], ['2026-07-05', -1500]]);
});
test('something of yours that repeats is a row of its own kind, however far it is', () => {
  const a = ahead(known({ planned: [], repeating: [{ id: 'dom', name: 'Web address', amount: 90, fee: 0, cadence: 'yearly', dayOfMonth: 3, next: '2027-03-03', repeats: 'yearly' }] }));
  assert.deepEqual(a.after.at(-1), { kind: 'planned', repeats: 'yearly', day: 3, id: 'dom', name: 'Web address', amount: 90, date: '2027-03-03' });
});
test('paying the bill, a statement closing, or an expected charge coming does not move what is free', () => {
  const free = (more: Partial<Known>) => ahead(known(more)).free!.left, was = free({}), bill = { amount: 3000, due: '2026-06-05' }, next = { amount: 1500, due: '2026-07-05' }, films = known().repeating[0], music = known().repeating[1];
  assert.equal(free({ balance: 17000, card: { known: true, next } }), was);                                 // the bill is paid
  assert.equal(free({ balance: 17000, card: { known: true, bill: next, next: { amount: 0, due: '2026-08-05' } } }), was);   // the next statement is out
  assert.equal(free({ card: { known: true, bill, next: { ...next, amount: 1706 } }, repeating: [{ ...films, next: '2026-07-09' }, music] }), was);   // Films was charged, on the card
  assert.equal(free({ balance: 15800, planned: [{ ...plan(), done: { day: '2026-06-02', by: 'Insurance Co' } }] }), was);    // the insurance was paid
  assert.equal(free({ today: '2026-06-03' }), was);                                                         // a day went by
});
test('no balance, no number: it is never guessed', () => {
  assert.equal(ahead(known({ balance: undefined })).free, null);
  assert.equal(ahead(known({ card: { known: false, next: { amount: 0, due: '2026-07-05' } } })).free, null);
  assert.equal(ahead(known({ card: undefined, planned: [], repeating: [] })).free!.left, 20000);   // a debit card alone
  assert.equal(ahead(known({ balance: 1000 })).free!.left, 1000 - 3000 - 1500 - 4406);             // less than nothing is said, too
});
test('the balance ahead: each day something moves it, and what is paid by card leaves with its bill', () => {
  const line = ahead(known()).line!;   // Films (206) is paid by card on 9 June: before the statement closes on the 10th, so it is on the bill of 5 July
  assert.deepEqual([line.from, line.to, line.start], ['2026-06-02', '2026-07-09', 20000]);
  assert.deepEqual(line.steps.map(x => [x.day, x.names.join(), x.amount, x.balance]), [
    ['2026-06-05', 'Card bill', -3000, 17000], ['2026-06-20', 'Car insurance', -4200, 12800], ['2026-06-25', 'Salary', 9000, 21800], ['2026-06-28', 'Music', -100, 21700], ['2026-07-05', 'Card bill', -1706, 19994]]);
  // paid by card after it closed: on the bill after that, which is too far to see
  const later = ahead(known({ repeating: [{ name: 'Films', amount: 200, fee: 6, cadence: 'monthly', dayOfMonth: 11, next: '2026-06-11', account: 'credit' }], planned: [] })).line!;
  assert.deepEqual(later.steps.map(x => x.amount), [-3000, 9000, -1500]);
});
test('the balance ahead: what is late goes tomorrow, a late salary comes in a week, and two things on one day are one step', () => {
  const line = ahead(known({ today: '2026-06-28', pays: [{ day: '2026-06-25', amount: 9000, late: true }], card: undefined, planned: [plan({ amount: 100 }), plan({ id: 'b', name: 'School', amount: 50, date: '2026-07-01' }), plan({ id: 'c', name: 'Gym', amount: 25, date: '2026-07-01' })], repeating: [] })).line!;
  assert.deepEqual(line.steps.map(x => [x.day, x.names.join(), x.amount]), [['2026-06-29', 'Car insurance', -100], ['2026-07-01', 'School,Gym', -75], ['2026-07-05', 'Salary', 9000]]);
  assert.equal(ahead(known({ balance: undefined })).line, undefined);
  assert.equal(ahead(known({ card: { known: false, next: { amount: 0, due: '2026-07-05' } } })).line, undefined);
});
test('on a day you set, the list does not say "about", and the line keeps to the last day of each month', () => {
  const a = ahead(known({ pays: [{ day: '2026-06-25', amount: 9000, late: false, on: 25 }] })), guess = ahead(known());
  assert.deepEqual([a.until, a.after[0].about], [{ day: '2026-06-25', salary: true, set: true }, undefined]); assert.deepEqual([guess.until, guess.after[0].about], [{ day: '2026-06-25', salary: true }, true]);
  assert.deepEqual([a.free, a.before, a.line], [guess.free, guess.before, guess.line]);                     // the same sum either way
  const end = ahead(known({ today: '2026-02-10', pays: [{ day: '2026-02-28', amount: 9000, late: false, on: 31 }], card: { known: true, next: { amount: 10, due: '2026-04-05' } }, repeating: [], planned: [] })).line!;
  assert.deepEqual(end.steps.filter(x => x.names[0] === 'Salary').map(x => x.day), ['2026-02-28', '2026-03-31']);
});
test('paid ones are kept in sight for a month', () => {
  const a = ahead(known({ planned: [{ ...plan(), done: { day: '2026-06-01', by: 'Insurance Co' } }, { ...plan({ id: 'old', date: '2026-03-01' }), done: { day: '2026-03-01' } }] }));
  assert.deepEqual(a.paid.map(p => p.id), ['a']);
  assert.equal(a.free!.before, 206);
});

test('the month: what is spent, what is known, and usual days for the rest', () => {
  const days = (each: number) => new Array(30).fill(each), months = [{ month: '2026-03', days: days(80) }, { month: '2026-04', days: days(100) }, { month: '2026-05', days: days(140) }];
  const m = monthEnd({ today: '2026-06-10', spent: 1000, typical: 3200, months, usual: 200, left: 150, extra: 50 })!;
  assert.deepEqual(m, { spent: 1000, known: 200, perDay: 100, daysLeft: 20, about: 3200, months: 3, low: 1000 + 50 + 1600, high: 1000 + 50 + 2800 });
  assert.deepEqual(monthEnd({ today: '2026-06-30', spent: 1000, typical: 3200, months, usual: 200, left: 0, extra: 0 }), { spent: 1000, known: 0, perDay: 100, daysLeft: 0, about: 1000, months: 3 });
  assert.equal(monthEnd({ today: '2026-06-10', spent: 1000, typical: 0, months: [], usual: 0, left: 0, extra: 0 }), null);
  assert.equal(monthEnd({ today: '2026-06-10', spent: 1000, typical: 3200, months: months.slice(1), usual: 200, left: 0, extra: 0 })!.low, undefined);   // two months say little
});
test('what usual days are made of: no one-offs, no shared shopping', () => {
  const list = [entry('2026-04-02T10:00', 100), entry('2026-04-02T11:00', 50), entry('2026-04-03T10:00', 20000, { oneOff: true }), entry('2026-04-04T10:00', 70, { category: 'Household' }), entry('2026-04-05T10:00', 30, { type: 'transfer' }), entry('2026-05-31T10:00', 9), entry('2026-02-01T10:00', 9)];
  const months = dailySpending(list, '2026-04', '2026-05');
  assert.deepEqual(months.map(m => [m.month, m.days.length, m.days.reduce((t, x) => t + x, 0)]), [['2026-04', 30, 150], ['2026-05', 31, 9]]);
  assert.deepEqual(dailySpending(list, '2026-04', '2026-05', ['2026-04']).map(m => m.month), ['2026-05']);
});
test('usual days: only what usual months really had is taken off them', () => {
  const months = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06'].map(month => ({ month, days: new Array(30).fill(100) })), every = months.map(m => `${m.month}-09`);
  const habit = (more: Partial<Habit>): Habit => ({ name: 'Films', amount: 200, fee: 0, cadence: 'monthly', dayOfMonth: 9, next: '2026-07-09', charged: every, ...more });
  assert.deepEqual(monthlyParts([habit({})], months, '2026-07-02', 10000), { usual: 200, left: 200, extra: 0 });
  assert.deepEqual(monthlyParts([habit({ next: '2026-08-09' })], months, '2026-07-12', 10000), { usual: 200, left: 0, extra: 0 });   // charged already this month
  assert.deepEqual(monthlyParts([habit({ charged: ['2026-06-09'] })], months, '2026-07-02', 10000), { usual: 33.33, left: 0, extra: 200 });   // since last month
  // rent over the one-off limit isn't in a usual month, so nothing is taken off one for it
  assert.deepEqual(monthlyParts([habit({ amount: 12000 })], months, '2026-07-02', 10000), { usual: 0, left: 0, extra: 12000 });
  assert.deepEqual(monthlyParts([habit({ cadence: 'weekly', next: '2026-07-03', charged: [] })], [], '2026-07-02', 10000), { usual: 0, left: 0, extra: 1000 });
  assert.deepEqual(paidOnTime(rent(), ['2026-04-26', '2026-04-27', '2026-05-08', '2026-05-09', '2026-05-15']), ['2026-04-26', '2026-04-27', '2026-05-08']);
});
