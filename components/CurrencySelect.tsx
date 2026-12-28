import React from 'react';
import { ChevronDown, Globe2 } from 'lucide-react';
import { AE, AU, CA, CH, CN, EU, GB, HK, ID, IN, JP, KR, MY, NZ, PH, SG, TH, TW, US, VN } from 'country-flag-icons/string/3x2';
import { CURRENCIES } from '../types';

const flags: Record<string, string> = {
  USD: US, EUR: EU, GBP: GB, JPY: JP, CAD: CA, AUD: AU, INR: IN, CNY: CN, MYR: MY, SGD: SG,
  HKD: HK, THB: TH, IDR: ID, VND: VN, PHP: PH, KRW: KR, TWD: TW, AED: AE, CHF: CH, NZD: NZ,
};
const names = new Intl.DisplayNames('en', { type: 'currency', fallback: 'none' });
function currencyName(code: string) {
  return /^[A-Z]{3}$/.test(code) ? names.of(code) : undefined;
}

const flagStyles = new Map(Object.entries(flags).map(([code, flag]) => [
  code, { '--currency-flag': `url("data:image/svg+xml,${encodeURIComponent(flag)}")` } as React.CSSProperties,
]));

/** A currency's flag in a logo-sized tile; `fallback` shows for currencies without one. */
export function CurrencyFlagTile({ code, fallback }: { code: string; fallback: React.ReactNode }) {
  const style = flagStyles.get(code);
  if (!style) return <>{fallback}</>;
  return <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface">
    <span className="currency-flag" style={{ ...style, width: 30, height: 20 }} />
  </span>;
}

type CurrencyProps = Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'children'> & {
  value: string;
  codes?: string[];
  compact?: boolean;
  markets?: Record<string, { code: string; name: string }>;
};

export function CurrencySelect({ value, codes = CURRENCIES, compact, markets, className, ...props }: CurrencyProps) {
  const code = markets?.[value]?.code ?? value;
  const name = markets?.[value]?.name ?? currencyName(code);
  const style = flagStyles.get(code);
  return (
    <span className={`currency-control ${compact ? 'currency-compact' : className}`}>
      <span className="currency-display" aria-hidden="true">
        {style ? <span className="currency-flag" style={style} /> : <Globe2 size={17} />}
        <strong>{code || 'All currencies'}</strong>
        {name && !compact && <span className="currency-name">{name}</span>}
        <ChevronDown className="currency-arrow" size={16} />
      </span>
      <select {...props} value={value}>
        {(markets ? Object.keys(markets) : codes).map(key => {
          const unit = markets?.[key]?.code ?? key;
          const label = markets?.[key]?.name ?? currencyName(unit);
          return (
            <option key={key} value={key} style={flagStyles.get(unit)}>
              {label ? `${unit} · ${label}` : unit || 'All currencies'}
            </option>
          );
        })}
      </select>
    </span>
  );
}

// These editors also accept currencies outside the app's standard list.
export function CurrencyCodeInput({ value, className, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { value: string }) {
  const style = flagStyles.get(value);
  return (
    <span className={`currency-control currency-edit ${className}`}>
      {style ? <span className="currency-flag" style={style} /> : <Globe2 size={17} />}
      <input {...props} value={value} />
    </span>
  );
}

