import { csvRows, lensAmount, type Expense, type Group } from './domain';

export type PersonalExpense = Pick<Expense, 'id' | 'description' | 'amount' | 'category' | 'date'> & {
  kind?: 'expense' | 'income';
  repeats_monthly?: boolean;
  repeat_until?: string | null;
  account_id?: string | null;
};
export type PersonalAccount = { id: string; name: string; kind: 'bank' | 'cash' | 'credit'; opening_balance: number };
export type PersonalTransfer = { id: string; from_account: string; to_account: string; amount: number; date: string; description: string; kind: 'transfer' };
export type AccountRecord = PersonalAccount & { balance: number };
export type CategoryBudget = { category: string; amount: number };
export const personalExpenseCategories = ['Food & drinks', 'Travel', 'Stay', 'Groceries', 'Rent', 'Utilities', 'Transport', 'Health & medical', 'Shopping', 'Entertainment', 'Education', 'Insurance', 'Personal care', 'Subscriptions', 'Home maintenance', 'Gym Fees', 'Sports', 'Gym Essentials', 'Investments', 'SIP', 'Other'];
export const incomeCategories = ['Salary', 'Freelance', 'Business income', 'Interest', 'Dividends', 'Rental income', 'Pension', 'Cashback', 'Other income'];

export function monthEnd(month: string) {
  const end = new Date(month + '-01T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return end.toISOString().slice(0, 10);
}

function occurrence(expense: PersonalExpense, month: string): PersonalExpense | null {
  if (!expense.repeats_monthly) return expense.date.startsWith(month + '-') ? expense : null;
  const day = Math.min(Number(monthEnd(month).slice(-2)), Number(expense.date.slice(-2)));
  const date = month + '-' + String(day).padStart(2, '0');
  return date < expense.date || (expense.repeat_until && date > expense.repeat_until) ? null : { ...expense, date };
}

export type SpendingEntry =
  | { source: 'personal'; expense: PersonalExpense; account?: PersonalAccount }
  | { source: 'transfer'; transfer: PersonalTransfer; expense: PersonalExpense; fromAccount?: PersonalAccount; toAccount?: PersonalAccount }
  | { source: 'group'; expense: Expense; group: Group; share: number };

export function accountRecords(accounts: PersonalAccount[], expenses: PersonalExpense[], transfers: PersonalTransfer[]): AccountRecord[] {
  const today = new Date().toISOString().slice(0, 10);
  return accounts.map(account => {
    let balance = account.opening_balance;
    for (const expense of expenses) {
      if (expense.account_id !== account.id) continue;
      const factor = account.kind === 'credit' ? 1 : -1;
      if (expense.repeats_monthly) {
        const start = expense.date.slice(0, 7);
        const end = new Date().toISOString().slice(0, 7);
        for (let month = start; month <= end; month = nextMonth(month)) {
          const item = occurrence(expense, month);
          if (item) balance += (expense.kind === 'income' ? -factor : factor) * expense.amount;
        }
      } else if (expense.date <= today) balance += (expense.kind === 'income' ? -factor : factor) * expense.amount;
    }
    for (const transfer of transfers) {
      if (transfer.date > today) continue;
      if (transfer.from_account === account.id) balance -= account.kind === 'credit' ? -transfer.amount : transfer.amount;
      if (transfer.to_account === account.id) balance += account.kind === 'credit' ? -transfer.amount : transfer.amount;
    }
    return { ...account, balance };
  });
}

function nextMonth(month: string) {
  const date = new Date(month + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7);
}

export function monthlySpending(personal: PersonalExpense[], groups: Group[], profileId: string, month: string, accounts: PersonalAccount[] = [], transfers: PersonalTransfer[] = []) {
  const entries: SpendingEntry[] = personal
    .flatMap(record => {
      const expense = occurrence(record, month);
      return expense ? [{ source: 'personal' as const, expense, account: accounts.find(account => account.id === expense.account_id) }] : [];
    });
  entries.push(...transfers.filter(transfer => transfer.date.startsWith(month + '-')).map(transfer => ({ source: 'transfer' as const, transfer,
    expense: { id: transfer.id, description: transfer.description, amount: transfer.amount, category: '', date: transfer.date },
    fromAccount: accounts.find(account => account.id === transfer.from_account), toAccount: accounts.find(account => account.id === transfer.to_account) })));
  for (const group of groups) {
    for (const expense of group.expenses) {
      if (!expense.date.startsWith(month + '-')) continue;
      const share = lensAmount(expense, 'consumption', profileId);
      if (share > 0) entries.push({ source: 'group', expense, group, share });
    }
  }
  return entries.sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || labelOf(a).localeCompare(labelOf(b)));
}

export function dateOf(entry: SpendingEntry) { return entry.source === 'transfer' ? entry.transfer.date : entry.expense.date; }
export function labelOf(entry: SpendingEntry) { return entry.source === 'transfer' ? entry.transfer.description : entry.expense.description; }
export function spendingAmount(entry: SpendingEntry) {
  return entry.source === 'personal' ? entry.expense.amount : entry.source === 'transfer' ? 0 : entry.share;
}

export function isIncome(entry: SpendingEntry) {
  return entry.source === 'personal' && entry.expense.kind === 'income';
}

export function personalCsv(entries: SpendingEntry[]) {
  return csvRows([
    ['Date', 'Type', 'Description', 'Category', 'Source', 'Group', 'Amount (INR)'],
    ...entries.map(entry => [
      dateOf(entry),
      entry.source === 'transfer' ? 'Transfer' : isIncome(entry) ? 'Income' : 'Expense',
      labelOf(entry),
      entry.source === 'transfer' ? '' : entry.expense.category,
      entry.source === 'group' ? 'Group share' : entry.source === 'transfer' ? 'Transfer' : entry.expense.repeats_monthly ? 'Recurring' : 'Private',
      entry.source === 'group' ? entry.group.name : '',
      ((entry.source === 'transfer' ? entry.transfer.amount : spendingAmount(entry)) / 100).toFixed(2),
    ]),
  ]);
}
