/** Investments: what you hold, what it cost, what it's worth now. */
export interface Holding { symbol: string; market: string; shares: number; avgCost: number; since?: string; broker?: string }
export interface Price { price: number; at: string }
export interface Position extends Holding { cost: number; price?: number; priceAt?: string; value?: number; pl?: number; plPct?: number }

const r2 = (n: number) => Math.round(n * 100) / 100;

export function valuePositions(holdings: Holding[], prices: Record<string, Price>) {
  const positions: Position[] = holdings.map(h => {
    const cost = r2(h.shares * h.avgCost);
    const p = prices[h.symbol];
    if (!p || !(p.price > 0)) return { ...h, cost };            // no price yet: counted at what it cost
    const value = r2(h.shares * p.price);
    return { ...h, cost, price: p.price, priceAt: p.at, value, pl: r2(value - cost), ...(cost > 0 ? { plPct: r2(((value - cost) / cost) * 100) } : {}) };
  });
  const cost = r2(positions.reduce((t, p) => t + p.cost, 0));
  const value = r2(positions.reduce((t, p) => t + (p.value ?? p.cost), 0));
  return { positions, cost, value, pl: r2(value - cost) };
}
