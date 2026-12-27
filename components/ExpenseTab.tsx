import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CurrencySelect } from './CurrencySelect';
import {
  BarChart3,
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleDollarSign,
  ListFilter,
  PieChart as PieChartIcon,
  Search,
  TrendingDown,
  Wallet,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { Cell, CartesianGrid, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Bar, BarChart } from 'recharts';
import { BudgetPlan, Expense, Loan, LoanPayment, Subscription } from '../types';
import { convertCurrency, getExpenseCalendarDays, getExpenseCategoryColor, chartCategoryColors, getMonthlyExpense, getYearlyExpenseData, getYearlyExpenseDataFromExpenses } from '../services/storageService';
import { LOAN_EXPENSE_CATEGORY, loanExpenses, possibleDuplicates } from '../services/loanExpenses';
import BudgetPanel from './BudgetPanel';
import { expenseMatchesSearch, splitSearchTerms } from '../services/expenseSearch';
import { useReducedMotion } from './useReducedMotion';
import { formatAmount } from '../services/formatting';

interface ExpenseTabProps {
  expenses: Expense[];
  subscriptions: Subscription[];
  loans?: Loan[];
  loanPayments?: LoanPayment[];
  onOpenLoans?: () => void;
  budgetPlans: BudgetPlan[];
  baseCurrency: string;
  onCurrencyChange: (currency: string) => void;
  onAddExpense: (expenseDate?: string) => void;
  onEditExpense: (expense: Expense) => void;
  onDeleteExpense: (id: string) => void;
  onSaveBudgetPlan: (plan: BudgetPlan) => void;
}

type ViewMode = 'Daily' | 'Monthly' | 'Yearly';

const MonthNavigator = ({ label, onPrevious, onNext }: {
  label: string;
  onPrevious: () => void;
  onNext: () => void;
}) => (
  <div role="group" aria-label="Month navigation" className="flex w-full items-center rounded-xl border border-border bg-background p-1 sm:w-auto">
    <button type="button" onClick={onPrevious} aria-label="Previous month" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <ChevronLeft size={16} />
    </button>
    <span aria-live="polite" className="flex min-w-[148px] flex-1 items-center justify-center gap-2 px-2 text-xs font-semibold text-textMain">
      <CalendarDays size={14} className="shrink-0 text-secondary" aria-hidden="true" />
      {label}
    </span>
    <button type="button" onClick={onNext} aria-label="Next month" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-surface hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <ChevronRight size={16} />
    </button>
  </div>
);

type LedgerEntryRow = {
  id: string;
  name: string;
  category: string;
  amount: number;
  source: 'Expense' | 'Subscription' | 'Loan';
  logged?: boolean; // loans: paid, rather than still expected
  nextDate: string;
  color: string;
  originalAmount: number;
  originalCurrency: string;
  linkedCardName?: string;
};

const SWIPE_REVEAL_WIDTH = 96;

const SEARCH_PAGE_SIZE = 100;

const formatResultDate = (isoDate: string) => {
  const date = new Date(`${isoDate.split('T')[0]}T00:00:00`);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

const ExpenseLedgerRow: React.FC<{
  entry: LedgerEntryRow;
  baseCurrency: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  showDate?: boolean;
}> = ({ entry, baseCurrency, isOpen, onOpenChange, onEdit, onDelete, showDate }) => {
  const canSwipe = entry.source === 'Expense';
  const [dragX, setDragX] = useState(0);
  const dragState = useRef({ dragging: false, startX: 0, startOpen: false });

  const translateX = dragState.current.dragging ? dragX : (isOpen ? -SWIPE_REVEAL_WIDTH : 0);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canSwipe) return;
    dragState.current = { dragging: true, startX: e.clientX, startOpen: isOpen };
    setDragX(isOpen ? -SWIPE_REVEAL_WIDTH : 0);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canSwipe || !dragState.current.dragging) return;
    const base = dragState.current.startOpen ? -SWIPE_REVEAL_WIDTH : 0;
    const delta = e.clientX - dragState.current.startX;
    setDragX(Math.min(0, Math.max(-SWIPE_REVEAL_WIDTH, base + delta)));
  };

  const endDrag = () => {
    if (!canSwipe || !dragState.current.dragging) return;
    dragState.current.dragging = false;
    onOpenChange(dragX <= -SWIPE_REVEAL_WIDTH / 2);
  };

  return (
    <div className="relative overflow-hidden bg-surface">
      {canSwipe && (
        <div className="absolute inset-y-0 right-0 flex sm:hidden" style={{ width: SWIPE_REVEAL_WIDTH }}>
          <button
            onClick={() => { onOpenChange(false); onEdit(); }}
            className="flex-1 flex items-center justify-center bg-primary text-white"
            aria-label={`Edit ${entry.name}`}
          >
            <Pencil size={16} />
          </button>
          <button
            onClick={() => { onOpenChange(false); onDelete(); }}
            className="flex-1 flex items-center justify-center bg-red-500 text-white"
            aria-label={`Delete ${entry.name}`}
          >
            <Trash2 size={16} />
          </button>
        </div>
      )}
      <div
        className="expense-ledger-swipe-surface relative bg-surface px-4 py-3 touch-pan-y select-none"
        style={{ transform: `translateX(${translateX}px)`, transition: dragState.current.dragging ? 'none' : 'transform 200ms ease' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={() => { if (isOpen) onOpenChange(false); }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1 flex items-start gap-2.5">
            <div className="w-2.5 h-2.5 rounded-full shrink-0 mt-1.5" style={{ backgroundColor: entry.color }} />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <p className="text-sm font-semibold text-textMain truncate">{entry.name}</p>
                {entry.source === 'Subscription' && (
                  <span className="shrink-0 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wide bg-orange-50 text-orange-600 border border-orange-100 dark:bg-orange-900/30 dark:text-orange-300 dark:border-orange-800/50">
                    Sub
                  </span>
                )}
                {entry.source === 'Loan' && (
                  <span className="shrink-0 rounded-full border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-primary">
                    Loan
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-[10px] text-secondary">
                {showDate ? `${formatResultDate(entry.nextDate)} · ` : ''}{entry.source === 'Loan' ? (entry.logged ? 'Payment logged' : 'Planned payment') : entry.category}
                {entry.originalCurrency !== baseCurrency ? ` · ${formatAmount(entry.originalAmount)} ${entry.originalCurrency}` : ''}
                {entry.linkedCardName ? ` · ${entry.linkedCardName}` : ''}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <div className="whitespace-nowrap text-sm font-bold text-textMain">{formatAmount(entry.amount)}</div>
            {canSwipe && (
              <div
                className="hidden items-center gap-1 sm:flex"
                onPointerDown={event => event.stopPropagation()}
                onClick={event => event.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={onEdit}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-border text-secondary transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  aria-label={`Edit ${entry.name}`}
                  title="Edit transaction"
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  onClick={onDelete}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-border text-secondary transition-colors hover:border-red-400/40 hover:bg-red-500/10 hover:text-red-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                  aria-label={`Delete ${entry.name}`}
                  title="Delete transaction"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

type YearlyExpensePoint = {
  name: string;
  total: number;
  entries: Array<{
    name: string;
    amount: number;
    category: string;
    source: 'Expense' | 'Subscription' | 'Loan';
  }>;
};

const ExpenseYearTooltip = ({ active, payload, label, baseCurrency }: {
  active?: boolean;
  payload?: Array<{ payload: YearlyExpensePoint }>;
  label?: string;
  baseCurrency: string;
}) => {
  if (!active || !payload?.length) return null;

  const point = payload[0]?.payload;
  if (!point) return null;

  const categoryTotals = point.entries.reduce((map, entry) => {
    map.set(entry.category, (map.get(entry.category) || 0) + entry.amount);
    return map;
  }, new Map<string, number>());

  const totalCategories = categoryTotals.size;
  const topCategories = Array.from(categoryTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

  return (
    <div className="rounded-xl border border-border bg-surface px-3 py-2 shadow-xl min-w-[220px]">
      <p className="text-xs font-bold text-textMain">{label}</p>
      <p className="mt-1 text-sm font-extrabold text-primary">
        {formatAmount(point.total)} {baseCurrency}
      </p>
      {topCategories.length > 0 && (
        <div className="mt-2 border-t border-border pt-2">
          <p className="text-[10px] font-bold uppercase tracking-wide text-secondary">Category breakdown</p>
          <div className="mt-1 space-y-1">
            {topCategories.map(([category, amount]) => (
              <div key={category} className="flex items-center justify-between gap-3 text-[11px]">
                <span className="truncate text-textMain">{category}</span>
                <span className="font-semibold text-secondary">{formatAmount(amount)} {baseCurrency}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {totalCategories > topCategories.length && (
        <p className="mt-2 text-[10px] text-secondary">
          +{Math.max(0, totalCategories - topCategories.length)} more categories
        </p>
      )}
    </div>
  );
};

const ExpenseTab: React.FC<ExpenseTabProps> = ({ expenses, subscriptions, loans = [], loanPayments = [], onOpenLoans, budgetPlans = [], baseCurrency, onCurrencyChange, onEditExpense, onDeleteExpense, onSaveBudgetPlan }) => {
  const reducedMotion = useReducedMotion();
  const [viewMode, setViewMode] = useState<ViewMode>('Monthly');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  // Category picked in the monthly split; its days are highlighted on the calendar.
  const [highlightCategory, setHighlightCategory] = useState<string | null>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const [openEntryId, setOpenEntryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchVisibleCount, setSearchVisibleCount] = useState(SEARCH_PAGE_SIZE);
  const today = new Date();

  useEffect(() => {
    setOpenEntryId(null);
  }, [selectedMonth, selectedYear, selectedDay]);

  useEffect(() => {
    setSelectedDay(null);
    setHighlightCategory(null);
  }, [selectedMonth, selectedYear]);

  const syncedSubscriptions = useMemo(
    () => subscriptions.filter(subscription => subscription.status === 'Active' && subscription.billingCycle !== 'Free Trial'),
    [subscriptions]
  );

  const monthExpenses = useMemo(
    () => expenses.filter(expense => {
      const date = new Date(expense.expenseDate);
      return !Number.isNaN(date.getTime()) && date.getFullYear() === selectedYear && date.getMonth() === selectedMonth;
    }),
    [expenses, selectedYear, selectedMonth]
  );

  const yearLoans = useMemo(
    () => loanExpenses(loans, loanPayments, `${selectedYear}-01-01`, `${selectedYear}-12-31`),
    [loans, loanPayments, selectedYear],
  );
  const calendarDays = useMemo(
    () => getExpenseCalendarDays(expenses, syncedSubscriptions, selectedYear, selectedMonth, baseCurrency, yearLoans),
    [expenses, syncedSubscriptions, selectedYear, selectedMonth, baseCurrency, yearLoans]
  );
  const monthLoans = useMemo(() => yearLoans.filter(entry => Number(entry.date.slice(5, 7)) === selectedMonth + 1), [yearLoans, selectedMonth]);
  const doubleCounted = useMemo(
    () => possibleDuplicates(monthLoans, calendarDays.flatMap(day => day.entries).filter(entry => entry.source !== 'Loan')),
    [monthLoans, calendarDays],
  );

  const scheduledSubscriptionEntries = useMemo(
    () => calendarDays.flatMap(day => day.entries).filter(entry => entry.source === 'Subscription'),
    [calendarDays],
  );

  const stats = useMemo(() => {
    const expenseMonthly = monthExpenses.reduce((sum, expense) => sum + getMonthlyExpense(expense, baseCurrency), 0);
    const subscriptionMonthly = scheduledSubscriptionEntries.reduce(
      (sum, entry) => sum + convertCurrency(entry.amount, entry.currency, baseCurrency),
      0,
    );
    const loanMonthly = monthLoans.reduce((sum, entry) => sum + convertCurrency(entry.amount, entry.currency, baseCurrency), 0);
    const monthlyTotal = expenseMonthly + subscriptionMonthly + loanMonthly;
    const yearlyTotal = monthlyTotal * 12;
    const monthDays = new Date(selectedYear, selectedMonth + 1, 0).getDate();
    const dailyAverage = monthlyTotal / monthDays;

    const topExpense = [
      ...monthExpenses.map(expense => ({
        id: expense.id,
        name: expense.name,
        value: getMonthlyExpense(expense, baseCurrency),
        source: 'Expense' as const,
      })),
      ...scheduledSubscriptionEntries.map(entry => ({
        id: entry.id,
        name: entry.name,
        value: convertCurrency(entry.amount, entry.currency, baseCurrency),
        source: 'Subscription' as const,
      })),
      ...monthLoans.map(entry => ({
        id: entry.id,
        name: entry.name,
        value: convertCurrency(entry.amount, entry.currency, baseCurrency),
        source: 'Loan' as const,
      })),
    ].sort((a, b) => b.value - a.value)[0];

    return {
      monthlyTotal,
      yearlyTotal,
      dailyAverage,
      topExpense,
      expenseCount: monthExpenses.length,
      subscriptionCount: scheduledSubscriptionEntries.length,
      recurringExpenseMonthly: expenseMonthly,
      subscriptionMonthly,
      loanMonthly,
      loanCount: monthLoans.length,
      expenseMonthly,
    };
  }, [monthExpenses, scheduledSubscriptionEntries, monthLoans, baseCurrency, selectedMonth, selectedYear]);

  const yearlyExpenseData = useMemo(() => {
    const expenseData = getYearlyExpenseDataFromExpenses(expenses, selectedYear, baseCurrency);
    const subscriptionData = getYearlyExpenseData(syncedSubscriptions, selectedYear, baseCurrency);
    return expenseData.map((item, index) => {
      const loanEntries = yearLoans.filter(entry => Number(entry.date.slice(5, 7)) === index + 1).map(entry => ({
        name: entry.name,
        amount: convertCurrency(entry.amount, entry.currency, baseCurrency),
        category: LOAN_EXPENSE_CATEGORY,
        source: 'Loan' as const,
      }));
      const combinedEntries = [
        ...item.entries,
        ...(subscriptionData[index]?.entries || []),
        ...loanEntries,
      ].sort((a, b) => b.amount - a.amount);

      return {
        ...item,
        total: parseFloat((item.total + (subscriptionData[index]?.total || 0) + loanEntries.reduce((sum, entry) => sum + entry.amount, 0)).toFixed(2)),
      entries: combinedEntries,
      };
    }) as YearlyExpensePoint[];
  }, [expenses, syncedSubscriptions, yearLoans, selectedYear, baseCurrency]);

  const yearlyLoggedTotal = useMemo(
    () => yearlyExpenseData.reduce((sum, item) => sum + item.total, 0),
    [yearlyExpenseData]
  );

  const categoryData = useMemo(() => {
    const map = new Map<string, number>();
    calendarDays.flatMap(day => day.entries).forEach(entry => {
      const value = convertCurrency(entry.amount, entry.currency, baseCurrency);
      map.set(entry.category, (map.get(entry.category) || 0) + value);
    });

    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }, [calendarDays, baseCurrency]);
  // One distinct color per category in the chart and its legend.
  const categoryColors = useMemo(() => chartCategoryColors(categoryData.map(entry => entry.name)), [categoryData]);
  const highlight = useMemo(() => {
    if (!highlightCategory) return null;
    const days = new Map<number, number>();
    calendarDays.forEach(day => {
      const amount = day.entries.filter(entry => entry.category === highlightCategory).reduce((sum, entry) => sum + convertCurrency(entry.amount, entry.currency, baseCurrency), 0);
      if (amount > 0 || day.entries.some(entry => entry.category === highlightCategory)) days.set(day.day, amount);
    });
    const total = [...days.values()].reduce((sum, amount) => sum + amount, 0);
    return { name: highlightCategory, color: categoryColors[highlightCategory] || 'var(--color-primary)', days, total };
  }, [highlightCategory, calendarDays, baseCurrency, categoryColors]);
  const toggleHighlight = (name: string) => {
    setHighlightCategory(current => current === name ? null : name);
    // On narrow screens the calendar sits above the split, out of view.
    const calendar = calendarRef.current;
    if (calendar && window.innerWidth < 1024 && calendar.getBoundingClientRect().top < 0) calendar.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const budgetMonthKey = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}`;
  const previousBudgetDate = new Date(selectedYear, selectedMonth - 1, 1);
  const previousBudgetMonthKey = `${previousBudgetDate.getFullYear()}-${String(previousBudgetDate.getMonth() + 1).padStart(2, '0')}`;
  const currentBudgetPlan = budgetPlans.find(plan => plan.month === budgetMonthKey);
  const previousBudgetPlan = budgetPlans.find(plan => plan.month === previousBudgetMonthKey);
  const spendingByCategory = useMemo(
    () => Object.fromEntries(categoryData.map(entry => [entry.name, entry.value])),
    [categoryData],
  );
  const availableBudgetCategories = useMemo(
    () => Array.from(new Set([
      ...expenses.map(expense => expense.category),
      ...subscriptions.map(subscription => subscription.category),
      ...(yearLoans.length ? [LOAN_EXPENSE_CATEGORY] : []),
      ...Object.keys(currentBudgetPlan?.categoryLimits || {}),
    ])).filter(Boolean).sort(),
    [expenses, subscriptions, yearLoans, currentBudgetPlan],
  );

  const selectedCalendarDayTotal = useMemo(() => {
    const currentDay = selectedYear === today.getFullYear() && selectedMonth === today.getMonth() ? today.getDate() : 1;
    return calendarDays.find(day => day.day === currentDay)?.total ?? 0;
  }, [calendarDays, selectedMonth, selectedYear, today]);

  const displayTotal = useMemo(() => {
    switch (viewMode) {
      case 'Daily':
        return selectedCalendarDayTotal;
      case 'Monthly':
        return stats.monthlyTotal;
      case 'Yearly':
        return yearlyLoggedTotal;
    }
  }, [selectedCalendarDayTotal, stats, viewMode, yearlyLoggedTotal]);

  const viewLabel = viewMode === 'Daily'
    ? (selectedYear === today.getFullYear() && selectedMonth === today.getMonth() ? 'Today' : 'Selected Day')
    : viewMode === 'Monthly'
      ? 'This Month'
      : 'This Year';
  const viewSpendLabel = viewMode === 'Daily' ? 'daily spend' : viewMode === 'Monthly' ? 'monthly spend' : 'yearly spend';
  const expenseBucketLabel = viewMode === 'Daily' ? 'Logged Today' : viewMode === 'Monthly' ? 'Logged This Month' : 'Logged This Year';
  const expenseBucketValue = viewMode === 'Daily'
    ? selectedCalendarDayTotal
    : viewMode === 'Monthly'
      ? stats.expenseMonthly
      : yearlyLoggedTotal;
  const expenseBucketSubtitle = viewMode === 'Daily'
    ? 'Total from the selected calendar day'
    : viewMode === 'Monthly'
      ? 'Total from your one-time expenses'
      : `Total from expenses and synced bills from Jan to Dec ${selectedYear}`;

  const expenseRows = useMemo(() => {
    return calendarDays.flatMap(day => day.entries.map(entry => {
      const expense = entry.source === 'Expense' ? expenses.find(item => item.id === entry.id) : undefined;
      const subscription = entry.source === 'Subscription' ? subscriptions.find(item => item.id === entry.id) : undefined;
      return {
        id: entry.id,
        name: entry.name,
        category: entry.category,
        amount: convertCurrency(entry.amount, entry.currency, baseCurrency),
        source: entry.source,
        logged: entry.logged,
        nextDate: entry.date,
        color: entry.color,
        originalAmount: entry.amount,
        originalCurrency: entry.currency,
        linkedCardName: expense?.linkedCardName || subscription?.cardName,
      };
    })).sort((a, b) => new Date(a.nextDate).getTime() - new Date(b.nextDate).getTime());
  }, [calendarDays, expenses, subscriptions, baseCurrency]);

  const groupedExpenseRows = useMemo(() => {
    const monthMap = new Map<string, {
      monthKey: string;
      monthLabel: string;
      days: Array<{
        dayKey: string;
        dayLabel: string;
        total: number;
        entries: typeof expenseRows;
      }>;
    }>();

    expenseRows.forEach(row => {
      const date = new Date(row.nextDate);
      if (Number.isNaN(date.getTime())) return;

      const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const dayKey = `${monthKey}-${String(date.getDate()).padStart(2, '0')}`;
      const monthLabel = date.toLocaleString('default', { month: 'long', year: 'numeric' });
      const dayLabel = date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

      if (!monthMap.has(monthKey)) {
        monthMap.set(monthKey, { monthKey, monthLabel, days: [] });
      }

      const monthGroup = monthMap.get(monthKey)!;
      let dayGroup = monthGroup.days.find(day => day.dayKey === dayKey);
      if (!dayGroup) {
        dayGroup = { dayKey, dayLabel, total: 0, entries: [] };
        monthGroup.days.push(dayGroup);
      }

      dayGroup.entries.push(row);
      dayGroup.total += row.amount;
    });

    return Array.from(monthMap.values())
      .sort((a, b) => b.monthKey.localeCompare(a.monthKey))
      .map(monthGroup => ({
        ...monthGroup,
        days: monthGroup.days
          .sort((a, b) => b.dayKey.localeCompare(a.dayKey))
          .map(day => ({
            ...day,
            entries: day.entries.sort((a, b) => new Date(a.nextDate).getTime() - new Date(b.nextDate).getTime()),
          })),
      }));
  }, [expenseRows]);

  const currentMonthLedger = useMemo(() => {
    const monthKey = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}`;
    return groupedExpenseRows.find(group => group.monthKey === monthKey) ?? null;
  }, [groupedExpenseRows, selectedYear, selectedMonth]);

  const visibleLedgerDays = useMemo(() => {
    if (!currentMonthLedger) return [];
    if (selectedDay == null) return currentMonthLedger.days;
    const selectedDayKey = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${String(selectedDay).padStart(2, '0')}`;
    return currentMonthLedger.days.filter(day => day.dayKey === selectedDayKey);
  }, [currentMonthLedger, selectedDay, selectedMonth, selectedYear]);

  const selectedDateLabel = selectedDay == null
    ? null
    : new Date(selectedYear, selectedMonth, selectedDay).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  const monthLabel = new Date(selectedYear, selectedMonth, 1).toLocaleString('default', { month: 'long', year: 'numeric' });
  const weekdayLabels = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const firstDay = new Date(selectedYear, selectedMonth, 1).getDay();
  const daysInMonth = calendarDays.length;
  const goToPreviousMonth = () => {
    if (selectedMonth === 0) {
      setSelectedMonth(11);
      setSelectedYear(year => year - 1);
      return;
    }
    setSelectedMonth(selectedMonth - 1);
  };
  const goToNextMonth = () => {
    if (selectedMonth === 11) {
      setSelectedMonth(0);
      setSelectedYear(year => year + 1);
      return;
    }
    setSelectedMonth(selectedMonth + 1);
  };
  const calendarCells = useMemo(() => {
    const cells: Array<{ day: number | null; total?: number; entries?: typeof calendarDays[number]['entries'] }> = [];
    for (let i = 0; i < firstDay; i++) cells.push({ day: null });
    calendarDays.forEach(day => cells.push({ day: day.day, total: day.total, entries: day.entries }));
    while (cells.length % 7 !== 0) cells.push({ day: null });
    return cells;
  }, [calendarDays, firstDay]);

  const searchTerms = useMemo(() => splitSearchTerms(searchQuery), [searchQuery]);
  const isSearching = searchTerms.length > 0;

  useEffect(() => {
    setSearchVisibleCount(SEARCH_PAGE_SIZE);
  }, [searchQuery]);

  // Searches every logged expense (not just the month on screen); see expenseMatchesSearch.
  const searchResults = useMemo<LedgerEntryRow[]>(() => {
    if (searchTerms.length === 0) return [];
    return expenses
      .filter(expense => expenseMatchesSearch(expense, searchTerms))
      .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate))
      .map((expense): LedgerEntryRow => ({
        id: expense.id,
        name: expense.name,
        category: expense.category,
        amount: convertCurrency(expense.amount, expense.currency, baseCurrency),
        source: 'Expense',
        nextDate: expense.expenseDate,
        color: expense.color,
        originalAmount: expense.amount,
        originalCurrency: expense.currency,
        linkedCardName: expense.linkedCardName,
      }));
  }, [expenses, searchTerms, baseCurrency]);

  const searchTotal = useMemo(() => searchResults.reduce((sum, entry) => sum + entry.amount, 0), [searchResults]);

  return (
    <div className="desktop-layout expense-layout flex flex-col gap-6 pb-24 animate-fade-in">
      <div className="expense-hero bg-gradient-to-r from-rose-500 to-orange-500 rounded-2xl p-5 text-white shadow-xl flex items-center justify-between relative overflow-hidden">
        <div className="relative z-10">
          <p className="text-xs font-medium opacity-80 uppercase tracking-wide mb-1 flex items-center">
            <TrendingDown size={12} className="mr-1" /> {viewLabel}
          </p>
          <h2 className="text-2xl font-bold">{formatAmount(displayTotal)} {baseCurrency}</h2>
          <p className="text-xs mt-2 opacity-80 font-medium">
            {viewLabel} {viewSpendLabel} from your logged expenses, subscriptions and loan payments
          </p>
        </div>
        <div className="relative z-10 bg-white/10 p-3 rounded-xl backdrop-blur-sm border border-white/10">
          <CircleDollarSign size={28} />
        </div>
        <div className="absolute -right-6 -bottom-10 w-32 h-32 bg-white/10 rounded-full blur-2xl" />
      </div>

      <p className="expense-note text-xs text-secondary -mt-2">
        Top spend: {stats.topExpense ? `${stats.topExpense.name} - ${formatAmount(stats.topExpense.value)} ${baseCurrency}/mo` : 'No expenses yet'}
      </p>

      <div className="expense-search relative">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-secondary" aria-hidden="true" />
        <input
          type="text"
          role="searchbox"
          aria-label="Search expenses"
          value={searchQuery}
          onChange={event => setSearchQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Escape') setSearchQuery(''); }}
          placeholder="Search expenses - name, category, notes, card, amount, date"
          className="w-full rounded-xl border border-border bg-surface py-3 pl-10 pr-10 text-sm text-textMain outline-none transition-colors placeholder:text-secondary/70 focus:border-primary"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-secondary hover:bg-background hover:text-textMain"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {isSearching ? (
        <div className="bg-surface p-4 sm:p-6 rounded-xl shadow-sm border border-border">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
            <div className="flex items-center space-x-2">
              <Search className="text-primary" size={18} />
              <div>
                <h3 className="text-sm font-bold text-textMain uppercase tracking-wide">Search results</h3>
                <p className="mt-0.5 text-[10px] text-secondary">
                  {searchResults.length} match{searchResults.length === 1 ? '' : 'es'} across all months
                  {searchResults.length > 0 ? ` · ${formatAmount(searchTotal)} ${baseCurrency} total` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="rounded-xl bg-primary/10 px-3 py-2 text-xs font-semibold text-primary hover:bg-primary/20"
            >
              Back to overview
            </button>
          </div>

          {searchResults.length === 0 ? (
            <div className="text-center py-8 text-secondary">
              <p className="text-xs">
                {expenses.length === 0 ? 'No expenses logged yet.' : `No expenses match "${searchQuery.trim()}".`}
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border shadow-sm">
                {searchResults.slice(0, searchVisibleCount).map(entry => {
                  const entryKey = `search-${entry.id}`;
                  return (
                    <ExpenseLedgerRow
                      key={entryKey}
                      entry={entry}
                      baseCurrency={baseCurrency}
                      showDate
                      isOpen={openEntryId === entryKey}
                      onOpenChange={open => setOpenEntryId(open ? entryKey : null)}
                      onEdit={() => {
                        const expense = expenses.find(item => item.id === entry.id);
                        if (expense) onEditExpense(expense);
                      }}
                      onDelete={() => onDeleteExpense(entry.id)}
                    />
                  );
                })}
              </div>
              {searchResults.length > searchVisibleCount && (
                <button
                  type="button"
                  onClick={() => setSearchVisibleCount(count => count + SEARCH_PAGE_SIZE)}
                  className="mt-3 w-full rounded-xl border border-border bg-background py-2.5 text-xs font-bold text-secondary hover:text-textMain"
                >
                  Show more ({searchResults.length - searchVisibleCount} left)
                </button>
              )}
            </>
          )}
        </div>
      ) : (
      <>
      <div className="expense-controls flex flex-wrap items-center justify-between gap-3">
        <div className="bg-surface p-1 rounded-lg border border-border flex flex-wrap gap-1">
          {(['Daily', 'Monthly', 'Yearly'] as ViewMode[]).map(mode => (
            <button
              key={mode}
              aria-pressed={viewMode === mode}
              onClick={() => setViewMode(mode)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all ${viewMode === mode ? 'bg-primary text-white shadow-sm' : 'text-secondary hover:text-textMain'}`}
            >
              {mode}
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          <CurrencySelect
            value={baseCurrency}
            onChange={(e) => onCurrencyChange(e.target.value)} aria-label="Display currency" compact />
        </div>
      </div>

      <div className="expense-budget">
      <BudgetPanel
        monthLabel={monthLabel}
        monthKey={budgetMonthKey}
        currency={baseCurrency}
        plan={currentBudgetPlan}
        previousPlan={previousBudgetPlan}
        spendingByCategory={spendingByCategory}
        availableCategories={availableBudgetCategories}
        onSave={onSaveBudgetPlan}
      />
      </div>

      <div className="expense-stats grid grid-cols-2 gap-3">
        <div className="bg-surface p-4 rounded-xl shadow-sm border border-border">
          <div className="flex items-center space-x-2 text-secondary mb-2">
            <Wallet size={16} className="text-rose-500" />
            <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider">{expenseBucketLabel}</span>
          </div>
          <p className="text-xl sm:text-2xl font-bold text-textMain">{formatAmount(expenseBucketValue)}</p>
          <p className="text-[9px] sm:text-[10px] text-secondary mt-1 leading-snug">{expenseBucketSubtitle}</p>
        </div>

        <div className="bg-surface p-4 rounded-xl shadow-sm border border-border">
          <div className="flex items-center space-x-2 text-secondary mb-2">
            <ListFilter size={16} className="text-orange-500" />
            <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider">Synced Bills</span>
          </div>
          <p className="text-xl sm:text-2xl font-bold text-textMain">{formatAmount(stats.subscriptionMonthly + stats.loanMonthly)}</p>
          <p className="text-[9px] sm:text-[10px] text-secondary mt-1 leading-snug">{stats.loanCount > 0 ? `${formatAmount(stats.subscriptionMonthly)} subscriptions, ${formatAmount(stats.loanMonthly)} loans` : 'From subscriptions and renewal dates'}</p>
        </div>

        <div className="bg-surface p-4 rounded-xl shadow-sm border border-border">
          <div className="flex items-center space-x-2 text-secondary mb-2">
            <BarChart3 size={16} className="text-primary" />
            <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider">Daily Avg.</span>
          </div>
          <p className="text-xl sm:text-2xl font-bold text-textMain">{formatAmount(stats.dailyAverage)}</p>
            <p className="text-[9px] sm:text-[10px] text-secondary mt-1 leading-snug">Average daily spend</p>
          </div>

        <div className="bg-surface p-4 rounded-xl shadow-sm border border-border">
          <div className="flex items-center space-x-2 text-secondary mb-2">
            <PieChartIcon size={16} className="text-indigo-500" />
            <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider">Sources</span>
          </div>
          <p className="text-xl sm:text-2xl font-bold text-textMain">{stats.expenseCount + stats.subscriptionCount + stats.loanCount}</p>
          <p className="text-[9px] sm:text-[10px] text-secondary mt-1 leading-snug">{stats.expenseCount} expenses, {stats.subscriptionCount} subscriptions{stats.loanCount > 0 ? `, ${stats.loanCount} loan payments` : ''}</p>
        </div>
      </div>

      {doubleCounted.length > 0 && (
        <div role="status" className="expense-note rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-textMain">
          <p><b>{doubleCounted.join(', ')}</b> may be counted twice in {monthLabel}. A similar expense or subscription is also listed. Delete that one, or edit the loan and turn off “Count in monthly expenses”.</p>
          {onOpenLoans && <button type="button" onClick={onOpenLoans} className="mt-1 font-bold text-primary hover:underline">Open Loans</button>}
        </div>
      )}

      <div ref={calendarRef} className="expense-calendar bg-surface p-6 rounded-xl shadow-sm border border-border">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-sm font-bold text-textMain uppercase tracking-wide">Monthly Calendar</h3>
          <MonthNavigator label={monthLabel} onPrevious={goToPreviousMonth} onNext={goToNextMonth} />
        </div>

        {highlight && (
          <div role="status" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-xs" style={{ borderColor: highlight.color, backgroundColor: `color-mix(in srgb, ${highlight.color} 10%, transparent)` }}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: highlight.color }} />
            <span className="min-w-0 flex-1 text-textMain"><b>{highlight.name}</b> · {highlight.days.size} day{highlight.days.size === 1 ? '' : 's'} · {formatAmount(highlight.total)} {baseCurrency}</span>
            <button type="button" onClick={() => setHighlightCategory(null)} className="inline-flex items-center gap-1 font-semibold text-secondary hover:text-textMain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"><X size={12} aria-hidden="true" />Clear</button>
          </div>
        )}

        <div className="grid grid-cols-7 gap-1 text-center text-[9px] font-bold text-secondary mb-2">
          {weekdayLabels.map(day => <div key={day}>{day}</div>)}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {calendarCells.map((cell, index) => {
            const isToday =
              cell.day != null &&
              selectedYear === new Date().getFullYear() &&
              selectedMonth === new Date().getMonth() &&
              cell.day === new Date().getDate();
            const hasEntries = Boolean(cell.day && cell.entries && cell.entries.length);
            const isSelected = cell.day != null && cell.day === selectedDay;
            const inHighlight = highlight != null && cell.day != null && highlight.days.has(cell.day);
            const dimmed = highlight != null && cell.day != null && !inHighlight;
            // While a category is highlighted, a matching day shows that category's amount and items first.
            const shownEntries = inHighlight ? [...cell.entries!].sort((a, b) => Number(b.category === highlight!.name) - Number(a.category === highlight!.name)) : cell.entries;

            return (
              <div
                key={`${index}-${cell.day ?? 'empty'}`}
                onClick={() => cell.day != null && setSelectedDay(current => current === cell.day ? null : cell.day)}
                onKeyDown={event => {
                  if (cell.day == null || (event.key !== 'Enter' && event.key !== ' ')) return;
                  event.preventDefault();
                  setSelectedDay(current => current === cell.day ? null : cell.day);
                }}
                role={cell.day != null ? 'button' : undefined}
                tabIndex={cell.day != null ? 0 : undefined}
                aria-pressed={cell.day != null ? isSelected : undefined}
                aria-label={cell.day != null ? `Show expenses for ${monthLabel} ${cell.day}${inHighlight ? `, includes ${highlight!.name}` : ''}` : undefined}
                style={inHighlight && !isSelected ? { borderColor: highlight!.color, boxShadow: `0 0 0 2px ${highlight!.color}` } : undefined}
                className={`min-h-20 rounded-xl border p-2 text-left transition-all ${dimmed ? 'opacity-35 ' : ''}${cell.day ? `cursor-pointer hover:-translate-y-0.5 hover:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/50 ${hasEntries ? 'bg-background border-border shadow-sm' : 'bg-emerald-50/80 border-emerald-200/70 dark:bg-emerald-400/10 dark:border-emerald-400/20'}` : 'bg-transparent border-transparent'} ${isSelected ? 'ring-2 ring-primary border-primary shadow-md' : isToday ? 'ring-2 ring-primary/40' : ''}`}
              >
                {cell.day != null && (
                  <>
                    <div className="flex items-center justify-between">
                      <span className={`text-xs font-bold ${hasEntries ? 'text-textMain' : 'text-emerald-700 dark:text-emerald-300'}`}>{cell.day}</span>
                      {hasEntries && <span className="w-2 h-2 rounded-full bg-primary" />}
                    </div>
                    {hasEntries && (
                      <div className="mt-2">
                        {inHighlight
                          ? <p className="text-[10px] font-bold" style={{ color: highlight!.color }} title={`${highlight!.name} on this day; ${formatAmount(cell.total)} in total`}>{formatAmount(highlight!.days.get(cell.day!) || 0)}</p>
                          : <p className="text-[10px] font-bold text-textMain">{formatAmount(cell.total)}</p>}
                        <div className="mt-1 flex flex-wrap gap-1">
                          {shownEntries!.slice(0, 2).map(entry => (
                            <span key={`${entry.id}-${entry.source}`} className="text-[9px] px-1.5 py-0.5 rounded-full text-white truncate max-w-full" style={{ backgroundColor: entry.color }}>
                              {entry.name}
                            </span>
                          ))}
                          {cell.entries!.length > 2 && (
                            <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-border text-secondary">
                              +{cell.entries!.length - 2}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-4 text-[10px] text-secondary">
          Showing {daysInMonth} days with {calendarDays.reduce((sum, day) => sum + day.entries.length, 0)} scheduled items
        </div>
      </div>

      <div className="expense-categories order-2 bg-surface p-4 sm:p-6 rounded-xl shadow-sm border border-border">
        <h3 className="text-sm font-bold text-textMain uppercase mb-4 tracking-wide">Monthly Category Split</h3>
        <div className="h-64 w-full min-w-0">
          {categoryData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <PieChart>
                <Pie
                  isAnimationActive={!reducedMotion}
                  data={categoryData}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={80}
                  paddingAngle={5}
                  dataKey="value"
                  stroke="var(--color-surface)"
                  strokeWidth={2}
                  onClick={(_slice, index) => { const name = categoryData[index]?.name; if (name) toggleHighlight(name); }}
                  className="cursor-pointer"
                >
                  {categoryData.map(entry => (
                    <Cell key={`expense-cell-${entry.name}`} fill={categoryColors[entry.name]} fillOpacity={highlightCategory && highlightCategory !== entry.name ? 0.25 : 1} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{ backgroundColor: 'var(--color-surface)', borderColor: 'var(--color-border)', color: 'var(--color-text-main)', borderRadius: '8px', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}
                  itemStyle={{ color: 'var(--color-text-main)', fontSize: '12px', fontWeight: 'bold' }}
                  formatter={(value: number) => [`${formatAmount(value)} ${baseCurrency}`, 'Monthly']}
                />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-secondary opacity-50">
              <p>No expense categories yet</p>
            </div>
          )}
        </div>
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {categoryData.map(entry => {
            const total = categoryData.reduce((sum, item) => sum + item.value, 0) || 1;
            const percent = ((entry.value / total) * 100).toFixed(0);
            const active = highlightCategory === entry.name;
            return (
              <button
                type="button"
                key={entry.name}
                aria-pressed={active}
                title={active ? 'Click again to clear' : `Highlight ${entry.name} days on the calendar`}
                onClick={() => toggleHighlight(entry.name)}
                style={active ? { borderColor: categoryColors[entry.name], backgroundColor: `color-mix(in srgb, ${categoryColors[entry.name]} 12%, transparent)` } : undefined}
                className={`flex items-center justify-between gap-3 bg-background px-3 py-2 rounded-xl border border-border text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${highlightCategory && !active ? 'opacity-60' : ''}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: categoryColors[entry.name] }} />
                  <span className={`text-xs truncate ${active ? 'font-bold text-textMain' : 'font-medium text-secondary'}`}>{entry.name}</span>
                </div>
                <span className="text-[10px] font-bold text-textMain whitespace-nowrap">{percent}%</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="expense-ledger order-1 bg-surface p-4 sm:p-6 rounded-xl shadow-sm border border-border">
        <div className={`mb-4 border-b border-border pb-4 ${selectedDay == null ? 'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between' : 'space-y-4'}`}>
          <div className="flex items-center space-x-2">
            <CircleDollarSign className="text-primary" size={18} />
            <div>
              <h3 className="text-sm font-bold text-textMain uppercase tracking-wide">Expense Ledger</h3>
              <p className="mt-0.5 text-[10px] text-secondary">
                {selectedDateLabel || monthLabel}
                {selectedDay != null && visibleLedgerDays[0] ? ` · ${visibleLedgerDays[0].entries.length} item${visibleLedgerDays[0].entries.length === 1 ? '' : 's'} · ${formatAmount(visibleLedgerDays[0].total)} ${baseCurrency}` : ''}
              </p>
            </div>
          </div>
          <div className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${selectedDay == null ? 'sm:shrink-0' : ''}`}>
            {selectedDay != null && (
              <button type="button" onClick={() => setSelectedDay(null)} className="inline-flex min-h-10 items-center justify-center gap-2 self-start rounded-xl bg-primary/10 px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <ArrowLeft size={14} aria-hidden="true" />
                Show full month
              </button>
            )}
            <div className="w-full sm:ml-auto sm:w-auto">
              <MonthNavigator label={monthLabel} onPrevious={goToPreviousMonth} onNext={goToNextMonth} />
            </div>
          </div>
        </div>

        {visibleLedgerDays.length === 0 ? (
          <div className="text-center py-8 text-secondary">
            <p className="text-xs">{selectedDateLabel ? `No expenses recorded on ${selectedDateLabel}.` : 'No expenses yet for this month.'}</p>
          </div>
        ) : (
          <div className={`expense-days space-y-3 ${selectedDay == null && visibleLedgerDays.length > 1 ? 'expense-days-month' : ''}`}>
            {visibleLedgerDays.map(dayGroup => (
              <div key={dayGroup.dayKey} className="rounded-2xl border border-border overflow-hidden shadow-sm">
                {selectedDay == null && (
                  <div className="bg-background px-3 py-2 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold text-textMain">{dayGroup.dayLabel}</p>
                      <p className="text-[10px] text-secondary">{dayGroup.entries.length} item{dayGroup.entries.length === 1 ? '' : 's'}</p>
                    </div>
                    <div className="text-xs font-bold text-textMain">
                      {formatAmount(dayGroup.total)}
                    </div>
                  </div>
                )}
                <div className="divide-y divide-border bg-surface">
                  {dayGroup.entries.map(entry => {
                    const entryKey = `${entry.source}-${entry.id}-${entry.nextDate}`;
                    return (
                      <ExpenseLedgerRow
                        key={entryKey}
                        entry={entry}
                        baseCurrency={baseCurrency}
                        isOpen={openEntryId === entryKey}
                        onOpenChange={open => setOpenEntryId(open ? entryKey : null)}
                        onEdit={() => {
                          const expense = expenses.find(item => item.id === entry.id);
                          if (expense) onEditExpense(expense);
                        }}
                        onDelete={() => onDeleteExpense(entry.id)}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="expense-year order-3 bg-surface p-4 sm:p-6 rounded-xl shadow-sm border border-border">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-6">
          <h3 className="text-sm font-bold text-textMain uppercase tracking-wide">Yearly Expense Progression</h3>
          <div className="flex items-center justify-between gap-2 bg-background border border-border rounded-lg px-2 py-1 w-full sm:w-auto">
              <button type="button" aria-label="Previous year" onClick={() => setSelectedYear(year => year - 1)} className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-surface hover:text-primary"><ChevronLeft size={16} /></button>
            <span className="text-xs font-bold w-12 text-center flex-1">{selectedYear}</span>
              <button type="button" aria-label="Next year" onClick={() => setSelectedYear(year => year + 1)} className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-surface hover:text-primary"><ChevronRight size={16} /></button>
          </div>
        </div>
        <div className="h-56 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <BarChart data={yearlyExpenseData}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-border)" opacity={0.5} />
              <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--color-secondary)', fontSize: 10 }} interval={0} />
              <YAxis axisLine={false} tickLine={false} tick={{ fill: 'var(--color-secondary)', fontSize: 10 }} width={30} />
              <Tooltip
                cursor={{ fill: 'var(--color-text-main)', opacity: 0.05 }}
                content={<ExpenseYearTooltip baseCurrency={baseCurrency} />}
              />
              <Bar dataKey="total" radius={[4, 4, 0, 0]} fill="#ef4444" isAnimationActive={!reducedMotion} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      </>
      )}
    </div>
  );
};

export default ExpenseTab;
