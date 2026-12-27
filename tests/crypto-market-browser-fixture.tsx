import React from 'react';
import { createRoot } from 'react-dom/client';
import InvestmentTab from '../components/InvestmentTab';

const asset = (id: string, name: string, symbol: string, rank: number, price: number, day: number) => ({
  id, name, symbol, market_cap_rank: rank, current_price: price, market_cap: 900_000_000 / rank,
  total_volume: 700_000 / rank, circulating_supply: 9_000_000, high_24h: price * 1.04,
  low_24h: price * 0.98, ath: price * 2, price_change_percentage_1h_in_currency: 0.2,
  price_change_percentage_24h_in_currency: day, price_change_percentage_7d_in_currency: day * 2,
  sparkline_in_7d: { price: [price * 0.96, price * 1.02, price * 0.98, price] },
});
const btc = asset('bitcoin', 'Bitcoin', 'btc', 1, 83000, 4.12);
const eth = asset('ethereum', 'Ethereum', 'eth', 2, 3000, -3.25);
const doge = asset('dogecoin', 'Dogecoin', 'doge', 3, 0.25, 2);
const beyond = asset('outside-test', 'Outside Coin', 'OUT', 212, 2, 5);
const ranked = [btc, eth, doge, ...Array.from({ length: 22 }, (_, i) => asset(`demo-${i}`, `Demo ${i + 4}`, `d${i}`, i + 4, 1, 0))];
const calls: string[] = [];
let failRankings = false;
Object.assign(window, { marketCalls: calls, failRankings: () => { failRankings = true; } });
window.fetch = async input => {
  const url = new URL(String(input), location.origin);
  calls.push(url.toString());
  if (url.hostname === 'api.coingecko.com') {
    if (url.pathname.endsWith('/markets')) {
      if (url.searchParams.has('ids')) return Response.json([beyond]);
      if (url.searchParams.get('category') === 'real-world-assets-rwa') return Response.json([asset('ondo-finance', 'Ondo', 'ondo', 40, 0.9, 6.5), asset('mantra', 'Mantra', 'om', 70, 1.2, -2)]);
      if (url.searchParams.get('page') === '2') return Response.json(Array.from({ length: 100 }, (_, i) => asset(`page2-${i}`, `Page Two ${i}`, `p${i}`, 101 + i, 0.5, 1)));
      return failRankings ? Response.json({}, { status: 429 }) : Response.json(ranked);
    }
    if (url.pathname.endsWith('/global')) return Response.json({ data: { total_market_cap: { usd: 2.4e12 }, total_volume: { usd: 70e9 }, market_cap_percentage: { btc: 58.2 }, market_cap_change_percentage_24h_usd: 1.3 } });
    if (url.pathname.endsWith('/search/trending')) return Response.json({ coins: [{ item: doge }] });
    if (url.pathname.endsWith('/search')) return Response.json({ coins: [beyond] });
    if (url.pathname.endsWith('/coins/categories')) return Response.json([
      { id: 'decentralized-finance-defi', name: 'Decentralized Finance (DeFi)', market_cap: 92e9, market_cap_change_24h: -1.4, volume_24h: 6e9, top_3_coins: [] },
      { id: 'stablecoins', name: 'Stablecoins', market_cap: 281e9, market_cap_change_24h: 0.1, volume_24h: 60e9, top_3_coins: [] },
      { id: 'real-world-assets-rwa', name: 'Real World Assets (RWA)', market_cap: 31e9, market_cap_change_24h: 3.2, volume_24h: 2e9, top_3_coins: ['javascript:alert(1)'] },
      { id: 'pet-coins', name: 'Pet Coins', market_cap: 4e8, market_cap_change_24h: 12.5, volume_24h: 1e7, top_3_coins: [] },
    ]);
    if (url.pathname.endsWith('/exchanges')) return Response.json([
      { id: 'small', name: 'Small Exchange', trust_score: 6, trust_score_rank: 2, trade_volume_24h_btc: 100, year_established: 2019, country: 'Japan', url: 'https://small.example' },
      { id: 'big', name: 'Big Exchange', trust_score: 10, trust_score_rank: 1, trade_volume_24h_btc: 50, year_established: 2017, country: 'Cayman Islands', url: 'https://big.example' },
    ]);
  }
  if (url.hostname === 'api.alternative.me') return Response.json({ data: [{ value: '23', value_classification: 'Extreme Fear', timestamp: '1797033600' }, { value: '30', value_classification: 'Fear' }] });
  if (url.hostname === 'api.geckoterminal.com') {
    const fresh = url.pathname.includes('new_pools');
    return Response.json({
      data: [{ id: 'solana_Pool1', type: 'pool', attributes: { address: 'Pool1', name: fresh ? 'NEWT / SOL' : 'FINE / SOL', base_token_price_usd: '0.0109', pool_created_at: new Date(Date.now() - 3 * 3600_000).toISOString(), fdv_usd: '10800000', market_cap_usd: null, price_change_percentage: { h1: '7.9', h24: '312.4' }, transactions: { h24: { buys: 3884, sells: 986 } }, volume_usd: { h24: '3083907' }, reserve_in_usd: '250742' },
        relationships: { base_token: { data: { id: 'solana_tok', type: 'token' } }, dex: { data: { id: 'raydium', type: 'dex' } }, network: { data: { id: 'solana', type: 'network' } } } }],
      included: [{ id: 'solana_tok', type: 'token', attributes: { symbol: fresh ? 'NEWT' : 'FINE', name: 'This is Fine', image_url: 'missing' } }, { id: 'raydium', type: 'dex', attributes: { name: 'Raydium' } }, { id: 'solana', type: 'network', attributes: { name: 'Solana' } }],
    });
  }
  if (url.hostname === 'api.llama.fi' && url.pathname === '/overview/dexs') return Response.json({ total24h: 6.2e9, change_1d: 4.5, total7d: 40e9, protocols: [
    { name: 'Uniswap V3', displayName: 'Uniswap V3', slug: 'uniswap-v3', total24h: 1.5e9, change_1d: -3, total7d: 9e9, total30d: 40e9, chains: ['Ethereum', 'Base', 'Arbitrum', 'Polygon'] },
    { name: 'PancakeSwap AMM', slug: 'pancakeswap-amm', total24h: 2.1e9, change_1d: 8, total7d: 12e9, chains: ['BSC'] },
  ] });
  if (url.hostname === 'api.llama.fi' && url.pathname === '/v2/chains') return Response.json([{ name: 'Solana', tvl: 9e9, tokenSymbol: 'SOL' }, { name: 'Ethereum', tvl: 60e9, tokenSymbol: 'ETH' }, { name: 'Dead', tvl: 0 }]);
  if (url.hostname === 'coins.llama.fi') {
    const now = Math.floor(Date.now() / 1000);
    const value = url.pathname.includes('/chart/') ? { prices: [{ timestamp: now - 7200, price: 80000 }, { timestamp: now - 3600, price: 82000 }] }
      : url.pathname.includes('/percentage/') ? 2.5 : { price: 83000, timestamp: now - 60, confidence: 0.99 };
    return Response.json({ coins: { 'coingecko:bitcoin': value } });
  }
  return Response.json({}, { status: 404 });
};

const noop = () => {};
createRoot(document.getElementById('root')!).render(<InvestmentTab baseCurrency="USD" investments={[]} accounts={[]} valuations={[]} transactions={[]}
  onSaveAccount={noop} onDeleteAccount={noop} onAddTransaction={noop} onDeleteTransaction={async () => {}}
  onCreateHolding={noop} onUpdateHolding={noop} onDeleteHolding={noop} onSaveValuation={noop} onDeleteValuation={noop} onNotify={noop}
  poker={{ tournaments: [], sessions: [], bankroll: [], onSaveTournament: noop, onDeleteTournament: noop, onSaveSession: noop, onDeleteSession: noop, onSaveBankrollEvent: noop, onDeleteBankrollEvent: noop }}
  crypto={{ sources: [], onSaveSource: noop, onDeleteSource: noop }} />);
