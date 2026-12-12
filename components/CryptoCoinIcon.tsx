import React, { useMemo, useState } from 'react';
import { Banknote, Coins } from 'lucide-react';

// Bundled PNGs from https://github.com/spothq/cryptocurrency-icons (CC0).
const BUNDLED = new Set(['btc', 'eth', 'usdt', 'ada', 'sol', 'matic', 'bnb', 'doge', 'usdc', 'xrp', 'trx']);
const CASH = new Set(['USD', 'SGD', 'MYR', 'EUR', 'GBP', 'AUD', 'CAD', 'JPY', 'BRL', 'TRY']);
const NONE = new Map<string, string>();

// Logos of the coins held, from the wallet scans (symbol upper-cased -> image URL).
export const CoinLogos = React.createContext<Map<string, string>>(NONE);

// Coin logo: a bundled icon, else the logo the scans found, else two public icon sets, else a
// letter badge. Fiat gets a banknote. Futures contract names like 1000PEPE use the coin's logo.
const CryptoCoinIcon: React.FC<{ asset: string; size?: number }> = ({ asset, size = 16 }) => {
  const logos = React.useContext(CoinLogos);
  const symbol = asset.toLowerCase().replace(/\.e$/, '').replace(/^1000+(?=[a-z])/, '');
  const icon = symbol === 'pol' ? 'matic' : symbol;
  const candidates = useMemo(() => {
    const scanned = logos.get(asset.toUpperCase()) || logos.get(icon.toUpperCase());
    if (BUNDLED.has(icon)) return [`/crypto-icons/${icon}.png`];
    if (!/^[a-z0-9]+$/.test(icon)) return [scanned].filter(Boolean) as string[];
    return [scanned, `https://assets.coincap.io/assets/icons/${icon}@2x.png`, `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/32/color/${icon}.png`].filter(Boolean) as string[];
  }, [icon, asset, logos]);
  const [failed, setFailed] = useState(0);
  const box = { width: size, height: size };
  if (CASH.has(asset.toUpperCase())) return <Banknote size={size - 1} aria-hidden="true" className="shrink-0 opacity-70" />;
  if (failed >= candidates.length) {
    return <span aria-hidden="true" style={{ ...box, fontSize: Math.max(7, Math.round(size * 0.42)) }} className="grid shrink-0 place-items-center rounded-full bg-primary/10 font-extrabold leading-none text-primary">{asset.slice(0, 2).toUpperCase() || <Coins size={size - 4} />}</span>;
  }
  return <img key={candidates[failed]} src={candidates[failed]} alt="" width={size} height={size} style={box} loading="lazy" onError={() => setFailed(n => n + 1)} className="shrink-0 rounded-full object-contain" />;
};

export default CryptoCoinIcon;
