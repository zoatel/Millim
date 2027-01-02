// API client. The token is pasted once and kept in this browser only (localStorage).
import type { NextBill, Plan } from '../../src/ledger/installments.ts';
import type { PaidWith, Position } from '../../src/assets/holdings.ts';
import type { Ahead, Item, MonthEnd, Pay } from '../../src/ledger/coming.ts';
import { cairoToday } from './format.ts';
const KEY = 'millim.token', OWN = 'millim.own';   // own: the token is this device's alone
export const getToken = () => localStorage.getItem(KEY);
export const setToken = (t: string) => { localStorage.setItem(KEY, t.replace(/^Bearer\s+/i, '').trim()); localStorage.removeItem(OWN); };
/** Nothing about your money stays on this device. */
export const clearToken = () => { for (const k of [KEY, OWN, LAST, 'millim.config', 'millim.setup', 'millim.setup.files']) localStorage.removeItem(k); };

/** The message is a sentence that can be shown as it is. `status`: 0 when no answer came. `late`: nobody knows whether it was saved. */
export class ApiError extends Error {
  status: number; late: boolean;
  constructor(status: number, message: string, late = false) { super(message); this.status = status; this.late = late; }
}

// ---------- what was loaded before ----------
// A screen shows what it had last time at once, and the fresh numbers replace it when they arrive.
// The Overview is also kept on this device between launches (and removed when you sign out).
const LAST = 'millim.last', SHAPE = 3; // raise SHAPE when Summary changes shape, so an old copy is never drawn by new code
const seen = new Map<string, { data: unknown; at?: number }>();   // at: after which change it was asked for
const coming = new Map<string, Promise<unknown>>();
const listeners = new Set<(path: string) => void>();
let changes = 0; // an answer that was asked for before the latest change is old, and isn't used
/** The last Overview, if it's still about this month (called once the setup, and with it the time zone, is known). */
export function openLast() {
  try {
    const l = JSON.parse(localStorage.getItem(LAST) ?? 'null');
    if (l?.shape === SHAPE && l.month === cairoToday().slice(0, 7)) seen.set('summary', { data: l.data });
  } catch { /* nothing kept */ }
}
/** Forget what was loaded, in case it's what a screen can't draw. */
export const forget = () => { seen.clear(); localStorage.removeItem(LAST); };

// a refresh asks again, also when an earlier request is stuck (an iPhone waking the app up leaves some hanging)
const outdated = () => { changes++; coming.clear(); };
addEventListener('millim:refresh', outdated);

export const loaded = <T>(path: string) => seen.get(path)?.data as T | undefined;
export const onLoaded = (f: (path: string) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** Once everything being loaded now has arrived (or failed). */
export const allLoaded = () => Promise.allSettled([...coming.values()]);

export function api<T>(path: string, init: { method?: string; body?: unknown; asks?: boolean } = {}): Promise<T> {   // asks: a question with a body, that changes nothing
  if (init.asks) return request<T>(path, init);
  if (init.body || (init.method && init.method !== 'GET')) return request<T>(path, init).then(d => { outdated(); return d; }, e => {
    // something else was saved first, or nobody knows whether this was: what's on the screen is old either way
    if (e.status === 409 || e.late) dispatchEvent(new Event('millim:refresh'));
    throw e;
  });
  const same = coming.get(path);
  if (same) return same as Promise<T>;
  const asked = changes;
  // asked for before a change, answered (or not) after it: whoever waits for it gets the new answer instead
  const newer = () => { const s = seen.get(path); return s?.at === changes ? s.data as T : api<T>(path); };
  const p: Promise<T> = request<T>(path).then(d => {
    if (asked !== changes) return newer();
    seen.set(path, { data: d, at: asked });
    if (path === 'summary') try { localStorage.setItem(LAST, JSON.stringify({ shape: SHAPE, month: (d as unknown as Summary).month, data: d })); } catch { /* storage full: only slower next time */ }
    listeners.forEach(f => f(path));
    return d;
  }, e => { if (asked !== changes && getToken()) return newer(); throw e; }).finally(() => { if (coming.get(path) === p) coming.delete(path); });
  coming.set(path, p);
  return p;
}

const READ = 25_000, WRITE = 45_000, UPLOAD = 300_000;   // how long to wait for an answer: a closed month or a restored copy is big
async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = getToken(), body = init.body ? JSON.stringify(init.body) : undefined, write = !!(body || init.method);
  const signal = AbortSignal.timeout(!write ? READ : (body?.length ?? 0) > 100_000 ? UPLOAD : WRITE);
  const lost = (): never => { throw !signal.aborted ? new ApiError(0, 'No connection')
    : new ApiError(0, write ? "Your Millim didn't answer. Check whether this was saved before you try again." : "Your Millim didn't answer. Try again.", write); };
  const res = await fetch(`/api/${path}`, {
    method: init.method ?? (body ? 'POST' : 'GET'), body, signal,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
  }).catch(lost);
  // null: it isn't an answer of Millim's, or only a part of one arrived (a connection that broke, a Wi-Fi sign-in page)
  const data = await res.json().catch(e => (signal.aborted ? lost() : (console.warn(path, e), null))) as (T & { error?: string }) | null;
  if (res.status === 401 && getToken() === token) { clearToken(); sessionStorage.setItem('millim.out', '1'); location.hash = '#/'; location.reload(); }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? "Your Millim isn't working right now. Try again in a minute.");
  if (data === null) throw new ApiError(0, "The answer didn't arrive completely. Try again.");
  return data;
}

/**
 * A token of this device's own. An install set up by hand gives every device the same one, and then none of them could be signed
 * out alone. Asked for once; if it can't be had now, the next start asks again. `fresh`: a new one in any case.
 */
export async function ownToken(fresh = false) {
  const done = () => !fresh && !!localStorage.getItem(OWN);
  const get = async () => {
    const old = getToken(); if (!old || done()) return;
    const { token } = await request<{ token?: string }>('devices/own', { body: { fresh } });
    if (getToken() !== old) return;   // signed out, or in again, meanwhile
    if (token) setToken(token);
    localStorage.setItem(OWN, '1');
  };
  if (!done()) await (navigator.locks?.request(OWN, get) ?? get());   // two windows opened together ask once
}
/** The server forgets this device too. Without a connection it's only signed out here, and another device can do the rest. */
export async function signOut() {
  await Promise.race([request('devices?id=me', { method: 'DELETE' }).catch(() => {}), new Promise(r => setTimeout(r, 4000))]);
  clearToken(); location.reload();
}

/** Ask the server whether a token works (used by the sign-in screen). Throws when nobody can say. */
export async function checkToken(t: string): Promise<boolean> {
  const res = await fetch('/api/summary', { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(READ) });
  if (!res.ok && res.status !== 401) throw new ApiError(res.status, "Your Millim isn't working right now. Try again in a minute.");
  return res.ok;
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
/** What may have bought something you hold. `group`: what it's part of already; `holding`: the id of what it bought. */
export interface Payment extends PaidWith { merchant: string; category: string; group?: string; holding?: string }
export interface MonthGroup { id: string; name: string; amount: number; count: number; spending: boolean }
export interface PlaceRule { label: string; match: string[]; category?: string; patterns?: string[]; exact?: boolean; amount?: number; by?: 'ai'; maybe?: string[]; named?: number; was?: string }
export interface Place { name: string; category: string; count: number; spent: number; last: string; names: string[]; raw: string[]; rule: PlaceRule | null; own?: boolean }
/** Places that may be one place: Millim asks. */
export interface SamePlace { key: string; label: string; places: string[]; pattern: string }
export interface PlaceList { places: Place[]; same: SamePlace[]; apart?: string[] }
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
  investments: { value: number; cost: number; pl: number; positions: Position[] };
  netWorth: number; review: number;
  recent: (Pick<Entry, 'date' | 'amount' | 'type' | 'merchant' | 'category' | 'needsReview'> & { currency?: string })[]; // currency: only when it isn't yours
}
/** The Credit card screen. */
export type CardPlan = Plan;
export interface CardPurchase { id: string; date: string; amount: number; merchant: string; category: string; group?: string }
export interface CardData {
  owed: number; available: number; limit: number; at?: string; fromStatement?: boolean; installmentsLeft: number; currentCycle: number; latest: string;
  statement?: NonNullable<Summary['accounts']['credit']['statement']>; plans: CardPlan[]; check?: { month: string; difference: number }; next: NextBill;
}
export type ComingItem = Item;
/** What's due, what's free until the salary, and what the month will come to (src/ledger/coming.ts). */
export interface ComingData extends Ahead { owed: number; came: Pay[]; /** nothing newer than this statement is known */ balanceFrom?: string; month: (MonthEnd & { name: string; usual: number }) | null }
export interface MonthRow { incomplete?: boolean; month: string; spent: number; oneOff: number; grouped?: number; household: number; income: Record<string, number>; categories: Record<string, number> }
export interface History { updatedAt: string; typical: number; average: number; usual: Record<string, number>; /** the months it's worked out from */ usualFrom?: string; usualTo?: string; months: MonthRow[] }
export interface NameStats { name: string; in: number; inCount: number; out: number; outCount: number; last: string }
export type Relation = 'friend' | 'family' | 'wallet' | 'own' | 'other';
export interface Person extends NameStats { label: string; as: Relation; match: string[]; tags: string[]; category?: string; names: NameStats[] }
/** `me`: your own name, as the bank writes it. `skipped`: names you didn't want to be asked about. */
export interface People { people: Person[]; unknown: NameStats[]; me?: string; skipped?: string[] }
