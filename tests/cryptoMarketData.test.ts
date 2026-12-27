import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCategories, normalizeChains, normalizeDexPairs, normalizeDexVolumes, normalizeExchanges, normalizeFearGreed } from '../services/cryptoMarketData';

test('fear & greed: today, yesterday, a week and a month ago; bad values are dropped', () => {
  const data = Array.from({ length: 31 }, (_, i) => ({ value: String(20 + i), value_classification: 'Fear', timestamp: '1797033600' }));
  assert.deepEqual(normalizeFearGreed({ data }), { value: 20, label: 'Fear', yesterday: 21, lastWeek: 27, lastMonth: 50, updatedAt: 1797033600000 });
  assert.equal(normalizeFearGreed({ data: [{ value: '140', value_classification: 'Greed' }] }), undefined);
  assert.equal(normalizeFearGreed({}), undefined);
});

test('sectors: sorted by market cap, empty and duplicate sectors dropped, only https logos', () => {
  const rows = normalizeCategories([
    { id: 'meme-token', name: 'Meme', market_cap: 50e9, market_cap_change_24h: -2, volume_24h: 4e9, top_3_coins: ['https://coin-images.coingecko.com/a.png', 'javascript:alert(1)'] },
    { id: 'layer-1', name: 'Layer 1 (L1)', market_cap: 1.2e12 },
    { id: 'meme-token', name: 'Meme again', market_cap: 1 },
    { id: 'empty', name: 'Empty', market_cap: null },
    { id: 'bad id!', name: 'Bad', market_cap: 5 },
  ]);
  assert.deepEqual(rows.map(row => row.id), ['layer-1', 'meme-token']);
  assert.deepEqual(rows[1], { id: 'meme-token', name: 'Meme', cap: 50e9, change: -2, volume: 4e9, logos: ['https://coin-images.coingecko.com/a.png'] });
  assert.throws(() => normalizeCategories({ status: { error_code: 429 } }));
});

test('exchanges: trust, BTC volume and a safe link', () => {
  const [row, bad] = normalizeExchanges([
    { id: 'binance', name: 'Binance', image: 'https://coin-images.coingecko.com/b.png', trust_score: 10, trust_score_rank: 1, trade_volume_24h_btc: 120000.5, year_established: 2017, country: 'Cayman Islands', url: 'https://www.binance.com/' },
    { id: 'odd', name: 'Odd', url: 'javascript:alert(1)' },
  ]);
  assert.deepEqual(row, { id: 'binance', name: 'Binance', logo: 'https://coin-images.coingecko.com/b.png', trust: 10, trustRank: 1, volumeBtc: 120000.5, year: 2017, country: 'Cayman Islands', url: 'https://www.binance.com/' });
  assert.equal(bad.url, undefined);
});

test('DEX pairs: token, network and DEX names come from the included records', () => {
  const [pair] = normalizeDexPairs({
    data: [{
      id: 'solana_ABC', type: 'pool',
      attributes: {
        address: 'ABC', name: 'FINE / SOL', base_token_price_usd: '0.0109', pool_created_at: '2026-12-07T20:32:35Z', fdv_usd: '10807476.87', market_cap_usd: null,
        price_change_percentage: { m5: '-0.9', h1: '7.9', h6: '40.7', h24: '312.4' }, transactions: { h24: { buys: 3884, sells: 986 } },
        volume_usd: { h24: '3083907.76' }, reserve_in_usd: '250742.82',
      },
      relationships: { base_token: { data: { id: 'solana_tok', type: 'token' } }, dex: { data: { id: 'raydium', type: 'dex' } }, network: { data: { id: 'solana', type: 'network' } } },
    }, { id: 'broken', attributes: {} }],
    included: [
      { id: 'solana_tok', type: 'token', attributes: { symbol: 'FINE', name: 'This is Fine', image_url: 'https://assets.geckoterminal.com/x' } },
      { id: 'raydium', type: 'dex', attributes: { name: 'Raydium' } },
      { id: 'solana', type: 'network', attributes: { name: 'Solana' } },
    ],
  });
  assert.deepEqual(pair, {
    id: 'solana_ABC', name: 'FINE / SOL', symbol: 'FINE', tokenName: 'This is Fine', logo: 'https://assets.geckoterminal.com/x', network: 'solana', networkName: 'Solana', dex: 'Raydium',
    price: 0.0109, m5: -0.9, h1: 7.9, h6: 40.7, h24: 312.4, volume: 3083907.76, liquidity: 250742.82, fdv: 10807476.87, cap: undefined,
    buys: 3884, sells: 986, createdAt: Date.parse('2026-12-07T20:32:35Z'), url: 'https://www.geckoterminal.com/solana/pools/ABC',
  });
});

test('DEX volumes: spot DEXs only, top by 24h volume, totals summed from them', () => {
  const result = normalizeDexVolumes({ total24h: 6e9, change_1d: 0.5, total7d: 40e9, protocols: [
    { name: 'Small', category: 'Dexs', total24h: 100, total48hto24h: 50, total7d: 700, chains: ['Base'] }, { name: 'Dead', category: 'Dexs', total24h: 0 },
    { name: 'Kalshi', category: 'Prediction Market', total24h: 8e8 },
    { name: 'Tiny', category: 'Dexs', total24h: 1 },
    { name: 'uni', displayName: 'Uniswap V3', category: 'Dexs', slug: 'uniswap-v3', logo: 'https://icons.llamao.fi/icons/protocols/uniswap-v3', total24h: 900, total48hto24h: 950, change_1d: -3, total7d: 6000, total30d: 2e4, chains: ['Ethereum', 'Base'] },
  ] }, 2);
  assert.equal(result.total, 1001);
  assert.equal(result.total7d, 6700);
  assert.ok(Math.abs(result.change! - (1001 / 1000 - 1) * 100) < 1e-9);
  assert.deepEqual(result.dexes.map(dex => dex.name), ['Uniswap V3', 'Small']);
  assert.equal(result.dexes[0].url, 'https://defillama.com/protocol/uniswap-v3');
});

test('chains: ranked by value locked, share of the total, logo and link', () => {
  const result = normalizeChains([{ name: 'Solana', tvl: 10 }, { name: 'Ethereum', tvl: 30, tokenSymbol: 'ETH' }, { name: 'Hyperliquid L1', tvl: 0 }, { name: 'OP Mainnet', tvl: 5 }]);
  assert.equal(result.total, 45);
  assert.deepEqual(result.chains.map(chain => chain.name), ['Ethereum', 'Solana', 'OP Mainnet']);
  assert.equal(result.chains[2].logo, 'https://icons.llamao.fi/icons/chains/rsz_optimism.jpg');
  assert.equal(result.chains[0].url, 'https://defillama.com/chain/Ethereum');
});
