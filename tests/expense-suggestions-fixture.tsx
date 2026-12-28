import React from 'react';
import { createRoot } from 'react-dom/client';
import AddExpense from '../components/AddExpense';
import AddIncome from '../components/AddIncome';
import AddSubscription from '../components/AddSubscription';
import type { Expense, PaymentCard } from '../types';

const card = { id: 'card1', name: 'DBS Live Fresh', type: 'Visa', kind: 'Credit', last4Digits: '1234' } as PaymentCard;
const past = (id: string, name: string, amount: number, category: string, extra: Partial<Expense> = {}): Expense => ({ id, name, amount, currency: 'SGD', expenseDate: '2026-12-01', category, color: '#f97316', ...extra });
const expenses = [
  past('1', 'Netflix', 15.98, 'Entertainment', { currency: 'USD', linkedCardId: 'card1' }),
  past('2', 'Chicken rice', 5, 'Food'), past('3', 'Chicken rice', 6, 'Food', { expenseDate: '2026-12-05' }), past('4', 'Chips', 3, 'Food'),
];
const editing = location.search === '?edit' ? expenses[3] : undefined;
const noop = () => undefined;
const form = location.search === '?income' ? <AddIncome onSave={noop} onCancel={noop} />
  : location.search === '?subscription' ? <AddSubscription savedCards={[card]} onSave={noop} onCancel={noop} />
  : <AddExpense cards={[card]} expenses={expenses} initialData={editing} onCancel={() => undefined} onSave={saved => { (window as any).saved = saved; }} />;
createRoot(document.getElementById('root')!).render(form);
