// Nasdaq Trader publishes both Nasdaq-listed and other US exchange-listed symbols.
// These are current listings; unmatched/delisted symbols remain unknown.
const DIRECTORY = 'https://www.nasdaqtrader.com/dynamic/SymDir/';
const EXCHANGES: Record<string, string> = { N: 'NYSE', A: 'NYSE American', P: 'NYSE Arca', Z: 'Cboe', V: 'IEX' };

export const parseExchangeDirectory = (text: string, nasdaq: boolean): Map<string, string> => {
  const [header, ...lines] = text.trim().split(/\r?\n/).map(line => line.split('|'));
  const symbolIndex = header.indexOf(nasdaq ? 'Symbol' : 'ACT Symbol');
  const testIndex = header.indexOf('Test Issue');
  const exchangeIndex = header.indexOf('Exchange');
  if (symbolIndex < 0 || testIndex < 0 || (!nasdaq && exchangeIndex < 0)) throw new Error('Invalid symbol directory');
  const result = new Map<string, string>();
  for (const fields of lines) {
    if (fields[testIndex] !== 'N') continue;
    const exchange = nasdaq ? 'Nasdaq' : EXCHANGES[fields[exchangeIndex]];
    if (!exchange) continue;
    // Retain each published spelling for class shares (e.g. MOG.A).
    for (const index of [symbolIndex, header.indexOf('CQS Symbol'), header.indexOf('NASDAQ Symbol')]) {
      const symbol = fields[index]?.trim().toUpperCase();
      if (symbol) result.set(symbol, exchange);
    }
  }
  if (!result.size) throw new Error('Empty symbol directory');
  return result;
};

let cached: { exchanges: Map<string, string>; expires: number } | null = null;

export const fetchUsStockExchanges = async () => {
  if (cached && cached.expires > Date.now()) return { exchanges: cached.exchanges, complete: true };
  const results = await Promise.allSettled([true, false].map(async nasdaq => {
    const response = await fetch(`${DIRECTORY}${nasdaq ? 'nasdaqlisted' : 'otherlisted'}.txt`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Symbol directory answered ${response.status}`);
    return parseExchangeDirectory(await response.text(), nasdaq);
  }));
  const exchanges = new Map<string, string>();
  for (const result of results) {
    if (result.status === 'fulfilled') result.value.forEach((exchange, symbol) => exchanges.set(symbol, exchange));
  }
  const complete = results.every(result => result.status === 'fulfilled');
  if (complete) cached = { exchanges, expires: Date.now() + 24 * 60 * 60 * 1000 };
  return { exchanges, complete };
};
