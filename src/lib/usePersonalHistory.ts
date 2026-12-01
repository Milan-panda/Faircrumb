import { useEffect, useState } from 'react';
import type { PersonalExpense } from './personal';
import { overlayPendingPersonal, readLocalPersonalBackup } from './backup';
import { supabase } from './supabase';

export function usePersonalHistory(profileId: string, demo: boolean, online: boolean, enabled: boolean) {
  const dataKey = `${profileId}:${demo ? 'demo' : 'account'}`;
  const [history, setHistory] = useState<{ key: string; expenses: PersonalExpense[] }>({ key: '', expenses: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (!enabled || !profileId) return;
    const controller = new AbortController();
    let active = true;
    const local = readLocalPersonalBackup(profileId, demo);
    setHistory({ key: dataKey, expenses: local.expenses });
    setError('');
    if (demo || !online || !supabase) {
      setLoading(false);
      return () => { active = false; controller.abort(); };
    }

    setLoading(true);
    void (async () => {
      try {
        const rows: PersonalExpense[] = [];
        const columns = 'id,description,amount,category,date,kind,repeats_monthly,repeat_until,account_id';
        const batchSize = 500;
        while (!controller.signal.aborted) {
          const { data, error: queryError } = await supabase.from('personal_expenses').select(columns)
            .eq('profile_id', profileId).order('date').order('id')
            .range(rows.length, rows.length + batchSize - 1).abortSignal(controller.signal);
          if (queryError) throw queryError;
          rows.push(...data);
          if (data.length < batchSize) break;
        }
        const merged = overlayPendingPersonal(profileId, { expenses: rows, budgets: [], accounts: [], transfers: [] }, local);
        if (active) setHistory({ key: dataKey, expenses: merged.expenses });
      } catch (cause) {
        if (active && !controller.signal.aborted) setError((cause as Error).message || 'Could not load Personal history.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; controller.abort(); };
  }, [profileId, dataKey, demo, online, enabled, retryCount]);

  return { expenses: history.key === dataKey ? history.expenses : [], loading, error, retry: () => setRetryCount(value => value + 1) };
}
