/**
 * Market prices, from TradingView's public scanner (about 15 minutes late). One question answers for everything: shares, gold, silver, coins and
 * currencies. Only the names of what is asked about are sent, never how much of it there is.
 * Here: what to ask and how to read the answer. The Worker does the asking.
 */
import { CURRENCIES, gramPrice, SHOPS, type Price, type Prices } from './holdings.ts';

export const SCANNER = 'https://scanner.tradingview.com/global/scan';
/** The markets a share can be from: what people call them, and the currency when the source doesn't say. */
export const MARKETS: Record<string, [name: string, currency: string]> = {
  EGX: ['Egypt', 'EGP'], NASDAQ: ['US', 'USD'], NYSE: ['US', 'USD'], AMEX: ['US', 'USD'], TADAWUL: ['Saudi Arabia', 'SAR'], DFM: ['Dubai', 'AED'], ADX: ['Abu Dhabi', 'AED'], QSE: ['Qatar', 'QAR'], KSE: ['Kuwait', 'KWD'],
  BAHRAIN: ['Bahrain', 'BHD'], MSX: ['Oman', 'OMR'], LSE: ['London', 'GBP'], XETR: ['Germany', 'EUR'], EURONEXT: ['Europe', 'EUR'], MIL: ['Italy', 'EUR'], SIX: ['Switzerland', 'CHF'], BIST: ['Turkey', 'TRY'], TSX: ['Canada', 'CAD'],
};
/** Prices given in the small coin: pence in London, fils in Kuwait. */
const SMALL: Record<string, [string, number]> = { GBX: ['GBP', 100], KWF: ['KWD', 1000] };
const whole = (price: number, currency: string): [number, string] => { const s = SMALL[currency]; return s ? [price / s[1], s[0]] : [price, currency]; };

const TICKER: Record<string, string> = { XAU: 'TVC:GOLD', XAG: 'TVC:SILVER' };
const tickerOf = (key: string) => TICKER[key] ?? (key.startsWith('CRYPTO:') ? `${key}USD` : key);
/** A name that can be asked about: 'XAU', 'FX:USD', 'CRYPTO:BTC', 'EGX:COMI'. */
export const isKey = (key: string) => Object.hasOwn(TICKER, key) || (/^[A-Z]{2,10}:[A-Z0-9.&_-]{1,20}$/.test(key) && (!key.startsWith('FX:') || Object.hasOwn(CURRENCIES, key.slice(3))));

/** Currencies are always asked about too: a share may turn out to be priced in any of them. */
export const priceQuestion = (keys: string[], home: string) => ({
  symbols: { tickers: [...new Set([...keys.filter(k => !k.startsWith('FX:') && k !== SHOPS).map(tickerOf), ...[home, ...Object.keys(CURRENCIES)].filter(c => c !== 'USD').map(c => `FX_IDC:USD${c}`)])] },
  columns: ['close', 'currency'],
});

export type Row = { s: string; d: unknown[] };
export function readPrices(rows: Row[], keys: string[], home: string, at: string): Prices {
  const seen = new Map(rows.map(r => [String(r?.s), r?.d ?? []])), out: Prices = {};
  const number = (x: unknown) => (typeof x === 'number' && x > 0 && Number.isFinite(x) ? x : 0);
  const perDollar = (c: string) => (c === 'USD' ? 1 : number(seen.get(`FX_IDC:USD${c}`)?.[0]));
  const rate = (c: string) => { const a = perDollar(home), b = perDollar(c); if (c !== home && a && b) out[`FX:${c}`] = { price: Number((a / b).toPrecision(8)), at }; };
  for (const key of keys) {
    if (key.startsWith('FX:')) { rate(key.slice(3)); continue; }
    const [close, said] = seen.get(tickerOf(key)) ?? [];
    if (!number(close)) continue;
    const [price, currency] = whole(number(close), typeof said === 'string' && said ? said : MARKETS[key.split(':')[0]]?.[1] ?? 'USD');
    out[key] = { price: Number(price.toPrecision(10)), at, ...(currency !== home ? { currency } : {}) } satisfies Price;
    rate(currency);
  }
  return out;
}

// ---------- what shops in Egypt pay for gold ----------
/**
 * Gramaty (gramaty.app): what shops in Egypt ask and pay for gold, as free JSON with no key. Its prices are CC BY 4.0: wherever they're shown, it has to be
 * named with a link (SHOP_SOURCE). Checked on 2027-01-01 against two other records of December's days: 0.2% away on average, and never 1%.
 * "sell" is what the shop pays the customer: what your gold would bring, without what making it cost.
 */
export const SHOP_PRICES = 'https://api.gramaty.app/v1/latest.json';
export const SHOP_SOURCE = { name: 'Gramaty', link: 'https://gramaty.app/prices', where: 'Egypt' };
/** What shops pay against the world price, or nothing when the answer isn't what it should be: old, another currency, or far from the world's. */
export function shopRatio(answer: unknown, prices: Prices, home: string, now: Date): number | undefined {
  const a = answer as { currency?: unknown; unit?: unknown; checked_at?: unknown; prices?: Record<string, { buy?: unknown; sell?: unknown }> } | null, { buy, sell } = a?.prices?.['21'] ?? {};
  const world = gramPrice('gold', 21, prices, {}, home), age = now.getTime() - Date.parse(String(a?.checked_at));
  if (a?.currency !== home || a.unit !== 'gram' || typeof sell !== 'number' || typeof buy !== 'number' || !(sell > 0 && sell <= buy) || !world || !(age < 3 * 864e5)) return undefined;
  const ratio = sell / world;
  return ratio >= 0.7 && ratio <= 1.5 ? Number(ratio.toPrecision(9)) : undefined;
}

// ---------- finding a share by its name ----------
export interface Found { symbol: string; market: string; name: string; price?: number; currency: string }

/** Two questions: your own market, where a small company would be lost among the world's, and the others. */
export const findQuestions = (words: string, mine: string) => [[mine], Object.keys(MARKETS).filter(m => m !== mine)].map(markets => ({
  filter: [{ left: 'name,description', operation: 'match', right: words }, { left: 'exchange', operation: 'in_range', right: markets }, { left: 'type', operation: 'in_range', right: ['stock', 'fund', 'dr'] }],
  columns: ['name', 'description', 'close', 'currency', 'exchange', 'Value.Traded'], sort: { sortBy: 'Value.Traded', sortOrder: 'desc' }, range: [0, 60],
}));

/** The source looks for the words as they stand: "egypt kuwait" isn't in "Egyptian Kuwaiti Holding". Then the longest of them is asked about, and the rest is looked for here. */
export const longestWord = (words: string) => { const w = words.trim().split(/\s+/); return w.length > 1 ? w.sort((a, b) => b.length - a.length)[0] : ''; };

/** The symbol itself first, then names that start with the words, then names with them inside; your own market counts as two steps better. Then the US, and what is traded most. */
export function readFound(rows: Row[], words: string, mine: string, most = 8): Found[] {
  const q = words.trim().toLowerCase(), parts = q.split(/\s+/);
  const list = rows.flatMap(({ s, d }) => {
    const [market, symbol] = String(s).split(':'), name = String(d?.[1] ?? ''), at = name.toLowerCase().replace(/[^\p{L}\p{N}&.-]+/gu, ' ').trim(), code = (symbol ?? '').toLowerCase();
    if (!symbol || !name || !isKey(`${market}:${symbol}`) || !(market in MARKETS || market === mine) || (code !== q && !parts.every(w => at.includes(w) || code.includes(w)))) return [];
    const fit = code === q ? 0 : at.startsWith(q) || code.startsWith(q) ? 1 : ` ${at}`.includes(` ${q}`) ? 2 : 3;
    const [price, currency] = whole(Number(d[2]) || 0, String(d[3] || MARKETS[market]?.[1] || ''));
    return [{ found: { symbol, market, name, currency, ...(price > 0 ? { price } : {}) } satisfies Found, order: [fit - (market === mine ? 2 : 0), market === mine ? 0 : MARKETS[market]?.[1] === 'USD' ? 1 : 2, -(Number(d[5]) || 0)] }];
  });
  list.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.order[2] - b.order[2]);
  return list.slice(0, most).map(x => x.found);
}
