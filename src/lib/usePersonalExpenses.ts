import { useCallback, useEffect, useRef, useState } from 'react';
import { monthEnd, type CategoryBudget, type PersonalAccount, type PersonalTransfer, type PersonalExpense } from './personal';
import { supabase } from './supabase';

const columns = 'id, description, amount, category, date, kind, repeats_monthly, repeat_until, account_id';
const demoExpensesKey = 'splitfree-demo-personal-v1';
const demoAccountsKey = 'splitfree-demo-accounts-v1';
const demoTransfersKey = 'splitfree-demo-transfers-v1';
const demoBudgetsKey = 'splitfree-demo-budgets-v1';
type SavedBudget = CategoryBudget & { month: string };
type PersonalData = { expenses: PersonalExpense[]; budgets: CategoryBudget[]; accounts: PersonalAccount[]; transfers: PersonalTransfer[] };
type PersonalOperation =
  | { id: string; key: string; type: 'expense'; action: 'create' | 'edit' | 'delete'; record: PersonalExpense }
  | { id: string; key: string; type: 'budget'; month: string; category: string; amount: number | null }
  | { id: string; key: string; type: 'account'; action: 'save' | 'delete'; account: PersonalAccount }
  | { id: string; key: string; type: 'transfer'; transfer: PersonalTransfer };
type NewPersonalOperation =
  | { key: string; type: 'expense'; action: 'create' | 'edit' | 'delete'; record: PersonalExpense }
  | { key: string; type: 'budget'; month: string; category: string; amount: number | null }
  | { key: string; type: 'account'; action: 'save' | 'delete'; account: PersonalAccount }
  | { key: string; type: 'transfer'; transfer: PersonalTransfer };
const emptyPersonalData = (): PersonalData => ({ expenses: [], budgets: [], accounts: [], transfers: [] });
const cacheKey = (profileId: string, month: string) => `faircrumb-personal-cache-${profileId}-${month}`;
const outboxKey = (profileId: string) => `faircrumb-personal-outbox-${profileId}`;

function readDemo<T>(key: string): T[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function readCache(key: string): PersonalData | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value && Array.isArray(value.expenses) && Array.isArray(value.accounts) ? value : undefined;
  } catch { return undefined; }
}

function readOutbox(profileId: string): PersonalOperation[] {
  try {
    const value = JSON.parse(localStorage.getItem(outboxKey(profileId)) || '[]');
    return Array.isArray(value) ? value : [];
  } catch { return []; }
}

function applyOperations(data: PersonalData, operations: PersonalOperation[], month: string): PersonalData {
  const next = { ...data, expenses: [...data.expenses], budgets: [...data.budgets], accounts: [...data.accounts], transfers: [...data.transfers] };
  for (const operation of operations) {
    if (operation.type === 'expense') {
      next.expenses = next.expenses.filter(item => item.id !== operation.record.id);
      if (operation.action !== 'delete') next.expenses.push(operation.record);
    } else if (operation.type === 'budget' && operation.month === month) {
      next.budgets = next.budgets.filter(item => item.category !== operation.category);
      if (operation.amount !== null) next.budgets.push({ category: operation.category, amount: operation.amount });
    } else if (operation.type === 'account') {
      next.accounts = next.accounts.filter(item => item.id !== operation.account.id);
      if (operation.action === 'save') next.accounts.push(operation.account);
    } else if (operation.type === 'transfer') {
      next.transfers = [...next.transfers.filter(item => item.id !== operation.transfer.id), operation.transfer];
    }
  }
  return next;
}

async function fetchExpenses(profileId: string, month: string, recurring: boolean, signal: AbortSignal) {
  const expenses: PersonalExpense[] = [];
  const batch = 500;
  const until = monthEnd(month);
  while (!signal.aborted) {
    let query = supabase!.from('personal_expenses').select(columns)
      .eq('profile_id', profileId).eq('repeats_monthly', recurring).order('id');
    if (!recurring) query = query.gte('date', month + '-01').lte('date', until);
    const { data, error } = await query.range(expenses.length, expenses.length + batch - 1).abortSignal(signal);
    if (error) throw error;
    expenses.push(...data);
    if (data.length < batch) break;
  }
  return expenses;
}

async function fetchData(profileId: string, month: string, signal: AbortSignal): Promise<PersonalData> {
  const [expenses, recurring, ledger, budgets, accounts, transfers] = await Promise.all([
    fetchExpenses(profileId, month, false, signal),
    fetchExpenses(profileId, month, true, signal),
    supabase!.from('personal_expenses').select(columns).eq('profile_id', profileId).not('account_id', 'is', null).abortSignal(signal),
    supabase!.from('personal_budgets').select('category, amount')
      .eq('profile_id', profileId).eq('month', month + '-01').abortSignal(signal),
    supabase!.from('personal_accounts').select('id,name,kind,opening_balance').eq('profile_id', profileId).order('created_at').abortSignal(signal),
    supabase!.from('personal_transfers').select('id,from_account,to_account,amount,date,description').eq('profile_id', profileId).abortSignal(signal),
  ]);
  if (ledger.error) throw ledger.error;
  if (budgets.error) throw budgets.error;
  if (accounts.error) throw accounts.error;
  if (transfers.error) throw transfers.error;
  const allExpenses = new Map([...expenses, ...recurring, ...ledger.data].map(item => [item.id, item]));
  return { expenses: [...allExpenses.values()], budgets: budgets.data, accounts: accounts.data,
    transfers: transfers.data.map(transfer => ({ ...transfer, kind: 'transfer' as const })) };
}

export function usePersonalExpenses(profileId: string, demo: boolean, online: boolean, month: string) {
  const [demoExpenses, setDemoExpenses] = useState(() => demo ? readDemo<PersonalExpense>(demoExpensesKey) : []);
  const [demoAccounts, setDemoAccounts] = useState(() => demo ? readDemo<PersonalAccount>(demoAccountsKey) : []);
  const [demoTransfers, setDemoTransfers] = useState(() => demo ? readDemo<PersonalTransfer>(demoTransfersKey) : []);
  const [demoBudgets, setDemoBudgets] = useState(() => demo ? readDemo<SavedBudget>(demoBudgetsKey) : []);
  const [remote, setRemote] = useState<{ key: string; data?: PersonalData; error?: string }>();
  const [localCache, setLocalCache] = useState<{ key: string; data?: PersonalData }>(() => ({ key: `${profileId}:${month}`, data: readCache(cacheKey(profileId, month)) }));
  const [outbox, setOutbox] = useState<PersonalOperation[]>(() => readOutbox(profileId));
  const [outboxError, setOutboxError] = useState('');
  const flushing = useRef(false);
  const [retryCount, setRetryCount] = useState(0);
  const [version, setVersion] = useState(0);
  const key = `${profileId}:${month}`;
  const operationStorageKey = outboxKey(profileId);

  useEffect(() => {
    setLocalCache({ key, data: readCache(cacheKey(profileId, month)) });
    setRemote(undefined);
  }, [profileId, month, key]);
  useEffect(() => { setOutbox(readOutbox(profileId)); }, [profileId]);

  const currentRemote = remote?.key === key ? remote : undefined;
  const cached = localCache.key === key ? localCache.data : undefined;
  const baseData = currentRemote?.data ?? cached;
  const visibleData = applyOperations(baseData ?? emptyPersonalData(), outbox, month);

  function persistOptimistic(operation: PersonalOperation) {
    const updated = applyOperations(baseData ?? emptyPersonalData(), [operation], month);
    try {
      localStorage.setItem(cacheKey(profileId, month), JSON.stringify(updated));
      setLocalCache({ key, data: updated });
    } catch {
      throw new Error('Could not save this change on this device. Free storage and try again.');
    }
  }

  function enqueue(operation: NewPersonalOperation) {
    const nextOperation = { ...operation, id: crypto.randomUUID() } as PersonalOperation;
    const currentQueue = readOutbox(profileId);
    const previous = currentQueue.find(item => item.key === nextOperation.key);
    if (nextOperation.type === 'expense' && nextOperation.action === 'edit' && previous?.type === 'expense' && previous.action === 'create') nextOperation.action = 'create';
    const nextQueue = [...currentQueue.filter(item => item.key !== nextOperation.key), nextOperation];
    try { localStorage.setItem(operationStorageKey, JSON.stringify(nextQueue)); }
    catch { throw new Error('Could not queue this change on this device. Free storage and try again.'); }
    setOutbox(nextQueue);
    setOutboxError('');
    persistOptimistic(nextOperation);
  }

  const flushOutbox = useCallback(async () => {
    if (demo || !online || !navigator.onLine || !supabase || flushing.current) return;
    flushing.current = true;
    let succeeded = false;
    let failures: string[] = [];
    try {
      for (const operation of readOutbox(profileId)) {
        try {
          if (operation.type === 'expense') {
            if (operation.action === 'delete') {
              const { error } = await supabase.from('personal_expenses').delete().eq('profile_id', profileId).eq('id', operation.record.id);
              if (error) throw error;
            } else {
              const { id, kind, repeats_monthly, ...fields } = operation.record;
              const table = supabase.from('personal_expenses');
              if (operation.action === 'create') {
                const { data, error } = await table.update(fields).eq('profile_id', profileId).eq('id', id).select('id').maybeSingle();
                if (error) throw error;
                if (!data) {
                  const { error: insertError } = await table.insert({ id, profile_id: profileId, kind, repeats_monthly, ...fields });
                  if (insertError) throw insertError;
                }
              } else {
                const { data, error } = await table.update(fields).eq('profile_id', profileId).eq('id', id).select('id').maybeSingle();
                if (error) throw error;
                if (!data) throw new Error('This transaction no longer exists in the cloud. Keep the local copy and review it before retrying.');
              }
            }
          } else if (operation.type === 'budget') {
            const date = operation.month + '-01';
            const result = operation.amount === null
              ? await supabase.from('personal_budgets').delete().eq('profile_id', profileId).eq('month', date).eq('category', operation.category)
              : await supabase.from('personal_budgets').upsert({ profile_id: profileId, month: date, category: operation.category, amount: operation.amount }, { onConflict: 'profile_id,month,category' });
            if (result.error) throw result.error;
          } else if (operation.type === 'account') {
            if (operation.action === 'delete') {
              const { error } = await supabase.rpc('delete_personal_account', { p_account: operation.account.id });
              if (error && !error.message.includes('Account not found')) throw error;
            } else {
              const { error } = await supabase.from('personal_accounts').upsert({ ...operation.account, profile_id: profileId }, { onConflict: 'id' });
              if (error) throw error;
            }
          } else {
            const { kind: _kind, ...fields } = operation.transfer;
            const { error } = await supabase.from('personal_transfers').upsert({ ...fields, profile_id: profileId }, { onConflict: 'id' });
            if (error) throw error;
          }
          const latestQueue = readOutbox(profileId).filter(item => item.id !== operation.id);
          localStorage.setItem(operationStorageKey, JSON.stringify(latestQueue));
          setOutbox(latestQueue);
          succeeded = true;
        } catch (error) {
          failures.push((error as { message?: string })?.message || 'A personal change could not sync.');
        }
      }
      setOutboxError(failures[0] || '');
      if (succeeded) setVersion(value => value + 1);
    } finally {
      flushing.current = false;
    }
  }, [demo, online, profileId, operationStorageKey]);

  useEffect(() => { if (outbox.length) void flushOutbox(); }, [outbox, retryCount, flushOutbox]);

  useEffect(() => {
    if (demo || !supabase || !online) return;
    let request: AbortController | undefined;
    const refresh = () => {
      request?.abort();
      const current = new AbortController();
      request = current;
      void fetchData(profileId, month, current.signal)
        .then(data => {
          if (current.signal.aborted) return;
          try { localStorage.setItem(cacheKey(profileId, month), JSON.stringify(data)); } catch { /* The cloud remains the source of truth when device storage is full. */ }
          setLocalCache({ key, data });
          setRemote({ key, data });
        })
        .catch(error => {
          if (!current.signal.aborted) setRemote(old => ({ key, data: old?.key === key ? old.data : undefined, error: error.message }));
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      request?.abort();
      window.removeEventListener('focus', refresh);
    };
  }, [demo, online, profileId, month, key, version]);

  async function change(expense: PersonalExpense, action: 'create' | 'edit' | 'delete') {
    if (demo) {
      const next = [...readDemo<PersonalExpense>(demoExpensesKey).filter(old => old.id !== expense.id), ...(action === 'delete' ? [] : [expense])];
      localStorage.setItem(demoExpensesKey, JSON.stringify(next));
      setDemoExpenses(next);
      return;
    }
    if (!supabase) throw new Error('Personal syncing is unavailable without a cloud connection.');
    enqueue({ key: `expense:${expense.id}`, type: 'expense', action, record: expense });
  }

  async function saveBudget(category: string, amount: number | null) {
    if (demo) {
      const next = [...readDemo<SavedBudget>(demoBudgetsKey).filter(budget => !(budget.month === month && budget.category === category)), ...(amount === null ? [] : [{ month, category, amount }])];
      localStorage.setItem(demoBudgetsKey, JSON.stringify(next));
      setDemoBudgets(next);
      return;
    }
    if (!supabase) throw new Error('Personal syncing is unavailable without a cloud connection.');
    enqueue({ key: `budget:${month}:${category}`, type: 'budget', month, category, amount });
  }


  async function saveAccount(account: PersonalAccount) {
    if (demo) { const next = [...readDemo<PersonalAccount>(demoAccountsKey).filter(item => item.id !== account.id), account]; localStorage.setItem(demoAccountsKey, JSON.stringify(next)); setDemoAccounts(next); return; }
    if (!supabase) throw new Error('Personal syncing is unavailable without a cloud connection.');
    enqueue({ key: `account:${account.id}`, type: 'account', action: 'save', account });
  }
  async function deleteAccount(id: string) {
    if (demo) {
      const hasExpense = readDemo<PersonalExpense>(demoExpensesKey).some(item => item.account_id === id);
      const hasTransfer = readDemo<PersonalTransfer>(demoTransfersKey).some(item => item.from_account === id || item.to_account === id);
      if (hasExpense || hasTransfer) throw new Error('Move or remove this account’s transactions before deleting it.');
      const next = readDemo<PersonalAccount>(demoAccountsKey).filter(item => item.id !== id);
      localStorage.setItem(demoAccountsKey, JSON.stringify(next)); setDemoAccounts(next); return;
    }
    if (!supabase) throw new Error('Personal syncing is unavailable without a cloud connection.');
    if (visibleData.expenses.some(item => item.account_id === id) || visibleData.transfers.some(item => item.from_account === id || item.to_account === id)) throw new Error('Move or remove this account’s transactions before deleting it.');
    const account = visibleData.accounts.find(item => item.id === id);
    if (!account) return;
    enqueue({ key: `account:${id}`, type: 'account', action: 'delete', account });
  }
  async function saveTransfer(transfer: PersonalTransfer) {
    if (demo) { const next = [...readDemo<PersonalTransfer>(demoTransfersKey).filter(item => item.id !== transfer.id), transfer]; localStorage.setItem(demoTransfersKey, JSON.stringify(next)); setDemoTransfers(next); return; }
    if (!supabase) throw new Error('Personal syncing is unavailable without a cloud connection.');
    enqueue({ key: `transfer:${transfer.id}`, type: 'transfer', transfer });
  }
  return {
    expenses: demo ? demoExpenses : visibleData.expenses,
    accounts: demo ? demoAccounts : visibleData.accounts,
    transfers: demo ? demoTransfers : visibleData.transfers,
    saveAccount, deleteAccount, saveTransfer,
    budgets: demo ? demoBudgets.filter(budget => budget.month === month) : visibleData.budgets,
    loading: !demo && online && !!supabase && !currentRemote && !cached,
    available: demo || !!baseData || (!online && !!supabase),
    canEdit: demo || !!supabase,
    error: !demo ? outboxError || currentRemote?.error : undefined,
    pending: demo ? 0 : outbox.length,
    retry: () => { setVersion(v => v + 1); setRetryCount(v => v + 1); },
    saveBudget,
    change,
  };
}
