import { expect, it } from 'vitest';
import { isIncome, monthlySpending, personalCsv, spendingAmount } from '../src/lib/personal';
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
  expect(personalCsv(entries)).toContain('"Group share","Trip","25.00"');
  group.expenses = [{ ...bill, splits: [{ memberId: 'me', paid: 10000, owed: 4000 }] }];
  expect(spendingAmount(monthlySpending([privateExpense], [group], 'me', '2026-11')[0])).toBe(4000);
  group.expenses = [];
  expect(monthlySpending([privateExpense], [group], 'me', '2026-11').map(entry => entry.expense.id)).toEqual(['private']);
});

it('schedules a monthly expense once and clips the day to the end of shorter months', () => {
  const recurring = { id: 'rent', description: 'Rent', amount: 100000, category: 'Rent', date: '2027-01-31',
    repeats_monthly: true, repeat_until: '2027-03-30' };
  const entries = (month: string) => monthlySpending([recurring], [], 'me', month).map(entry => entry.expense.date);
  expect(entries('2026-12')).toEqual([]);
  expect(entries('2027-01')).toEqual(['2027-01-31']);
  expect(entries('2027-02')).toEqual(['2027-02-28']);
  expect(entries('2027-03')).toEqual([]);
});

it('exports income and recurring expenses with spreadsheet-safe descriptions', () => {
  const income = { id: 'income', description: ' =1+1', amount: 50000, category: 'Salary', date: '2026-11-08', kind: 'income' as const };
  const recurring = { id: 'rent', description: 'Rent "monthly"', amount: 10000, category: 'Rent', date: '2026-10-01', repeats_monthly: true };
  const entries = monthlySpending([income, recurring], [], 'me', '2026-11');
  expect(entries.filter(isIncome)).toHaveLength(1);
  const csv = personalCsv(entries);
  expect(csv).toContain('"Income","\' =1+1","Salary","Private","","500.00"');
  expect(csv).toContain('"2026-11-01","Expense","Rent ""monthly""","Rent","Recurring","","100.00"');
});
