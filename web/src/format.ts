import { config } from '../../src/config.ts';
import { PLAIN } from '../../src/categorize/chains.ts';
// Numbers and dates, one way everywhere: separators, fixed decimals for money, a true minus sign.
const F2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const F0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const MINUS = '−';
export const money = (n: number) => F2.format(Math.abs(n));          // 1,234.50 (no sign)
export const whole = (n: number) => F0.format(Math.round(Math.abs(n))); // 1,235 (no sign)
export const signed = (n: number, f = money) => (n > 0 ? '+' : n < 0 ? MINUS : '') + f(n);
/** `whole`, with its minus when it's below zero, and with the piastres when there's nothing else. */
export const wholeSigned = (n: number) => (Math.abs(n) < 1 && money(n) !== '0.00' ? (n < 0 ? MINUS : '') + money(n) : (Math.round(n) < 0 ? MINUS : '') + whole(n));

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MON = MONTHS.map(m => m.slice(0, 3));
export const monthName = (ym: string) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
export const shortDate = (d: string) => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;
export const time = (d: string) => (d.length > 10 ? d.slice(11, 16) : '');
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function dayLabel(day: string, today: string) {
  if (day === today) return 'Today';
  const y = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
  if (day === y) return 'Yesterday';
  return `${WEEKDAYS[new Date(day + 'T12:00:00Z').getUTCDay()]}, ${shortDate(day)}`;
}
export function cairoToday(): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: config().timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Short names for long categories in tight places. */
export const SHORT: Record<string, string> = { 'Sent via InstaPay': 'InstaPay sent', 'Government & Fees': 'Government', 'Received via InstaPay': 'InstaPay received', 'Paid back by friends': 'Paid back by friends' };

/** A date for a list row, as short as it can be: Today, Yesterday, Wed (this week), Nov 25, or Nov 25, 2025. */
export function dayShort(day: string, today: string) {
  if (day === today) return 'Today';
  const diff = Math.round((Date.parse(today) - Date.parse(day)) / 864e5);
  if (diff === 1) return 'Yesterday';
  if (diff > 1 && diff < 7) return WEEKDAYS[new Date(day + 'T12:00:00Z').getUTCDay()].slice(0, 3);
  return day.slice(0, 4) === today.slice(0, 4) ? shortDate(day) : `${shortDate(day)}, ${day.slice(0, 4)}`;
}
/** The same inside a sentence: today, yesterday, on Wed, on Nov 25. */
export const onDay = (day: string, today: string) => { const d = dayShort(day, today); return d.endsWith('day') ? d.toLowerCase() : `on ${d}`; };
/** With its time: "today 14:05", "Wed 09:10", "Nov 25 18:00". */
export const when = (at: string) => `${dayShort(at.slice(0, 10), cairoToday()).replace(/^(Today|Yesterday)/, w => w.toLowerCase())}${time(at) ? ` ${time(at)}` : ''}`;
/** True on a phone-sized screen. */
export const isPhone = () => matchMedia('(max-width: 760px)').matches;
/** Notes from the server carry machine dates ("2026-11-25 08:07"): show them the way the rest of the app does. */
export const readable = (s: string) => Object.entries(PLAIN).reduce((t, [k, v]) => t.replace(k, v), s).replace(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/g, (_, y, m, d, t) => `${MON[+m - 1]} ${+d}${t ? ` ${t}` : ''}`);

/** Account names come from the app's setup: "Debit ••1234" in the entry's sheet, "Debit" in list rows. */
export { accountLabel, accountShort, cur } from '../../src/config.ts';
