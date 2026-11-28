import { useEffect, useState } from 'react';
import type { PersonalExpense } from './personal';
import { supabase } from './supabase';

const columns = 'id, description, amount, category, date';
const demoKey = 'splitfree-demo-personal-v1';

function readDemo(): PersonalExpense[] {
  try {
    const value = JSON.parse(localStorage.getItem(demoKey) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

async function fetchMonth(profileId: string, month: string, signal: AbortSignal) {
  const nextMonth = new Date(month + '-01T00:00:00Z');
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1, 0);
  const until = nextMonth.toISOString().slice(0, 10);
  const expenses: PersonalExpense[] = [];
  const batch = 500;
  while (!signal.aborted) {
    const { data, error } = await supabase!.from('personal_expenses').select(columns)
      .eq('profile_id', profileId).gte('date', month + '-01').lte('date', until)
      .order('date', { ascending: false }).order('id')
      .range(expenses.length, expenses.length + batch - 1).abortSignal(signal);
    if (error) throw error;
    expenses.push(...data);
    if (data.length < batch) break;
  }
  return expenses;
}

export function usePersonalExpenses(profileId: string, demo: boolean, online: boolean, month: string) {
  const [demoExpenses, setDemoExpenses] = useState(() => demo ? readDemo() : []);
  const [remote, setRemote] = useState<{ key: string; expenses: PersonalExpense[]; error?: string }>();
  const [version, setVersion] = useState(0);
  const key = `${profileId}:${month}`;

  useEffect(() => {
    if (demo || !supabase || !online) return;
    let request: AbortController | undefined;
    const refresh = () => {
      request?.abort();
      const current = new AbortController();
      request = current;
      void fetchMonth(profileId, month, current.signal)
        .then(expenses => { if (!current.signal.aborted) setRemote({ key, expenses }); })
        .catch(error => {
          if (!current.signal.aborted) setRemote(old => ({ key, expenses: old?.key === key ? old.expenses : [], error: error.message }));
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
      const next = readDemo().filter(item => item.id !== expense.id);
      if (action !== 'delete') next.push(expense);
      localStorage.setItem(demoKey, JSON.stringify(next));
      setDemoExpenses(next);
      return;
    }
    if (!online || !navigator.onLine || !supabase) throw new Error('Connect to the internet to change personal expenses.');
    const table = supabase.from('personal_expenses');
    const { id, ...fields } = expense;
    const query = action === 'create' ? table.insert({ id, profile_id: profileId, ...fields })
      : action === 'edit' ? table.update(fields).eq('profile_id', profileId).eq('id', id)
      : table.delete().eq('profile_id', profileId).eq('id', id);
    const { data, error } = await query.select(columns).maybeSingle();
    if (error) throw error;
    if (!data && action !== 'delete') throw new Error('This expense is no longer available.');
    setRemote(previous => {
      if (previous?.key !== key) return previous;
      const next = previous.expenses.filter(item => item.id !== id);
      if (data && action !== 'delete' && data.date.startsWith(month)) next.push(data);
      return { key, expenses: next };
    });
    setVersion(v => v + 1);
  }

  const current = remote?.key === key ? remote : undefined;
  return {
    expenses: demo ? demoExpenses : current?.expenses ?? [],
    loading: !demo && online && !!supabase && !current,
    error: !demo ? current?.error : undefined,
    retry: () => setVersion(v => v + 1),
    change,
  };
}
