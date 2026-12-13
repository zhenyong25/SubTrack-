import React from 'react';
import type { Bar } from '../services/candlestickPatterns';

// Candles drawn to fill the width. Candles outside `focus` are faded; `bands` shade pattern spans.
const CandleChart: React.FC<{ bars: Bar[]; focus?: Set<number>; bands?: Array<[number, number]>; height: number; label: string }> = ({ bars, focus, bands = [], height, label }) => {
  const high = Math.max(...bars.map(bar => bar.high));
  const low = Math.min(...bars.map(bar => bar.low));
  const pad = (high - low) * 0.08 || 1;
  const y = (price: number) => ((high + pad - price) / (high - low + pad * 2)) * 100;
  const step = 10;
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${bars.length * step} 100`} preserveAspectRatio="none" className="block w-full" style={{ height }}>
      {bands.map(([start, end], n) => <rect key={n} x={start * step} width={(end - start + 1) * step} y={0} height={100} fill="var(--color-primary)" fillOpacity={0.14} />)}
      {bars.map((bar, index) => {
        const up = bar.close > bar.open;
        const flat = Math.abs(bar.close - bar.open) <= Math.max((bar.high - bar.low) * 0.1, (high - low) * 0.004);
        const colour = flat ? 'var(--color-text-main, #94a3b8)' : up ? '#10b981' : '#ef4444';
        const top = y(Math.max(bar.open, bar.close));
        const x = index * step + step / 2;
        return (
          <g key={index} opacity={focus && !focus.has(index) ? 0.3 : 1}>
            <line x1={x} x2={x} y1={y(bar.high)} y2={y(bar.low)} stroke={colour} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
            <rect x={index * step + step * 0.2} width={step * 0.6} y={top} height={Math.max(y(Math.min(bar.open, bar.close)) - top, 0.8)} fill={colour} />
          </g>
        );
      })}
    </svg>
  );
};

export default CandleChart;
