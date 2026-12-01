import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { inviteRpc, readInviteLink, type GroupAcceptance } from './invites';
import { initialSecurity } from './account-security';
import { normalizeAccountEmail, setAccountPassword } from './password';
import { demoGroups, demoProfile } from './demo';
import type { Group, Profile } from './domain';
type Snapshot = {
  groups: Group[];
  pending: string[];
  profile: Profile;
};
type LedgerState = {
  groups: Group[];
  pending: string[];
  profile: Profile | null;
  demo: boolean;
};
const initial: LedgerState = { groups: [], pending: [], profile: null, demo: false };
// Keep the pre-rebrand storage namespace so existing ledgers and offline writes stay available.
const storageKey = (p: Profile, d: boolean) => d ? 'splitfree-demo-v1' : `splitfree-${p.id}-v1`;
const safeRead = (key: string) => {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  }
  catch {
    return null;
  }
};
export function useLedger() {
  const [snapshot, setSnapshot] = useState<LedgerState>(initial);
  const state = useRef<LedgerState>(initial);
  const { profile, groups, pending, demo } = snapshot;
  const [ready, setReady] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<{ local: Group; remote: Group } | null>(null);
  const syncing = useRef(false);
  const [security, setSecurity] = useState(initialSecurity);
  const securityVersion = useRef(0);
  const publish = useCallback((next: LedgerState) => { state.current = next; setSnapshot(next); }, []);
  const apply = useCallback((p: Profile, d: boolean) => { const cached = safeRead(storageKey(p, d)) as Snapshot | null; if (state.current.profile?.id !== p.id || state.current.demo !== d) { securityVersion.current++; setSecurity(initialSecurity); } publish({ profile: d ? cached?.profile || p : p, groups: cached?.groups || (d ? demoGroups() : []), pending: cached?.pending || [], demo: d }); setReady(true); }, [publish]);
  useEffect(() => {
    let alive = true; async function boot() {
      try {
        if (localStorage.getItem('splitfree-mode') === 'demo' && !readInviteLink()) {
          if (alive)
            apply(demoProfile, true);
          return;
        }
        if (supabase) {
          const { data, error } = await supabase.auth.getSession();
          if (error)
            throw error;
          if (data.session) {
            const cached = safeRead(`splitfree-auth-${data.session.user.id}`) as Profile | null;
            if (cached && alive)
              apply(cached, false);
            if (!navigator.onLine && cached)
              return;
            let { data: p, error: e } = await supabase.rpc('my_profile');
            if (!p && !e && !data.session.user.is_anonymous) {
              ({ data: p, error: e } = await supabase.rpc('ensure_email_profile'));
            }
            if (e) throw e;
            if (p && alive) {
              localStorage.setItem(`splitfree-auth-${data.session.user.id}`, JSON.stringify(p));
              if (!cached)
                apply(p, false);
              else
                publish({ ...state.current, profile: p });
            }
          }
        }
      }
      catch (e) {
        if (alive)
          setError((e as Error).message);
      }
      finally {
        if (alive)
          setReady(true);
      }
    } void boot(); return () => { alive = false; };
  }, [apply, publish]);
  useEffect(() => { const on = () => setOnline(true), off = () => setOnline(false); window.addEventListener('online', on); window.addEventListener('offline', off); return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); }; }, []);
  useEffect(() => { setConflict(null); }, [profile?.id]);
  useEffect(() => {
    if (profile) {
      try {
        localStorage.setItem(storageKey(profile, demo), JSON.stringify({ profile, groups, pending }));
      }
      catch {
        setError('Device storage is full. Keep this page open and export your data.');
      }
    }
  }, [profile, groups, pending, demo]);
  const refreshAccount = useCallback(async () => {
    const before = state.current;
    if (!supabase || before.demo || !before.profile) return;
    if (!navigator.onLine) { setSecurity(old => ({ ...old, checking: false, error: 'Connect to the internet to refresh account status.' })); return; }
    const version = ++securityVersion.current;
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      if (!data.user) throw new Error('Your account session could not be checked.');
      const { data: p, error: profileError } = await supabase.rpc('my_profile');
      if (profileError) throw profileError;
      if (version !== securityVersion.current || state.current.demo || state.current.profile?.id !== before.profile.id || p?.id !== before.profile.id) return;
      const hasPassword = typeof p.hasPassword === 'boolean' ? p.hasPassword : !!state.current.profile.hasPassword;
      setSecurity({ checking: false, email: data.user.email || '', pendingEmail: data.user.new_email || '', emailConfirmed: !!data.user.email_confirmed_at && !data.user.is_anonymous, hasPassword, error: '' });
      // Account security is private. Never put the email into shared group members.
      publish({ ...state.current, profile: { ...state.current.profile, hasPassword } });
      try { localStorage.setItem(`splitfree-auth-${data.user.id}`, JSON.stringify({ ...p, hasPassword })); } catch {/* The ledger persistence path reports unavailable device storage. */ }
    } catch (e) { if (version === securityVersion.current) setSecurity(old => ({ ...old, checking: false, error: (e as Error).message })); }
  }, [publish]);
  useEffect(() => {
    if (!profile || demo) return;
    void refreshAccount();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Defer Auth API calls outside the auth callback's lock.
    const result = supabase?.auth.onAuthStateChange((_event, session) => {
      if (!session) return;
      clearTimeout(timer); timer = setTimeout(() => void refreshAccount(), 0);
    });
    const focus = () => void refreshAccount();
    const visible = () => { if (document.visibilityState === 'visible') void refreshAccount(); };
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', visible);
    return () => { clearTimeout(timer); result?.data.subscription.unsubscribe(); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', visible); securityVersion.current++; };
  }, [profile?.id, demo, online, refreshAccount]);
  const refresh = useCallback(async () => {
    const before = state.current;
    if (!supabase || before.demo || !before.profile || !navigator.onLine)
      return;
    const { data, error } = await supabase.from('ledger_groups').select('document,revision,created_by');
    if (state.current.profile?.id !== before.profile.id || state.current.demo)
      return;
    if (error) {
      setError(error.message);
      return;
    }
    const current = state.current;
    const dirty = new Set(current.pending);
    const remote = (data || []).map(r => ({ ...r.document, revision: r.revision, createdBy: r.created_by }) as Group);
    // Pending documents always win locally until the server acknowledges their revision.
    // Responses from older requests cannot roll a newer revision back.
    const oldById = new Map(current.groups.map(g => [g.id, g]));
    const remoteIds = new Set(remote.map(g => g.id));
    publish({ ...current, groups: [...remote.filter(r => !dirty.has(r.id)).map(r => { const old = oldById.get(r.id); return old && old.revision > r.revision ? old : r; }), ...current.groups.filter(g => dirty.has(g.id) || !remoteIds.has(g.id))] });
  }, [publish]);
  const sync = useCallback(async () => {
    if (syncing.current || !supabase || state.current.demo || !state.current.profile || !navigator.onLine)
      return;
    syncing.current = true;
    const owner = state.current.profile.id;
    try {
      for (const id of [...state.current.pending]) {
        const current = state.current;
        const group = current.groups.find(g => g.id === id);
        if (!group || current.profile?.id !== owner || current.demo)
          continue;
        const { data, error } = await supabase.rpc('save_group', { p_document: group, p_expected: group.revision });
        if (state.current.profile?.id !== owner || state.current.demo)
          break;
        if (error) {
          if (error.message.includes('CONFLICT')) {
            const { data: latest, error: readError } = await supabase.from('ledger_groups').select('document,revision').eq('id', id).maybeSingle();
            if (latest && state.current.profile?.id === owner) {
              const remote = { ...latest.document, revision: latest.revision } as Group;
              const local = state.current.groups.find(item => item.id === id);
              if (local) setConflict({ local, remote });
              setError('This group changed on another device. Review both versions below; your local copy is still saved on this device.');
            } else setError(readError?.message || error.message);
          } else setError(error.message);
          break;
        }
        const latest = state.current;
        const latestGroup = latest.groups.find(g => g.id === id);
        const changedDuringUpload = latestGroup !== group;
        publish({ ...latest, groups: latest.groups.map(g => g.id === id ? { ...g, revision: Number(data) } : g), pending: changedDuringUpload ? [...latest.pending] : latest.pending.filter(x => x !== id) });
      }
    }
    finally {
      syncing.current = false;
    }
    await refresh();
  }, [publish, refresh]);
  useEffect(() => {
    if (profile && !demo && online) {
      void sync();
      void refresh();
      const channel = supabase?.channel(`ledger-${profile.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'ledger_groups' }, () => void refresh()).subscribe();
      return () => {
        if (channel)
          void supabase?.removeChannel(channel);
      };
    }
  }, [profile?.id, demo, online, sync, refresh]);
  useEffect(() => {
    if (pending.length && online && !demo) {
      const timer = setTimeout(() => void sync(), 500);
      return () => clearTimeout(timer);
    }
  }, [pending, online, demo, sync]);
  function commit(group: Group) {
    const current = state.current; if (!current.profile)
      return; const nextGroups = current.groups.some(g => g.id === group.id) ? current.groups.map(g => g.id === group.id ? group : g) : [group, ...current.groups]; const nextPending = current.demo ? [] : Array.from(new Set([...current.pending, group.id])); try {
        localStorage.setItem(storageKey(current.profile, current.demo), JSON.stringify({ groups: nextGroups, pending: nextPending, profile: current.profile }));
      }
    catch {
      throw new Error('Device storage is full. Export your data before adding more.');
    } publish({ ...current, groups: nextGroups, pending: nextPending });
  }
  async function deleteGroup(id: string) {
    const current = state.current;
    if (!current.profile) throw new Error('Sign in to delete this group.');
    if (current.pending.includes(id)) throw new Error('Sync this group before deleting it.');
    if (current.demo) {
      const groups = current.groups.filter(group => group.id !== id);
      localStorage.setItem(storageKey(current.profile, true), JSON.stringify({ profile: current.profile, groups, pending: [] }));
      publish({ ...current, groups });
      return;
    }
    if (!supabase || !navigator.onLine) throw new Error('Connect to the internet to delete this shared group.');
    const { error } = await supabase.rpc('delete_settled_group', { p_group: id });
    if (error) throw error;
    const latest = state.current;
    const groups = latest.groups.filter(group => group.id !== id);
    localStorage.setItem(storageKey(latest.profile!, false), JSON.stringify({ profile: latest.profile, groups, pending: latest.pending }));
    publish({ ...latest, groups });
  }
  const fetchNotificationGroup = useCallback(async (id: string) => {
    const before = state.current;
    if (!supabase || !before.profile || before.demo || !navigator.onLine) throw new Error('Connect to the internet to open this expense.');
    if (before.pending.includes(id)) throw new Error('Sync your pending changes before opening this update.');
    const { data, error } = await supabase.from('ledger_groups').select('document,revision,created_by').eq('id', id).single();
    if (error || !data) throw new Error('This group is no longer available.');
    const current = state.current;
    if (current.profile?.id !== before.profile.id || current.demo) throw new Error('Your account changed. Open the notification again.');
    if (current.pending.includes(id)) throw new Error('Sync your pending changes before opening this update.');
    const remote = { ...data.document, revision: data.revision, createdBy: data.created_by } as Group;
    const cached = current.groups.find(g => g.id === id);
    const target = cached && cached.revision > remote.revision ? cached : remote;
    publish({ ...current, groups: [target, ...current.groups.filter(g => g.id !== id)] }); return target;
  }, [publish]);
  const respondToInvitation = useCallback(async (id: string, accept: boolean) => {
    const before = state.current;
    if (!before.profile || before.demo) throw new Error('Sign in before responding to an invitation.');
    const result = await inviteRpc<GroupAcceptance | null>('respond_email_invite', { p_invite: id, p_accept: accept });
    const current = state.current;
    if (result && current.profile?.id === before.profile.id && !current.demo && !current.pending.includes(result.groupId)) {
      const existing = current.groups.find(g => g.id === result.groupId);
      if (!existing || existing.revision <= result.group.revision) {
        publish({ ...current, groups: [result.group, ...current.groups.filter(g => g.id !== result.groupId)] });
      }
    }
    return result?.groupId;
  }, [publish]);
  async function onboard(name: string, emailInput: string, password: string, login: boolean) {
    if (!supabase) throw new Error('Connect Supabase to create an account.');
    const email = normalizeAccountEmail(emailInput);
    if (!login && (!name || name.length > 60)) throw new Error('Enter a name between 1 and 60 characters.');
    if (!login && password.length < 12) throw new Error('Use a password with at least 12 characters.');
    const result = login
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: {
          data: { display_name: name },
          emailRedirectTo: window.location.origin + window.location.pathname,
        } });
    if (result.error) throw result.error;
    if (!result.data?.session && !login) return 'confirm-email';
    const { data: p, error } = await supabase.rpc('ensure_email_profile');
    if (error) throw error;
    if (!p) throw new Error('This account has no profile.');
    const user = result.data?.session?.user;
    if (user) localStorage.setItem(`splitfree-auth-${user.id}`, JSON.stringify(p));
    localStorage.removeItem('splitfree-mode');
    apply(p, false);
    return 'signed-in';
  }
  async function updateProfile(name: string, upi: string, password: string, email?: string, username?: string) {
    const current = state.current; if (!current.profile)
      return; if (!current.demo && current.pending.length)
      throw new Error('Sync pending expenses before updating your profile.'); if (!current.demo) {
        if (password) {
          try {
            const user = await setAccountPassword(supabase!.auth, password, email);
            securityVersion.current++;
            setSecurity({ checking: false, email: user.email || '', pendingEmail: user.new_email || '', emailConfirmed: !!user.email_confirmed_at, hasPassword: true, error: '' });
          } catch (e) { await refreshAccount(); throw e; }
          // Auth and profile writes are separate operations. Preserve the successful
          // password state even if the subsequent display-name/UPI write fails.
          publish({ ...state.current, profile: { ...state.current.profile!, hasPassword: true } });
        }
        const { error } = username === undefined
          ? await supabase!.rpc('update_profile', { p_name: name, p_upi: upi })
          : await supabase!.rpc('update_email_profile', { p_name: name, p_upi: upi, p_username: username });
        if (error)
          throw error;
        await refresh();
      } const updated = { ...current.profile, name, upi, username: username === undefined ? current.profile.username : username || null, hasPassword: current.profile.hasPassword || (!current.demo && !!password) }; publish({ ...state.current, profile: updated, groups: state.current.groups.map(g => ({ ...g, members: g.members.map(m => m.id === updated.id ? updated : m) })) });
  }
  async function uploadReceipt(group: Group, file: File) {
    if (!supabase || state.current.demo || !navigator.onLine)
      throw new Error('Receipt uploads require a cloud connection.');
    const types: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
    if (!types[file.type] || file.size > 5 * 1024 * 1024)
      throw new Error('Use a JPG, PNG, WebP or PDF up to 5 MB.');
    const path = `${group.id}/${crypto.randomUUID()}.${types[file.type]}`;
    const { error } = await supabase.storage.from('receipts').upload(path, file, { contentType: file.type, cacheControl: '0', upsert: false });
    if (error)
      throw error;
    return path;
  }
  async function signOut() {
    if (state.current.pending.length)
      throw new Error('Sync or export and explicitly discard your pending changes before leaving.'); if (!state.current.demo && supabase) {
        const { error } = await supabase.auth.signOut();
        if (error)
          throw error;
      } localStorage.removeItem('splitfree-mode'); securityVersion.current++; setSecurity(initialSecurity); publish(initial);
  }
  async function reloadCloud() {
    if (!supabase || state.current.demo)
      return; const { data, error } = await supabase.from('ledger_groups').select('document,revision,created_by'); if (error)
      throw error; publish({ ...state.current, pending: [], groups: (data || []).map(r => ({ ...r.document, revision: r.revision, createdBy: r.created_by })) }); setError('');
  }
  function resolveConflict(action: 'merge' | 'cloud') {
    if (!conflict || !state.current.profile) return;
    const current = state.current;
    const ownerProfile = current.profile!;
    let groups: Group[];
    let pending: string[];
    if (action === 'cloud') {
      groups = current.groups.map(group => group.id === conflict.remote.id ? conflict.remote : group);
      pending = current.pending.filter(id => id !== conflict.remote.id);
    } else {
      const local = current.groups.find(group => group.id === conflict.local.id) || conflict.local;
      const expenses = new Map(conflict.remote.expenses.map(expense => [expense.id, expense]));
      for (const expense of local.expenses) expenses.set(expense.id, expense);
      const members = new Map(conflict.remote.members.map(member => [member.id, member]));
      for (const member of local.members) members.set(member.id, member);
      const merged: Group = { ...conflict.remote, ...local, revision: conflict.remote.revision,
        members: [...members.values()], expenses: [...expenses.values()] };
      groups = current.groups.map(group => group.id === merged.id ? merged : group);
      pending = Array.from(new Set([...current.pending, merged.id]));
    }
    const next = { ...current, groups, pending };
    try { localStorage.setItem(storageKey(ownerProfile, current.demo), JSON.stringify({ profile: ownerProfile, groups, pending })); }
    catch { setError('Could not save the conflict choice to this device. Free storage and try again.'); return; }
    publish(next);
    setConflict(null);
    setError('');
    if (action === 'merge') void sync();
  }
  return { profile, groups, fetchNotificationGroup, respondToInvitation, security, refreshAccount, demo, ready, online, pending, error, setError, conflict, resolveConflict, commit, deleteGroup, onboard, updateProfile, uploadReceipt, signOut, reloadCloud, sync, startDemo: () => { localStorage.setItem('splitfree-mode', 'demo'); apply(demoProfile, true); } };
}
