import type { Expense } from '../types';

export interface ExpenseSuggestion {
  /** The most recent past expense with this name; its details are reused. */
  expense: Expense;
  /** How many past expenses share this name. */
  count: number;
}

const normalize = (value: string) =>
  value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

// Edit distance where swapping two neighbouring letters counts as one typo.
const typoDistance = (a: string, b: string) => {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
};

const isNearWord = (typed: string, word: string) => {
  if (typed.length < 4) return false;
  const allowed = typed.length >= 7 ? 2 : 1;
  // Compare with the start of the word too, so a typo is forgiven mid-typing.
  return [typed.length - 1, typed.length, typed.length + 1].some(length => typoDistance(typed, word.slice(0, length)) <= allowed);
};

// Lower is closer; null means no match.
const matchRank = (query: string, name: string): number | null => {
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (` ${name}`.includes(` ${query}`)) return 2;
  const typed = query.split(' ');
  const words = name.split(' ');
  if (typed.every(part => words.some(word => word.startsWith(part)))) return 3;
  if (typed.every(part => name.includes(part))) return 4;
  if (typed.every(part => words.some(word => word.startsWith(part) || isNearWord(part, word)))) return 5;
  return null;
};

/** Past expenses whose names are nearest to what was typed, one entry per name. */
export const suggestExpenses = (query: string, expenses: Expense[], limit = 6): ExpenseSuggestion[] => {
  const typed = normalize(query);
  if (!typed) return [];

  const byName = new Map<string, ExpenseSuggestion>();
  for (const expense of expenses) {
    const key = normalize(expense.name);
    if (!key) continue;
    const existing = byName.get(key);
    if (!existing) byName.set(key, { expense, count: 1 });
    else {
      existing.count += 1;
      if (expense.expenseDate > existing.expense.expenseDate) existing.expense = expense;
    }
  }

  return [...byName]
    .flatMap(([name, suggestion]) => {
      const rank = matchRank(typed, name);
      return rank === null ? [] : [{ rank, suggestion }];
    })
    .sort((a, b) => a.rank - b.rank
      || b.suggestion.count - a.suggestion.count
      || b.suggestion.expense.expenseDate.localeCompare(a.suggestion.expense.expenseDate))
    .slice(0, limit)
    .map(item => item.suggestion);
};
