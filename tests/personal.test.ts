import { expect, it } from 'vitest';
import { monthlySpending, spendingAmount } from '../src/lib/personal';
import type { Expense, Group } from '../src/lib/domain';

it('combines a private expense with the current group share in the selected month', () => {
  const privateExpense = { id: 'private', description: 'Lunch', amount: 1500, category: 'Food & drinks', date: '2026-11-02' };
  const bill: Expense = {
    id: 'bill', description: 'Trip dinner', amount: 10000, category: 'Food & drinks', date: '2026-11-03',
    splitType: 'EQUAL', excluded: false, splits: [{ memberId: 'me', paid: 10000, owed: 2500 }],
  };
  const group: Group = {
    id: 'trip', name: 'Trip', category: 'trip', currency: 'INR', members: [{ id: 'me', name: 'Me' }],
    audit: [], revision: 1,
    expenses: [
      bill,
      { ...bill, id: 'transfer', splitType: 'SETTLEMENT' },
      { ...bill, id: 'excluded', excluded: true },
      { ...bill, id: 'older', date: '2026-10-01' },
      { ...bill, id: 'unrelated', splits: [{ memberId: 'someone-else', paid: 10000, owed: 10000 }] },
      { ...bill, id: 'paid-for-friends', splits: [{ memberId: 'me', paid: 10000, owed: 0 }] },
    ],
  };
  const entries = monthlySpending([privateExpense], [group], 'me', '2026-11');
  expect(entries.map(entry => [entry.expense.id, spendingAmount(entry)])).toEqual([['bill', 2500], ['private', 1500]]);
  group.expenses = [{ ...bill, splits: [{ memberId: 'me', paid: 10000, owed: 4000 }] }];
  expect(spendingAmount(monthlySpending([privateExpense], [group], 'me', '2026-11')[0])).toBe(4000);
  group.expenses = [];
  expect(monthlySpending([privateExpense], [group], 'me', '2026-11').map(entry => entry.expense.id)).toEqual(['private']);
});
