import type { Group, Profile } from './domain';
import type { CategoryBudget, PersonalAccount, PersonalExpense, PersonalTransfer } from './personal';

export type PersonalBackup = {
  expenses: PersonalExpense[];
  budgets: (CategoryBudget & { month: string })[];
  accounts: PersonalAccount[];
  transfers: PersonalTransfer[];
};
export type FaircrumbBackup = {
  format: 'faircrumb-backup';
  version: 1;
  exportedAt: string;
  profile: Profile;
  groups: Group[];
  pendingGroups: string[];
  personal: PersonalBackup;
};
type RestoreOperation =
  | { id: string; key: string; type: 'expense'; action: 'create'; record: PersonalExpense }
  | { id: string; key: string; type: 'budget'; month: string; category: string; amount: number }
  | { id: string; key: string; type: 'account'; action: 'save'; account: PersonalAccount }
  | { id: string; key: string; type: 'transfer'; transfer: PersonalTransfer };

export function readLocalPersonalBackup(profileId: string, demo: boolean): PersonalBackup {
  const expenses = new Map<string, PersonalExpense>();
  const accounts = new Map<string, PersonalAccount>();
  const transfers = new Map<string, PersonalTransfer>();
  const budgets = new Map<string, CategoryBudget & { month: string }>();
  try {
    const prefix = `faircrumb-personal-cache-${profileId}-`;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const month = key.slice(-7);
      const cache = JSON.parse(localStorage.getItem(key) || 'null');
      if (!cache || !Array.isArray(cache.expenses)) continue;
      for (const item of cache.expenses) if (item?.id) expenses.set(item.id, item);
      for (const item of cache.accounts || []) if (item?.id) accounts.set(item.id, item);
      for (const item of cache.transfers || []) if (item?.id) transfers.set(item.id, { ...item, kind: 'transfer' });
      for (const item of cache.budgets || []) if (item?.category) budgets.set(`${month}:${item.category}`, { ...item, month });
    }
    if (demo) {
      const read = <T>(key: string): T[] => {
        try { const value = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(value) ? value : []; } catch { return []; }
      };
      for (const item of read<PersonalExpense>('splitfree-demo-personal-v1')) if (item?.id) expenses.set(item.id, item);
      for (const item of read<PersonalAccount>('splitfree-demo-accounts-v1')) if (item?.id) accounts.set(item.id, item);
      for (const item of read<PersonalTransfer>('splitfree-demo-transfers-v1')) if (item?.id) transfers.set(item.id, item);
      for (const item of read<CategoryBudget & { month: string }>('splitfree-demo-budgets-v1')) if (item?.category && item?.month) budgets.set(`${item.month}:${item.category}`, item);
    }
  } catch { /* Return all records collected before malformed local data was encountered. */ }
  return { expenses: [...expenses.values()], budgets: [...budgets.values()], accounts: [...accounts.values()], transfers: [...transfers.values()] };
}

export function overlayPendingPersonal(profileId: string, source: PersonalBackup, local: PersonalBackup): PersonalBackup {
  const result: PersonalBackup = { expenses: [...source.expenses], budgets: [...source.budgets], accounts: [...source.accounts], transfers: [...source.transfers] };
  try {
    const queue = JSON.parse(localStorage.getItem(`faircrumb-personal-outbox-${profileId}`) || '[]');
    if (!Array.isArray(queue)) return result;
    for (const operation of queue) {
      if (operation.type === 'expense' && operation.record?.id) {
        result.expenses = result.expenses.filter(item => item.id !== operation.record.id);
        if (operation.action !== 'delete') result.expenses.push(local.expenses.find(item => item.id === operation.record.id) || operation.record);
      } else if (operation.type === 'budget') {
        result.budgets = result.budgets.filter(item => !(item.month === operation.month && item.category === operation.category));
        if (operation.amount !== null) result.budgets.push({ month: operation.month, category: operation.category, amount: operation.amount });
      } else if (operation.type === 'account' && operation.account?.id) {
        result.accounts = result.accounts.filter(item => item.id !== operation.account.id);
        if (operation.action !== 'delete') result.accounts.push(local.accounts.find(item => item.id === operation.account.id) || operation.account);
      } else if (operation.type === 'transfer' && operation.transfer?.id) {
        result.transfers = [...result.transfers.filter(item => item.id !== operation.transfer.id), local.transfers.find(item => item.id === operation.transfer.id) || operation.transfer];
      }
    }
  } catch { /* Keep the cloud snapshot if the local outbox cannot be read. */ }
  return result;
}

export function validateBackup(value: unknown, profileId: string): FaircrumbBackup {
  if (!value || typeof value !== 'object') throw new Error('This file is not a faircrumb backup.');
  const backup = value as Partial<FaircrumbBackup>;
  if (!backup.profile?.id || backup.profile.id !== profileId) throw new Error('This backup belongs to a different profile. Sign in to that profile to restore it.');
  if (!Array.isArray(backup.groups)) throw new Error('The backup does not contain a valid group list.');
  for (const group of backup.groups) {
    if (!group?.id || !group.name || !Array.isArray(group.members) || !Array.isArray(group.expenses)) throw new Error('The backup contains an invalid group.');
  }
  const personal = backup.personal || { expenses: [], budgets: [], accounts: [], transfers: [] };
  if (![personal.expenses, personal.budgets, personal.accounts, personal.transfers].every(Array.isArray)) throw new Error('The backup contains invalid Personal data.');
  for (const expense of personal.expenses as PersonalExpense[]) {
    if (!expense?.id || !expense.description || !Number.isSafeInteger(expense.amount) || expense.amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(expense.date)) throw new Error('The backup contains an invalid Personal transaction.');
  }
  for (const account of personal.accounts as PersonalAccount[]) {
    if (!account?.id || !account.name || !['bank', 'cash', 'credit'].includes(account.kind) || !Number.isSafeInteger(account.opening_balance)) throw new Error('The backup contains an invalid account.');
  }
  for (const transfer of personal.transfers as PersonalTransfer[]) {
    if (!transfer?.id || !transfer.from_account || !transfer.to_account || transfer.from_account === transfer.to_account || !Number.isSafeInteger(transfer.amount) || transfer.amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(transfer.date)) throw new Error('The backup contains an invalid transfer.');
  }
  for (const budget of personal.budgets as (CategoryBudget & { month: string })[]) {
    if (!budget?.category || !/^\d{4}-(0[1-9]|1[0-2])$/.test(budget.month) || !Number.isSafeInteger(budget.amount) || budget.amount <= 0) throw new Error('The backup contains an invalid category budget.');
  }
  return {
    format: 'faircrumb-backup', version: 1, exportedAt: backup.exportedAt || new Date().toISOString(),
    profile: backup.profile, groups: backup.groups, pendingGroups: Array.isArray(backup.pendingGroups) ? backup.pendingGroups : [],
    personal: { ...(personal as PersonalBackup), transfers: (personal.transfers as PersonalTransfer[]).map(transfer => ({ ...transfer, kind: 'transfer' })) },
  };
}

export function queueMissingPersonal(profileId: string, backup: PersonalBackup, existing: PersonalBackup): number {
  const key = `faircrumb-personal-outbox-${profileId}`;
  let queue: RestoreOperation[] = [];
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) queue = saved;
  } catch { /* Replace an unreadable outbox with only the requested restore operations. */ }
  const keys = new Set(queue.map(item => item.key));
  const accountIds = new Set(existing.accounts.map(item => item.id));
  const expenseIds = new Set(existing.expenses.map(item => item.id));
  const transferIds = new Set(existing.transfers.map(item => item.id));
  const budgetIds = new Set(existing.budgets.map(item => `${item.month}:${item.category}`));
  const additions: RestoreOperation[] = [];
  for (const account of backup.accounts) if (!accountIds.has(account.id) && !keys.has(`account:${account.id}`)) additions.push({ id: crypto.randomUUID(), key: `account:${account.id}`, type: 'account', action: 'save', account });
  for (const expense of backup.expenses) if (!expenseIds.has(expense.id) && !keys.has(`expense:${expense.id}`)) additions.push({ id: crypto.randomUUID(), key: `expense:${expense.id}`, type: 'expense', action: 'create', record: expense });
  for (const transfer of backup.transfers) if (!transferIds.has(transfer.id) && !keys.has(`transfer:${transfer.id}`)) additions.push({ id: crypto.randomUUID(), key: `transfer:${transfer.id}`, type: 'transfer', transfer: { ...transfer, kind: 'transfer' } });
  for (const budget of backup.budgets) {
    const budgetKey = `${budget.month}:${budget.category}`;
    const operationKey = `budget:${budget.month}:${budget.category}`;
    if (!budgetIds.has(budgetKey) && !keys.has(operationKey)) additions.push({ id: crypto.randomUUID(), key: operationKey, type: 'budget', month: budget.month, category: budget.category, amount: budget.amount });
  }
  if (additions.length) localStorage.setItem(key, JSON.stringify([...queue, ...additions]));
  return additions.length;
}

export function mergeDemoPersonal(backup: PersonalBackup, existing: PersonalBackup): number {
  const put = <T extends { id: string }>(key: string, current: T[], incoming: T[]) => {
    const known = new Set(current.map(item => item.id));
    const missing = incoming.filter(item => !known.has(item.id));
    localStorage.setItem(key, JSON.stringify([...current, ...missing]));
    return missing.length;
  };
  let count = put('splitfree-demo-accounts-v1', existing.accounts, backup.accounts);
  count += put('splitfree-demo-personal-v1', existing.expenses, backup.expenses);
  count += put('splitfree-demo-transfers-v1', existing.transfers, backup.transfers);
  const budgets = new Map(existing.budgets.map(item => [`${item.month}:${item.category}`, item]));
  const before = budgets.size;
  for (const budget of backup.budgets) if (!budgets.has(`${budget.month}:${budget.category}`)) budgets.set(`${budget.month}:${budget.category}`, budget);
  localStorage.setItem('splitfree-demo-budgets-v1', JSON.stringify([...budgets.values()]));
  return count + budgets.size - before;
}
