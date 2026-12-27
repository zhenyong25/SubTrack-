import test from 'node:test';
import assert from 'node:assert/strict';
import type { FinancialAccount } from '../types';
import { accountMatches, deleteFinancialAccount, loadFinancialAccounts, maskValue, relatedAccounts, saveFinancialAccount, validateAccount } from '../services/financialAccountService';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) } });
const now = '2026-12-01T00:00:00.000Z';
const bank: FinancialAccount = { id: 'a', name: 'Demo Bank', category: 'Bank', loginIds: ['000-111222-3'], password: 'dummy-secret', notes: 'hotline', cardIds: ['card'], cashAccountIds: [], linkedAccountIds: ['b'], createdAt: now, updatedAt: now };
const pass: FinancialAccount = { ...bank, id: 'b', name: 'Lounge Pass', category: 'Membership', loginIds: [], password: undefined, cardIds: [], linkedAccountIds: [] };

test('masks IDs, hiding short ones completely', () => {
  assert.equal(maskValue('000-111222-3'), '••••2-3');
  assert.equal(maskValue('1234567'), '••••');
});
test('search covers IDs and tags but never the password', () => {
  assert.ok(accountMatches(bank, '111222'));
  assert.ok(accountMatches(bank, 'demo visa', ['Visa ••1234']));
  assert.ok(!accountMatches(bank, 'dummy'));
});
test('links show from both sides', () => {
  assert.deepEqual(relatedAccounts(bank, [bank, pass]).map(item => item.id), ['b']);
  assert.deepEqual(relatedAccounts(pass, [bank, pass]).map(item => item.id), ['a']);
});
test('saves, edits in place, tidies and deletes', async () => {
  await saveFinancialAccount({ ...bank, name: ' Demo Bank ', loginIds: [' x ', 'x', ''], password: ' keep spaces ', linkedAccountIds: ['a', 'b'] });
  await saveFinancialAccount(pass); await saveFinancialAccount(pass);
  const items = await loadFinancialAccounts();
  assert.equal(items.length, 2);
  assert.deepEqual([items[0].name, items[0].loginIds, items[0].password, items[0].linkedAccountIds], ['Demo Bank', ['x'], ' keep spaces ', ['b']]);
  await deleteFinancialAccount('a');
  assert.deepEqual((await loadFinancialAccounts()).map(item => item.id), ['b']);
  assert.throws(() => validateAccount({ ...bank, name: ' ' }), /account name/);
});
