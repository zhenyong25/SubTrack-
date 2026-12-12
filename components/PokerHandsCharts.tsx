import React, { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowDown, ArrowUp, ArrowUpDown, Grid3x3, LineChart as LineChartIcon, PieChart } from 'lucide-react';
import { RANKS } from '../services/pokerHandEval';
import { POSITION_ORDER, type HandAnalysis, type HandFacts, type SplitRow } from '../services/pokerHandAnalysis';

// Charts and tables for Poker > Hands: the starting-hand grid, where chips are won and lost,
// the stack across one tournament, sortable splits and the habit range bar.

export const BOX = 'min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm';
const tone = (value: number) => (value > 0 ? 'text-emerald-500' : value < 0 ? 'text-red-500' : 'text-textMain');
const pct = (value?: number) => (value === undefined ? '-' : `${Math.round(value * 100)}%`);
const bbText = (value: number, signed = false) => {
  const text = Math.abs(value) >= 100 ? Math.round(value).toLocaleString() : value.toFixed(1).replace(/\.0$/, '');
  return `${signed && value > 0 ? '+' : ''}${text} bb`;
};

export const CardTitle: React.FC<{ Icon: React.ElementType; title: string; note?: string; children?: React.ReactNode }> = ({ Icon, title, note, children }) => (
  <div className="flex flex-wrap items-start justify-between gap-2">
    <div className="min-w-0">
      <h4 className="flex items-center gap-1.5 text-sm font-bold text-textMain"><Icon size={15} className="shrink-0 text-primary" aria-hidden />{title}</h4>
      {note && <p className="mt-0.5 text-xs text-secondary">{note}</p>}
    </div>
    {children}
  </div>
);

// Your value against the typical range: a shaded band and a marker.
export const RangeBar: React.FC<{ value?: number; low: number; high: number; ok: boolean }> = ({ value, low, high, ok }) => {
  if (value === undefined) return null;
  const max = Math.min(1, Math.max(high < 1 ? high * 1.6 : 1, value * 1.15, 0.1));
  const at = (v: number) => `${Math.min(100, (Math.min(v, max) / max) * 100)}%`;
  return (
    <div className="relative mt-1.5 h-1.5 w-full max-w-[12rem] rounded-full bg-background" aria-hidden>
      <div className="absolute inset-y-0 rounded-full bg-emerald-500/25" style={{ left: at(low), width: `calc(${at(Math.min(high, max))} - ${at(low)})` }} />
      <div className={`absolute top-1/2 h-3 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ left: at(value) }} />
    </div>
  );
};

// ------------------------------------------------------------------------------- sortable splits

type SplitKey = 'hands' | 'vpip' | 'pfr' | 'threeBet' | 'bbPer100';
const SPLIT_COLUMNS: { key: SplitKey; label: string }[] = [
  { key: 'hands', label: 'Hands' }, { key: 'vpip', label: 'VPIP' }, { key: 'pfr', label: 'PFR' }, { key: 'threeBet', label: '3-bet' }, { key: 'bbPer100', label: 'bb/100' },
];

export const SplitCard: React.FC<{ Icon: React.ElementType; title: string; note: string; rows: SplitRow[] }> = ({ Icon, title, note, rows }) => {
  const [sort, setSort] = useState<{ key: SplitKey; desc: boolean } | null>(null);
  const sorted = sort ? [...rows].sort((a, b) => { const x = a[sort.key] ?? -Infinity, y = b[sort.key] ?? -Infinity; return sort.desc ? y - x : x - y; }) : rows;
  const toggle = (key: SplitKey) => setSort(current => (current?.key === key ? (current.desc ? { key, desc: false } : null) : { key, desc: true }));
  return (
    <div className={BOX}>
      <CardTitle Icon={Icon} title={title} note={note} />
      <table className="mt-2 w-full table-fixed text-left text-xs">
        <colgroup><col /><col className="w-12 sm:w-14" /><col className="w-10 sm:w-12" /><col className="w-10 sm:w-12" /><col className="w-11 sm:w-12" /><col className="w-14 sm:w-16" /></colgroup>
        <thead className="text-[10px] uppercase tracking-wide text-secondary">
          <tr>
            <th className="py-1.5 pr-2 font-bold" />
            {SPLIT_COLUMNS.map(column => {
              const active = sort?.key === column.key;
              const SortIcon = active ? (sort!.desc ? ArrowDown : ArrowUp) : ArrowUpDown;
              return (
                <th key={column.key} className="py-1.5 pr-1 text-right font-bold last:pr-0" aria-sort={active ? (sort!.desc ? 'descending' : 'ascending') : 'none'}>
                  <button type="button" onClick={() => toggle(column.key)} className={`inline-flex items-center gap-0.5 uppercase hover:text-textMain ${active ? 'text-primary' : ''}`} title={`Sort by ${column.label}`}>
                    {column.label}<SortIcon size={9} aria-hidden className={active ? '' : 'hidden opacity-40 sm:inline'} />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {sorted.map(row => (
            <tr key={row.key} className="text-textMain">
              <td className="truncate py-2 pr-2 font-semibold" title={row.label}>{row.label}</td>
              <td className="py-2 pr-1 text-right tabular-nums text-secondary">{row.hands}</td>
              <td className="py-2 pr-1 text-right tabular-nums">{pct(row.vpip)}</td>
              <td className="py-2 pr-1 text-right tabular-nums">{pct(row.pfr)}</td>
              <td className="py-2 pr-1 text-right tabular-nums">{pct(row.threeBet)}</td>
              <td className={`py-2 text-right font-bold tabular-nums ${tone(row.bbPer100 || 0)}`}>{row.bbPer100 === undefined ? '-' : `${row.bbPer100 > 0 ? '+' : ''}${Math.round(row.bbPer100)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

// ------------------------------------------------------------------------------- where chips go

export const WhereChipsCard: React.FC<{ rows: HandAnalysis['whereChips'] }> = ({ rows }) => {
  const max = Math.max(1, ...rows.map(r => Math.abs(r.netBb)));
  return (
    <div className={BOX}>
      <CardTitle Icon={PieChart} title="Where your chips go" note="Chips won and lost, by how each hand finished for you." />
      <ul className="mt-3 space-y-3">
        {rows.map(row => (
          <li key={row.key}>
            <div className="flex items-baseline justify-between gap-2">
              <p className="min-w-0 text-sm font-semibold text-textMain">{row.label} <span className="text-[11px] font-normal text-secondary">· {row.hands.toLocaleString()} hands</span></p>
              <p className={`shrink-0 text-sm font-bold tabular-nums ${tone(row.netBb)}`}>{bbText(row.netBb, true)}</p>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <div className="relative h-2 flex-1 rounded-full bg-background" aria-hidden>
                <div className="absolute inset-y-0 left-1/2 w-px bg-border" />
                <div className={`absolute inset-y-0 rounded-full ${row.netBb >= 0 ? 'bg-emerald-500' : 'bg-red-500'}`} style={row.netBb >= 0 ? { left: '50%', width: `${(row.netBb / max) * 50}%` } : { right: '50%', width: `${(-row.netBb / max) * 50}%` }} />
              </div>
              <span className="w-20 shrink-0 text-right text-[11px] tabular-nums text-secondary">{row.hands ? `${(row.netBb / row.hands).toFixed(2)} bb/hand` : '-'}</span>
            </div>
            <p className="mt-0.5 text-[11px] text-secondary">{row.help}</p>
          </li>
        ))}
      </ul>
    </div>
  );
};

// ------------------------------------------------------------------------------- starting hands

type GridMetric = 'result' | 'played';
// Diverging blue (won) / red (lost) with a gray midpoint; one-hue blue ramp for frequency.
const WON = ['#bfdbfe', '#60a5fa', '#1d4ed8'];
const LOST = ['#fecaca', '#f87171', '#b91c1c'];
const OFTEN = ['#dbeafe', '#93c5fd', '#60a5fa', '#2563eb', '#1e3a8a'];
const DARK_TEXT = new Set([WON[0], LOST[0], OFTEN[0], OFTEN[1], WON[1], LOST[1], OFTEN[2]]);
const ORDER = [...RANKS].reverse(); // A K Q ... 2

const cellHand = (row: number, col: number) => (row === col ? ORDER[row] + ORDER[col] : row < col ? `${ORDER[row]}${ORDER[col]}s` : `${ORDER[col]}${ORDER[row]}o`);

export const HandGrid: React.FC<{ facts: HandFacts[]; dark: boolean; onOpen: (hands: HandFacts[], label: string) => void }> = ({ facts, dark, onOpen }) => {
  const [metric, setMetric] = useState<GridMetric>('result');
  const [position, setPosition] = useState('all');
  const positions = useMemo(() => POSITION_ORDER.filter(p => facts.some(f => f.position === p)), [facts]);
  const scoped = useMemo(() => (position === 'all' ? facts : facts.filter(f => f.position === position)), [facts, position]);
  const cells = useMemo(() => {
    const map = new Map<string, { dealt: number; played: number; net: number; hands: HandFacts[] }>();
    for (const f of scoped) {
      const cell = map.get(f.cls) || { dealt: 0, played: 0, net: 0, hands: [] };
      cell.dealt++; if (f.vpip) cell.played++; cell.net += f.netBb; cell.hands.push(f);
      map.set(f.cls, cell);
    }
    return map;
  }, [scoped]);
  const maxAbs = Math.max(1, ...[...cells.values()].map(c => Math.abs(c.net)));
  const neutral = dark ? '#383838' : '#efefef';
  const colour = (hand: string) => {
    const cell = cells.get(hand);
    if (!cell) return undefined;
    if (metric === 'played') return OFTEN[Math.min(4, Math.floor((cell.played / cell.dealt) * 5))];
    if (Math.abs(cell.net) < 0.5) return neutral;
    const step = Math.min(2, Math.floor((Math.abs(cell.net) / maxAbs) * 3));
    return cell.net > 0 ? WON[step] : LOST[step];
  };
  const best = [...cells.entries()].sort((a, b) => b[1].net - a[1].net);
  return (
    <div className={BOX}>
      <CardTitle Icon={Grid3x3} title="Starting hands" note={metric === 'result' ? 'Chips won or lost with each hand. Suited above the diagonal, offsuit below. Tap a hand to replay it.' : 'How often you played each hand when dealt it (called or raised).'}>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Position" value={position} onChange={event => setPosition(event.target.value)} className="rounded-lg border border-border bg-background px-2 py-1.5 text-xs text-textMain">
            <option value="all">All positions</option>
            {positions.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <div role="group" aria-label="Grid shows" className="flex gap-1 rounded-lg bg-background p-0.5">
            {([['result', 'Result'], ['played', 'Played']] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={metric === id} onClick={() => setMetric(id)} className={`rounded-md px-2 py-1 text-xs font-bold ${metric === id ? 'bg-primary text-white' : 'text-secondary hover:text-textMain'}`}>{label}</button>
            ))}
          </div>
        </div>
      </CardTitle>
      <div className="mx-auto mt-3 grid max-w-md gap-px" style={{ gridTemplateColumns: 'repeat(13, minmax(0, 1fr))' }}>
        {ORDER.map((_, row) => ORDER.map((__, col) => {
          const hand = cellHand(row, col);
          const cell = cells.get(hand);
          const fill = colour(hand);
          const label = cell ? `${hand}: dealt ${cell.dealt}, played ${cell.played}, ${bbText(cell.net, true)}` : `${hand}: not dealt`;
          return (
            <button
              key={hand}
              type="button"
              disabled={!cell}
              onClick={() => cell && onOpen([...cell.hands].reverse(), hand)}
              title={label}
              aria-label={label}
              className={`flex aspect-square items-center justify-center rounded-[3px] text-[8px] font-bold leading-none sm:text-[10px] ${cell ? 'hover:ring-2 hover:ring-primary' : 'border border-border/60 text-secondary/50'}`}
              style={fill ? { background: fill, color: DARK_TEXT.has(fill) || fill === neutral ? (fill === neutral && dark ? '#e2e8f0' : '#0f172a') : '#ffffff' } : undefined}
            >
              {hand}
            </button>
          );
        }))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[11px] text-secondary">
        {metric === 'result' ? (
          <>
            <span>Lost</span>
            {[...LOST].reverse().map(c => <span key={c} className="h-3 w-5 rounded-sm" style={{ background: c }} />)}
            <span className="h-3 w-5 rounded-sm border border-border" style={{ background: neutral }} />
            {WON.map(c => <span key={c} className="h-3 w-5 rounded-sm" style={{ background: c }} />)}
            <span>Won</span>
          </>
        ) : (
          <>
            <span>Rarely</span>
            {OFTEN.map(c => <span key={c} className="h-3 w-5 rounded-sm" style={{ background: c }} />)}
            <span>Always</span>
          </>
        )}
      </div>
      {metric === 'result' && best.length > 3 && (
        <p className="mt-2 text-center text-[11px] text-secondary">
          Best: {best.slice(0, 3).map(([hand, c]) => `${hand} ${bbText(c.net, true)}`).join(', ')} · Worst: {best.slice(-3).reverse().map(([hand, c]) => `${hand} ${bbText(c.net, true)}`).join(', ')}
        </p>
      )}
    </div>
  );
};

// ------------------------------------------------------------------------------- stack journey

const compact = (value: number) => (Math.abs(value) >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : Math.abs(value) >= 1000 ? `${Math.round(value / 1000)}k` : `${value}`);

const dollars = (cents: number, signed = false) => `${signed && cents > 0 ? '+' : cents < 0 ? '-' : ''}$${(Math.abs(cents) / 100).toFixed(2)}`;

export const StackJourney: React.FC<{ facts: HandFacts[]; dark: boolean; onOpen: (index: number) => void }> = ({ facts, dark, onOpen }) => {
  const cash = facts[0]?.hand.game === 'cash';
  let running = 0;
  const data = facts.map((f, i) => {
    running += f.net;
    return { i: i + 1, stack: cash ? running : f.endStack, bb: f.endStack / f.hand.bb, level: f.hand.level, cls: f.cls, net: f.netBb, netCents: f.net, busted: f.busted };
  });
  const axis = dark ? '#94a3b8' : '#64748b';
  const busts = data.filter(d => d.busted);
  const lost = cash ? 'a lost stack' : 'a bust';
  const yFormat = (value: number) => (cash ? dollars(value) : compact(value));
  return (
    <div className={BOX}>
      <CardTitle Icon={LineChartIcon} title={cash ? 'Your result through the session' : 'Your stack through the tournament'} note={`${cash ? 'Running profit in dollars' : 'Chips'} after each of ${facts.length} hands${busts.length ? `; red marks ${lost} (${busts.length})` : ''}. Tap the line to replay that hand.`} />
      <div className="mt-3 h-56 min-w-0" role="img" aria-label={cash ? `Running result over ${facts.length} hands, ending at ${dollars(running, true)}` : `Stack over ${facts.length} hands, from ${compact(facts[0]?.hand.seats.find(s => s.hero)?.stack || 0)} to ${compact(data.at(-1)?.stack || 0)} chips`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }} onClick={state => { const index = Number(state?.activeTooltipIndex); if (Number.isInteger(index) && index >= 0) onOpen(index); }} style={{ cursor: 'pointer' }}>
            <CartesianGrid stroke={dark ? '#334155' : '#e2e8f0'} vertical={false} />
            <XAxis dataKey="i" tick={{ fontSize: 11, fill: axis }} tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis tickFormatter={yFormat} tick={{ fontSize: 11, fill: axis }} tickLine={false} axisLine={false} width={cash ? 52 : 44} />
            <Tooltip
              contentStyle={{ background: 'var(--color-surface, #1e293b)', borderRadius: 12, border: '1px solid #64748b', color: axis, fontSize: 12 }}
              labelFormatter={value => `Hand ${value}`}
              formatter={(value: number, _name, item) => {
                const p = item.payload as (typeof data)[number];
                return cash
                  ? [`${dollars(value, true)} · ${p.cls} ${dollars(p.netCents, true)} (${bbText(p.net, true)})`, 'Result']
                  : [`${value.toLocaleString()} chips (${bbText(p.bb)}) · ${p.cls} ${bbText(p.net, true)} · level ${p.level}`, 'Stack'];
              }}
            />
            <Line type="monotone" dataKey="stack" stroke={dark ? '#a78bfa' : '#8b5cf6'} strokeWidth={2} dot={false} activeDot={{ r: 5 }} isAnimationActive={false} />
            {busts.map(d => <ReferenceDot key={d.i} x={d.i} y={cash ? d.stack : 0} r={5} fill="#ef4444" stroke={dark ? '#0f172a' : '#ffffff'} strokeWidth={2} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only"><caption>{cash ? 'Running result after each hand' : 'Stack after each hand'}</caption><tbody>{data.map(d => <tr key={d.i}><th>Hand {d.i}</th><td>{cash ? dollars(d.stack, true) : `${d.stack} chips`}</td><td>{d.cls}</td></tr>)}</tbody></table>
    </div>
  );
};
