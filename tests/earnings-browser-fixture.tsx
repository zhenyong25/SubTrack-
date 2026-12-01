import React from 'react';
import { createRoot } from 'react-dom/client';
import TradeEarningsPanel from '../components/TradeEarningsPanel';
import { DEFAULT_RULES } from '../services/tradingMath';
import { defaultWeekStart, weekDays } from '../services/earningsCalendarService';

const days = weekDays(defaultWeekStart(new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })));
const events = [
  { symbol: 'HD', name: 'Home Depot', exchange: 'NYSE', marketCap: 400e9 },
  { symbol: 'NVDA', name: 'Nvidia', exchange: 'Nasdaq', marketCap: 1e12 },
  { symbol: 'SMALL', name: 'Small company', exchange: 'NYSE American', marketCap: 1e8 },
  { symbol: 'UNKNOWN', name: 'Unmatched company', exchange: null, marketCap: null },
].map(event => ({ ...event, date: days[0], time: 'bmo', fiscalQuarter: null, epsEstimate: null, estimateCount: null, lastYearEps: null, lastYearDate: null, eps: null, surprisePct: null }));
let requests = 0;
window.fetch = async (input, options) => {
  const url = new URL(String(input), window.location.origin);
  if (url.searchParams.get('v') !== '2' || options?.cache !== 'no-cache') throw new Error('Calendar must revalidate exchange metadata');
  const requestedDays = weekDays(url.searchParams.get('week')!);
  const incomplete = ++requests === 1;
  (window as any).earningsRequests = requests;
  return Response.json({ weekStart: requestedDays[0], days: requestedDays, events: events.map(event => ({ ...event, date: requestedDays[0], exchange: incomplete ? null : event.exchange })), failedDays: [], exchangeLookupFailed: incomplete });
};
createRoot(document.getElementById('root')!).render(<TradeEarningsPanel rules={{ ...DEFAULT_RULES, watchlist: ['SMALL'] }} holdingSymbols={[]} onSaveRules={() => {}} onPlan={() => {}} />);
