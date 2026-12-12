import type { RecordRow } from './mcpData';

export const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number(value.slice(0, 4)) >= 1900 && Number(value.slice(0, 4)) <= 2200
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

const dayMs = 86_400_000;
const stamp = (date: string) => Date.parse(`${date}T00:00:00Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);

// Calculate from the original anchor each time: Jan 31 -> Feb 28 -> Mar 31.
// All calculations use calendar dates in UTC, independent of the Worker/agent timezone.
export function occurrences(start: string, cycle: string, from: string, to: string, cancellation?: string | null): string[] {
  if (!validDate(start) || start > to || (cancellation && cancellation < from)) return [];
  const end = cancellation && cancellation < to ? cancellation : to;
  const dates: string[] = [];
  if (cycle === 'Daily' || cycle === 'Weekly') {
    const step = cycle === 'Daily' ? 1 : 7;
    const first = Math.max(0, Math.ceil((stamp(from) - stamp(start)) / (dayMs * step)));
    for (let time = stamp(start) + first * step * dayMs; time <= stamp(end); time += step * dayMs) dates.push(iso(new Date(time)));
  } else if (cycle === 'Monthly' || cycle === 'Yearly') {
    const anchor = new Date(`${start}T00:00:00Z`);
    const fromDate = new Date(`${from}T00:00:00Z`);
    const step = cycle === 'Monthly' ? 1 : 12;
    const distance = (fromDate.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + fromDate.getUTCMonth() - anchor.getUTCMonth();
    for (let index = Math.max(0, Math.floor(distance / step)); ; index++) {
      const next = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + index * step, 1));
      const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
      next.setUTCDate(Math.min(anchor.getUTCDate(), lastDay));
      const date = iso(next);
      if (date > end) break;
      if (date >= from) dates.push(date);
    }
  }
  return dates;
}

export function subscriptionBills(rows: RecordRow[], from: string, to: string) {
  const bills: { id: string; name: string; date: string; amount: number; currency: string; category: string; kind: string }[] = [];
  for (const row of rows.filter(row => row.status === 'Active')) {
    const trial = row.billing_cycle === 'Free Trial';
    const dates = trial
      ? [String(row.next_payment_date || row.first_payment_date).slice(0, 10)].filter(date => validDate(date) && date >= from && date <= to)
      : occurrences(String(row.first_payment_date).slice(0, 10), String(row.billing_cycle), from, to, row.cancellation_date as string | null);
    if (bills.length + dates.length > 20_000) throw new Error('Too many bill occurrences. Use a narrower date range.');
    bills.push(...dates.map(date => ({ id: row.id, name: row.name, date, amount: Number(row.price), currency: row.currency, category: row.category, kind: trial ? 'trial_end' : 'subscription_payment' })));
  }
  return bills.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export function financialSummary(expenses: RecordRow[], incomes: RecordRow[], subscriptions: RecordRow[], from: string, to: string) {
  const currencies: Record<string, { expenses: number; scheduled_income: number; scheduled_subscriptions: number; expense_categories: Record<string, number> }> = Object.create(null);
  const bucket = (currency: string) => currencies[currency] ??= { expenses: 0, scheduled_income: 0, scheduled_subscriptions: 0, expense_categories: Object.create(null) };
  for (const row of expenses) {
    const totals = bucket(row.currency);
    totals.expenses += Number(row.amount);
    totals.expense_categories[row.category] = (totals.expense_categories[row.category] ?? 0) + Number(row.amount);
  }
  for (const row of incomes) {
    const oneTime = row.income_mode === 'One-time';
    const date = String(row.income_date || row.first_income_date).slice(0, 10);
    const count = oneTime
      ? Number(date >= from && date <= to)
      : occurrences(String(row.first_income_date).slice(0, 10), String(row.income_cycle || 'Monthly'), from, to, row.cancellation_date as string | null).length;
    // Past schedules without a cancellation date cannot be reconstructed reliably.
    if (row.status !== 'Active' && !row.cancellation_date && !oneTime) continue;
    if (count) bucket(row.currency).scheduled_income += Number(row.amount) * count;
  }
  for (const bill of subscriptionBills(subscriptions, from, to)) {
    if (bill.kind !== 'trial_end') bucket(bill.currency).scheduled_subscriptions += bill.amount;
  }
  // Avoid floating point noise without assuming every currency has two decimal places.
  return JSON.parse(JSON.stringify({ from, to, currencies }, (_key, value) => typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : value));
}
