import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Bell, ArrowDownLeft, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, BarChart3, Check, ChevronDown, ChevronRight, CircleHelp, Clock3, Cloud, Download, FolderHeart, Home, Leaf, Link, LogOut, Menu, MoreHorizontal, Plus, Search, Settings, ShieldCheck, Sparkles, Users, Wallet, WifiOff, X } from 'lucide-react';
import { registerSW } from './lib/pwa';
import { usePwaInstall, type InstallController } from './lib/install';
import { InstallButton, InstallPromotion } from './InstallApp';
import PushNotificationsSettings from './PushNotificationsSettings';
import PushPromptBanner from './PushPromptBanner';
import TelegramLinkSettings from './TelegramLinkSettings';
import { supabase } from './lib/supabase';
import { securityStage, type AccountSecurity } from './lib/account-security';
import { EmailConfirmationRequired } from './lib/password';
const AdminPage = lazy(() => import('./AdminPage'));
import { useAdminAccess } from './lib/admin';
import { useLedger } from './lib/store';
import { ThemeToggle, ThemeSettings } from './ThemeControls';
import { Avatar, Amount, Empty, Field, Modal, PasswordInput } from './components';
import ExpenseForm from './ExpenseForm';
import SplitDefaults from './SplitDefaults';
import NotificationsPage from './NotificationsPage';
const PersonalSpending = lazy(() => import('./PersonalSpending'));
import { useNotifications } from './lib/notifications';
import InvitePanel from './InvitePanel';
import { readInviteLink, clearInviteLink, inviteRpc, type EmailInvitePreview, type GroupInvite } from './lib/invites';
import SettlementCard from './SettlementCard';
import { balances, categories, categoryIcons, debts, exportCsv, lensAmount, money, localDate, restorableExpense, uid, type Expense, type Group, type Audit, type Member } from './lib/domain';
import { mergeDemoPersonal, overlayPendingPersonal, queueMissingPersonal, readLocalPersonalBackup, validateBackup } from './lib/backup';
import { dateIsInRange, getGroupInsightExpenses, getInsightBuckets, getInsightRange, getPersonalInsightEntries, personalInsightCsv, type InsightPeriod, type InsightRange, type PersonalInsightEntry } from './lib/insights';
import { usePersonalHistory } from './lib/usePersonalHistory';
type Page = 'personal' | 'overview' | 'groups' | 'friends' | 'activity' | 'analytics' | 'settings' | 'admin' | 'notifications';
type Dialog = 'expense' | 'group' | 'settle' | 'detail' | 'help' | 'defaults' | 'invite' | 'add' | 'delete-group' | null;
type QuickAddMode = 'expense' | 'income' | 'recurring' | 'transfer' | 'payment' | 'account';
type AddMenuContext = 'all' | 'groups' | 'personal';
type InvitePreviewState = Omit<EmailInvitePreview, 'status'> & { token: string; status: EmailInvitePreview['status'] | 'loading' | 'unavailable' };
const groupSymbols: Record<string, string> = { trip: '🏖️', home: '🪴', food: '☕', couple: '💛', other: '✨' };
const navItems: {
  id: Page;
  label: string;
  icon: typeof Home;
}[] = [{ id: 'overview', label: 'Home', icon: Home }, { id: 'groups', label: 'Groups', icon: FolderHeart }, { id: 'personal', label: 'Personal', icon: Wallet }, { id: 'analytics', label: 'Insights', icon: BarChart3 }];
const secondaryNavItems = [{ id: 'friends' as Page, label: 'Balances', icon: Users }, { id: 'activity' as Page, label: 'Activity', icon: Clock3 }];
function download(name: string, text: string, type = 'text/csv') { const url = URL.createObjectURL(new Blob([text], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
function compareGroupCopies(local: Group, remote: Group) {
  const localExpenses = new Map(local.expenses.map(expense => [expense.id, expense]));
  const remoteExpenses = new Map(remote.expenses.map(expense => [expense.id, expense]));
  return {
    localOnly: local.expenses.filter(expense => !remoteExpenses.has(expense.id)),
    cloudOnly: remote.expenses.filter(expense => !localExpenses.has(expense.id)),
    changedBoth: local.expenses.filter(expense => {
      const cloud = remoteExpenses.get(expense.id);
      return cloud && JSON.stringify(expense) !== JSON.stringify(cloud);
    }),
  };
}
export default function App() {
  const ledger = useLedger();
  const { profile, groups, demo, online, pending, conflict } = ledger;
  const notifications = useNotifications(profile?.id, demo, online);
  const unread = notifications.feed.unread + (notifications.feed.invites?.length ?? 0);
  const admin = useAdminAccess(profile?.id, demo);
  const [page, setPage] = useState<Page>(() => new URLSearchParams(window.location.search).get('notifications') === '1' ? 'notifications' : new URLSearchParams(window.location.search).get('account') === 'setup' ? 'settings' : 'overview');
  const [active, setActive] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [addMenuContext, setAddMenuContext] = useState<AddMenuContext>('all');
  const [editing, setEditing] = useState<Expense | undefined>();
  const [personalQuickAdd, setPersonalQuickAdd] = useState<{ mode: QuickAddMode; id: number } | undefined>();
  const [detail, setDetail] = useState<{
    group: Group;
    expense: Expense;
  } | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [toast, setToast] = useState('');
  const [mobile, setMobile] = useState(false);
  const [groupToolsOpen, setGroupToolsOpen] = useState(false);
  const groupToolsRef = useRef<HTMLDialogElement>(null);
  const [lens, setLens] = useState('consumption');
  const [insightView, setInsightView] = useState<'groups' | 'personal'>('groups');
  const [period, setPeriod] = useState<InsightPeriod>('all');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const install = usePwaInstall();
  const [incoming, setIncoming] = useState(readInviteLink);
  const [invitePreview, setInvitePreview] = useState<InvitePreviewState | null>(null);
  const [inviteLookup, setInviteLookup] = useState<{ token: string; owner: string; invite?: GroupInvite; error?: string } | null>(null);
  const [responding, setResponding] = useState(false);
  const [responseError, setResponseError] = useState('');
  const [inviteAttempt, setInviteAttempt] = useState(0);
  useEffect(() => {
    const readLink = () => setIncoming(readInviteLink());
    window.addEventListener('hashchange', readLink);
    return () => window.removeEventListener('hashchange', readLink);
  }, []);
  useEffect(() => {
    if (!incoming) { setInvitePreview(null); return; }
    if (!online || demo) { setInvitePreview({ token: incoming, status: 'unavailable' }); return; }
    let active = true;
    setInvitePreview({ token: incoming, status: 'loading' });
    void inviteRpc<EmailInvitePreview>('preview_email_invite', { p_token: incoming })
      .then(preview => { if (active) setInvitePreview({ ...preview, token: incoming }); })
      .catch(() => { if (active) setInvitePreview({ token: incoming, status: 'unavailable' }); });
    return () => { active = false; };
  }, [incoming, online, demo]);
  useEffect(() => {
    const owner = profile?.id;
    if (!incoming || !owner || demo || !online) return;
    let active = true;
    void inviteRpc<GroupInvite>('open_email_invite', { p_token: incoming })
      .then(invite => { if (active) setInviteLookup({ token: incoming, owner, invite }); })
      .catch(e => { if (active) setInviteLookup({ token: incoming, owner, error: e.message }); });
    return () => { active = false; };
  }, [incoming, profile?.id, demo, online, inviteAttempt]);

  function dismissInvite() {
    clearInviteLink();
    setIncoming(null);
    setInviteLookup(null);
    setInvitePreview(null);
    setResponseError('');
  }

  async function respondToInvite(id: string, accept: boolean) {
    const groupId = await ledger.respondToInvitation(id, accept);
    notifications.retry();
    if (groupId) {
      setPage('groups');
      setActive(groupId);
    }
    setToast(accept ? 'You joined the group.' : 'Invitation declined.');
  }

  const [update, setUpdate] = useState<((reload?: boolean) => Promise<void>) | null>(null);
  useEffect(() => {
    const updateSW = registerSW({ onNeedRefresh() { setUpdate(() => updateSW); } });

  }, []);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(''), 4500);
      return () => clearTimeout(t);
    }
  }, [toast]);
  const group = groups.find(g => g.id === active);
  useEffect(() => { setGroupToolsOpen(false); }, [page, active]);
  useEffect(() => {
    if (!groupToolsOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setGroupToolsOpen(false); return; }
      if (event.key !== 'Tab') return;
      const items = groupToolsRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])');
      if (!items?.length) return;
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', onKeyDown); };
  }, [groupToolsOpen]);
  const me = profile?.id || '';
  const personalHistory = usePersonalHistory(me, demo, online, page === 'analytics' && insightView === 'personal');
  const insightRange = getInsightRange(period, customStart, customEnd);
  const personalInsightEntries = getPersonalInsightEntries(personalHistory.expenses, me, insightRange);
  function notify(text: string) { setToast(text); }
  function navigate(p: Page) { setPage(p); setActive(null); setSearch(''); setMobile(false); }
  function openExpense() { setEditing(undefined); setDialog(groups.length ? 'expense' : 'group'); }
  function openPersonalQuickAdd(mode: QuickAddMode = 'expense') {
    setPersonalQuickAdd({ mode, id: Date.now() });
    setPage('personal'); setActive(null); setMobile(false);
  }
  function openAddMenu(context: AddMenuContext) {
    setAddMenuContext(context);
    setDialog('add');
  }
  function runAddAction(action: 'group-expense' | 'settle' | 'new-group' | 'invite' | QuickAddMode) {
    setDialog(null);
    if (action === 'group-expense') { openExpense(); return; }
    if (action === 'settle') { setDialog('settle'); return; }
    if (action === 'new-group') { setDialog('group'); return; }
    if (action === 'invite') { setDialog('invite'); return; }
    openPersonalQuickAdd(action);
  }
  function audit(g: Group, action: string, description: string, details: Partial<Audit> = {}) { return { ...g, audit: [{ id: uid(), at: new Date().toISOString(), actor: profile!.name, action, description, ...details }, ...g.audit] }; }
  function saveExpense(g: Group, e: Expense) {
    try {
      const old = g.expenses.find(x => x.id === e.id);
      ledger.commit(audit({ ...g, expenses: old ? g.expenses.map(x => x.id === e.id ? e : x) : [e, ...g.expenses] }, old ? 'Updated expense' : 'Added expense', old ? `${e.description}: ${money(old.amount)} → ${money(e.amount)}` : `${e.description} · ${money(e.amount)}`));
      setDialog(null);
      notify(e.splitType === 'SETTLEMENT' ? 'Payment recorded. Balances updated.' : old ? 'Expense updated. History saved.' : 'Expense added. A little less to keep track of.');
      return true;
    }
    catch (e) {
      ledger.setError((e as Error).message);
      return false;
    }
  }
  const selectedGroups = group ? [group] : groups;
  const totalNet = groups.reduce((a, g) => a + (balances(g)[me] || 0), 0);
  const receive = groups.reduce((a, g) => a + Math.max(0, balances(g)[me] || 0), 0);
  const owe = groups.reduce((a, g) => a + Math.max(0, -(balances(g)[me] || 0)), 0);
  const allExpenses = selectedGroups.flatMap(g => g.expenses.map(e => ({ g, e }))).sort((a, b) => b.e.date.localeCompare(a.e.date));
  const filtered = allExpenses.filter(({ e, g }) => (`${e.description} ${g.name} ${e.category}`.toLowerCase().includes(search.toLowerCase())) && (filter === 'all' || e.category === filter));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const lastView = useRef(`${page}:${active || 'all'}`);
  useLayoutEffect(() => {
    const view = `${page}:${active || 'all'}`;
    if (lastView.current === view) return;
    lastView.current = view;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const element = document.querySelector<HTMLElement>('.view-content');
    const animation = element?.animate?.([
      { opacity: 0, transform: 'translateY(4px)' },
      { opacity: 1, transform: 'translateY(0)' },
    ], { duration: 180, easing: 'cubic-bezier(.22,1,.36,1)' });
    void animation?.finished.catch(() => { /* Navigation can supersede an in-flight reveal. */ });
    return () => animation?.cancel();
  }, [page, active]);
  if (!ledger.ready)
    return <div className="boot">
      <span className="brand-mark" aria-hidden="true">
        <img src="/icon.svg" alt="" />
      </span>
      <p>Making room for the good stuff…</p>
    </div>;
  if (incoming && profile && !demo) {
    const { invite, error } = inviteLookup?.token === incoming && inviteLookup.owner === profile.id ? inviteLookup : {};
    const preview = invitePreview?.token === incoming ? invitePreview : null;
    const inactiveInviteMessage = preview?.status === 'revoked' ? `This invitation was revoked. The link was sent to ${preview.email}. You can continue to faircrumb, but this link cannot add you to the group.`
      : preview?.status === 'expired' ? `This invitation expired. The link was sent to ${preview.email}. You can continue to faircrumb, but this link cannot add you to the group.`
        : preview?.status === 'declined' ? `This invitation was declined. It was sent to ${preview.email}.` : preview?.status === 'accepted' ? `This invitation has already been accepted by ${preview.email}.` : '';
    return <main className="invite-landing">
      <img src="/icon.svg" width="56" height="56" alt="faircrumb" />
      <h1>{invite ? `Invitation to ${invite.groupName}` : 'Group invitation'}</h1>
      {inactiveInviteMessage ? <p className="confirmation-notice" role="status">{inactiveInviteMessage}</p> : <p>{!online ? 'Connect to the internet to respond to this invitation.' : error || (invite ? `Invited by ${invite.inviterName}` : 'Loading invitation…')}</p>}
      {responseError && <p className="form-error" role="alert">{responseError}</p>}
      {error && <div className="row">
        <button type="button" className="button" onClick={() => { setInviteLookup(null); setInviteAttempt(a => a + 1); }}>Try again</button>
        <button type="button" className="text-button" disabled={responding} onClick={() => {
          setResponding(true);
          void ledger.signOut().then(() => { setInviteLookup(null); setResponseError(''); })
            .catch(e => setResponseError(e.message)).finally(() => setResponding(false));
        }}>Switch account</button>
      </div>}
      {invite && online && <div className="row">
        {(invite.accepted ? [true] : [true, false]).map(accept => <button key={String(accept)} type="button"
          className={accept ? 'button primary' : 'button'} disabled={responding} onClick={() => {
            setResponding(true);
            setResponseError('');
            void respondToInvite(invite.id, accept).then(dismissInvite)
              .catch(e => setResponseError(e.message)).finally(() => setResponding(false));
          }}>{invite.accepted ? 'Open group' : accept ? 'Accept invitation' : 'Decline'}</button>)}
      </div>}
      <button type="button" className="text-button" disabled={responding} onClick={dismissInvite}>Continue to dashboard</button>
    </main>;
  }
  if (!profile)
    return <Onboarding invitation={!!incoming} invitePreview={invitePreview?.token === incoming ? invitePreview : null} onStart={ledger.onboard} demo={ledger.startDemo} error={ledger.error} install={install} />;
  const activeProfile = profile;
  const greet = new Date().getHours() < 12 ? 'Good morning' : new Date().getHours() < 17 ? 'Good afternoon' : 'Good evening';
  const memberName = (g: Group, id: string) => g.members.find(m => m.id === id)?.name || 'Member';
  const exportData = () => { download('faircrumb-expenses.csv', exportCsv(selectedGroups)); notify('CSV exported. Yours, always.'); };
  async function exportBackup() {
    let personal = readLocalPersonalBackup(activeProfile.id, demo);
    if (!demo && online && supabase) {
      const [expenses, budgets, accounts, transfers] = await Promise.all([
        supabase.from('personal_expenses').select('id,description,amount,category,date,kind,repeats_monthly,repeat_until,account_id').eq('profile_id', activeProfile.id),
        supabase.from('personal_budgets').select('month,category,amount').eq('profile_id', activeProfile.id),
        supabase.from('personal_accounts').select('id,name,kind,opening_balance').eq('profile_id', activeProfile.id),
        supabase.from('personal_transfers').select('id,from_account,to_account,amount,date,description').eq('profile_id', activeProfile.id),
      ]);
      for (const result of [expenses, budgets, accounts, transfers]) if (result.error) throw result.error;
      personal = {
        expenses: expenses.data || [],
        budgets: (budgets.data || []).map(item => ({ ...item, month: item.month.slice(0, 7) })),
        accounts: accounts.data || [],
        transfers: (transfers.data || []).map(item => ({ ...item, kind: 'transfer' as const })),
      };
      personal = overlayPendingPersonal(activeProfile.id, personal, readLocalPersonalBackup(activeProfile.id, false));
    }
    download('faircrumb-backup.json', JSON.stringify({ format: 'faircrumb-backup', version: 1, exportedAt: new Date().toISOString(), profile: activeProfile, groups, pendingGroups: pending, personal }, null, 2), 'application/json');
    notify(demo || online ? 'Full backup exported.' : 'Backup exported from this device. Personal data may include only months cached here.');
  }
  async function restoreBackup(file: File) {
    const backup = validateBackup(JSON.parse(await file.text()), activeProfile.id);
    let currentPersonal = readLocalPersonalBackup(activeProfile.id, demo);
    if (!demo && online && supabase) {
      const [expenses, budgets, accounts, transfers] = await Promise.all([
        supabase.from('personal_expenses').select('id,description,amount,category,date,kind,repeats_monthly,repeat_until,account_id').eq('profile_id', activeProfile.id),
        supabase.from('personal_budgets').select('month,category,amount').eq('profile_id', activeProfile.id),
        supabase.from('personal_accounts').select('id,name,kind,opening_balance').eq('profile_id', activeProfile.id),
        supabase.from('personal_transfers').select('id,from_account,to_account,amount,date,description').eq('profile_id', activeProfile.id),
      ]);
      for (const result of [expenses, budgets, accounts, transfers]) if (result.error) throw result.error;
      currentPersonal = overlayPendingPersonal(activeProfile.id, {
        expenses: expenses.data || [],
        budgets: (budgets.data || []).map(item => ({ ...item, month: item.month.slice(0, 7) })),
        accounts: accounts.data || [],
        transfers: (transfers.data || []).map(item => ({ ...item, kind: 'transfer' as const })),
      }, currentPersonal);
    }
    let groupCount = 0;
    for (const imported of backup.groups) {
      const current = groups.find(group => group.id === imported.id);
      if (!current) {
        ledger.commit({ ...imported, revision: demo ? imported.revision : 0 });
        groupCount++;
        continue;
      }
      const members = new Map(current.members.map(member => [member.id, member]));
      for (const member of imported.members) if (!members.has(member.id)) members.set(member.id, member);
      const expenses = new Map(current.expenses.map(expense => [expense.id, expense]));
      for (const expense of imported.expenses) if (!expenses.has(expense.id)) expenses.set(expense.id, expense);
      if (members.size !== current.members.length || expenses.size !== current.expenses.length) {
        ledger.commit({ ...current, members: [...members.values()], expenses: [...expenses.values()] });
        groupCount++;
      }
    }
    const personalCount = demo ? mergeDemoPersonal(backup.personal, currentPersonal) : queueMissingPersonal(activeProfile.id, backup.personal, currentPersonal);
    notify(`Merged backup: ${groupCount} group${groupCount === 1 ? '' : 's'} updated and ${personalCount} Personal record${personalCount === 1 ? '' : 's'} ${demo ? 'restored' : 'queued for sync'}.`);
    if (!demo && personalCount) setPage('personal');
  }
  return <div className="app-shell">
    <a href="#main" className="skip-link">Skip to content</a>
    <aside className={`sidebar ${mobile ? 'open' : ''}`}>
      <a className="brand" href="#" onClick={e => { e.preventDefault(); navigate('overview'); }}>
        <span className="brand-mark" aria-hidden="true">
          <img src="/icon.svg" alt="" />
        </span>faircrumb<span className="brand-dot">.</span>
      </a>
      <button type="button" className="mobile-close icon-button" onClick={() => setMobile(false)} aria-label="Close navigation">
        <X />
      </button>
      <div className="workspace-label">YOUR LITTLE CORNER</div>
      <nav aria-label="Main navigation">{navItems.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={`nav-item ${page === id && !group ? 'active' : ''}`} onClick={() => navigate(id)}>
        <Icon size={19} />{label}{id === 'groups' && <span className="nav-count">{groups.length}</span>}</button>)}{admin.allowed && <button type="button" className={`nav-item ${page === 'admin' ? 'active' : ''}`} onClick={() => navigate('admin')}>
          <ShieldCheck size={19} />Admin</button>}</nav>
      <div className="sidebar-line" />
      <div className="workspace-label">MORE</div>
      <nav aria-label="More navigation">
        <button type="button" className={`nav-item ${page === 'notifications' ? 'active' : ''}`} onClick={() => navigate('notifications')}>
          <Bell size={19} />Notifications{unread > 0 && <span className="nav-count">{unread > 99 ? '99+' : unread}</span>}
        </button>
        {secondaryNavItems.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={`nav-item ${page === id ? 'active' : ''}`} onClick={() => navigate(id)}><Icon size={19} />{label}</button>)}
        <button type="button" className="nav-item" onClick={() => { setDialog('help'); setMobile(false); }}><CircleHelp size={19} />Help & shortcuts</button>
      </nav>
      <div className="sidebar-line" />
      <div className="row spread workspace-label">
        <span>YOUR GROUPS</span>
        <button type="button" className="icon-button" aria-label="Create a group" onClick={() => setDialog('group')}>
          <Plus size={16} />
        </button>
      </div>
      <div className="sidebar-groups">{groups.slice(0, 5).map(g => <button type="button" key={g.id} className={`mini-group ${active === g.id ? 'selected' : ''}`} onClick={() => { setActive(g.id); setPage('groups'); setSearch(''); setMobile(false); }}>
        <span className={`mini-group-icon ${g.category}`}>{groupSymbols[g.category]}</span>
        <span>{g.name}</span>
      </button>)}</div>
      <div className="sidebar-bottom">
        <button type="button" className={`nav-item ${page === 'settings' ? 'active' : ''}`} onClick={() => navigate('settings')}>
          <Settings size={19} />Settings</button>
        <button type="button" className="profile-button" onClick={() => navigate('settings')}>
          <Avatar member={profile} />
          <span>
            <strong>{profile.name}</strong>
            {profile.username && <small>@{profile.username}</small>}
          </span>
          <ChevronDown size={15} />
        </button>
      </div>
    </aside>{mobile && <button type="button" className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setMobile(false)} />}
    <div className="main-shell">
      <header className="topbar">
        <div className="row">
          <button type="button" className="icon-button mobile-menu" onClick={() => setMobile(true)} aria-label="Open navigation">
            <Menu />
          </button>
          <span className="breadcrumb">
            <span className="breadcrumb-root">Your space</span> <ChevronRight size={14} />
            <strong>{group ? group.name : navItems.find(i => i.id === page)?.label || secondaryNavItems.find(i => i.id === page)?.label || (page === 'notifications' ? 'Notifications' : page === 'admin' ? 'Admin' : 'Settings')}</strong>
          </span>
        </div>
        <div className="row topbar-actions">
          <button type="button" className="icon-button notification-bell" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} onClick={() => navigate('notifications')}>
            <Bell size={19} />{unread > 0 && <span className="notification-badge">{unread > 99 ? '99+' : unread}</span>}</button>
          <ThemeToggle />
          <InstallButton controller={install} compact />
          <span className={`sync-status ${!online ? 'offline' : ''}`}>{!online ? <WifiOff size={14} /> : <Cloud size={15} />}<span>{!online ? 'Offline' : demo ? 'Demo workspace' : pending.length ? `${pending.length} pending` : 'Cloud connected'}</span>
          </span>
          <span className="divider" />
          <button type="button" className="icon-button" aria-label="Help and keyboard shortcuts" onClick={() => setDialog('help')}>
            <CircleHelp size={19} />
          </button>
          <Avatar member={profile} small />
        </div>
      </header>
      <InstallPromotion controller={install} />
      {demo && <div className="demo-banner">
        <span>
          <Sparkles size={14} /> You’re exploring a demo. Changes stay on this device.</span>
        <button type="button" onClick={() => void ledger.signOut()}>Create your own space <ArrowRight size={14} />
        </button>
      </div>}
      {!online && <div className="status-banner">You're offline. Your changes are saved on this device{demo ? '.' : ' and will sync when you reconnect.'}</div>}
      {update && <div className="status-banner row spread">
        <span>A new version is ready.</span>
        <button type="button" className="text-button" disabled={pending.length > 0} onClick={() => void update(true)}>Update app</button>
      </div>}
      {ledger.error && <div className="error-banner" role="alert">
        <span>{ledger.error}</span>
        <button type="button" className="icon-button" aria-label="Dismiss error" onClick={() => ledger.setError('')}>
          <X size={16} />
        </button>
      </div>}
      {conflict && (() => {
        const changes = compareGroupCopies(conflict.local, conflict.remote);
        return <section className="panel conflict-review" aria-labelledby="conflict-heading">
          <div className="panel-heading"><div><span className="subtle-label">SYNC CONFLICT · {conflict.local.name}</span><h2 id="conflict-heading">Choose how to resolve these copies</h2></div></div>
          <p>Your local copy is still saved on this device. The cloud copy changed on another device. Review the differences, then merge both copies or use the cloud version.</p>
          <ul className="conflict-diff">
            <li><strong>{changes.localOnly.length}</strong> expense{changes.localOnly.length === 1 ? '' : 's'} only on this device</li>
            <li><strong>{changes.cloudOnly.length}</strong> expense{changes.cloudOnly.length === 1 ? '' : 's'} only in the cloud</li>
            <li><strong>{changes.changedBoth.length}</strong> expense{changes.changedBoth.length === 1 ? '' : 's'} edited in both copies</li>
          </ul>
          {!!changes.changedBoth.length && <p className="helper">If you merge, the local edit wins for an expense edited in both copies. Cloud-only expenses are kept. Group name and split defaults use the local copy.</p>}
          <div className="row">
            <button type="button" className="button primary" disabled={!online} onClick={() => ledger.resolveConflict('merge')}>Merge both copies</button>
            <button type="button" className="button danger" disabled={!online} onClick={() => ledger.resolveConflict('cloud')}>Use cloud copy</button>
            <button type="button" className="button" onClick={() => download(`faircrumb-conflict-${conflict.local.id}.json`, JSON.stringify({ local: conflict.local, cloud: conflict.remote }, null, 2), 'application/json')}>Download both copies</button>
          </div>
        </section>;
      })()}
      {!demo && !ledger.security.checking && !ledger.security.hasPassword && <div className="account-reminder">
        <ShieldCheck size={16} />
        <span>{ledger.security.pendingEmail ? 'Confirm your email, then finish setting your password.' : 'This account is not yet protected with a password. Secure it before clearing browser data or changing devices.'}</span>
        <button type="button" className="text-button" onClick={() => navigate('settings')}>Secure account<ArrowRight size={14} />
        </button>
      </div>}
      <main id="main" className="main-content" data-view={`${page}:${active || 'all'}`}>
        <div className="view-content" key={`${page}:${active || 'all'}`}>
          {page === 'overview' && <PushPromptBanner profileId={profile.id} demo={demo} online={online} openSettings={() => navigate('settings')} notify={notify} />}
          {page === 'personal' ? <Suspense fallback={<p role="status">Opening personal spending…</p>}><PersonalSpending key={profile.id} groups={groups} profileId={profile.id} demo={demo} online={online} quickAdd={personalQuickAdd} onQuickAddConsumed={() => setPersonalQuickAdd(undefined)}
            exportMonth={(month, csv) => download(`personal-spending-${month}.csv`, csv)}
            openAddMenu={() => openAddMenu('personal')}
            openGroupExpense={(target, expense) => { setDetail({ group: target, expense }); setConfirmDelete(false); setDialog('detail'); }} /></Suspense>
          : page === 'notifications' ? <NotificationsPage controller={notifications} respond={respondToInvite} online={online} demo={demo} open={async n => {
            if (pending.includes(n.group_id)) throw new Error('Sync your pending group changes before opening this update.');
            let target = groups.find(g => g.id === n.group_id);
            if (!demo) target = await ledger.fetchNotificationGroup(n.group_id);
            const expense = target?.expenses.find(e => e.id === n.expense_id);
            if (!target || !expense) throw new Error('This expense has been deleted. You can mark this notification as read.');
            await notifications.markRead(n.id); setPage('groups'); setActive(target.id); setDetail({ group: target, expense }); setDialog('detail');
          }} /> : page === 'admin' ? (admin.allowed ? <Suspense fallback={<p className="helper" role="status">Opening admin workspace…</p>}>
            <AdminPage />
          </Suspense> : <div className="panel settings-panel">
            <h1>Admin access required</h1>
            <p className="helper">{admin.checking ? 'Checking your verified email with the server…' : admin.error || 'The server has not authorized this account.'}</p>
            <button type="button" className="button" onClick={() => void admin.check()}>Check access</button>
          </div>) : page === 'settings' ? <SettingsPage security={ledger.security} refreshAccount={ledger.refreshAccount} profile={profile} demo={demo} online={online} pending={pending.length} update={ledger.updateProfile} signOut={ledger.signOut} notify={notify} exportData={exportBackup} restoreBackup={restoreBackup} reload={ledger.reloadCloud} install={install} /> : page === 'analytics' ? <>
            <PageHeading eyebrow="A LITTLE CLARITY GOES A LONG WAY" title="Your money, in perspective." subtitle={insightView === 'groups' ? 'What you paid and what you actually spent. Finally, separate.' : 'See where your money went, what came in, and how your cash flow changed.'} actions={<>
              <button type="button" className="button" onClick={() => window.print()}>
                <Download size={16} /> Save PDF</button>
              <button type="button" className="button" onClick={() => insightView === 'groups' ? exportData() : download('faircrumb-personal-insights.csv', personalInsightCsv(personalInsightEntries))}>
                <ArrowDownToLine size={16} />Export CSV</button>
            </>} />
            <div className="tabs insight-view-tabs" role="group" aria-label="Insights type">
              <button type="button" className={insightView === 'groups' ? 'selected' : ''} aria-pressed={insightView === 'groups'} onClick={() => setInsightView('groups')}>Groups</button>
              <button type="button" className={insightView === 'personal' ? 'selected' : ''} aria-pressed={insightView === 'personal'} onClick={() => setInsightView('personal')}>Personal</button>
            </div>
            <div className="insight-filters">
              {insightView === 'groups' && <select aria-label="Insights group" value={active || ''} onChange={e => setActive(e.target.value || null)}>
                <option value="">All groups</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}
              <select aria-label="Insights time period" value={period} onChange={e => setPeriod(e.target.value as InsightPeriod)}>
                <option value="all">All time</option>
                <option value="week">Last 7 days</option>
                <option value="month">This month</option>
                <option value="quarter">This quarter</option>
                <option value="year">This year</option>
                <option value="custom">Custom range</option>
              </select>
              {period === 'custom' && <div className="insight-custom-range">
                <label><span>From</span><input type="date" aria-label="Insights start date" value={customStart} max={customEnd || localDate()} onChange={event => setCustomStart(event.target.value)} /></label>
                <label><span>To</span><input type="date" aria-label="Insights end date" value={customEnd} min={customStart || undefined} max={localDate()} onChange={event => setCustomEnd(event.target.value)} /></label>
              </div>}
            </div>
            {!insightRange.valid && <p className="confirmation-notice" role="status">Choose a valid start and end date to view this range.</p>}
            {insightView === 'groups' ? <>
              <div className="tabs lens-tabs">{[['consumption', 'My actual share'], ['cash', 'Out of pocket'], ['group', 'Group spending']].map(([id, label]) => <button type="button" key={id} className={lens === id ? 'selected' : ''} aria-pressed={lens === id} onClick={() => setLens(id)}>{label}</button>)}</div>
              <Analytics groups={selectedGroups} me={me} lens={lens} range={insightRange} />
            </> : <>
              {personalHistory.error && <p className="form-error" role="alert">Could not load all Personal transactions. Showing saved device data where available. {personalHistory.error} <button type="button" className="text-button" onClick={personalHistory.retry}>Retry</button></p>}
              <PersonalAnalytics entries={personalInsightEntries} range={insightRange} loading={personalHistory.loading} />
            </>}
          </> : page === 'friends' ? <>
            <PageHeading eyebrow="MONEY COMES AND GOES. PEOPLE STAY." title="Your people." subtitle="A clear view of who owes what, one group at a time." />
            <section className="panel">
              <div className="panel-heading">
                <h2>Friends & balances</h2>
                <span className="subtle-label">Strictly within your groups</span>
              </div>{groups.length ? groups.map(g => <div className="friend-group" key={g.id}>
                <button type="button" className="text-button" onClick={() => { setActive(g.id); setPage('groups'); }}>{groupSymbols[g.category]} {g.name}<ChevronRight size={14} />
                </button>{debts(g).filter(d => d.from === me || d.to === me).map(d => {
                  const other = g.members.find(m => m.id === (d.from === me ? d.to : d.from))!; return <div className="friend-row" key={`${d.from}-${d.to}`}>
                    <Avatar member={other} />
                    <div className="grow">
                      <strong>{other.name}</strong>
                      {other.username && <small>@{other.username}</small>}
                    </div>
                    <Amount value={d.to === me ? d.amount : -d.amount} />
                    <button type="button" className="button small-button" onClick={() => { setActive(g.id); setDialog('settle'); }}>Settle up</button>
                  </div>;
                })}{!debts(g).some(d => d.from === me || d.to === me) && <p className="helper">All square in this group. Feels good.</p>}</div>) : <Empty title="Better with friends" detail="Create a group and add your people to get started." action={<button type="button" className="button primary" onClick={() => setDialog('group')}>Create a group</button>} />}</section>
          </> : page === 'activity' ? <>
            <PageHeading eyebrow="EVERY CHANGE HAS A STORY" title="Nothing lost in the shuffle." subtitle="An honest trail of expenses, edits, and settlements." />
            <section className="panel">
              <div className="panel-heading">
                <h2>Activity log</h2>
                <ShieldCheck size={18} />
              </div>{groups.flatMap(g => g.audit.map(a => ({ ...a, group: g.name, groupId: g.id }))).sort((a, b) => b.at.localeCompare(a.at)).length ? groups.flatMap(g => g.audit.map(a => ({ ...a, group: g.name, groupId: g.id }))).sort((a, b) => b.at.localeCompare(a.at)).map(a => <div className="activity-row" key={a.id}>
                <span className="activity-dot">
                  <Check size={16} />
                </span>
                <div className="grow">
                  <strong>{a.actor} · {a.action.toLowerCase()}</strong>
                  <p>{a.description}</p>
                  <small>{a.group}</small>
                  {restorableExpense(groups.find(g => g.id === a.groupId)!, a) && <button type="button" className="text-button restore-button" onClick={() => { try { const latest = groups.find(g => g.id === a.groupId)!; const expense = restorableExpense(latest, a); if (!expense) return; ledger.commit(audit({ ...latest, expenses: [expense, ...latest.expenses] }, 'Restored expense', expense.description, { expenseId: expense.id, after: expense })); notify('Expense restored. Balances recalculated.'); } catch (e) { ledger.setError((e as Error).message); } }}>Restore expense</button>}
                </div>
                <time>{new Date(a.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</time>
              </div>) : <Empty title="A fresh start" detail="Every expense you add, edit, or delete will appear here." />}</section>
          </> : <>
            {group ? <>
              <button type="button" className="back-button" onClick={() => setActive(null)}>
                <ArrowLeft size={15} /> All groups</button>
              <PageHeading eyebrow={`${group.members.length} PEOPLE · ${group.currency} · ${group.category.toUpperCase()}`} title={group.name} subtitle="The memories are shared. The maths is handled." actions={<>
                <button type="button" className="button" aria-expanded={groupToolsOpen} aria-controls="group-tools-drawer" onClick={() => setGroupToolsOpen(true)}><MoreHorizontal size={17} />Group tools</button>
                <button type="button" className="button primary" onClick={openExpense}>
                  <Plus size={18} />Add expense</button>
              </>} />
              <div className="group-members">{group.members.map(m => <span className="member-chip" key={m.id}>
                <Avatar member={m} small />{m.id === me ? 'You' : m.name.split(' ')[0]}{m.ghost && <span className="ghost-label">unclaimed</span>}</span>)}
              </div>
            </> : <PageHeading eyebrow={`${greet.toUpperCase()}, ${profile.name.split(' ')[0].toUpperCase()} ☀`} title={page === 'groups' ? 'Your groups' : 'Less figuring. More living.'} subtitle={page === 'groups' ? 'Trips, homes, and everything you do together.' : 'Your group balances and recent shared expenses.'} actions={<button type="button" className="button primary" onClick={() => openAddMenu(page === 'groups' ? 'groups' : 'all')}><Plus size={18} />Add</button>} />}
            {page === 'overview' && <section className="home-personal-card" aria-label="Personal spending">
              <span className="home-personal-icon"><Wallet size={20} /></span>
              <div className="home-personal-copy"><strong>Your personal spending</strong><p>Keep private expenses, income, and accounts in your own space.</p></div>
              <div className="home-personal-actions">
                <button type="button" className="button" onClick={() => openPersonalQuickAdd('expense')}><Plus size={15} />Add expense</button>
                <button type="button" className="text-button" onClick={() => navigate('personal')}>Open Personal <ArrowRight size={14} /></button>
              </div>
            </section>}
            {(!!group || page === 'overview' && groups.length > 0) && <div className="balance-grid">
              <div className="balance-card net">
                <div className="row spread">
                  <span>{group ? 'Your group balance' : 'Your total balance'}</span>
                  <span className="balance-symbol">
                    <Wallet size={19} />
                  </span>
                </div>
                <div className="balance-number">{money(group ? balances(group)[me] || 0 : totalNet)}</div>
                <div className="row balance-foot">
                  <span className="tiny-dot" />{(group ? balances(group)[me] || 0 : totalNet) >= 0 ? 'Looking good. You’re owed overall.' : 'A little to square up with your people.'}</div>
                <svg className="balance-squiggle" viewBox="0 0 180 70" aria-hidden="true">
                  <path d="M0 60 Q30 5 55 40 T100 22 T145 12 T180 0" fill="none" stroke="currentColor" strokeWidth="2" />
                </svg>
              </div>
              <div className="balance-card">
                <div className="row spread">
                  <span>You are owed</span>
                  <span className="balance-symbol green">
                    <ArrowDownLeft size={20} />
                  </span>
                </div>
                <div className="balance-number positive">{money(group ? Math.max(0, balances(group)[me] || 0) : receive)}</div>
                <div className="balance-foot">A few friendly IOUs <span className="mini-arrow">↙</span>
                </div>
              </div>
              <div className="balance-card">
                <div className="row spread">
                  <span>You owe</span>
                  <span className="balance-symbol peach">
                    <ArrowUpRight size={20} />
                  </span>
                </div>
                <div className="balance-number negative">{money(group ? Math.max(0, -(balances(group)[me] || 0)) : owe)}</div>
                <button type="button" className="balance-foot text-button" onClick={() => { setDialog('settle'); }}>Let’s square things up <ArrowRight size={14} />
                </button>
              </div>
            </div>}
            {!group && page === 'groups' && <section className="groups-section">
              <div className="section-heading">
                <div className="row">
                  <h2>Your groups</h2>
                  <span className="count-pill">{groups.length}</span>
                </div>
                <button type="button" className="text-button" onClick={() => setDialog('group')}>Create a group <Plus size={15} />
                </button>
              </div>{groups.length ? <div className="group-grid">{groups.map(g => <button type="button" className={`group-card ${g.category}`} key={g.id} onClick={() => { setActive(g.id); setPage('groups'); setSearch(''); }}>
                <div className="group-cover">
                  <span>{groupSymbols[g.category] || '✨'}</span>
                  <span className="group-category">{g.category === 'trip' ? 'A LITTLE ADVENTURE' : g.category === 'home' ? 'HOME, SWEET HOME' : 'THE EVERYDAY GOOD'}</span>
                  <ArrowUpRight size={17} />
                </div>
                <div className="group-card-body">
                  <h3>{g.name}</h3>
                  <p>{g.members.length} people <span>·</span> {g.expenses.filter(e => e.splitType !== 'SETTLEMENT').length} expenses</p>
                  <div className="row spread group-card-footer">
                    <div className="avatar-stack">{g.members.slice(0, 4).map(m => <Avatar key={m.id} member={m} small />)}</div>
                    <Amount value={balances(g)[me] || 0} />
                  </div>
                </div>
              </button>)}</div> : <Empty title="Make room for your people" detail="Start with your next trip, your apartment, or just dinner." action={<button type="button" className="button primary" onClick={() => setDialog('group')}>
                <Plus size={16} /> Create your first group</button>} />}</section>}
            {group && groupToolsOpen && <div className="group-tools-overlay">
              <button type="button" className="group-tools-backdrop" aria-label="Close group tools" onClick={() => setGroupToolsOpen(false)} />
              <dialog open id="group-tools-drawer" ref={groupToolsRef} className="group-tools-drawer" aria-modal="true" aria-labelledby="group-tools-title">
                <header className="group-tools-header"><div><span className="eyebrow">{group.name}</span><h2 id="group-tools-title">Group tools</h2></div><button type="button" className="icon-button" aria-label="Close group tools" autoFocus onClick={() => setGroupToolsOpen(false)}><X size={18} /></button></header>
                <div className="group-tools-content">
                  <p className="group-tools-intro">Keep this group moving, from settling up to reviewing its history.</p>
                  <h3>Manage this group</h3>
                  <button type="button" className="group-tool-action" onClick={() => { setGroupToolsOpen(false); setDialog('settle'); }}><span className="group-tool-icon"><ArrowRight size={17} /></span><span><strong>Settle up</strong><small>Record payments between members</small></span><ChevronRight size={16} /></button>
                  <button type="button" className="group-tool-action" onClick={() => { setGroupToolsOpen(false); setDialog('invite'); }}><span className="group-tool-icon"><Link size={17} /></span><span><strong>Invite people</strong><small>Bring someone into this group</small></span><ChevronRight size={16} /></button>
                  <button type="button" className="group-tool-action" onClick={() => { setGroupToolsOpen(false); setDialog('defaults'); }}><span className="group-tool-icon"><Settings size={17} /></span><span><strong>Split defaults</strong><small>Set how future expenses are split</small></span><ChevronRight size={16} /></button>
                  <h3>Review and export</h3>
                  <button type="button" className="group-tool-action" onClick={() => { setGroupToolsOpen(false); setPage('analytics'); }}><span className="group-tool-icon"><BarChart3 size={17} /></span><span><strong>Group insights</strong><small>See spending and category breakdowns</small></span><ChevronRight size={16} /></button>
                  <button type="button" className="group-tool-action" onClick={() => { setGroupToolsOpen(false); exportData(); }}><span className="group-tool-icon"><Download size={17} /></span><span><strong>Export CSV</strong><small>Download group expense data</small></span><ChevronRight size={16} /></button>
                  <button type="button" className="group-tool-action" onClick={() => { setGroupToolsOpen(false); window.print(); }}><span className="group-tool-icon"><Download size={17} /></span><span><strong>Save PDF</strong><small>Print a copy of this group</small></span><ChevronRight size={16} /></button>
                  <div className="group-tool-danger-zone"><button type="button" className="group-tool-action danger" disabled={debts(group).length > 0 || pending.includes(group.id) || (!demo && (!online || group.createdBy !== me))} title={debts(group).length ? 'Settle all balances before deleting this group' : pending.includes(group.id) ? 'Sync pending changes before deleting this group' : !demo && group.createdBy !== me ? 'Only the group creator can delete it' : undefined} onClick={() => { setGroupToolsOpen(false); setDialog('delete-group'); }}><span className="group-tool-icon"><X size={17} /></span><span><strong>Delete group</strong><small>{debts(group).length ? 'Settle all balances first' : pending.includes(group.id) ? 'Sync changes before deleting' : 'Remove this group and its history'}</small></span><ChevronRight size={16} /></button></div>
                </div>
              </dialog>
            </div>}
            <div className={`content-columns ${page === 'overview' && !group ? 'with-insights' : ''}`}>
              <section className="panel expense-panel">
                <div className="panel-heading">
                  <h2>{group ? 'Group expenses' : page === 'overview' ? 'Recent group expenses' : 'All group expenses'}</h2>
                  <span className="subtle-label">{allExpenses.length} total</span>
                </div>
                <div className="expense-controls">
                  <label className="search-box">
                    <Search size={16} />
                    <input aria-label="Search expenses" placeholder="Find an expense…" value={search} onChange={e => setSearch(e.target.value)} />{search && <button type="button" className="icon-button" aria-label="Clear search" onClick={() => setSearch('')}>
                      <X size={14} />
                    </button>}</label>
                  <select aria-label="Filter by category" value={filter} onChange={e => setFilter(e.target.value)}>
                    <option value="all">All categories</option>{[...categories, 'Settlement'].map(c => <option key={c}>{c}</option>)}</select>
                </div>
                <div className="expense-table">
                  <div className="table-labels">
                    <span>EXPENSE</span>
                    <span>AMOUNT</span>
                    <span>YOUR SHARE</span>
                  </div>{filtered.length ? filtered.slice(0, page === 'overview' && !group ? 6 : 1000).map(({ g, e }) => {
                    const share = e.splits.find(s => s.memberId === me); return <button type="button" className="expense-row" key={e.id} onClick={() => { setDetail({ group: g, expense: e }); setConfirmDelete(false); setDialog('detail'); }}>
                      <span className="expense-main">
                        <span className={`category-icon cat-${e.category.split(' ')[0].toLowerCase()}`}>{categoryIcons[e.category] || '🧾'}</span>
                        <span className="expense-description">
                          <strong>{e.description}</strong>
                          <small>{group ? e.category : g.name}<span>·</span>{new Date(e.date + 'T12:00:00').toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })}</small>
                        </span>
                      </span>
                      <span className="expense-total">
                        <strong>{money(e.amount)}</strong>
                        <small>{e.splits.filter(s => s.paid > 0).length > 1 ? 'Multiple payers' : `${memberName(g, e.splits.find(s => s.paid > 0)?.memberId || '').split(' ')[0]} paid`}</small>
                      </span>
                      <span className={`expense-share ${e.splitType === 'SETTLEMENT' ? 'positive' : ''}`}>
                        <strong>{e.splitType === 'SETTLEMENT' ? 'Settled' : money(share?.owed || 0)}</strong>
                        <small>{e.excluded ? 'excluded from stats' : e.splitType === 'SETTLEMENT' ? 'payment recorded' : e.splitType === 'EQUAL' ? 'split equally' : 'custom split'}</small>
                      </span>
                    </button>;
                  }) : <Empty title={search || filter !== 'all' ? 'No matching expenses' : 'The first one’s on the board'} detail={search || filter !== 'all' ? 'Try another search or category.' : 'Add a shared expense. We’ll handle who owes what.'} action={!search && filter === 'all' ? <button type="button" className="button" onClick={openExpense}>Add an expense <Plus size={15} />
                  </button> : undefined} />}</div>{filtered.length > 6 && page === 'overview' && !group && <button type="button" className="panel-bottom-link" onClick={() => setPage('groups')}>View all expenses <ArrowRight size={14} />
                  </button>}</section>
              {page === 'overview' && !group && <aside className="insights-rail">
                <section className="panel quick-insight">
                  <div className="panel-heading">
                    <h2>A little insight</h2>
                    <span className="insight-icon">
                      <BarChart3 size={16} />
                    </span>
                  </div>
                  <div className="insight-content">
                    <span className="subtle-label">YOUR ACTUAL SHARE · ALL TIME</span>
                    <h3>{money(selectedGroups.reduce((a, g) => a + g.expenses.reduce((s, e) => s + lensAmount(e, 'consumption', me), 0), 0))}</h3>
                    <p>What you consumed,<br />whoever picked up the tab.</p>
                    <MiniCategories groups={selectedGroups} me={me} />
                  </div>
                  <button type="button" className="panel-bottom-link" onClick={() => setPage('analytics')}>Explore your insights <ArrowUpRight size={15} />
                  </button>
                </section>
              </aside>}
            </div>
          </>}
        </div>
        <footer className="page-footer">
          <span>
            <Leaf size={13} /> A little less owing. A lot more living.</span>
          <span>Made for your people. Free for everyone.</span>
        </footer>
      </main>
    </div>
    <nav className="bottom-nav" aria-label="Mobile navigation">{navItems.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={page === id ? 'active' : ''} onClick={() => navigate(id)}>
      <Icon size={20} />
      <span>{label}</span>
    </button>)}<button type="button" className="mobile-add" aria-label="Add" onClick={() => openAddMenu(page === 'personal' ? 'personal' : page === 'groups' ? 'groups' : 'all')}>
        <Plus size={23} />
      </button>
    </nav>
    {dialog === 'add' && <Modal title={addMenuContext === 'groups' ? 'Add to Groups' : addMenuContext === 'personal' ? 'Add to Personal' : 'Add to faircrumb'} close={() => setDialog(null)}>
      <div className="add-action-groups">
        {(addMenuContext === 'all' || addMenuContext === 'groups') && <section><h3>Groups</h3><div className="add-action-list">
          <button type="button" className="button primary" onClick={() => runAddAction('group-expense')}><Plus size={16} />Group expense</button>
          {groups.length > 0 && <button type="button" className="button" onClick={() => runAddAction('settle')}><ArrowRight size={16} />Settle up</button>}
          {group && <button type="button" className="button" onClick={() => runAddAction('invite')}><Link size={16} />Invite people</button>}
          <button type="button" className="button" onClick={() => runAddAction('new-group')}><FolderHeart size={16} />Create group</button>
        </div></section>}
        {(addMenuContext === 'all' || addMenuContext === 'personal') && <section><h3>Personal</h3><div className="add-action-list">
          <button type="button" className="button primary" onClick={() => runAddAction('expense')}><Plus size={16} />Expense</button>
          <button type="button" className="button" onClick={() => runAddAction('income')}><ArrowDownLeft size={16} />Income</button>
          <button type="button" className="button" onClick={() => runAddAction('recurring')}><Clock3 size={16} />Recurring expense</button>
          <button type="button" className="button" onClick={() => runAddAction('transfer')}><ArrowRight size={16} />Transfer</button>
          <button type="button" className="button" onClick={() => runAddAction('payment')}><Wallet size={16} />Pay credit card</button>
          <button type="button" className="button" onClick={() => runAddAction('account')}><Plus size={16} />Add account</button>
        </div></section>}
      </div>
      {addMenuContext === 'groups' && <button type="button" className="text-button add-context-switch" onClick={() => openAddMenu('personal')}>Looking for personal options? Switch to Personal <ArrowRight size={14} /></button>}
      {addMenuContext === 'personal' && <button type="button" className="text-button add-context-switch" onClick={() => openAddMenu('groups')}>Need to split something? Switch to Groups <ArrowRight size={14} /></button>}
    </Modal>}
    {dialog === 'expense' && <Modal title={editing ? 'Edit expense' : 'Add a shared expense'} close={() => setDialog(null)}>
      <ExpenseForm key={editing?.id || active || 'new'} groups={groups} initialGroup={(editing && detail?.group.id) || active || groups[0]?.id || ''} me={me} existing={editing} onSave={saveExpense} upload={!demo && online ? ledger.uploadReceipt : undefined} />
    </Modal>}
    {dialog === 'group' && <Modal title="Good things start with a group." close={() => setDialog(null)}>
      <CreateGroup me={profile} onSave={g => { ledger.commit(g); setActive(g.id); setPage('groups'); setDialog('invite'); notify('Your group is ready. Add your people.'); }} />
    </Modal>}
    {dialog === 'delete-group' && group && <Modal title="Delete this group?" close={() => setDialog(null)}>
      <p className="modal-intro">Delete {group.name} and its shared history for every member? This can’t be undone. All balances must be settled first.</p>
      {debts(group).length > 0 && <p className="form-error" role="alert">This group still has outstanding balances. Record the payments before deleting it.</p>}
      <div className="row"><button type="button" className="button danger" disabled={debts(group).length > 0 || pending.includes(group.id) || (!demo && (!online || group.createdBy !== me))} onClick={async () => {
        try { await ledger.deleteGroup(group.id); setDialog(null); setActive(null); setPage('groups'); notify('Group deleted.'); }
        catch (error) { ledger.setError((error as Error).message); }
      }}>Delete group</button><button type="button" className="button" onClick={() => setDialog(null)}>Keep group</button></div>
    </Modal>}
    {dialog === 'defaults' && group && <Modal title="Your usual split, remembered." close={() => setDialog(null)}>
      <SplitDefaults group={group} save={value => { ledger.commit(audit({ ...group, defaultSplit: value }, 'Updated split defaults', group.name)); setDialog(null); notify('Default split saved for future expenses.'); }} />
    </Modal>}
    {dialog === 'invite' && group && <Modal title="Invite to this group" close={() => setDialog(null)}>
      <InvitePanel groupId={group.id} enabled={!demo && online && !pending.includes(group.id) && group.revision > 0} />
    </Modal>}
    {dialog === 'settle' && <Modal title="A clean slate feels good." close={() => setDialog(null)}>
      <p className="modal-intro">Simplified within each group. Record a payment only after the money has been sent.</p>{selectedGroups.some(g => debts(g).length) ? selectedGroups.flatMap(g => debts(g).map(d =>
        <SettlementCard key={`${g.id}-${d.from}-${d.to}`} group={g} debt={d} me={me} save={saveExpense} />)) : <Empty title="All square!" detail="No payments needed. Go make some new memories." />}</Modal>}
    {dialog === 'detail' && detail && <Modal title="The little details." close={() => setDialog(null)}>
      <div className="expense-detail">
        <span className="detail-emoji">{categoryIcons[detail.expense.category]}</span>
        <h3>{detail.expense.description}</h3>
        <div className="detail-amount">{money(detail.expense.amount)}</div>
        <p>{detail.group.name} · {new Date(detail.expense.date + 'T12:00:00').toLocaleDateString('en-IN', { dateStyle: 'long' })}</p>
        <span className="tag">{detail.expense.splitType.toLowerCase()} split{detail.expense.excluded ? ' · excluded from insights' : ''}</span>
      </div>
      <div className="detail-splits">
        <div className="row spread muted">
          <span>PERSON</span>
          <span>PAID / SHARE</span>
        </div>{detail.expense.splits.map(s => {
          const m = detail.group.members.find(m => m.id === s.memberId)!; return <div className="row spread" key={s.memberId}>
            <span className="row">
              <Avatar member={m} small />{m.name}</span>
            <span>{money(s.paid)} <span className="muted">/ {money(s.owed)}</span>
            </span>
          </div>;
        })}</div>{detail.expense.splitType !== 'SETTLEMENT' && <div className="row">
          <button type="button" className="button grow" onClick={() => { if (page !== 'personal') setActive(detail.group.id); setEditing(detail.expense); setDialog('expense'); }}>Edit expense</button>
          <button type="button" className="button danger" onClick={() => setConfirmDelete(true)}>Delete</button>
        </div>}{detail.expense.splitType === 'SETTLEMENT' && detail.expense.splits.some(s => s.memberId === me && (s.paid > 0 || s.owed > 0)) && <button type="button" className="button danger full" onClick={() => setConfirmDelete(true)}>Undo payment record</button>}{confirmDelete && <div className="delete-confirm">
          <p>{detail.expense.splitType === 'SETTLEMENT' ? 'Undo this payment record? The debt returns. This does not refund or reverse any real transfer.' : groups.find(group => group.id === detail.group.id)?.expenses.some(expense => expense.splitType === 'SETTLEMENT') ? 'This group has settlement records. Deleting this expense recalculates the balance, but does not alter those records. Review the remaining balance afterward. You can restore the expense from Activity.' : 'Delete this expense? Balances will update. You can restore it from Activity.'}</p>
          <button type="button" className="button danger" onClick={() => { const latest = groups.find(g => g.id === detail.group.id)!; ledger.commit(audit({ ...latest, expenses: latest.expenses.filter(e => e.id !== detail.expense.id) }, detail.expense.splitType === 'SETTLEMENT' ? 'Reversed payment' : 'Deleted expense', `${detail.expense.description} · ${money(detail.expense.amount)}`, { expenseId: detail.expense.id, before: detail.expense })); setDialog(null); notify(detail.expense.splitType === 'SETTLEMENT' ? 'Payment record undone. No money was moved.' : 'Expense deleted. Restore it from Activity.'); }}>{detail.expense.splitType === 'SETTLEMENT' ? 'Yes, undo record' : 'Yes, delete expense'}</button>
          <button type="button" className="text-button" onClick={() => setConfirmDelete(false)}>Keep it</button>
        </div>}{detail.expense.receipt && <ReceiptLink path={detail.expense.receipt} />}<h4>Group history</h4>{detail.group.audit.filter(a => (a.expenseId === detail.expense.id || (!a.expenseId && a.description.includes(detail.expense.description)))).map(a => <p className="helper" key={a.id}>{a.actor} · {a.action} · {new Date(a.at).toLocaleString()}<br />{a.description}</p>)}{!detail.group.audit.some(a => (a.expenseId === detail.expense.id || (!a.expenseId && a.description.includes(detail.expense.description)))) && <p className="helper">No recorded edits for this expense.</p>}</Modal>}
    {dialog === 'help' && <Modal title="A little help." close={() => setDialog(null)}>
      <div className="help-content">
        <h3>Shared expenses, without the strings.</h3>
        <p>Create a group, invite friends by email, and start adding expenses. Choose equal, exact, percentage, shares, or item-based splits.</p>
        <h4>Actual share vs. out of pocket</h4>
        <p>Your share is what you consumed. Out of pocket is what you paid, including settlements. Personal transfers stay out of consumption charts.</p>
        <h4>Offline & sync</h4>
        <p>The app works offline after your first visit. Cloud changes queue on this device. Keep the app open after reconnecting until pending changes finish. Conflicts are shown in Settings.</p>
        <h4>Keep your account</h4>
        <p>Anonymous accounts live in your browser. Add your email and set a password in Settings before clearing site data or switching devices. Keep ghost claim tokens private.</p>
        <h4>Install on your phone</h4>
        <p>Add faircrumb to your home screen for easy access.</p>
        <InstallButton controller={install} />
      </div>
    </Modal>}
    {toast && <div className="toast" role="status">
      <Check size={17} />{toast}</div>}
  </div>;
}
function PageHeading({ eyebrow, title, subtitle, actions }: {
  eyebrow: string;
  title: string;
  subtitle: string;
  actions?: ReactNode;
}) {
  return <div className="page-heading">
    <div>
      <div className="eyebrow">{eyebrow}</div>
      <h1>{title}</h1>
      <p>{subtitle}</p>
    </div>{actions && <div className="heading-actions">{actions}</div>}</div>;
}
function Onboarding({ onStart, demo, error, install, invitation = false, invitePreview }: {
  invitation?: boolean;
  invitePreview?: InvitePreviewState | null;
  install: InstallController;
  onStart: (name: string, email: string, password: string, login: boolean) => Promise<string>;
  demo: () => void;
  error: string;
}) {
  const [login, setLogin] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  useEffect(() => { if (invitePreview?.email) setEmail(invitePreview.email); }, [invitePreview?.email]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setPasswordVisible(false);
    setBusy(true);
    setIssue('');
    try {
      const result = await onStart(name.trim(), email, password, login);
      if (result === 'confirm-email') {
        setLogin(true);
        setPassword('');
        setConfirmation('Check your email for a confirmation link. Once verified, you can sign in and respond to group invitations in Notifications.');
      }
    }
    catch (e) {
      setIssue((e as Error).message);
    }
    finally {
      setBusy(false);
    }
  }
  return <main className="welcome">
    <div className="welcome-story">
      <a href="#" className="brand">
        <span className="brand-mark" aria-hidden="true">
          <img src="/icon.svg" alt="" />
        </span>faircrumb.</a>
      <div className="welcome-copy">
        <div className="eyebrow">LESS OWING. MORE LIVING.</div>
        <h1>For the trips.<br />The dinners.<br />
          <em>Your people.</em>
        </h1>
        <p>Split the expenses, keep the memories.<br />No subscriptions. No awkward maths.</p>
        <div className="welcome-illustration">
          <span>🏝️</span>
          <div>
            <span>GOOD COMPANY</span>
            <strong>Priceless.</strong>
            <small>The rest? We’ll split it.</small>
          </div>
          <span className="illustration-star">✳</span>
        </div>
        <div className="welcome-features">
          <span>
            <Check size={16} />Unlimited expenses</span>
          <span>
            <Check size={16} />Every insight, free</span>
          <span>
            <Check size={16} />Works offline</span>
        </div>
      </div>
      <small>Built for friends. Free for everyone.</small>
    </div>
    <div className="welcome-form">
      <div className="welcome-appearance">
        <ThemeToggle />
      </div>
      <div className="onboarding-card">{invitation && (!invitePreview || invitePreview.status === 'loading' || invitePreview.status === 'unavailable' || invitePreview.status === 'invalid') && <p className="confirmation-notice">{invitePreview?.status === 'loading' ? 'Checking this group invitation…' : invitePreview?.status === 'invalid' ? 'This invitation link could not be found. You can still create an account.' : invitePreview?.status === 'unavailable' ? 'Connect to check this invitation. You can still create an account.' : 'Sign in or create an account using the email this group invitation was sent to.'}</p>}
        {invitation && invitePreview?.status === 'unavailable' && <p className="confirmation-notice" role="status">Sign in or create an account using the email this group invitation was sent to. Connect to verify the invitation.</p>}
        {invitePreview?.status === 'active' && <p className="confirmation-notice" role="status">You’re invited to {invitePreview.groupName || 'a group'}{invitePreview.inviterName ? ` by ${invitePreview.inviterName}` : ''}. Continue with {invitePreview.email}; this email is locked to the invitation.</p>}
        {invitePreview?.status === 'expired' && <p className="form-error" role="status">This invitation link has expired. The invited email is filled in, but you can change it. You can still create an account; this link will not add you to the group.</p>}
        {invitePreview?.status === 'revoked' && <p className="form-error" role="status">This invitation link was revoked. The invited email is filled in, but you can change it. You can still create an account; this link will not add you to the group.</p>}
        {invitePreview?.status === 'declined' && <p className="form-error" role="status">This invitation was declined. The invited email is filled in, but you can change it and still create an account.</p>}
        {invitePreview?.status === 'accepted' && <p className="confirmation-notice" role="status">This invitation was already accepted. The invited email is filled in; you can still sign in or create an account.</p>}
        <InstallPromotion controller={install} />
        <span className="pill">
          <Leaf size={13} /> A LITTLE LESS FRICTION</span>
        <h2>{login ? 'Sign in' : 'Create an account'}</h2>
        {confirmation && <p className="confirmation-notice" role="status">{confirmation}</p>}
        <form className="form-stack" onSubmit={submit}>
          {!login && <Field label="Your name">
            <input autoComplete="name" placeholder="Alex Morgan" maxLength={60} required value={name} onChange={e => setName(e.target.value)} />
          </Field>}
          <Field label="Email">
            <input type="email" autoComplete="email" placeholder="you@example.com" required maxLength={254} readOnly={invitePreview?.status === 'active' || invitation && invitePreview?.status === 'loading'} value={email} onChange={e => setEmail(e.target.value)} />
          </Field>
          <div className="field">
            <span><label htmlFor="onboarding-password">Password</label></span>
            <PasswordInput id="onboarding-password" visible={passwordVisible} setVisible={setPasswordVisible} autoComplete={login ? 'current-password' : 'new-password'} minLength={login ? undefined : 12} aria-describedby={login ? undefined : 'onboarding-password-hint'} required value={password} onChange={e => setPassword(e.target.value)} />
            {!login && <small id="onboarding-password-hint">At least 12 characters.</small>}
          </div>
          {(issue || error) && <p className="form-error" role="alert">{issue || error}</p>}
          <button type="submit" className="button primary full" disabled={busy}>
            {busy ? 'Please wait…' : login ? 'Sign in' : 'Create account'}<ArrowRight size={17} />
          </button>
        </form>
        <button type="button" className="onboarding-switch text-button" disabled={busy} onClick={() => { setLogin(!login); setIssue(''); setConfirmation(''); setPassword(''); setPasswordVisible(false); }}>
          {login ? 'Create an account' : 'Already have an account? Sign in'}
        </button>
        <div className="or-line">
          <span>or take a look around</span>
        </div>
        <button type="button" className="button full" onClick={demo}>Explore the demo <ArrowUpRight size={16} />
        </button>
        <p className="onboarding-foot">
          <ShieldCheck size={14} /> Your expenses are your business. Always.</p>
      </div>
    </div>
  </main>;
}
function CreateGroup({ me, onSave }: {
  me: Member;
  onSave: (g: Group) => void;
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('trip');
  return <form className="form-stack" onSubmit={e => {
    e.preventDefault();
    if (name.trim())
      onSave({ id: uid(), name: name.trim(), category, currency: 'INR', members: [me], expenses: [], audit: [], revision: 0 });
  }}>
    <p className="modal-intro">For a big adventure or the everyday little things.</p>
    <Field label="Group name">
      <input required maxLength={80} autoFocus placeholder="A weekend worth remembering" value={name} onChange={e => setName(e.target.value)} />
    </Field>
    <Field label="What brings you together?">
      <select value={category} onChange={e => setCategory(e.target.value)}>{Object.entries(groupSymbols).map(([id, s]) => <option key={id} value={id}>{s} {id[0].toUpperCase() + id.slice(1)}</option>)}</select>
    </Field>
    <Field label="Currency">
      <select disabled>
        <option>INR · Indian rupee (₹)</option>
      </select>
    </Field>
    <p className="helper">Groups keep their own balances. No cross-group surprises.</p>
    <button type="submit" className="button primary full">Create group <Plus size={16} />
    </button>
  </form>;
}

function MiniCategories({ groups, me }: {
  groups: Group[];
  me: string;
}) {
  const totals = categories.map(c => ({ name: c, amount: groups.reduce((a, g) => a + g.expenses.filter(e => e.category === c).reduce((s, e) => s + lensAmount(e, 'consumption', me), 0), 0) })).filter(c => c.amount > 0).sort((a, b) => b.amount - a.amount); const total = totals.reduce((a, c) => a + c.amount, 0); return <>
    <div className="stacked-bar" role="img" aria-label={totals.map(c => `${c.name}: ${money(c.amount)}`).join(', ') || 'No spending yet'}>{totals.map((c, i) => <span key={c.name} style={{ width: `${c.amount / total * 100}%`, background: `var(--chart-${i % 7})` }} />)}</div>
    <div className="category-legend">{totals.slice(0, 3).map((c, i) => <div className="row spread" key={c.name}>
      <span className="row">
        <i style={{ background: `var(--chart-${i})` }} />{c.name}</span>
      <strong>{Math.round(c.amount / total * 100)}%</strong>
    </div>)}</div>
  </>;
}
function DonutPanel({ title, total, items, emptyMessage }: {
  title: string; total: number; items: { name: string; amount: number }[]; emptyMessage: string;
}) {
  let angle = 0;
  const gradient = items.map((item, index) => {
    const start = angle;
    angle += item.amount / Math.max(total, 1) * 360;
    return `var(--chart-${index % 7}) ${start}deg ${angle}deg`;
  }).join(',');
  return <section className="panel">
    <div className="panel-heading"><h2>{title}</h2><span className="subtle-label">BY CATEGORY</span></div>
    <div className="donut-layout">
      <div className="donut" style={{ background: items.length ? `conic-gradient(${gradient})` : 'var(--line)' }} role="img" aria-label={`${title}: ${items.map(item => `${item.name} ${money(item.amount)}`).join(', ') || 'No transactions yet'}`}>
        <div><small>{title.toUpperCase()}</small><strong>{money(total)}</strong></div>
      </div>
      <div className="donut-legend">{items.length ? items.map((item, index) => <div className="row spread" key={item.name}>
        <span className="row"><i style={{ background: `var(--chart-${index % 7})` }} />{item.name}</span><strong>{money(item.amount)}</strong>
      </div>) : <p className="helper">{emptyMessage}</p>}</div>
    </div>
  </section>;
}

function Analytics({ groups, me, lens, range }: { groups: Group[]; me: string; lens: string; range: InsightRange }) {
  const expenses = getGroupInsightExpenses(groups, range).map(item => item.expense);
  const total = expenses.reduce((sum, expense) => sum + lensAmount(expense, lens, me), 0);
  const categoriesByAmount = [...categories, 'Settlement'].map(name => ({ name, amount: expenses.filter(expense => expense.category === name).reduce((sum, expense) => sum + lensAmount(expense, lens, me), 0) })).filter(item => item.amount > 0).sort((a, b) => b.amount - a.amount);
  const dates = expenses.map(expense => expense.date).sort();
  const chartStart = range.start || dates[0] || range.end;
  const { buckets } = getInsightBuckets(chartStart, range.end);
  const series = buckets.map(bucket => ({ ...bucket, amount: expenses.filter(expense => expense.date >= bucket.start && expense.date <= bucket.end).reduce((sum, expense) => sum + lensAmount(expense, lens, me), 0) }));
  const maximum = Math.max(1, ...series.map(item => item.amount));
  const members = Array.from(new Map(groups.flatMap(group => group.members).map(member => [member.id, member])).values()).map(member => ({
    member,
    paid: expenses.reduce((sum, expense) => sum + (expense.splits.find(split => split.memberId === member.id)?.paid || 0), 0),
    owed: expenses.filter(expense => !expense.excluded && expense.splitType !== 'SETTLEMENT').reduce((sum, expense) => sum + (expense.splits.find(split => split.memberId === member.id)?.owed || 0), 0),
  }));
  const maxMember = Math.max(1, ...members.flatMap(item => [item.paid, item.owed]));
  const groupTotals = (range.valid ? groups : []).map(group => ({ name: group.name, amount: group.expenses.filter(expense => dateIsInRange(expense.date, range)).reduce((sum, expense) => sum + lensAmount(expense, lens, me), 0) })).filter(item => item.amount > 0).sort((a, b) => b.amount - a.amount);
  const maxGroup = Math.max(1, ...groupTotals.map(item => item.amount));
  return <>
    <div className="analytics-summary">
      <span>{lens === 'cash' ? 'Your out-of-pocket payments' : lens === 'group' ? 'Total shared spending' : 'Your true consumption'} · {range.label}</span>
      <strong>{money(total)}</strong>
      <p>{lens === 'cash' ? 'Includes settlements: money that left your pocket.' : 'Settlements and excluded transfers are left out.'}</p>
    </div>
    <div className="analytics-grid">
      <DonutPanel title="Where it went" total={total} items={categoriesByAmount} emptyMessage="There are no shared expenses in this range." />
      <section className="panel">
        <div className="panel-heading"><h2>Activity over time</h2><span className="subtle-label">{range.label.toUpperCase()}</span></div>
        <div className="bar-chart" data-scroll={series.length > 14 || undefined}>{series.map(item => <div className="bar-column" key={item.start} title={`${item.start} – ${item.end}: ${money(item.amount)}`}>
          <span>{money(item.amount)}</span><div className="bar-track"><div style={{ height: `${item.amount / maximum * 100}%` }} /></div><small>{item.label}</small>
        </div>)}</div>
      </section>
      <section className="panel">
        <div className="panel-heading"><h2>Paid vs. consumed</h2><span className="row chart-key"><i />Paid<i />Share</span></div>
        <div className="member-chart">{members.map(({ member, paid, owed }) => <div key={member.id}>
          <div className="row spread"><strong>{member.id === me ? 'You' : member.name}</strong><small>{money(paid)} / {money(owed)}</small></div>
          <div className="horizontal-bar" aria-label={`${member.name} paid ${money(paid)}, consumed ${money(owed)}`}><div style={{ width: `${paid / maxMember * 100}%` }} /><div style={{ width: `${owed / maxMember * 100}%` }} /></div>
        </div>)}</div>
      </section>
      <section className="panel">
        <div className="panel-heading"><h2>By group</h2><span className="subtle-label">{range.label.toUpperCase()}</span></div>
        <div className="member-chart">{groupTotals.length ? groupTotals.map((item, index) => <div key={item.name}>
          <div className="row spread"><strong>{item.name}</strong><small>{money(item.amount)}</small></div>
          <div className="personal-category-track"><div style={{ width: `${item.amount / maxGroup * 100}%`, background: `var(--chart-${index % 7})` }} /></div>
        </div>) : <p className="helper">No group activity in this range.</p>}</div>
      </section>
    </div>
  </>;
}

function PersonalAnalytics({ entries, range, loading }: { entries: PersonalInsightEntry[]; range: InsightRange; loading: boolean }) {
  const expenses = entries.filter(entry => entry.kind === 'expense');
  const income = entries.filter(entry => entry.kind === 'income');
  const totalExpense = expenses.reduce((sum, entry) => sum + entry.amount, 0);
  const totalIncome = income.reduce((sum, entry) => sum + entry.amount, 0);
  const net = totalIncome - totalExpense;
  const summarize = (rows: PersonalInsightEntry[]) => {
    const totals = new Map<string, number>();
    for (const entry of rows) totals.set(entry.category, (totals.get(entry.category) || 0) + entry.amount);
    return [...totals].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount);
  };
  const spendCategories = summarize(expenses);
  const incomeCategories = summarize(income);
  const dateList = entries.map(entry => entry.date).sort();
  const chartStart = range.start || dateList[0] || range.end;
  const { buckets } = getInsightBuckets(chartStart, range.end);
  const series = buckets.map(bucket => ({
    ...bucket,
    expense: expenses.filter(entry => entry.date >= bucket.start && entry.date <= bucket.end).reduce((sum, entry) => sum + entry.amount, 0),
    income: income.filter(entry => entry.date >= bucket.start && entry.date <= bucket.end).reduce((sum, entry) => sum + entry.amount, 0),
  }));
  const maximum = Math.max(1, ...series.flatMap(item => [item.expense, item.income]));
  return <>
    <div className="analytics-summary personal-analytics-summary">
      <span>Personal spending · {range.label}</span><strong>{loading ? 'Loading…' : money(totalExpense)}</strong>
      <p>Private expenses and recurring costs. Account transfers are excluded.</p>
      <dl><div><dt>Income</dt><dd>{money(totalIncome)}</dd></div><div><dt>Income after spending</dt><dd className={net < 0 ? 'negative' : 'positive'}>{net < 0 ? '−' : ''}{money(Math.abs(net))}</dd></div><div><dt>Income used</dt><dd>{totalIncome ? `${Math.round(totalExpense / totalIncome * 100)}%` : '—'}</dd></div></dl>
    </div>
    <div className="analytics-grid personal-analytics-grid">
      <DonutPanel title="Spending by category" total={totalExpense} items={spendCategories} emptyMessage="Add Personal expenses to see the category breakdown." />
      <DonutPanel title="Income by source" total={totalIncome} items={incomeCategories} emptyMessage="Add income to see your sources." />
      <section className="panel personal-cashflow-panel">
        <div className="panel-heading"><h2>Income and spending over time</h2><span className="row chart-key"><i />Spending<i />Income</span></div>
        {entries.length ? <div className="bar-chart personal-cashflow-chart" data-scroll={series.length > 14 || undefined}>{series.map(item => <div className="bar-column" key={item.start} title={`${item.start} – ${item.end}: spent ${money(item.expense)}, income ${money(item.income)}`}>
          <span>{money(item.expense + item.income)}</span><div className="bar-track personal-bar-pair"><div style={{ height: `${item.expense / maximum * 100}%` }} /><div style={{ height: `${item.income / maximum * 100}%` }} /></div><small>{item.label}</small>
        </div>)}</div> : <p className="helper">Your Personal history will appear here once you add income or expenses.</p>}
      </section>
    </div>
  </>;
}
function SettingsPage({ security, refreshAccount, profile, demo, online, pending, update, signOut, notify, exportData, restoreBackup, reload, install }: {
  security: AccountSecurity;
  refreshAccount: () => Promise<void>;
  profile: Member & {
    hasPassword?: boolean;
  };
  demo: boolean;
  online: boolean;
  pending: number;
  update: (n: string, u: string, p: string, email?: string, username?: string) => Promise<void>;
  signOut: () => Promise<void>;
  notify: (s: string) => void;
  exportData: () => Promise<void>;
  restoreBackup: (file: File) => Promise<void>;
  reload: () => Promise<void>;
  install: InstallController;
}) {
  const [name, setName] = useState(profile.name);
  const [username, setUsername] = useState(profile.username ?? '');
  const [upi, setUpi] = useState(profile.upi || '');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const stage = demo ? (profile.hasPassword ? 'secured' : 'start') : securityStage(security, profile.hasPassword);
  const secured = stage === 'secured';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [leaving, setLeaving] = useState(false);
  async function run(action: () => Promise<void>) {
    setError('');
    setConfirmation('');
    setBusy(true);
    try {
      await action();
    }
    catch (e) {
      if (e instanceof EmailConfirmationRequired) { setConfirmation(e.message); setPassword(''); setPasswordVisible(false); }
      else setError((e as Error).message);
    }
    finally {
      setBusy(false);
    }
  }
  const [recoveryEmail, setRecoveryEmail] = useState('');
  useEffect(() => { const linked = security.email || security.pendingEmail; if (linked && !linked.endsWith('.internal')) setRecoveryEmail(current => current || linked); }, [security.email, security.pendingEmail]);
  async function persistProfile() { await update(name.trim(), upi.trim(), password, recoveryEmail, username !== (profile.username ?? '') ? username.trim().toLowerCase() : undefined); setPassword(''); setPasswordVisible(false); setChangingPassword(false); notify(password ? 'Password saved. Your account is secured.' : 'Profile saved. Looking good.'); }
  async function discardAndReload() { await reload(); setConfirm(false); notify('Cloud data loaded.'); }
  return <>
    <PageHeading eyebrow="YOUR SPACE, YOUR WAY" title="The personal bits." subtitle="A familiar name, a way to pay, and a little peace of mind." />
    <div className="settings-layout">
      <section className="panel settings-panel">
        <div className="panel-heading">
          <h2>Your profile</h2>
          <Avatar member={profile} />
        </div>
        <form className="form-stack" onSubmit={e => { e.preventDefault(); void run(persistProfile); }}>
          <Field label="Display name">
            <input required maxLength={60} value={name} onChange={e => setName(e.target.value)} />
          </Field>
          <Field label="Username (optional)">
            <input pattern="[a-zA-Z0-9_]{3,24}" maxLength={24} value={username} onChange={e => setUsername(e.target.value)} />
          </Field>
          <Field label="UPI ID" hint="Friends can open their payment app with your details pre-filled.">
            <input placeholder="yourname@bank" pattern="[a-zA-Z0-9.\-_]{2,255}@[a-zA-Z]{2,64}" value={upi} onChange={e => setUpi(e.target.value)} />
          </Field>
          <div className="settings-divider" />
          <div className="row">
            <ShieldCheck size={20} />
            <h3>{secured ? 'Account secured' : stage === 'confirm-email' ? 'Check your email' : stage === 'set-password' ? 'Email confirmed. One last step.' : stage === 'unavailable' ? 'Account status unavailable' : stage === 'checking' ? 'Checking account security…' : 'Keep your account, anywhere.'}</h3>
          </div>
          <p className="helper" role="status">{secured ? 'Your password is set. You can sign in on another device with your email and password.' : stage === 'confirm-email' ? `A confirmation link was sent to ${security.pendingEmail}. Open it, then return here to finish password setup.` : stage === 'set-password' ? 'Your email is verified. Enter a password below to finish securing your account. Email confirmation alone does not set your password.' : stage === 'unavailable' ? 'Your saved account status could not be checked. Reconnect and check again before changing your password.' : stage === 'checking' ? 'Checking your saved password and email status.' : 'Add your email and a password to sign in on another device. Your username and existing expenses stay the same.'}</p>
          {security.error && !demo && <p className="helper">Could not refresh account status: {security.error} <button type="button" className="text-button" onClick={() => void refreshAccount()}>Check again</button>
          </p>}
          {stage === 'confirm-email' && <button type="button" className="button" disabled={!online || busy} onClick={() => void refreshAccount()}>I’ve confirmed my email</button>}
          <Field label="Sign-in email" hint="Use an email address you can access. This is the email you use to sign in and receive group invitations.">
            <input type="email" autoComplete="email" placeholder="you@example.com" readOnly={secured || stage === 'confirm-email' || stage === 'set-password'} required={!!password && !secured && !demo} value={recoveryEmail} onChange={e => setRecoveryEmail(e.target.value)} />
          </Field>
          {secured && !changingPassword && <button type="button" className="button" onClick={() => setChangingPassword(true)}>Change password</button>}
          {(!secured || changingPassword) && stage !== 'checking' && stage !== 'unavailable' && stage !== 'confirm-email' && <Field label={secured ? 'New password' : 'Set your password'}>
            <PasswordInput id="settings-password" visible={passwordVisible} setVisible={setPasswordVisible} minLength={12} autoComplete="new-password" placeholder="At least 12 characters" value={password} onChange={e => setPassword(e.target.value)} />
          </Field>}{secured && changingPassword && <button type="button" className="text-button" onClick={() => { setChangingPassword(false); setPassword(''); setPasswordVisible(false); }}>Cancel password change</button>}{demo && <p className="helper">Demo settings stay on this device. No password is registered.</p>}{confirmation && !secured && !security.emailConfirmed && <p className="confirmation-notice" role="status">{confirmation}</p>}{error && <p className="form-error" role="alert">{error}</p>}<button type="submit" className="button primary" disabled={busy || !online || pending > 0}>{busy ? 'Saving…' : 'Save changes'}<Check size={16} />
          </button>
        </form>
      </section>
      <div className="form-stack">
        <ThemeSettings />
        <PushNotificationsSettings profileId={profile.id} demo={demo} online={online} />
        <TelegramLinkSettings demo={demo} online={online} />
        <section className="panel settings-panel">
          <h3>Your data belongs to you.</h3>
          <p className="helper">Export your groups and Personal data as JSON. Restore merges records that are missing and keeps current records when IDs overlap.</p>
          <button type="button" className="button full" disabled={busy} onClick={() => void run(exportData)}>
            <Download size={16} />Export JSON backup</button>
          <Field label="Restore from backup" hint="Only backups for this same profile can be restored. Imported Personal records are queued for sync.">
            <input type="file" accept="application/json,.json" disabled={busy} onChange={event => setBackupFile(event.currentTarget.files?.[0] ?? null)} />
          </Field>
          <button type="button" className="button full" disabled={busy || !backupFile} onClick={() => void run(async () => {
            if (!backupFile) return;
            await restoreBackup(backupFile);
            setBackupFile(null);
          })}>Merge backup into this profile</button>
          <div className="sync-detail">
            <Cloud size={17} />{demo ? 'Local demo' : `${pending} groups waiting to sync`}</div>{!demo && <>
              <button type="button" className="text-button danger" disabled={!online || busy} onClick={() => setConfirm(true)}>Reload cloud data</button>{confirm && <div className="delete-confirm">
                <p>This discards unsynced local changes. Export a backup first.</p>
                <button type="button" className="button danger small-button" onClick={() => void run(discardAndReload)}>Discard local changes & reload</button>
              </div>}</>}</section>
        <section className="panel settings-panel">
          <h3>Feels right at home.</h3>
          <p className="helper">Keep faircrumb on your home screen for quick access to your groups.</p>{install.installed ? <span className="tag">You’re using the installed app</span> : <InstallButton controller={install} />}</section>
        <button type="button" className="button danger" onClick={() => {
          if (demo || profile.hasPassword) {
            void run(signOut);
          }
          else {
            setLeaving(true);
          }
        }}>
          <LogOut size={16} />{demo ? 'Leave demo' : 'Sign out'}</button>{leaving && <div className="delete-confirm">
            <p>This anonymous account has no password. Signing out can permanently lose access. Set a password above first.</p>
            <button type="button" className="button danger" onClick={() => void run(signOut)}>Sign out anyway</button>
            <button type="button" className="text-button" onClick={() => setLeaving(false)}>Keep my session</button>
          </div>}</div>
    </div>
  </>;
}
function ReceiptLink({ path }: {
  path: string;
}) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    if (supabase)
      void supabase.storage.from('receipts').createSignedUrl(path, 300).then(({ data, error }) => {
        if (alive) {
          if (error)
            setError(error.message);
          else
            setUrl(data.signedUrl);
        }
      });
    return () => { alive = false; };
  }, [path]);
  return <div className="receipt-link">{error ? <p className="form-error">{error}</p> : url ? <a className="button" href={url} target="_blank" rel="noopener noreferrer">View receipt <ArrowUpRight size={15} />
  </a> : <p className="helper">Loading private receipt…</p>}</div>;
}
