// Option chains for Investments > Stocks > Research, from Yahoo Finance's unofficial v7 options
// endpoint, fetched server-side (no CORS headers). It needs the same cookie + crumb session as
// quoteSummary, so that's shared with stockInsights.ts. Prices are delayed ~15 minutes.

import { UA, yahooSession } from './stockInsights';

const SYMBOL_PATTERN = /^[A-Z0-9.\-^=]{1,20}$/;

export interface ChainContract {
  strike: number;
  bid: number | null;
  ask: number | null;
  last: number | null;
  iv: number | null;
  volume: number | null;
  openInterest: number | null;
}

export interface StockOptionChain {
  symbol: string;
  currency: string | null;
  spot: number | null;
  dividendYield: number | null;
  expirations: number[]; // unix seconds
  expiration: number | null; // the one returned
  calls: ChainContract[];
  puts: ChainContract[];
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export const toContracts = (list: unknown): ChainContract[] =>
  (Array.isArray(list) ? list : [])
    .map((raw: Record<string, unknown>) => ({
      strike: num(raw?.strike) ?? NaN,
      bid: num(raw?.bid),
      ask: num(raw?.ask),
      last: num(raw?.lastPrice),
      iv: num(raw?.impliedVolatility),
      volume: num(raw?.volume),
      openInterest: num(raw?.openInterest),
    }))
    .filter(contract => contract.strike > 0)
    .sort((a, b) => a.strike - b.strike);

export const handleStockOptions = async (request: Request): Promise<Response> => {
  if (request.method !== 'GET') return Response.json({ error: { message: 'Use GET.' } }, { status: 405 });
  const params = new URL(request.url).searchParams;
  const symbol = (params.get('symbol') || '').trim().toUpperCase();
  if (!SYMBOL_PATTERN.test(symbol)) return Response.json({ error: { message: 'Invalid or missing symbol.' } }, { status: 400 });
  const date = params.get('date');
  if (date !== null && !/^\d{9,11}$/.test(date)) return Response.json({ error: { message: 'Invalid expiration date.' } }, { status: 400 });

  try {
    for (const refresh of [false, true]) {
      const { cookie, crumb } = await yahooSession(refresh);
      const response = await fetch(
        `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}?crumb=${encodeURIComponent(crumb)}${date ? `&date=${date}` : ''}`,
        { headers: { 'User-Agent': UA, Cookie: cookie }, signal: AbortSignal.timeout(15000) },
      );
      if (response.status === 401 || response.status === 403) continue; // stale crumb - refresh once
      if (!response.ok) return Response.json({ error: { message: `Option chain lookup failed (${response.status}).` } }, { status: 502 });
      const data = await response.json() as { optionChain?: { result?: Array<Record<string, any>> } };
      const result = data?.optionChain?.result?.[0];
      const expirations = Array.isArray(result?.expirationDates) ? result!.expirationDates.filter((d: unknown) => typeof d === 'number') : [];
      if (!result || expirations.length === 0) {
        return Response.json({ error: { message: `No listed options for ${symbol}. Options are mostly available on US-listed stocks and ETFs.` } }, { status: 404 });
      }
      const chain = result.options?.[0];
      const quote = result.quote || {};
      const body: StockOptionChain = {
        symbol,
        currency: typeof quote.currency === 'string' ? quote.currency : null,
        spot: num(quote.regularMarketPrice),
        dividendYield: num(quote.trailingAnnualDividendYield),
        expirations,
        expiration: num(chain?.expirationDate),
        calls: toContracts(chain?.calls),
        puts: toContracts(chain?.puts),
      };
      return Response.json(body, { headers: { 'Cache-Control': 'public, max-age=300' } });
    }
    return Response.json({ error: { message: 'Yahoo refused the session.' } }, { status: 502 });
  } catch (error) {
    return Response.json({ error: { message: `Option chain lookup failed (${error instanceof Error ? error.message : 'Yahoo unreachable'}).` } }, { status: 502 });
  }
};
