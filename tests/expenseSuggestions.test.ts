import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Expense } from '../types';
import { suggestExpenses } from '../services/expenseSuggestions';

const expense = (id: string, name: string, expenseDate: string, amount = 10): Expense => ({ id, name, amount, currency: 'SGD', expenseDate, category: 'Food', color: '#f97316' });
const history = [
  expense('1', 'Chicken rice', '2026-10-01', 5),
  expense('2', 'chicken  Rice', '2026-11-01', 6),
  expense('3', 'Rice cooker', '2026-12-01'),
  expense('4', 'Netflix', '2026-12-01'),
  expense('5', 'Groceries (FairPrice)', '2026-12-02'),
  expense('6', 'Café latte', '2026-12-03'),
];
const names = (query: string) => suggestExpenses(query, history).map(item => item.expense.name);

test('repeated names collapse to the latest expense', () => {
  const [first] = suggestExpenses('chick', history);
  assert.equal(first.expense.id, '2');
  assert.equal(first.count, 2);
});
test('names starting with the keyword come first, then whole words, then partial words', () => assert.deepEqual(names('rice'), ['Rice cooker', 'chicken  Rice', 'Groceries (FairPrice)']));
test('later words, partial words, word order and accents match', () => {
  assert.deepEqual(names('fairp'), ['Groceries (FairPrice)']);
  assert.deepEqual(names('flix'), ['Netflix']);
  assert.deepEqual(names('ri chi'), ['chicken  Rice']);
  assert.deepEqual(names('cafe'), ['Café latte']);
});
test('typos still find the nearest name', () => {
  assert.deepEqual(names('netflx'), ['Netflix']);
  assert.deepEqual(names('grocereis'), ['Groceries (FairPrice)']);
});
test('blank, punctuation-only and unrelated input suggest nothing', () => {
  for (const query of ['', '  ', '--', 'petrol']) assert.deepEqual(names(query), []);
});
test('results are limited', () => {
  assert.equal(suggestExpenses('item', Array.from({ length: 20 }, (_, i) => expense(`${i}`, `Item ${i}`, '2026-01-01'))).length, 6);
});
