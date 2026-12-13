import React, { useEffect, useRef, useState } from 'react';
import type { Bar } from '../../services/paperTrading';
import { chartChrome, useDarkMode } from '../SeriesChart';

// A candlestick chart for replay: the visible window of real candles, optional overlay lines and
// band, a lower indicator pane, trade markers and stop / target levels. Hover shows the day.

export interface Overlay { key: string; label: string; color: string; values: Array<number | null>; dashed?: boolean }
export interface Marker { index: number; kind: 'buy' | 'sell'; label: string }
export interface Level { price: number; label: string; color: string }
export interface Pane { label: string; lines: Overlay[]; min?: number; max?: number; guides?: number[]; bars?: Array<number | null> }

const UP = '#10b981', DOWN = '#ef4444';
const fmt = (v: number) => (Math.abs(v) >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : v.toFixed(2));

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

const ReplayChart: React.FC<{ bars: Bar[]; labels: string[]; overlays: Overlay[]; band?: { upper: Array<number | null>; lower: Array<number | null>; color: string }; markers: Marker[]; levels: Level[]; pane?: Pane; height?: number }> = ({ bars, labels, overlays, band, markers, levels, pane, height = 280 }) => {
  const dark = useDarkMode();
  const chrome = chartChrome(dark);
  const { ref, width } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number>();
  const axisW = 52, plotW = width - axisW;
  const step = plotW / Math.max(1, bars.length);
  const values = [...bars.flatMap(b => [b.high, b.low]), ...overlays.flatMap(o => o.values), ...(band ? [...band.upper, ...band.lower] : []), ...levels.map(l => l.price)].filter((v): v is number => v !== null && Number.isFinite(v));
  const hi = Math.max(...values), lo = Math.min(...values);
  const pad = (hi - lo) * 0.06 || 1;
  const y = (p: number) => 8 + ((hi + pad - p) / (hi - lo + 2 * pad)) * (height - 16);
  const x = (i: number) => i * step + step / 2;
  const path = (vals: Array<number | null>, yy: (v: number) => number) => vals.map((v, i) => (v === null ? null : `${x(i)},${yy(v)}`)).reduce<string[]>((parts, point, i) => {
    if (point === null) return parts;
    parts.push(`${i === 0 || vals[i - 1] === null ? 'M' : 'L'}${point}`);
    return parts;
  }, []).join(' ');
  const ticks = Array.from({ length: 5 }, (_, i) => lo - pad + ((hi - lo + 2 * pad) * (i + 0.5)) / 5);
  const paneH = 90;
  const paneVals = pane ? [...pane.lines.flatMap(l => l.values), ...(pane.bars ?? [])].filter((v): v is number => v !== null) : [];
  const pMin = pane?.min ?? Math.min(0, ...paneVals), pMax = pane?.max ?? Math.max(0, ...paneVals);
  const py = (v: number) => 6 + ((pMax - v) / (pMax - pMin || 1)) * (paneH - 12);
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.floor((e.clientX - r.left) / step); setHover(i >= 0 && i < bars.length ? i : undefined); };
  const h = hover !== undefined ? bars[hover] : undefined;

  return (
    <div ref={ref} className="relative select-none" data-replay-chart>
      <svg width={width} height={height} role="img" aria-label="Price chart" onMouseMove={onMove} onMouseLeave={() => setHover(undefined)} className="block">
        {ticks.map(t => <g key={t}><line x1={0} x2={plotW} y1={y(t)} y2={y(t)} stroke={chrome.grid} strokeOpacity={0.5} /><text x={plotW + 4} y={y(t) + 3} fontSize={10} fill={chrome.axis}>{fmt(t)}</text></g>)}
        {band && <path d={`${path(band.upper, y)} ${band.lower.map((v, i) => ({ v, i })).reverse().filter(p => p.v !== null).map((p, k) => `${k === 0 ? 'L' : 'L'}${x(p.i)},${y(p.v!)}`).join(' ')} Z`} fill={band.color} fillOpacity={0.1} stroke="none" />}
        {bars.map((b, i) => {
          const up = b.close >= b.open, color = up ? UP : DOWN;
          const top = y(Math.max(b.open, b.close)), bottom = y(Math.min(b.open, b.close));
          return <g key={i}>
            <line x1={x(i)} x2={x(i)} y1={y(b.high)} y2={y(b.low)} stroke={color} strokeWidth={1} />
            <rect x={x(i) - Math.max(1, step * 0.32)} width={Math.max(2, step * 0.64)} y={top} height={Math.max(1, bottom - top)} fill={color} />
          </g>;
        })}
        {overlays.map(o => <path key={o.key} d={path(o.values, y)} fill="none" stroke={o.color} strokeWidth={1.5} strokeDasharray={o.dashed ? '4 3' : undefined} />)}
        {levels.map(l => <g key={l.label}><line x1={0} x2={plotW} y1={y(l.price)} y2={y(l.price)} stroke={l.color} strokeDasharray="5 4" strokeWidth={1.25} /><text x={4} y={y(l.price) - 3} fontSize={10} fontWeight={700} fill={l.color}>{l.label} {fmt(l.price)}</text></g>)}
        {markers.map(m => {
          const b = bars[m.index]; if (!b) return null;
          const buyMark = m.kind === 'buy';
          const yy = buyMark ? y(b.low) + 12 : y(b.high) - 12;
          return <g key={`${m.kind}${m.index}`}><path d={buyMark ? `M${x(m.index)},${yy - 8} l5,8 h-10 z` : `M${x(m.index)},${yy + 8} l5,-8 h-10 z`} fill={buyMark ? UP : DOWN} stroke={chrome.surface} strokeWidth={1.5} /><title>{m.label}</title></g>;
        })}
        {hover !== undefined && <line x1={x(hover)} x2={x(hover)} y1={0} y2={height} stroke={chrome.axis} strokeDasharray="3 3" />}
      </svg>
      {pane && <>
        <p className="mt-1 text-[11px] font-bold text-textMain">{pane.label}</p>
        <svg width={width} height={paneH} className="block" onMouseMove={onMove} onMouseLeave={() => setHover(undefined)} aria-hidden>
          {(pane.guides ?? []).map(g => <g key={g}><line x1={0} x2={plotW} y1={py(g)} y2={py(g)} stroke={chrome.axis} strokeDasharray="4 3" strokeOpacity={0.7} /><text x={plotW + 4} y={py(g) + 3} fontSize={10} fill={chrome.axis}>{g}</text></g>)}
          {pane.bars?.map((v, i) => v === null ? null : <rect key={i} x={x(i) - step * 0.3} width={Math.max(1, step * 0.6)} y={Math.min(py(v), py(0))} height={Math.abs(py(v) - py(0))} fill={v >= 0 ? UP : DOWN} fillOpacity={0.5} />)}
          {pane.lines.map(l => <path key={l.key} d={path(l.values, py)} fill="none" stroke={l.color} strokeWidth={1.5} />)}
          {hover !== undefined && <line x1={x(hover)} x2={x(hover)} y1={0} y2={paneH} stroke={chrome.axis} strokeDasharray="3 3" />}
        </svg>
      </>}
      {h && <div className="pointer-events-none absolute top-1 z-10 rounded-xl border border-border bg-surface px-3 py-2 text-xs shadow-lg" style={{ left: Math.min(Math.max(0, x(hover!) + 12), width - 170) }}>
        <p className="font-semibold text-secondary">{labels[hover!]}</p>
        {([['Open', h.open], ['High', h.high], ['Low', h.low], ['Close', h.close]] as const).map(([k, v]) => <p key={k} className="flex justify-between gap-4 text-textMain"><span>{k}</span><span className="tabular-nums">{fmt(v)}</span></p>)}
        {overlays.map(o => o.values[hover!] !== null && o.values[hover!] !== undefined ? <p key={o.key} className="flex justify-between gap-4 text-textMain"><span>{o.label}</span><span className="tabular-nums">{fmt(o.values[hover!]!)}</span></p> : null)}
        {pane?.lines.map(l => l.values[hover!] !== null && l.values[hover!] !== undefined ? <p key={l.key} className="flex justify-between gap-4 text-textMain"><span>{l.label}</span><span className="tabular-nums">{l.values[hover!]!.toFixed(2)}</span></p> : null)}
      </div>}
    </div>
  );
};

export default ReplayChart;
