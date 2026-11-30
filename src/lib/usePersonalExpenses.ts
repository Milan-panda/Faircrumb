import { useEffect, useState } from 'react';
import { monthEnd, type CategoryBudget, type PersonalAccount, type PersonalTransfer, type PersonalExpense } from './personal';
import { supabase } from './supabase';

const columns = 'id, description, amount, category, date, kind, repeats_monthly, repeat_until, account_id';
const demoExpensesKey = 'splitfree-demo-personal-v1';
const demoAccountsKey = 'splitfree-demo-accounts-v1';
const demoTransfersKey = 'splitfree-demo-transfers-v1';
const demoBudgetsKey = 'splitfree-demo-budgets-v1';
type SavedBudget = CategoryBudget & { month: string };
type PersonalData = { expenses: PersonalExpense[]; budgets: CategoryBudget[]; accounts: PersonalAccount[]; transfers: PersonalTransfer[] };

function readDemo<T>(key: string): T[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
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
  const [version, setVersion] = useState(0);
  const key = `${profileId}:${month}`;

  useEffect(() => {
    if (demo || !supabase || !online) return;
    let request: AbortController | undefined;
    const refresh = () => {
      request?.abort();
      const current = new AbortController();
      request = current;
      void fetchData(profileId, month, current.signal)
        .then(data => { if (!current.signal.aborted) setRemote({ key, data }); })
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
    const update = (items: PersonalExpense[], item: PersonalExpense | null) => [
      ...items.filter(old => old.id !== expense.id), ...(item ? [item] : []),
    ];
    if (demo) {
      const next = update(readDemo<PersonalExpense>(demoExpensesKey), action === 'delete' ? null : expense);
      localStorage.setItem(demoExpensesKey, JSON.stringify(next));
      setDemoExpenses(next);
      return;
    }
    if (!online || !navigator.onLine || !supabase) throw new Error('Connect to the internet to change personal transactions.');
    const table = supabase.from('personal_expenses');
    const { id, kind, repeats_monthly, ...fields } = expense;
    const query = action === 'create' ? table.insert({ id, profile_id: profileId, kind, repeats_monthly, ...fields })
      : action === 'edit' ? table.update(fields).eq('profile_id', profileId).eq('id', id)
      : table.delete().eq('profile_id', profileId).eq('id', id);
    const { data, error } = await query.select(columns).maybeSingle();
    if (error) throw error;
    if (!data && action !== 'delete') throw new Error('This transaction is no longer available.');
    const inView = action !== 'delete' && data && (data.repeats_monthly || data.date.startsWith(month + '-'));
    setRemote(previous => previous?.key === key && previous.data
      ? { ...previous, data: { ...previous.data, expenses: update(previous.data.expenses, inView ? data : null) } }
      : previous);
    setVersion(v => v + 1);
  }

  async function saveBudget(category: string, amount: number | null) {
    const update = <T extends CategoryBudget>(budgets: T[], replacement: T | null, matches: (budget: T) => boolean) =>
      [...budgets.filter(budget => !matches(budget)), ...(replacement ? [replacement] : [])];
    if (demo) {
      const next = update(readDemo<SavedBudget>(demoBudgetsKey), amount === null ? null : { month, category, amount },
        budget => budget.month === month && budget.category === category);
      localStorage.setItem(demoBudgetsKey, JSON.stringify(next));
      setDemoBudgets(next);
      return;
    }
    if (!online || !navigator.onLine || !supabase) throw new Error('Connect to the internet to change category budgets.');
    const table = supabase.from('personal_budgets');
    const date = month + '-01';
    const next = amount === null ? null : { category, amount };
    const { error } = next
      ? await table.upsert({ profile_id: profileId, month: date, ...next }, { onConflict: 'profile_id,month,category' })
      : await table.delete().eq('profile_id', profileId).eq('month', date).eq('category', category);
    if (error) throw error;
    setRemote(previous => previous?.key === key && previous.data
      ? { ...previous, data: { ...previous.data, budgets: update(previous.data.budgets, next, budget => budget.category === category) } }
      : previous);
    setVersion(v => v + 1);
  }


  async function saveAccount(account: PersonalAccount) {
    if (demo) { const next = [...readDemo<PersonalAccount>(demoAccountsKey).filter(item => item.id !== account.id), account]; localStorage.setItem(demoAccountsKey, JSON.stringify(next)); setDemoAccounts(next); return; }
    if (!online || !supabase) throw new Error('Connect to add an account.');
    const { error } = await supabase.from('personal_accounts').upsert({ ...account, profile_id: profileId });
    if (error) throw error;
    setVersion(v => v + 1);
  }
  async function deleteAccount(id: string) {
    if (demo) {
      const hasExpense = readDemo<PersonalExpense>(demoExpensesKey).some(item => item.account_id === id);
      const hasTransfer = readDemo<PersonalTransfer>(demoTransfersKey).some(item => item.from_account === id || item.to_account === id);
      if (hasExpense || hasTransfer) throw new Error('Move or remove this account’s transactions before deleting it.');
      const next = readDemo<PersonalAccount>(demoAccountsKey).filter(item => item.id !== id);
      localStorage.setItem(demoAccountsKey, JSON.stringify(next)); setDemoAccounts(next); return;
    }
    if (!online || !supabase) throw new Error('Connect to remove an account.');
    const { error } = await supabase.rpc('delete_personal_account', { p_account: id });
    if (error) throw error;
    setVersion(v => v + 1);
  }
  async function saveTransfer(transfer: PersonalTransfer) {
    if (demo) { const next = [...readDemo<PersonalTransfer>(demoTransfersKey).filter(item => item.id !== transfer.id), transfer]; localStorage.setItem(demoTransfersKey, JSON.stringify(next)); setDemoTransfers(next); return; }
    if (!online || !supabase) throw new Error('Connect to record a transfer.');
    const { kind: _kind, ...fields } = transfer;
    const { error } = await supabase.from('personal_transfers').upsert({ ...fields, profile_id: profileId });
    if (error) throw error;
    setVersion(v => v + 1);
  }
  const current = remote?.key === key ? remote : undefined;
  return {
    expenses: demo ? demoExpenses : current?.data?.expenses ?? [],
    accounts: demo ? demoAccounts : current?.data?.accounts ?? [],
    transfers: demo ? demoTransfers : current?.data?.transfers ?? [],
    saveAccount, deleteAccount, saveTransfer,
    budgets: demo ? demoBudgets.filter(budget => budget.month === month) : current?.data?.budgets ?? [],
    loading: !demo && online && !!supabase && !current,
    available: demo || !!current?.data,
    error: !demo ? current?.error : undefined,
    retry: () => setVersion(v => v + 1),
    saveBudget,
    change,
  };
}
