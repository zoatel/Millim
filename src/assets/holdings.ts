/**
 * Investments: what you hold, what it cost, and what it's worth now. Shares of any market, gold and silver by weight, cash in any
 * currency, coins, funds, certificates, and anything else with a value.
 *
 * A market price is kept as the market says it, under the market's name for it (`keysOf`): a share in its own currency, an ounce of
 * pure gold or a coin in US dollars, and one unit of a currency in yours ('FX:USD'). Grams, karats and currencies are worked out here.
 *
 * Shops pay something else for gold than the world price. That difference is kept as a ratio under `SHOPS` ('SHOP:XAU', 1.04 is 4% more), where
 * somebody publishes what shops pay (src/assets/quotes.ts). It follows the world price, so gold keeps its price when that source is away.
 */
import { config, cur } from '../config.ts';

export const KINDS = ['share', 'gold', 'silver', 'cash', 'crypto', 'fund', 'certificate', 'other'] as const;
export type Kind = typeof KINDS[number];
export interface Holding {
  /** Shares added before version 8 have neither: their symbol stands for the id. */
  id?: string; kind?: Kind;
  /** A share (COMI), a coin (BTC) or a currency (USD). Empty for the rest. */
  symbol: string; market?: string;
  /** How many: shares, grams, dollars, coins or units. 1 for a thing. */
  shares: number;
  /** What each share cost, in the share's currency. 0 for everything else, which has `paid`. */
  avgCost: number;
  /** What it cost in all, in your currency. Not said (a gift): worth is counted, and no profit or loss is shown. */
  paid?: number;
  name?: string; currency?: string;
  /** Gold in karats (24, 22, 21, 18), silver in thousandths (999, 925, 900, 800). */
  purity?: number;
  /** A certificate's interest (% a year), and the day it ends. */
  rate?: number; until?: string;
  since?: string; broker?: string;
}
export interface Price { price: number; at: string; currency?: string }
export type Prices = Record<string, Price>;
/** What a shop pays for a gram, against the world price: typed by you on a day, instead of `SHOPS`, and kept as the world price moves. */
export type Gaps = { [K in 'gold' | 'silver']?: { ratio: number; at: string } };
/** `price` is for one (a share, a gram, a unit), in `currency`, or in yours when it doesn't say. The rest is in your currency. */
export interface Position extends Holding { id: string; kind: Kind; cost?: number; price?: number; priceAt?: string; value?: number; pl?: number; plPct?: number; /** Priced by what shops pay: say where that's from. */ shops?: boolean; /** The payments that bought it, when you said which. */ payments?: PaidWith[] }

export const PURITIES: Record<'gold' | 'silver', number[]> = { gold: [24, 22, 21, 18], silver: [999, 925, 900, 800] };
/** Grams in the ounce that gold and silver are priced by. */
export const OUNCE = 31.1034768;
export const CURRENCIES: Record<string, string> = {
  USD: 'US dollar', EUR: 'Euro', GBP: 'British pound', SAR: 'Saudi riyal', AED: 'UAE dirham', KWD: 'Kuwaiti dinar', QAR: 'Qatari riyal', BHD: 'Bahraini dinar',
  OMR: 'Omani rial', JOD: 'Jordanian dinar', LYD: 'Libyan dinar', CHF: 'Swiss franc', CAD: 'Canadian dollar', AUD: 'Australian dollar', JPY: 'Japanese yen', CNY: 'Chinese yuan', TRY: 'Turkish lira', EGP: 'Egyptian pound',
};
export const COINS: Record<string, string> = {
  BTC: 'Bitcoin', ETH: 'Ethereum', USDT: 'Tether', USDC: 'USD Coin', BNB: 'BNB', SOL: 'Solana', XRP: 'XRP', DOGE: 'Dogecoin', ADA: 'Cardano', TRX: 'TRON', LTC: 'Litecoin', LINK: 'Chainlink', AVAX: 'Avalanche', DOT: 'Polkadot', SHIB: 'Shiba Inu', PAXG: 'PAX Gold',
};

const r2 = (n: number) => Math.round(n * 100) / 100;
export const holdingId = (h: Holding) => h.id ?? h.symbol;
export const kindOf = (h: Holding): Kind => h.kind ?? 'share';
/** What it's called in a list: "Gold 21K", "US dollar", a share's symbol, or the name you gave it. */
export function holdingName(h: Holding, home = cur()): string {
  switch (kindOf(h)) {
    case 'gold': return `Gold ${h.purity}K`;
    case 'silver': return `Silver ${h.purity}`;
    case 'cash': return h.symbol === home ? 'Cash' : CURRENCIES[h.symbol] ?? h.symbol;
    case 'crypto': return COINS[h.symbol] ?? h.symbol;
    case 'share': return h.symbol;
    default: return h.name ?? '';
  }
}
/**
 * The payments that bought something are a group of its own (`EntryGroup`), whose id says what it is: so they aren't spending, in closed
 * months too, and letting go of one puts it back. Linking is a choice: nothing needs it.
 */
const BOUGHT = 'bought:';
export const boughtGroup = (holding: string) => `${BOUGHT}${holding}`;
/** The id of what a group's payments bought, or '' for a group you made yourself. */
export const boughtBy = (group?: string) => (group?.startsWith(BOUGHT) ? group.slice(BOUGHT.length) : '');
/** A payment: its day, and its minute when that's known ("2026-07-04T18:20"), and how much. */
export interface PaidWith { date: string; amount: number }

const shareKey = (h: Holding) => `${h.market || config().prices.market}:${h.symbol}`;
const fxKey = (currency: string | undefined, home: string) => (currency && currency !== home ? [`FX:${currency}`] : []);

/** What shops pay for gold against the world price, and the currencies it's published for. */
export const SHOPS = 'SHOP:XAU', SHOP_CURRENCIES = ['EGP'];

/** The market prices this one needs. Funds, and things with a price you typed, need none. */
export function keysOf(h: Holding, home = cur()): string[] {
  switch (kindOf(h)) {
    case 'share': return [shareKey(h), ...fxKey(h.currency, home)];
    case 'gold': return ['XAU', ...fxKey('USD', home), ...(SHOP_CURRENCIES.includes(home) ? [SHOPS] : [])];
    case 'silver': return ['XAG', ...fxKey('USD', home)];
    case 'cash': return fxKey(h.symbol, home);
    case 'crypto': return [`CRYPTO:${h.symbol}`, ...fxKey('USD', home)];
    default: return fxKey(h.currency, home);
  }
}
/** Where a price you type yourself is kept. */
export const typedKey = (h: Holding) => (kindOf(h) === 'share' ? shareKey(h) : holdingId(h));
/** The price of one, as the market or you said it. */
const priceOf = (h: Holding, prices: Prices): Price | undefined => {
  const p = kindOf(h) === 'share' ? prices[shareKey(h)] ?? prices[h.symbol] : kindOf(h) === 'crypto' ? prices[`CRYPTO:${h.symbol}`] : prices[holdingId(h)];
  return p && p.price > 0 ? p : undefined;
};
/** Only the prices that something you hold still needs. */
export function usedPrices(holdings: Holding[], prices: Prices, home = cur()): Prices {
  const used = new Set(holdings.flatMap(h => [...keysOf(h, home), typedKey(h), ...(kindOf(h) === 'share' && !prices[shareKey(h)] ? [h.symbol] : []), ...fxKey(priceOf(h, prices)?.currency, home)]));
  return Object.fromEntries(Object.entries(prices).filter(([k]) => used.has(k)));
}

const fx = (currency: string | undefined, prices: Prices, home: string) => (!currency || currency === home ? 1 : prices[`FX:${currency}`]?.price);
/** A gram of this gold or silver in your currency. */
function gram(kind: 'gold' | 'silver', purity: number, prices: Prices, gaps: Gaps, home: string): Price | undefined {
  const ounce = prices[kind === 'gold' ? 'XAU' : 'XAG'], rate = fx('USD', prices, home);
  if (!ounce || !(ounce.price > 0) || !rate) return undefined;
  return { price: (ounce.price / OUNCE) * (purity > 24 ? purity / 1000 : purity / 24) * rate * (gaps[kind]?.ratio ?? (kind === 'gold' ? prices[SHOPS]?.price : undefined) ?? 1), at: ounce.at };
}
/** ...at the world's price, or with a difference from it. */
export const gramPrice = (kind: 'gold' | 'silver', purity: number, prices: Prices, gaps: Gaps = {}, home = cur()) => gram(kind, purity, prices, { [kind]: { ratio: 1, at: '' }, ...gaps }, home)?.price;

/** What one is worth: a share or coin in its currency, a gram or a unit in yours. */
function each(h: Holding, prices: Prices, gaps: Gaps, home: string): (Omit<Price, 'at'> & { at?: string }) | undefined {
  const kind = kindOf(h);
  if (kind === 'gold' || kind === 'silver') return gram(kind, h.purity ?? PURITIES[kind][0], prices, gaps, home);
  if (kind === 'cash') return h.symbol === home ? { price: 1 } : prices[`FX:${h.symbol}`];
  if (kind === 'certificate') return { price: 1, currency: h.currency };
  const p = priceOf(h, prices);
  return p && { price: p.price, at: p.at, currency: p.currency ?? (kind === 'crypto' ? 'USD' : h.currency) };
}

export function valuePositions(holdings: Holding[], prices: Prices, gaps: Gaps = {}, home = cur()) {
  const positions = holdings.map((h): Position => {
    const kind = kindOf(h), one = each(h, prices, gaps, home), rate = fx(one?.currency ?? h.currency, prices, home);
    const value = one && rate ? r2(h.shares * one.price * rate) : undefined;
    // money that is only put away is worth what was put in
    const same = kind === 'certificate' || (kind === 'cash' && h.symbol === home);
    const cost = kind === 'share' ? (rate ? r2(h.shares * h.avgCost * rate) : undefined) : same ? value : h.paid;
    return {
      ...h, id: holdingId(h), kind, ...(cost !== undefined ? { cost } : {}),
      ...(one ? { price: kind === 'gold' || kind === 'silver' ? r2(one.price) : one.price, ...(one.at ? { priceAt: one.at } : {}), ...(one.currency && one.currency !== home ? { currency: one.currency } : {}) } : {}),
      ...(value !== undefined ? { value } : {}), ...(kind === 'gold' && value !== undefined && !gaps.gold && prices[SHOPS] ? { shops: true } : {}),
      ...(value !== undefined && cost !== undefined && !same ? { pl: r2(value - cost), ...(cost > 0 ? { plPct: r2(((value - cost) / cost) * 100) } : {}) } : {}),
    };
  });
  // no price yet: counted at what it cost
  const sum = (f: (p: Position) => number | undefined) => r2(positions.reduce((t, p) => t + (f(p) ?? 0), 0));
  return { positions, cost: sum(p => p.cost), value: sum(p => p.value ?? p.cost), pl: sum(p => p.pl) };
}
