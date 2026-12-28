// API client. The token is pasted once and kept in this browser only (localStorage).
import type { NextBill, Plan } from '../../src/ledger/installments.ts';
const KEY = 'millim.token';
export const getToken = () => localStorage.getItem(KEY);
export const setToken = (t: string) => localStorage.setItem(KEY, t.replace(/^Bearer\s+/i, '').trim());
export const clearToken = () => { localStorage.removeItem(KEY); localStorage.removeItem(LAST); };

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

// ---------- what was loaded before ----------
// A screen shows what it had last time at once, and the fresh numbers replace it when they arrive.
// The Overview is also kept on this device between launches (and removed when you sign out).
const LAST = 'millim.last', SHAPE = 2; // raise SHAPE when Summary changes shape, so an old copy is never drawn by new code
const seen = new Map<string, unknown>();
const coming = new Map<string, Promise<unknown>>();
const listeners = new Set<(path: string) => void>();
let changes = 0; // an answer that was asked for before the latest change is old, and isn't kept
try {
  const l = JSON.parse(localStorage.getItem(LAST) ?? 'null');
  if (l?.shape === SHAPE && l.month === new Date().toISOString().slice(0, 7)) seen.set('summary', l.data);
} catch { /* nothing kept */ }

// a refresh asks again, also when an earlier request is stuck (an iPhone waking the app up leaves some hanging)
addEventListener('millim:refresh', () => { changes++; coming.clear(); });

export const loaded = <T>(path: string) => seen.get(path) as T | undefined;
export const onLoaded = (f: (path: string) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** Once everything being loaded now has arrived (or failed). */
export const allLoaded = () => Promise.allSettled([...coming.values()]);

export function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (init.body || (init.method && init.method !== 'GET')) return request<T>(path, init).then(d => { changes++; coming.clear(); return d; });
  const same = coming.get(path);
  if (same) return same as Promise<T>;
  const asked = changes;
  const p: Promise<T> = request<T>(path).then(d => {
    if (asked === changes) {
      seen.set(path, d);
      if (path === 'summary') try { localStorage.setItem(LAST, JSON.stringify({ shape: SHAPE, month: (d as unknown as Summary).month, data: d })); } catch { /* storage full: only slower next time */ }
      listeners.forEach(f => f(path));
    }
    return d;
  }).finally(() => { if (coming.get(path) === p) coming.delete(path); });
  coming.set(path, p);
  return p;
}

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${getToken()}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    ...(init.body || init.method ? {} : { signal: AbortSignal.timeout(25_000) }),
  }).catch(() => { throw new ApiError(0, 'No connection'); });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { clearToken(); location.hash = '#/'; location.reload(); }
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

/** Ask the server whether a token works (used by the sign-in screen). */
export async function checkToken(t: string): Promise<boolean> {
  const res = await fetch('/api/summary', { headers: { Authorization: `Bearer ${t}` } });
  return res.status !== 401;
}

// ---- shapes returned by the Worker ----
export interface Entry {
  id: string; date: string; account: string; type: 'expense' | 'income' | 'transfer'; amount: number; currency: string;
  merchant: string; category: string; source: string; needsReview: boolean; note?: string; applePay?: boolean;
  counterparty?: string; direction?: 'in' | 'out'; oneOff?: boolean; smsId?: string;
  raw?: string; baseName?: string; baseCategory?: string; group?: string; groupName?: string;
}
/** Transactions grouped for one reason; always kept out of the month's spending. */
export interface EntryGroup { id: string; name: string; spending: boolean; category?: string; entries: { date: string; time?: string; amount: number }[] }
export interface MonthGroup { id: string; name: string; amount: number; count: number; spending: boolean }
export interface PlaceRule { label: string; match: string[]; category?: string; patterns?: string[]; exact?: boolean; amount?: number }
export interface Place { name: string; category: string; count: number; spent: number; last: string; names: string[]; raw: string[]; rule: PlaceRule | null }
/** Places that may be one place: Millim asks. */
export interface SamePlace { key: string; label: string; places: string[]; pattern: string }
export interface PlaceList { places: Place[]; same: SamePlace[] }
export interface Category { name: string; amount: number; usual: number; budget: number | null }
export interface Summary {
  updatedAt: string; month: string; monthName: string; day: number; daysInMonth: number;
  spent: number; groups?: MonthGroup[]; typical: number; average: number; target: number; targetKind: 'budget' | 'usual'; pace: number; daily: number[];
  finding: { category: string; amount: number; usual: number } | null;
  missing?: { from: string; to: string };   // days this month that nothing covers until their statement is added
  categories: Category[]; income: Record<'work' | 'family' | 'interest' | 'other', number>;
  accounts: {
    current: { balance: number; at?: string; fromStatement?: boolean };
    credit: { owed: number; available: number; installmentsLeft: number; currentCycle: number; at?: string; fromStatement?: boolean;
      statement?: { month: string; amount: number; minimumDue: number; due: string; at: string; paid: boolean; unpaid: number } };
  };
  household: { dueNow: number; later: number; open: { date: string; merchant: string; left: number }[]; cash?: { id: string; date: string; amount: number; note?: string; items?: { date: string; merchant: string }[]; deposit?: { date: string; time?: string; amount: number } }[]; who?: string; enabled?: boolean };
  widget?: { showOwed: boolean; incomeInRecent: boolean };
  investments: { value: number; cost: number; pl: number; positions: { symbol: string; shares: number; avgCost: number; price?: number; value?: number; pl?: number; plPct?: number }[] };
  netWorth: number; review: number;
  recent: Pick<Entry, 'date' | 'amount' | 'type' | 'merchant' | 'category' | 'needsReview'>[];
}
/** The Credit card screen. */
export type CardPlan = Plan;
export interface CardPurchase { id: string; date: string; amount: number; merchant: string; category: string; group?: string }
export interface CardData {
  owed: number; available: number; limit: number; at?: string; fromStatement?: boolean; installmentsLeft: number; currentCycle: number; latest: string;
  statement?: NonNullable<Summary['accounts']['credit']['statement']>; plans: CardPlan[]; check?: { month: string; difference: number }; next: NextBill;
}
export interface MonthRow { incomplete?: boolean; month: string; spent: number; oneOff: number; grouped?: number; household: number; income: Record<string, number>; categories: Record<string, number> }
export interface History { updatedAt: string; typical: number; average: number; usual: Record<string, number>; months: MonthRow[] }
export interface NameStats { name: string; in: number; inCount: number; out: number; outCount: number; last: string }
export type Relation = 'friend' | 'family' | 'wallet' | 'other';
export interface Person extends NameStats { label: string; as: Relation; match: string[]; tags: string[]; category?: string; names: NameStats[] }
export interface People { people: Person[]; unknown: NameStats[] }
