import { useState, type FormEvent } from 'react';
import { ArrowUpRight, FolderHeart, LockKeyhole, Plus, Wallet } from 'lucide-react';
import { Empty, Field, Modal } from './components';
import { categories, categoryIcons, cents, localDate, money, uid, type Expense, type Group } from './lib/domain';
import { monthlySpending, spendingAmount, type PersonalExpense } from './lib/personal';
import { usePersonalExpenses } from './lib/usePersonalExpenses';
import './personal-spending.css';

type Source = 'all' | 'personal' | 'group';
const sources = [{ id: 'all', label: 'All spending' }, { id: 'personal', label: 'Private' }, { id: 'group', label: 'Group shares' }] as const;

function PersonalExpenseForm({ expense, date, save, remove, close }: {
  expense?: PersonalExpense;
  date: string;
  save: (expense: PersonalExpense) => Promise<void>;
  remove: () => Promise<void>;
  close: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [id] = useState(() => expense?.id ?? uid());

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : (e as { message?: string })?.message || 'Could not save your changes.');
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void run(async () => {
      const description = String(fields.get('description')).trim();
      const amount = cents(String(fields.get('amount')));
      if (!description || amount <= 0) throw new Error('Enter a description and an amount above zero.');
      await save({ id, description, amount, category: String(fields.get('category')), date: String(fields.get('date')) });
    });
  }

  return <Modal title={expense ? 'Edit personal expense' : 'Add personal expense'} close={close} closeDisabled={busy}>
    <form className="form-stack" onSubmit={submit}>
      <p className="personal-private-note"><LockKeyhole size={15} /> Only visible to you</p>
      <Field label="Description"><input name="description" required maxLength={120} defaultValue={expense?.description} placeholder="e.g. Lunch or a train ticket" /></Field>
      <div className="form-grid">
        <Field label="Amount (₹)"><input name="amount" inputMode="decimal" required defaultValue={expense ? (expense.amount / 100).toFixed(2) : ''} placeholder="0.00" /></Field>
        <Field label="Date"><input name="date" type="date" required min="0001-01-01" max="9999-12-31" defaultValue={expense?.date ?? date} /></Field>
      </div>
      <Field label="Category"><select name="category" defaultValue={expense?.category ?? 'Other'}>{categories.map(category => <option key={category}>{category}</option>)}</select></Field>
      {error && <p role="alert" className="form-error">{error}</p>}
      {confirmDelete ? <div className="form-stack">
        <p>Delete this personal expense?</p>
        <div className="row">
          <button type="button" className="button danger" disabled={busy} onClick={() => void run(remove)}>Delete expense</button>
          <button type="button" className="button" disabled={busy} onClick={() => setConfirmDelete(false)}>Keep expense</button>
        </div>
      </div> : <div className="row spread">
        {expense && <button type="button" disabled={busy} className="text-button danger" onClick={() => setConfirmDelete(true)}>Delete</button>}
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save expense'}</button>
      </div>}
    </form>
  </Modal>;
}

export default function PersonalSpending({ groups, profileId, demo, online, openGroupExpense }: {
  groups: Group[];
  profileId: string;
  demo: boolean;
  online: boolean;
  openGroupExpense: (group: Group, expense: Expense) => void;
}) {
  const today = localDate();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [source, setSource] = useState<Source>('all');
  const [editor, setEditor] = useState<PersonalExpense | 'new' | null>(null);
  const { expenses, loading, error, retry, change } = usePersonalExpenses(profileId, demo, online, month);
  const entries = monthlySpending(expenses, groups, profileId, month);
  const privateTotal = entries.reduce((sum, entry) => sum + (entry.source === 'personal' ? entry.expense.amount : 0), 0);
  const groupTotal = entries.reduce((sum, entry) => sum + (entry.source === 'group' ? entry.share : 0), 0);
  const total = privateTotal + groupTotal;
  const visible = entries.filter(entry => source === 'all' || entry.source === source);
  const categoryTotals = categories.map(category => ({
    category,
    amount: entries.filter(entry => entry.expense.category === category).reduce((sum, entry) => sum + spendingAmount(entry), 0),
  })).filter(item => item.amount > 0).sort((a, b) => b.amount - a.amount);
  const canEdit = demo || online;
  const monthName = new Date(month + '-01T12:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const existing = editor && editor !== 'new' ? editor : undefined;

  return <section className="personal-spending">
    <header className="personal-heading">
      <div>
        <h1>Personal spending</h1>
        <p>Your private expenses and your share of group bills.</p>
      </div>
      <button type="button" className="button primary" disabled={!canEdit} onClick={() => setEditor('new')}><Plus size={17} /> Add personal expense</button>
    </header>
    {!canEdit && <p className="confirmation-notice">You’re offline. Showing available spending. Reconnect to add or edit private expenses.</p>}
    {error && <p className="form-error" role="alert">Could not load personal expenses. {error} <button type="button" className="text-button" disabled={!online} onClick={retry}>Retry</button></p>}
    <div className="personal-summary">
      <div className="personal-total">
        <div className="row spread">
          <span>Spending in {monthName}</span>
          <input type="month" aria-label="Spending month" min="0001-01" max="9999-12" value={month} onChange={e => { if (/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(e.target.value)) setMonth(e.target.value); }} />
        </div>
        <strong>{loading ? 'Loading…' : money(total)}</strong>
        <dl>
          <div><dt><LockKeyhole size={15} /> Private expenses</dt><dd>{money(privateTotal)}</dd></div>
          <div><dt><FolderHeart size={16} /> Group shares</dt><dd>{money(groupTotal)}</dd></div>
        </dl>
      </div>
      <section className="panel personal-categories">
        <h2>By category</h2>
        {categoryTotals.length ? <ul>{categoryTotals.map(({ category, amount }) => <li key={category}>
          <div className="row spread"><span>{category}</span><strong>{money(amount)}</strong></div>
          <div className="personal-category-track" aria-hidden="true"><div style={{ width: `${amount / total * 100}%` }} /></div>
        </li>)}</ul> : <p className="helper">Spending categories appear here once you have expenses this month.</p>}
      </section>
    </div>
    <section className="panel personal-activity">
      <div className="personal-activity-heading">
        <h2>Transactions</h2>
        <div className="tabs" aria-label="Filter transactions">
          {sources.map(option => <button type="button" key={option.id} aria-pressed={source === option.id} className={source === option.id ? 'selected' : ''} onClick={() => setSource(option.id)}>{option.label}</button>)}
        </div>
      </div>
      {loading && !visible.length ? <p className="helper" role="status">Loading transactions…</p>
        : !visible.length ? <Empty title="No transactions here" detail="Choose another month or add a personal expense." />
        : <ul className="personal-transactions">{visible.map(entry => {
          const { expense } = entry;
          const shared = entry.source === 'group';
          return <li key={shared ? `group:${entry.group.id}:${expense.id}` : `personal:${expense.id}`}>
            <button type="button" className="personal-transaction" disabled={!shared && !canEdit} onClick={() => {
              if (entry.source === 'group') openGroupExpense(entry.group, entry.expense);
              else setEditor(entry.expense);
            }}>
              <span className="personal-category-icon" aria-hidden="true">{categoryIcons[expense.category] || <Wallet size={18} />}</span>
              <span className="personal-transaction-copy"><strong>{expense.description}</strong><small>{shared ? entry.group.name : 'Private'} · {expense.category} · {new Date(expense.date + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</small></span>
              <strong>{money(spendingAmount(entry))}</strong><ArrowUpRight size={15} aria-hidden="true" />
            </button>
          </li>;
        })}</ul>}
    </section>
    {editor && <PersonalExpenseForm expense={existing} date={today.startsWith(month) ? today : month + '-01'}
      close={() => setEditor(null)}
      save={async expense => {
        await change(expense, existing ? 'edit' : 'create');
        setMonth(expense.date.slice(0, 7));
        setSource(source === 'group' ? 'all' : source);
        setEditor(null);
      }}
      remove={async () => {
        if (existing) await change(existing, 'delete');
        setEditor(null);
      }} />}
  </section>;
}
