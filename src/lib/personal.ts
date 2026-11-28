import { lensAmount, type Expense, type Group } from './domain';

export type PersonalExpense = Pick<Expense, 'id' | 'description' | 'amount' | 'category' | 'date'>;

export type SpendingEntry =
  | { source: 'personal'; expense: PersonalExpense }
  | { source: 'group'; expense: Expense; group: Group; share: number };

export function monthlySpending(personal: PersonalExpense[], groups: Group[], profileId: string, month: string) {
  const entries: SpendingEntry[] = personal
    .filter(expense => expense.date.startsWith(month))
    .map(expense => ({ source: 'personal', expense }));
  for (const group of groups) {
    for (const expense of group.expenses) {
      if (!expense.date.startsWith(month)) continue;
      const share = lensAmount(expense, 'consumption', profileId);
      if (share > 0) entries.push({ source: 'group', expense, group, share });
    }
  }
  return entries.sort((a, b) => b.expense.date.localeCompare(a.expense.date) || a.expense.description.localeCompare(b.expense.description));
}

export function spendingAmount(entry: SpendingEntry) {
  return entry.source === 'personal' ? entry.expense.amount : entry.share;
}
