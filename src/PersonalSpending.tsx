import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDownToLine, ArrowLeftRight, ArrowUpRight, FolderHeart, LockKeyhole, Plus, Repeat, Wallet } from 'lucide-react';
import { Empty, Field, Modal } from './components';
import { categoryIcons, cents, localDate, money, uid, type Expense, type Group } from './lib/domain';
import { accountRecords, incomeCategories, isIncome, monthlySpending, personalCsv, personalExpenseCategories, spendingAmount, type CategoryBudget, type PersonalAccount, type PersonalExpense, type PersonalTransfer, type SpendingEntry } from './lib/personal';
import { usePersonalExpenses } from './lib/usePersonalExpenses';
import './personal-spending.css';

type Source = 'all' | 'personal' | 'group' | 'income';
type EditorMode = 'expense' | 'income' | 'recurring';
type TransactionEditor = { mode: EditorMode; record?: PersonalExpense };
type Editor = TransactionEditor | { mode: 'account'; record?: PersonalAccount } | { mode: 'transfer' | 'payment' };
const sources = [{ id: 'all', label: 'All' }, { id: 'personal', label: 'Private expenses' }, { id: 'group', label: 'Group shares' }, { id: 'income', label: 'Income' }] as const;
const editorLabels = { expense: 'personal expense', income: 'income', recurring: 'recurring expense' };

function PersonalForm({ title, submitLabel, remove, removeText, close, save, children }: {
  title: string;
  submitLabel: string;
  remove?: () => Promise<void>;
  removeText?: string;
  close: () => void;
  save: (fields: FormData) => Promise<void>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError((e as { message?: string })?.message || 'Could not save your changes.');
      setBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || confirmDelete) return;
    const fields = new FormData(event.currentTarget);
    void run(() => save(fields));
  }
  return <Modal title={title} close={close} closeDisabled={busy}>
    <form className="form-stack" onSubmit={submit}>
      <fieldset className="form-stack personal-form-fields" disabled={busy || confirmDelete}>{children}</fieldset>
      {error && <p role="alert" className="form-error">{error}</p>}
      {confirmDelete && remove ? <div className="form-stack">
        <p>{removeText}</p>
        <div className="row">
          <button type="button" className="button danger" disabled={busy} onClick={() => void run(remove)}>Delete</button>
          <button type="button" className="button" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</button>
        </div>
      </div> : <div className="row spread">
        {remove && <button type="button" disabled={busy} className="text-button danger" onClick={() => setConfirmDelete(true)}>Delete</button>}
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
      </div>}
    </form>
  </Modal>;
}

function TransactionForm({ editor, date, accounts, save, remove, close }: {
  editor: TransactionEditor; date: string; accounts: PersonalAccount[]; save: (record: PersonalExpense) => Promise<void>;
  remove: (record: PersonalExpense) => Promise<void>; close: () => void;
}) {
  const { mode, record } = editor;
  const recurring = mode === 'recurring';
  const income = mode === 'income';
  const options = income ? incomeCategories : personalExpenseCategories;
  const [id] = useState(() => record?.id ?? uid());
  async function submit(fields: FormData) {
    const description = String(fields.get('description')).trim();
    const amount = cents(String(fields.get('amount')));
    const firstDate = String(fields.get('date'));
    const end = String(fields.get('repeat_until') || '') || null;
    if (!description || amount <= 0) throw new Error('Enter a description and an amount above zero.');
    if (end && end < firstDate) throw new Error('The end date must be on or after the first expense.');
    await save({ id, description, amount, category: String(fields.get('category')), date: firstDate,
      kind: income ? 'income' : 'expense', repeats_monthly: recurring, repeat_until: end,
      account_id: String(fields.get('account_id') || '') || null });
  }
  return <PersonalForm title={`${record ? 'Edit' : 'Add'} ${editorLabels[mode]}`} submitLabel={income ? 'Save income' : 'Save expense'}
    close={close} save={submit} remove={record ? () => remove(record) : undefined}
    removeText={recurring ? 'Delete this series and all its monthly entries?' : 'Delete this transaction?'}>
    <p className="personal-private-note"><LockKeyhole size={15} /> Only visible to you</p>
    {recurring && <p className="helper">Repeats monthly. Shorter months use the last day. Edits apply to the whole series. Set an end date to stop it and keep earlier months.</p>}
    <Field label="Description"><input name="description" required maxLength={120} defaultValue={record?.description} /></Field>
    <div className="form-grid">
      <Field label="Amount (₹)"><input name="amount" inputMode="decimal" required defaultValue={record ? (record.amount / 100).toFixed(2) : ''} /></Field>
      <Field label={recurring ? 'First expense date' : 'Date'}><input name="date" type="date" required min="0001-01-01" max="9999-12-31" defaultValue={record?.date ?? date} /></Field>
    </div>
    <Field label="Category"><select name="category" defaultValue={record?.category ?? (income ? 'Salary' : 'Other')}>{options.map(category => <option key={category}>{category}</option>)}</select></Field>
    <Field label="Account"><select name="account_id" defaultValue={record?.account_id ?? ''}><option value="">No account</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name} · {account.kind}</option>)}</select></Field>
    {recurring && <Field label="End date (optional)"><input name="repeat_until" type="date" min="0001-01-01" max="9999-12-31" defaultValue={record?.repeat_until ?? ''} /></Field>}
  </PersonalForm>;
}

function AccountForm({ record, close, save, remove }: { record?: PersonalAccount; close: () => void; save: (account: PersonalAccount) => Promise<void>; remove?: () => Promise<void> }) {
  const [id] = useState(() => record?.id ?? uid());
  return <PersonalForm title={`${record ? 'Edit' : 'Add'} account`} submitLabel="Save account" close={close} remove={remove} removeText="Delete this account? Accounts with linked activity cannot be deleted."
    save={async fields => {
      const name = String(fields.get('name')).trim();
      if (!name) throw new Error('Enter an account name.');
      const rawBalance = String(fields.get('opening_balance')).trim();
      const opening_balance = rawBalance.startsWith('-') ? -cents(rawBalance.slice(1)) : cents(rawBalance);
      await save({ id, name, kind: String(fields.get('kind')) as PersonalAccount['kind'], opening_balance });
    }}>
    <Field label="Account name"><input name="name" maxLength={60} required defaultValue={record?.name} placeholder="Everyday account" /></Field>
    <Field label="Type"><select name="kind" defaultValue={record?.kind ?? 'bank'}><option value="bank">Bank</option><option value="cash">Cash</option><option value="credit">Credit card</option></select></Field>
    <Field label="Starting balance (₹)"><input name="opening_balance" inputMode="decimal" defaultValue={record ? (record.opening_balance / 100).toFixed(2) : '0.00'} /></Field>
  </PersonalForm>;
}

function TransferForm({ mode, date, accounts, close, save }: { mode: 'transfer' | 'payment'; date: string; accounts: PersonalAccount[]; close: () => void; save: (transfer: PersonalTransfer) => Promise<void> }) {
  const [id] = useState(uid);
  const fromOptions = accounts.filter(account => account.kind !== 'credit');
  const toOptions = mode === 'payment' ? accounts.filter(account => account.kind === 'credit') : accounts;
  return <PersonalForm title={mode === 'payment' ? 'Pay credit card' : 'Transfer between accounts'} submitLabel={mode === 'payment' ? 'Record payment' : 'Record transfer'} close={close}
    save={async fields => {
      const from_account = String(fields.get('from_account'));
      const to_account = String(fields.get('to_account'));
      const amount = cents(String(fields.get('amount')));
      const description = String(fields.get('description')).trim() || (mode === 'payment' ? 'Credit card payment' : 'Transfer');
      if (!from_account || !to_account || from_account === to_account || amount <= 0) throw new Error('Choose two different accounts and enter an amount above zero.');
      await save({ id, from_account, to_account, amount, description, date: String(fields.get('date')), kind: 'transfer' });
    }}>
    <div className="form-grid"><Field label="From"><select name="from_account" required defaultValue={fromOptions[0]?.id}>{fromOptions.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></Field>
      <Field label="To"><select name="to_account" required defaultValue={toOptions.find(account => account.kind === 'credit')?.id ?? toOptions.find(account => account.id !== fromOptions[0]?.id)?.id}>{toOptions.filter(account => mode === 'payment' || account.id !== fromOptions[0]?.id).map(account => <option key={account.id} value={account.id}>{account.name}{account.kind === 'credit' ? ' · credit' : ''}</option>)}</select></Field></div>
    <Field label="Description"><input name="description" maxLength={120} defaultValue={mode === 'payment' ? 'Credit card payment' : 'Transfer'} /></Field>
    <div className="form-grid"><Field label="Amount (₹)"><input name="amount" inputMode="decimal" required /></Field><Field label="Date"><input name="date" type="date" required defaultValue={date} /></Field></div>
  </PersonalForm>;
}

function BudgetForm({ budgets, close, save }: {
  budgets: CategoryBudget[]; close: () => void; save: (category: string, amount: number | null) => Promise<void>;
}) {
  const [category, setCategory] = useState(personalExpenseCategories[0]);
  const existing = budgets.find(budget => budget.category === category);
  return <PersonalForm title="Set category budget" submitLabel="Save budget" close={close}
    remove={existing ? () => save(category, null) : undefined} removeText="Remove this category’s budget for the selected month?"
    save={async fields => {
      const amount = cents(String(fields.get('budget')));
      if (amount <= 0) throw new Error('Enter a budget above zero.');
      await save(category, amount);
    }}>
    <Field label="Category"><select value={category} onChange={event => setCategory(event.target.value)}>
      {personalExpenseCategories.map(item => <option key={item}>{item}</option>)}
    </select></Field>
    <Field label="Monthly limit (₹)"><input key={category} name="budget" inputMode="decimal" required defaultValue={existing ? (existing.amount / 100).toFixed(2) : ''} /></Field>
  </PersonalForm>;
}

function CategoryBreakdown({ expenses, budgets, total, canEdit, openBudget }: {
  expenses: SpendingEntry[]; budgets: CategoryBudget[]; total: number; canEdit: boolean; openBudget: () => void;
}) {
  const items = personalExpenseCategories.map(category => ({
    category,
    spent: expenses.filter(entry => entry.source !== 'transfer' && entry.expense.category === category).reduce((sum, entry) => sum + spendingAmount(entry), 0),
    limit: budgets.find(budget => budget.category === category)?.amount ?? 0,
  })).filter(item => item.spent || item.limit).sort((a, b) => b.spent - a.spent);
  return <section className="panel personal-categories">
    <div className="personal-activity-heading">
      <h2>Category budgets</h2>
      <button type="button" className="text-button" disabled={!canEdit} onClick={openBudget}>Set budget</button>
    </div>
    {items.length ? <ul>{items.map(({ category, spent, limit }) => {
      const difference = limit - spent;
      return <li key={category}>
        <div className="row spread"><span>{category}</span><strong>{money(spent)}{limit > 0 && ` / ${money(limit)}`}</strong></div>
        <div className="personal-category-track" data-over={limit > 0 && difference < 0 || undefined} aria-hidden="true">
          <div style={{ width: `${Math.min(spent / (limit || total) * 100, 100)}%` }} />
        </div>
        {limit > 0 && <small className={difference < 0 ? 'negative' : 'muted'}>
          {difference < 0 ? `${money(-difference)} over budget` : `${money(difference)} remaining`}
        </small>}
      </li>;
    })}</ul> : <p className="helper">Set a monthly limit for a category to track it against private spending and group shares.</p>}
  </section>;
}

function TransactionList({ entries, source, loading, canEdit, canExport, setSource, open, addIncome, exportTransactions }: {
  entries: SpendingEntry[]; source: Source; loading: boolean; canEdit: boolean;
  canExport: boolean; setSource: (source: Source) => void; open: (entry: SpendingEntry) => void; addIncome: () => void; exportTransactions: () => void;
}) {
  const visible = entries.filter(entry => source === 'all' || (source === 'income' ? isIncome(entry) : entry.source === source && !isIncome(entry)));
  return <section className="panel personal-activity">
    <div className="personal-activity-heading">
      <h2>{source === 'income' ? 'Income' : 'Transactions'}</h2>
      <div className="tabs personal-tabs" role="group" aria-label="Filter transactions">
        {sources.map(option => <button type="button" key={option.id} aria-pressed={source === option.id} className={source === option.id ? 'selected' : ''} onClick={() => setSource(option.id)}>{option.label}</button>)}
      </div>
      <div className="row personal-list-actions">
        <button type="button" className="button" disabled={!canExport} onClick={exportTransactions}><ArrowDownToLine size={15} />Export CSV</button>
        {source === 'income' && <button type="button" className="button primary" disabled={!canEdit} onClick={addIncome}><Plus size={16} />Add income</button>}
      </div>
    </div>
    {loading && !visible.length ? <p className="helper" role="status">Loading transactions…</p>
      : !visible.length ? <Empty title={source === 'income' ? 'No income this month' : 'No transactions here'} detail={source === 'income' ? 'Log income such as a salary payment or freelance work.' : 'Try another month or add a transaction.'} />
      : <ul className="personal-transactions">{visible.map(entry => {
        if (entry.source === 'transfer') return <li key={`transfer:${entry.transfer.id}`}>
          <div className="personal-transaction"><span className="personal-category-icon"><ArrowLeftRight size={18} /></span>
            <span className="personal-transaction-copy"><strong>{entry.transfer.description}</strong><small>Transfer · {entry.fromAccount?.name ?? 'Account'} → {entry.toAccount?.name ?? 'Account'} · {new Date(entry.transfer.date + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</small></span>
            <strong>{money(entry.transfer.amount)}</strong><span className="muted">Internal</span>
          </div>
        </li>;
        const expense = entry.expense;
        const shared = entry.source === 'group';
        const income = isIncome(entry);
        const label = shared ? entry.group.name : income ? 'Income' : entry.expense.repeats_monthly ? 'Monthly' : 'Private';
        return <li key={shared ? `group:${entry.group.id}:${expense.id}` : `personal:${expense.id}`}>
          <button type="button" className="personal-transaction" disabled={shared || !canEdit} onClick={() => open(entry)}>
            <span className="personal-category-icon" aria-hidden="true">{categoryIcons[expense.category] || <Wallet size={18} />}</span>
            <span className="personal-transaction-copy"><strong>{expense.description}</strong><small>{label} · {expense.category} · {'account' in entry && entry.account ? `${entry.account.name} · ` : ''}{new Date(expense.date + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</small></span>
            <strong className={income ? 'positive' : undefined}>{income ? '+' : ''}{money(spendingAmount(entry))}</strong><ArrowUpRight size={15} aria-hidden="true" />
          </button>
        </li>;
      })}</ul>}
  </section>;
}

export default function PersonalSpending({ groups, profileId, demo, online, openGroupExpense, exportMonth, quickAdd, openAddMenu, onQuickAddConsumed }: {
  groups: Group[];
  profileId: string;
  demo: boolean;
  online: boolean;
  openGroupExpense: (group: Group, expense: Expense) => void;
  exportMonth: (month: string, csv: string) => void;
  quickAdd?: { mode: 'expense' | 'income' | 'recurring' | 'transfer' | 'payment' | 'account'; id: number };
  openAddMenu: () => void;
  onQuickAddConsumed?: () => void;
}) {
  const today = localDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [source, setSource] = useState<Source>('all');
  const [editor, setEditor] = useState<Editor | 'budget' | null>(null);
  const handledQuickAdd = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!quickAdd || handledQuickAdd.current === quickAdd.id) return;
    handledQuickAdd.current = quickAdd.id;
    if (quickAdd.mode === 'expense' || quickAdd.mode === 'income' || quickAdd.mode === 'recurring') setEditor({ mode: quickAdd.mode });
    else if (quickAdd.mode === 'account') setEditor({ mode: 'account' });
    else setEditor({ mode: quickAdd.mode });
    onQuickAddConsumed?.();
  }, [quickAdd, onQuickAddConsumed]);
  const { expenses, budgets, accounts, transfers, loading, available, canEdit: dataCanEdit, pending, error, retry, change, saveBudget, saveAccount, deleteAccount, saveTransfer } = usePersonalExpenses(profileId, demo, online, month);
  const entries = monthlySpending(expenses, groups, profileId, month, accounts, transfers);
  const spending = entries.filter(entry => entry.source !== 'transfer' && !isIncome(entry));
  const incomeTotal = entries.filter(isIncome).reduce((sum, entry) => sum + spendingAmount(entry), 0);
  const groupTotal = spending.reduce((sum, entry) => sum + (entry.source === 'group' ? entry.share : 0), 0);
  const total = spending.reduce((sum, entry) => sum + spendingAmount(entry), 0);
  const recurring = expenses.filter(expense => expense.repeats_monthly);
  const canEdit = dataCanEdit;
  const balances = accountRecords(accounts, expenses, transfers);
  const monthName = new Date(month + '-01T12:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  function openTransaction(entry: SpendingEntry) {
    if (entry.source === 'transfer') return;
    if (entry.source === 'group') {
      openGroupExpense(entry.group, entry.expense);
      return;
    }
    const record = expenses.find(expense => expense.id === entry.expense.id);
    if (record) setEditor({ record, mode: record.repeats_monthly ? 'recurring' : record.kind === 'income' ? 'income' : 'expense' });
  }

  return <section className="personal-spending">
    <header className="personal-heading">
      <div>
        <h1>Personal spending</h1>
        <p>Your income, private expenses, and share of group bills.</p>
      </div>
      <div className="personal-actions">
        <button type="button" className="button primary" disabled={!canEdit} onClick={openAddMenu}><Plus size={17} />Add</button>
      </div>
    </header>
    {!canEdit && <p className="confirmation-notice">You’re offline. Showing available transactions. Reconnect to make changes.</p>}
    {pending > 0 && !error && <p className="confirmation-notice" role="status">{online ? 'Personal changes are waiting to sync.' : 'Personal changes are saved on this device and will sync when you reconnect.'} {pending} pending.</p>}
    {error && <p className="form-error" role="alert">{pending ? `Could not sync ${pending} personal change${pending === 1 ? '' : 's'}.` : 'Could not refresh personal data.'} {error} <button type="button" className="text-button" disabled={!online} onClick={retry}>Retry</button></p>}
    <div className="personal-summary">
      <div className="personal-total">
        <div className="row spread">
          <span>Spending in {monthName}</span>
          <input type="month" aria-label="Spending month" min="0001-01" max="9999-12" value={month} onChange={e => { if (/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) setMonth(e.target.value); }} />
        </div>
        <strong>{loading ? 'Loading…' : money(total)}</strong>
        <dl>
          <div><dt><LockKeyhole size={15} /> Private expenses</dt><dd>{money(total - groupTotal)}</dd></div>
          <div><dt><FolderHeart size={16} /> Group shares</dt><dd>{money(groupTotal)}</dd></div>
          <div><dt>Income</dt><dd>{money(incomeTotal)}</dd></div>
          <div><dt>Income less spending</dt><dd>{money(incomeTotal - total)}</dd></div>
        </dl>
      </div>
      <CategoryBreakdown expenses={spending} budgets={budgets} total={total} canEdit={canEdit && available} openBudget={() => setEditor('budget')} />
    </div>
    <section className="panel personal-accounts">
      <div className="personal-activity-heading"><div><h2>Accounts</h2><p className="helper">Balances include linked income, expenses, and transfers.</p></div><button type="button" className="button" disabled={!canEdit || !available} onClick={() => setEditor({ mode: 'account' })}><Plus size={15} />Add account</button></div>
      <details className="personal-account-disclosure" open={!balances.length}>
        <summary>{balances.length ? `${balances.length} account${balances.length === 1 ? '' : 's'} · Show balances` : 'No accounts yet'}</summary>
        {balances.length ? <ul>{balances.map(account => <li key={account.id}>
          <button type="button" className="personal-account-card" disabled={!canEdit} onClick={() => setEditor({ mode: 'account', record: account })}>
            <span><strong>{account.name}</strong><small>{account.kind === 'credit' ? 'Credit card' : account.kind === 'cash' ? 'Cash' : 'Bank account'}</small></span><strong className={account.balance < 0 ? 'negative' : undefined}>{account.balance < 0 ? '−' : ''}{money(Math.abs(account.balance))}{account.kind === 'credit' ? ' owed' : ''}</strong>
          </button>
        </li>)}</ul> : <p className="helper">Add a bank, cash, or credit card account to track its balance.</p>}
      </details>
    </section>
    <section className="panel personal-activity">
      <details className="personal-recurring-disclosure" open={!recurring.length}>
        <summary><span>Recurring expenses</span><small>{recurring.length ? `${recurring.length} active` : 'Set up monthly costs'}</small></summary>
        <button type="button" className="button recurring-add" disabled={!canEdit} onClick={() => setEditor({ mode: 'recurring' })}><Plus size={16} />Add recurring expense</button>
      {recurring.length ? <ul className="personal-transactions">{recurring.map(record => <li key={record.id}>
        <button type="button" className="personal-transaction" disabled={!canEdit} onClick={() => setEditor({ mode: 'recurring', record })}>
          <span className="personal-category-icon"><Repeat size={17} aria-hidden="true" /></span>
          <span className="personal-transaction-copy"><strong>{record.description}</strong><small>Monthly from {record.date}{record.repeat_until && ` until ${record.repeat_until}`}</small></span>
          <strong>{money(record.amount)}</strong><ArrowUpRight size={15} aria-hidden="true" />
        </button>
      </li>)}</ul> : <p className="helper">Schedule regular costs such as rent, bills, and subscriptions.</p>}
      </details>
    </section>
    <TransactionList entries={entries} source={source} loading={loading} canEdit={canEdit} canExport={available && !error} setSource={setSource} open={openTransaction} addIncome={() => setEditor({ mode: 'income' })} exportTransactions={() => exportMonth(month, personalCsv(entries))} />
    {editor === 'budget' && <BudgetForm budgets={budgets} close={() => setEditor(null)} save={async (category, amount) => {
      await saveBudget(category, amount);
      setEditor(null);
    }} />}
    {editor && typeof editor === 'object' && editor.mode === 'account' && <AccountForm record={editor.record} close={() => setEditor(null)}
      save={async account => { await saveAccount(account); setEditor(null); }}
      remove={editor.record ? async () => { await deleteAccount(editor.record!.id); setEditor(null); } : undefined} />}
    {editor && typeof editor === 'object' && (editor.mode === 'transfer' || editor.mode === 'payment') && <TransferForm mode={editor.mode} accounts={accounts} date={today.startsWith(month) ? today : month + '-01'} close={() => setEditor(null)} save={async transfer => {
      await saveTransfer(transfer); setMonth(transfer.date.slice(0, 7)); setSource('all'); setEditor(null);
    }} />}
    {editor && typeof editor === 'object' && ['expense', 'income', 'recurring'].includes(editor.mode) && <TransactionForm editor={editor as TransactionEditor} accounts={accounts} date={today.startsWith(month) ? today : month + '-01'}
      close={() => setEditor(null)}
      save={async expense => {
        const existing = (editor as TransactionEditor).record;
        await change(expense, existing ? 'edit' : 'create');
        if (!existing || !expense.repeats_monthly) setMonth(expense.date.slice(0, 7));
        setSource(expense.kind === 'income' ? 'income' : source === 'income' || source === 'group' ? 'all' : source);
        setEditor(null);
      }}
      remove={async expense => {
        await change(expense, 'delete');
        setEditor(null);
      }} />}
  </section>;
}
