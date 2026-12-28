
import { Subscription, BillingCycle, PaymentCard, Friend, Income, IncomeCycle, Expense } from '../types';
import { LOAN_EXPENSE_CATEGORY, type LoanExpense } from './loanExpenses';
import { todayDate } from './savingsGoalMath';

const STORAGE_KEY = 'subtrack_data_v1';
const STORAGE_KEY_CARDS = 'subtrack_cards_v1';
const STORAGE_KEY_FRIENDS = 'subtrack_friends_v1';

export const DEFAULT_EXPENSE_CATEGORIES = ['Food', 'Bills', 'Groceries', 'Rent', 'Transport', 'Dining', 'Shopping', 'Health', 'Insurance', 'Education', 'Subscriptions'];
const EXPENSE_CATEGORIES_STORAGE_KEY = 'subtrack_expense_categories_v1';
const EXPENSE_CATEGORY_COLORS_STORAGE_KEY = 'subtrack_expense_category_colors_v1';

// Distinct hues, so categories side by side in a chart can always be told apart.
export const EXPENSE_COLOR_PALETTE = ['#ef4444', '#f97316', '#eab308', '#84cc16', '#16a34a', '#14b8a6', '#0ea5e9', '#2563eb', '#6366f1', '#8b5cf6', '#d946ef', '#ec4899', '#a16207', '#64748b'];
export const EXPENSE_COLOR_NAMES = ['Red', 'Orange', 'Yellow', 'Lime', 'Green', 'Teal', 'Sky', 'Blue', 'Indigo', 'Purple', 'Magenta', 'Pink', 'Brown', 'Slate'];

// One color each: groceries/health, rent/education and transport/subscriptions used to share.
const DEFAULT_EXPENSE_CATEGORY_COLORS: Record<string, string> = {
  food: '#f97316',
  bills: '#ef4444',
  groceries: '#16a34a',
  rent: '#8b5cf6',
  transport: '#0ea5e9',
  dining: '#eab308',
  shopping: '#ec4899',
  health: '#14b8a6',
  insurance: '#64748b',
  education: '#6366f1',
  subscriptions: '#2563eb',
};

const normalizeExpenseCategory = (category: string) => category.trim().toLowerCase();

const getSavedExpenseCategoryColors = (): Record<string, string> => {
  try {
    const raw = localStorage.getItem(EXPENSE_CATEGORY_COLORS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    );
  } catch {
    return {};
  }
};

export const getExpenseCategoryColor = (category: string): string => {
  const normalized = normalizeExpenseCategory(category);
  const configured = getSavedExpenseCategoryColors()[normalized] || DEFAULT_EXPENSE_CATEGORY_COLORS[normalized];
  if (configured) return configured;

  // Give new custom categories a stable color before the user chooses one.
  let hash = 0;
  for (let index = 0; index < normalized.length; index += 1) {
    hash = (hash * 31 + normalized.charCodeAt(index)) >>> 0;
  }
  return EXPENSE_COLOR_PALETTE[hash % EXPENSE_COLOR_PALETTE.length];
};

// Colors for the categories shown together in one chart: each keeps its own color unless an
// earlier one already uses it, then takes the first palette color the chart hasn't used.
export const chartCategoryColors = (categories: string[]): Record<string, string> => {
  const colors: Record<string, string> = {}, used = new Set<string>();
  for (const category of categories) {
    if (colors[category]) continue;
    let color = getExpenseCategoryColor(category);
    if (used.has(color.toLowerCase())) color = EXPENSE_COLOR_PALETTE.find(option => !used.has(option)) ?? color;
    colors[category] = color;
    used.add(color.toLowerCase());
  }
  return colors;
};

export const saveExpenseCategoryColor = (category: string, color: string): string => {
  const normalized = normalizeExpenseCategory(category);
  if (!normalized) return color;
  const next = { ...getSavedExpenseCategoryColors(), [normalized]: color };
  localStorage.setItem(EXPENSE_CATEGORY_COLORS_STORAGE_KEY, JSON.stringify(next));
  return color;
};

export const deleteExpenseCategoryColor = (category: string) => {
  const normalized = normalizeExpenseCategory(category);
  const next = getSavedExpenseCategoryColors();
  delete next[normalized];
  localStorage.setItem(EXPENSE_CATEGORY_COLORS_STORAGE_KEY, JSON.stringify(next));
};

export const getExpenseCategories = (): string[] => {
  try {
    const raw = localStorage.getItem(EXPENSE_CATEGORIES_STORAGE_KEY);
    if (!raw) return DEFAULT_EXPENSE_CATEGORIES;
    const parsed = JSON.parse(raw) as string[];
    const merged = Array.from(new Set([...DEFAULT_EXPENSE_CATEGORIES, ...parsed.filter(Boolean)]));
    return merged.length > 0 ? merged : DEFAULT_EXPENSE_CATEGORIES;
  } catch {
    return DEFAULT_EXPENSE_CATEGORIES;
  }
};

export const saveExpenseCategories = (categories: string[]) => {
  const normalized = Array.from(new Set(categories.map(cat => cat.trim()).filter(Boolean)));
  localStorage.setItem(EXPENSE_CATEGORIES_STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
};

// Static rates for demo purposes (Base is USD)
const EXCHANGE_RATES: Record<string, number> = {
  'USD': 1.0,
  'EUR': 0.92,
  'GBP': 0.79,
  'JPY': 150.0,
  'CAD': 1.35,
  'AUD': 1.52,
  'INR': 83.0,
  'CNY': 7.2,
  'MYR': 4.7,
  'SGD': 1.36,
  'HKD': 7.8,
  'THB': 36.0,
  'IDR': 15600.0,
  'VND': 24500.0,
  'PHP': 56.0,
  'KRW': 1330.0,
  'TWD': 31.5,
  'AED': 3.67,
  'CHF': 0.88,
  'NZD': 1.65
};

export const getCurrencySymbol = (code: string): string => {
    const symbols: Record<string, string> = {
        'USD': '$',
        'EUR': '€',
        'GBP': '£',
        'JPY': '¥',
        'CAD': '$',
        'AUD': '$',
        'INR': '₹',
        'CNY': '¥',
        'MYR': 'RM',
        'SGD': '$',
        'HKD': 'HK$',
        'THB': '฿',
        'IDR': 'Rp',
        'VND': '₫',
        'PHP': '₱',
        'KRW': '₩',
        'TWD': 'NT$',
        'AED': 'AED',
        'CHF': 'CHF',
        'NZD': '$'
    };
    return symbols[code] || code;
};

export const getSubscriptions = (): Subscription[] => {
  try {
    const data = localStorage.getItem(STORAGE_KEY);
    return data ? JSON.parse(data) : [];
  } catch (e) {
    console.error("Failed to load subscriptions", e);
    return [];
  }
};

export const saveSubscriptions = (subs: Subscription[]) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(subs));
};

export const getCards = (): PaymentCard[] => {
  try {
    const data = localStorage.getItem(STORAGE_KEY_CARDS);
    return data ? JSON.parse(data) : [];
  } catch (e) {
    return [];
  }
};

export const saveCards = (cards: PaymentCard[]) => {
  localStorage.setItem(STORAGE_KEY_CARDS, JSON.stringify(cards));
};

export const getFriends = (): Friend[] => {
  try {
    const data = localStorage.getItem(STORAGE_KEY_FRIENDS);
    return data ? JSON.parse(data) : [];
  } catch (e) {
    return [];
  }
}

export const saveFriends = (friends: Friend[]) => {
  localStorage.setItem(STORAGE_KEY_FRIENDS, JSON.stringify(friends));
}

// Helper to calculate the next payment date based on cycle
export const calculateNextPayment = (startDate: string, cycle: BillingCycle): string => {
  const start = new Date(startDate);
  const now = new Date();
  
  // If start date is in future, that is the next payment
  if (start > now) return start.toISOString();

  // For Free Trial, if the date passed, it usually converts to Monthly (default logic)
  if (cycle === BillingCycle.FreeTrial) {
    return start.toISOString(); 
  }

  const next = new Date(start);
  
  while (next <= now) {
    switch (cycle) {
      case BillingCycle.Daily:
        next.setDate(next.getDate() + 1);
        break;
      case BillingCycle.Weekly:
        next.setDate(next.getDate() + 7);
        break;
      case BillingCycle.Monthly:
        next.setMonth(next.getMonth() + 1);
        break;
      case BillingCycle.Yearly:
        next.setFullYear(next.getFullYear() + 1);
        break;
    }
  }
  
  return next.toISOString();
};

export const isUpcoming = (dateStr: string, daysThreshold: number = 3): boolean => {
  const target = new Date(dateStr);
  const now = new Date();
  const diffTime = target.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return diffDays >= 0 && diffDays <= daysThreshold;
};

export const getUrgencyLevel = (dateStr: string): 'critical' | 'warning' | 'safe' => {
  const target = new Date(dateStr);
  const now = new Date();
  const diffTime = target.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  
  if (diffDays >= 0 && diffDays <= 3) return 'critical'; // Red
  if (diffDays > 3 && diffDays <= 7) return 'warning';  // Amber
  return 'safe';
};

// Convert any amount from source currency to target currency
export const convertCurrency = (amount: number, fromCurrency: string, toCurrency: string): number => {
  if (fromCurrency === toCurrency) return amount;
  
  const fromRate = EXCHANGE_RATES[fromCurrency] || 1;
  const toRate = EXCHANGE_RATES[toCurrency] || 1;
  
  // Convert to USD first, then to target
  const amountInUSD = amount / fromRate;
  return amountInUSD * toRate;
};

const parseDateOnly = (value?: string | null) => {
  if (!value) return null;
  const datePart = value.split('T')[0];
  const [year, month, day] = datePart.split('-').map(Number);
  if ([year, month, day].some(Number.isNaN)) return null;
  return new Date(year, month - 1, day);
};

const getSubscriptionDatesForMonth = (subscription: Subscription, year: number, monthIndex: number): Date[] => {
  if (subscription.billingCycle === BillingCycle.FreeTrial) return [];

  const start = parseDateOnly(subscription.firstPaymentDate);
  if (!start) return [];

  const cancellation = parseDateOnly(subscription.cancellationDate);
  const monthStart = new Date(year, monthIndex, 1);
  const monthEnd = new Date(year, monthIndex + 1, 0);
  if (start > monthEnd || (cancellation && cancellation < monthStart)) return [];

  const isWithinActiveRange = (date: Date) => date >= start && (!cancellation || date <= cancellation);

  if (subscription.billingCycle === BillingCycle.Daily) {
    const dates: Date[] = [];
    for (let day = 1; day <= monthEnd.getDate(); day++) {
      const date = new Date(year, monthIndex, day);
      if (isWithinActiveRange(date)) dates.push(date);
    }
    return dates;
  }

  if (subscription.billingCycle === BillingCycle.Weekly) {
    const dates: Date[] = [];
    const dayMs = 24 * 60 * 60 * 1000;
    for (let day = 1; day <= monthEnd.getDate(); day++) {
      const date = new Date(year, monthIndex, day);
      if (!isWithinActiveRange(date)) continue;
      const elapsedDays = Math.round((Date.UTC(year, monthIndex, day) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / dayMs);
      if (elapsedDays >= 0 && elapsedDays % 7 === 0) dates.push(date);
    }
    return dates;
  }

  const monthOffset = (year - start.getFullYear()) * 12 + (monthIndex - start.getMonth());
  if (monthOffset < 0) return [];
  if (subscription.billingCycle === BillingCycle.Yearly && monthOffset % 12 !== 0) return [];

  const billingDay = Math.min(start.getDate(), monthEnd.getDate());
  const occurrence = new Date(year, monthIndex, billingDay);
  return isWithinActiveRange(occurrence) ? [occurrence] : [];
};

// Get monthly cost in the TARGET currency, accounting for splits
export const getMonthlyCost = (sub: Subscription, targetCurrency: string = 'USD'): number => {
  if (sub.billingCycle === BillingCycle.FreeTrial) return 0;
  
  let baseMonthlyCost = sub.price;

  switch (sub.billingCycle) {
    case BillingCycle.Daily: 
      baseMonthlyCost = sub.price * 30; 
      break;
    case BillingCycle.Weekly: 
      baseMonthlyCost = sub.price * 4; 
      break;
    case BillingCycle.Monthly: 
      baseMonthlyCost = sub.price; 
      break;
    case BillingCycle.Yearly: 
      baseMonthlyCost = sub.price / 12; 
      break;
  }

  // Handle Shared/Split cost
  const splitCount = sub.sharedCount && sub.sharedCount > 0 ? sub.sharedCount : 1;
  const myShare = baseMonthlyCost / splitCount;

  // Convert to target currency
  return convertCurrency(myShare, sub.currency || 'USD', targetCurrency);
};

// Last day of the card's expiry month, or null if no expiry is set
export const getCardExpiryDate = (card: PaymentCard): Date | null => {
  if (!card.expiryMonth || !card.expiryYear) return null;
  return new Date(card.expiryYear, card.expiryMonth, 0, 23, 59, 59, 999);
};

export const getCardExpiryStatus = (card: PaymentCard): 'expired' | 'expiring-soon' | 'ok' | null => {
  const expiryDate = getCardExpiryDate(card);
  if (!expiryDate) return null;

  const diffDays = Math.ceil((expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'expired';
  if (diffDays <= 60) return 'expiring-soon';
  return 'ok';
};

// Current month's linked expenses + active subscriptions for a card, converted to baseCurrency
export const getCardMonthlySpend = (
  card: PaymentCard,
  expenses: Expense[],
  subscriptions: Subscription[],
  baseCurrency: string,
): number => {
  const now = new Date();
  const currentMonth = now.getMonth();
  const currentYear = now.getFullYear();

  const expenseTotal = expenses
    .filter(expense => {
      const expenseDate = new Date(expense.expenseDate);
      return (
        (expense.linkedCardId === card.id || (!expense.linkedCardId && expense.linkedCardName === card.name)) &&
        expenseDate.getMonth() === currentMonth &&
        expenseDate.getFullYear() === currentYear
      );
    })
    .reduce((sum, expense) => sum + convertCurrency(Number(expense.amount || 0), expense.currency || baseCurrency, baseCurrency), 0);

  const subscriptionTotal = subscriptions
    .filter(sub => sub.status === 'Active' && (sub.cardId === card.id || sub.cardName === card.name))
    .reduce((sum, sub) => sum + getMonthlyCost(sub, baseCurrency), 0);

  return expenseTotal + subscriptionTotal;
};

export const getMonthlyIncome = (income: Income, targetCurrency: string = 'USD'): number => {
  if (income.incomeMode === 'One-time') {
    return 0;
  }

  let monthlyValue = income.amount;

  switch (income.incomeCycle) {
    case IncomeCycle.Daily:
      monthlyValue = income.amount * 30;
      break;
    case IncomeCycle.Weekly:
      monthlyValue = income.amount * 4;
      break;
    case IncomeCycle.Monthly:
      monthlyValue = income.amount;
      break;
    case IncomeCycle.Yearly:
      monthlyValue = income.amount / 12;
      break;
  }

  return convertCurrency(monthlyValue, income.currency || 'USD', targetCurrency);
};

export const getIncomeValueForMonth = (income: Income, targetCurrency: string, year: number, monthIndex: number): number => {
  const amount = convertCurrency(income.amount, income.currency || 'USD', targetCurrency);
  const startDate = parseDateOnly(income.incomeDate || income.firstIncomeDate || income.nextIncomeDate);
  if (!startDate) return 0;

  if (income.incomeMode === 'One-time') {
    return startDate.getFullYear() === year && startDate.getMonth() === monthIndex ? amount : 0;
  }

  const monthStart = new Date(year, monthIndex, 1);
  const monthEnd = new Date(year, monthIndex + 1, 0);
  if (startDate > monthEnd) return 0;

  let monthlyValue = amount;
  switch (income.incomeCycle) {
    case IncomeCycle.Daily:
      monthlyValue = amount * 30;
      break;
    case IncomeCycle.Weekly:
      monthlyValue = amount * 4;
      break;
    case IncomeCycle.Monthly:
      monthlyValue = amount;
      break;
    case IncomeCycle.Yearly:
      monthlyValue = startDate.getFullYear() <= year && startDate.getMonth() === monthIndex ? amount : 0;
      break;
  }

  if (income.incomeCycle !== IncomeCycle.Yearly) {
    return monthlyValue;
  }

  return monthStart >= new Date(startDate.getFullYear(), startDate.getMonth(), 1) ? monthlyValue : 0;
};

export const getMonthlyExpense = (expense: Expense, targetCurrency: string = 'USD'): number =>
  convertCurrency(expense.amount, expense.currency || 'USD', targetCurrency);

export const getYearlyIncomeData = (incomes: Income[], year: number, baseCurrency: string) => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const data = months.map(m => ({
      name: m,
      total: 0,
      recurringTotal: 0,
      oneTimeTotal: 0,
      activeTotal: 0,
      passiveTotal: 0,
      entries: [] as Array<{
        name: string;
        amount: number;
        kind: 'Active' | 'Passive';
        mode: 'Recurring' | 'One-time';
        category: string;
      }>,
    }));

    incomes.forEach(income => {
        if (income.status !== 'Active') return;

        for (let monthIdx = 0; monthIdx < 12; monthIdx++) {
            const amount = convertCurrency(income.amount, income.currency || 'USD', baseCurrency);
            const startDate = parseDateOnly(income.incomeDate || income.firstIncomeDate || income.nextIncomeDate);
            if (!startDate) continue;
            const monthEnd = new Date(year, monthIdx + 1, 0);
            if (startDate > monthEnd) continue;

            if (income.incomeMode === 'One-time') {
              if (startDate.getFullYear() === year && startDate.getMonth() === monthIdx) {
                data[monthIdx].total += amount;
                data[monthIdx].oneTimeTotal += amount;
                if (income.incomeType === 'Active') data[monthIdx].activeTotal += amount;
                if (income.incomeType === 'Passive') data[monthIdx].passiveTotal += amount;
                data[monthIdx].entries.push({
                  name: income.name,
                  amount,
                  kind: income.incomeType,
                  mode: 'One-time',
                  category: income.category,
                });
              }
              continue;
            }

            switch (income.incomeCycle) {
              case IncomeCycle.Daily:
                data[monthIdx].total += amount * 30;
                data[monthIdx].recurringTotal += amount * 30;
                if (income.incomeType === 'Active') data[monthIdx].activeTotal += amount * 30;
                if (income.incomeType === 'Passive') data[monthIdx].passiveTotal += amount * 30;
                data[monthIdx].entries.push({
                  name: income.name,
                  amount: amount * 30,
                  kind: income.incomeType,
                  mode: 'Recurring',
                  category: income.category,
                });
                break;
              case IncomeCycle.Weekly:
                data[monthIdx].total += amount * 4;
                data[monthIdx].recurringTotal += amount * 4;
                if (income.incomeType === 'Active') data[monthIdx].activeTotal += amount * 4;
                if (income.incomeType === 'Passive') data[monthIdx].passiveTotal += amount * 4;
                data[monthIdx].entries.push({
                  name: income.name,
                  amount: amount * 4,
                  kind: income.incomeType,
                  mode: 'Recurring',
                  category: income.category,
                });
                break;
              case IncomeCycle.Monthly:
                data[monthIdx].total += amount;
                data[monthIdx].recurringTotal += amount;
                if (income.incomeType === 'Active') data[monthIdx].activeTotal += amount;
                if (income.incomeType === 'Passive') data[monthIdx].passiveTotal += amount;
                data[monthIdx].entries.push({
                  name: income.name,
                  amount,
                  kind: income.incomeType,
                  mode: 'Recurring',
                  category: income.category,
                });
                break;
              case IncomeCycle.Yearly: {
                if (startDate.getFullYear() === year && startDate.getMonth() === monthIdx) {
                  data[monthIdx].total += amount;
                  data[monthIdx].recurringTotal += amount;
                  if (income.incomeType === 'Active') data[monthIdx].activeTotal += amount;
                  if (income.incomeType === 'Passive') data[monthIdx].passiveTotal += amount;
                  data[monthIdx].entries.push({
                    name: income.name,
                    amount,
                    kind: income.incomeType,
                    mode: 'Recurring',
                    category: income.category,
                  });
                }
                break;
              }
            }
        }
    });

    return data.map(d => ({
      ...d,
      total: parseFloat(d.total.toFixed(2)),
      recurringTotal: parseFloat(d.recurringTotal.toFixed(2)),
      oneTimeTotal: parseFloat(d.oneTimeTotal.toFixed(2)),
      activeTotal: parseFloat(d.activeTotal.toFixed(2)),
      passiveTotal: parseFloat(d.passiveTotal.toFixed(2)),
      entries: d.entries
        .slice()
        .sort((a, b) => b.amount - a.amount)
        .map(entry => ({ ...entry, amount: parseFloat(entry.amount.toFixed(2)) })),
    }));
};

export const getIncomeDistribution = (incomes: Income[], baseCurrency: string, year: number, monthIndex: number) => {
  const map = new Map<string, number>();

  incomes.forEach(income => {
    if (income.status !== 'Active') return;
    const value = getIncomeValueForMonth(income, baseCurrency, year, monthIndex);
    if (value > 0) {
      map.set(income.category, (map.get(income.category) || 0) + value);
    }
  });

  return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
};

export const getExpenseDistribution = (expenses: Expense[], baseCurrency: string) => {
  const map = new Map<string, number>();

  expenses.forEach(expense => {
    const value = getMonthlyExpense(expense, baseCurrency);
    if (value > 0) {
      map.set(expense.category, (map.get(expense.category) || 0) + value);
    }
  });

  return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
};

export const getYearlyExpenseDataFromExpenses = (expenses: Expense[], year: number, baseCurrency: string) => {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const data = months.map(m => ({
    name: m,
    total: 0,
    entries: [] as Array<{
      name: string;
      amount: number;
      category: string;
      source: 'Expense';
    }>,
  }));

  expenses.forEach(expense => {
    const expenseDate = new Date(expense.expenseDate);
    if (Number.isNaN(expenseDate.getTime())) return;

    for (let monthIdx = 0; monthIdx < 12; monthIdx++) {
      if (expenseDate.getFullYear() !== year || expenseDate.getMonth() !== monthIdx) continue;
      const amount = convertCurrency(expense.amount, expense.currency, baseCurrency);
      data[monthIdx].total += amount;
      data[monthIdx].entries.push({
        name: expense.name,
        amount,
        category: expense.category,
        source: 'Expense',
      });
    }
  });

  return data.map(d => ({
    ...d,
    total: parseFloat(d.total.toFixed(2)),
    entries: d.entries
      .slice()
      .sort((a, b) => b.amount - a.amount)
      .map(entry => ({ ...entry, amount: parseFloat(entry.amount.toFixed(2)) })),
  }));
};

export const getExpenseCalendarDays = (
  expenses: Expense[],
  subscriptions: Subscription[],
  year: number,
  monthIndex: number,
  baseCurrency: string,
  loanEntries: LoanExpense[] = [],
) => {
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const result = Array.from({ length: daysInMonth }, (_, idx) => ({
    day: idx + 1,
    total: 0,
    entries: [] as Array<{
      id: string;
      name: string;
      amount: number;
      currency: string;
      category: string;
      source: 'Expense' | 'Subscription' | 'Loan';
      color: string;
      date: string;
      logged?: boolean;
    }>,
  }));

  const addEntry = (
    day: number,
    entry: {
      id: string;
      name: string;
      amount: number;
      currency: string;
      category: string;
      source: 'Expense' | 'Subscription' | 'Loan';
      color: string;
      date: string;
      logged?: boolean;
    },
  ) => {
    const bucket = result[day - 1];
    if (!bucket) return;
    bucket.entries.push(entry);
    bucket.total += convertCurrency(entry.amount, entry.currency, baseCurrency);
  };

  expenses.forEach(expense => {
    const date = new Date(expense.expenseDate);
    if (Number.isNaN(date.getTime())) return;
    if (date.getFullYear() !== year || date.getMonth() !== monthIndex) return;
    const dayOfMonth = date.getDate();

    addEntry(dayOfMonth, {
      id: expense.id,
      name: expense.name,
      amount: expense.amount,
      currency: expense.currency,
      category: expense.category,
      source: 'Expense',
      color: getExpenseCategoryColor(expense.category),
      date: date.toISOString(),
    });
  });

  subscriptions.forEach(subscription => {
    if (subscription.status !== 'Active' && !subscription.cancellationDate) return;
    const splitCount = subscription.sharedCount && subscription.sharedCount > 0 ? subscription.sharedCount : 1;

    getSubscriptionDatesForMonth(subscription, year, monthIndex).forEach(occurrence => {
      addEntry(occurrence.getDate(), {
        id: subscription.id,
        name: subscription.name,
        amount: subscription.price / splitCount,
        currency: subscription.currency,
        category: subscription.category,
        source: 'Subscription',
        color: getExpenseCategoryColor(subscription.category),
        date: occurrence.toISOString(),
      });
    });
  });

  loanEntries.forEach(entry => {
    const [entryYear, entryMonth, day] = entry.date.split('-').map(Number);
    if (entryYear !== year || entryMonth !== monthIndex + 1) return;
    addEntry(day, {
      id: entry.id,
      name: entry.name,
      amount: entry.amount,
      currency: entry.currency,
      category: LOAN_EXPENSE_CATEGORY,
      source: 'Loan',
      color: entry.color,
      date: new Date(year, monthIndex, day).toISOString(),
      logged: entry.logged,
    });
  });

  return result.map(day => ({
    ...day,
    total: parseFloat(day.total.toFixed(2)),
    entries: day.entries.sort((a, b) => a.name.localeCompare(b.name)),
  }));
};

export const exportSubscriptionsToCSV = (subs: Subscription[]) => {
  // Define CSV Headers compatible with generic finance apps
  const headers = ["Name", "Cost", "Currency", "Cycle", "First Payment Date", "Next Payment Date", "Category", "Card Name", "Card Type", "Status", "Note"];
  
  const rows = subs.map(s => {
    return [
      `"${s.name}"`, // Quote strings to handle commas
      s.price,
      s.currency,
      s.billingCycle,
      s.firstPaymentDate.split('T')[0], // Clean date
      s.nextPaymentDate.split('T')[0],
      `"${s.category}"`,
      `"${s.cardName}"`,
      s.cardType || '',
      s.status,
      `"${s.notes || ''}"`
    ].join(',');
  });

  const csvContent = [headers.join(','), ...rows].join('\n');
  
  // Create download link
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `subtrack_export_${todayDate()}.csv`);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// --- CHART DATA HELPERS ---

export const getYearlyExpenseData = (subs: Subscription[], year: number, baseCurrency: string) => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    
    // Initialize buckets
    const data = months.map(m => ({
      name: m,
      total: 0,
      entries: [] as Array<{
        id: string;
        serviceId?: string;
        logoUrl?: string;
        name: string;
        amount: number;
        category: string;
        source: 'Subscription';
      }>,
    }));

    subs.forEach(sub => {
        if (sub.billingCycle === BillingCycle.FreeTrial) return;

        const subStartDate = new Date(sub.firstPaymentDate);
        // If cancellation date exists, use it, otherwise assume infinity (active)
        const subEndDate = sub.status === 'Past' && sub.cancellationDate 
            ? new Date(sub.cancellationDate) 
            : new Date(9999, 11, 31); 
        
        // Loop through each month of the target year
        for (let monthIdx = 0; monthIdx < 12; monthIdx++) {
            // Create a specific date for Month Year (start of month)
            const monthStart = new Date(year, monthIdx, 1);
            // End of month
            const monthEnd = new Date(year, monthIdx + 1, 0);

            // 1. Must have started before or during this month
            // 2. Must not have been cancelled before this month
            
            // Check start: Start Date month/year must be <= Current month/year
            if (new Date(subStartDate.getFullYear(), subStartDate.getMonth(), 1) > monthStart) continue;

            // Check end: If cancelled, cancellation date must be >= start of this month
            if (subEndDate < monthStart) continue;

            let costToAdd = 0;
            const splitCount = sub.sharedCount && sub.sharedCount > 0 ? sub.sharedCount : 1;
            const price = convertCurrency(sub.price / splitCount, sub.currency, baseCurrency);

            if (sub.billingCycle === BillingCycle.Monthly) {
                // Occurs every month
                costToAdd = price;
            } else if (sub.billingCycle === BillingCycle.Yearly) {
                // Occurs only if month matches start month (Renewal)
                if (subStartDate.getMonth() === monthIdx) {
                    costToAdd = price;
                }
            } else if (sub.billingCycle === BillingCycle.Weekly) {
                 // Approx cost
                 costToAdd = price * 4.3;
            } else if (sub.billingCycle === BillingCycle.Daily) {
                 const daysInMonth = monthEnd.getDate();
                 costToAdd = price * daysInMonth;
            }

            data[monthIdx].total += costToAdd;
            if (costToAdd > 0) {
                data[monthIdx].entries.push({
                    id: sub.id,
                    serviceId: sub.serviceId,
                    logoUrl: sub.logoUrl,
                    name: sub.name,
                    amount: costToAdd,
                    category: sub.category,
                    source: 'Subscription',
                });
            }
        }
    });
    
    return data.map(d => ({
        ...d,
        total: parseFloat(d.total.toFixed(2)),
        entries: d.entries
            .slice()
            .sort((a, b) => b.amount - a.amount)
            .map(entry => ({ ...entry, amount: parseFloat(entry.amount.toFixed(2)) })),
    }));
}

export const getPaymentDistribution = (subs: Subscription[], baseCurrency: string) => {
  // Buckets for Day 1 to 31
  const buckets = Array(31).fill(0).map((_, i) => ({ day: i + 1, total: 0 }));

  subs.forEach(sub => {
    if (sub.status !== 'Active') return;
    if (sub.billingCycle === BillingCycle.FreeTrial) return;
    if (sub.billingCycle === BillingCycle.Daily || sub.billingCycle === BillingCycle.Weekly) return; // Skip frequent ones

    const dayOfMonth = new Date(sub.nextPaymentDate).getDate();
    // Use index day-1
    if (dayOfMonth >= 1 && dayOfMonth <= 31) {
        const price = convertCurrency(sub.price, sub.currency, baseCurrency);
        const splitCount = sub.sharedCount && sub.sharedCount > 0 ? sub.sharedCount : 1;
        buckets[dayOfMonth - 1].total += (price / splitCount);
    }
  });

  return buckets.map(b => ({ name: `${b.day}`, total: parseFloat(b.total.toFixed(2)) }));
};

// Calculate total spending for a specific card over the past 12 months
export const getCardSpendingHistory = (subs: Subscription[], cardName: string, baseCurrency: string) => {
  const today = new Date();
  const data = [];

  // Go back 12 months
  for (let i = 11; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const monthKey = d.toLocaleString('default', { month: 'short' }); 
    const monthStart = new Date(d.getFullYear(), d.getMonth(), 1);

    let total = 0;

    subs.forEach(sub => {
       // Match by name
       if (sub.cardName !== cardName) return; 

       const subStartDate = new Date(sub.firstPaymentDate);
       const subEndDate = sub.status === 'Past' && sub.cancellationDate 
            ? new Date(sub.cancellationDate) 
            : new Date(9999, 11, 31); 

       if (new Date(subStartDate.getFullYear(), subStartDate.getMonth(), 1) > monthStart) return;
       if (subEndDate < monthStart) return;

       const price = convertCurrency(sub.price / (sub.sharedCount||1), sub.currency, baseCurrency);
       
       if (sub.billingCycle === BillingCycle.Monthly) {
          total += price;
       } else if (sub.billingCycle === BillingCycle.Yearly) {
          if (new Date(sub.firstPaymentDate).getMonth() === d.getMonth()) total += price;
       }
    });

    data.push({ name: monthKey, value: total });
  }
  return data;
};
