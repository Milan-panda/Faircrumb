import { useState } from 'react';
import { ArrowRight, ArrowUpRight, Check } from 'lucide-react';
import { Field } from './components';
import { balances, cents, localDate, money, uid, type Expense, type Group } from './lib/domain';
function SettlementExplanation({ group, debt, fromName, toName, me }: { group: Group; debt: { from: string; to: string; amount: number }; fromName: string; toName: string; me: string }) {
  const positions = balances(group);
  return <details className="settlement-explanation">
    <summary>How is this amount calculated?</summary>
    <div className="settlement-explanation-body">
      <p className="helper">faircrumb totals what each person paid and their share across this group. People who paid less than their share owe the group; people who paid more are owed. These net positions are matched into fewer payments.</p>
      <div className="settlement-position-list">
        {group.members.map(member => {
          const billsPaid = group.expenses.filter(expense => expense.splitType !== 'SETTLEMENT').reduce((total, expense) => total + (expense.splits.find(split => split.memberId === member.id)?.paid || 0), 0);
          const expenseShare = group.expenses.filter(expense => expense.splitType !== 'SETTLEMENT').reduce((total, expense) => total + (expense.splits.find(split => split.memberId === member.id)?.owed || 0), 0);
          const paymentsMade = group.expenses.filter(expense => expense.splitType === 'SETTLEMENT').reduce((total, expense) => total + (expense.splits.find(split => split.memberId === member.id)?.paid || 0), 0);
          const paymentsReceived = group.expenses.filter(expense => expense.splitType === 'SETTLEMENT').reduce((total, expense) => total + (expense.splits.find(split => split.memberId === member.id)?.owed || 0), 0);
          return <div className="settlement-position" key={member.id}>
            <strong>{member.id === me ? 'You' : member.name}</strong>
            <span>Bills paid {money(billsPaid)}</span><span>Expense share {money(expenseShare)}</span>
            <span>Payments made {money(paymentsMade)}</span><span>Received {money(paymentsReceived)}</span>
            <b className={(positions[member.id] || 0) >= 0 ? 'positive' : 'negative'}>{(positions[member.id] || 0) >= 0 ? 'Owed ' : 'Owes '}{money(Math.abs(positions[member.id] || 0))}</b>
          </div>;
        })}
      </div>
      <p className="settlement-match-note"><strong>{fromName}</strong> has an overall balance of {money(Math.abs(positions[debt.from] || 0))} to pay, and <strong>{toName}</strong> is owed {money(Math.abs(positions[debt.to] || 0))}. The simplified payment between them is {money(debt.amount)}.</p>
      <h4>Transactions included</h4>
      <ul className="settlement-transaction-list">{group.expenses.map(expense => {
        const paid = expense.splits.filter(split => split.paid > 0);
        const shares = expense.splits.filter(split => split.owed > 0);
        return <li key={expense.id}>
          <div className="settlement-transaction-heading"><strong>{expense.description}</strong><span>{money(expense.amount)}</span></div>
          <small>{new Date(expense.date + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · {expense.splitType === 'SETTLEMENT' ? 'Payment recorded' : expense.category}</small>
          {paid.length > 0 && <p><b>Paid by:</b> {paid.map(split => `${group.members.find(member => member.id === split.memberId)?.name || 'Member'} ${money(split.paid)}`).join(' · ')}</p>}
          {expense.splitType !== 'SETTLEMENT' && <p><b>Shares:</b> {shares.map(split => `${group.members.find(member => member.id === split.memberId)?.name || 'Member'} ${money(split.owed)}`).join(' · ') || 'No shares recorded'}</p>}
          {expense.splitType === 'SETTLEMENT' && <p><b>Payment:</b> {group.members.find(member => member.id === paid[0]?.memberId)?.name || 'Payer'} → {group.members.find(member => member.id === shares[0]?.memberId)?.name || 'recipient'}</p>}
        </li>;
      })}</ul>
    </div>
  </details>;
}
export default function SettlementCard({ group, debt, me, save }: { group: Group; debt: { from: string; to: string; amount: number }; me: string; save: (g: Group, e: Expense) => boolean }) {
  const [review, setReview] = useState(false);
  const [amount, setAmount] = useState(() => String(debt.amount / 100));
  const [date, setDate] = useState(localDate);
  const [error, setError] = useState('');
  const from = group.members.find(m => m.id === debt.from)!;
  const to = group.members.find(m => m.id === debt.to)!;
  const participant = from.id === me || to.id === me;
  let transfer = debt.amount; try { transfer = cents(amount); } catch { transfer = 0; }
  return <div className="settlement-card">
    <small>{group.name}</small>
    <div className="row spread">
      <span>
        <strong>{from.id === me ? 'You' : from.name.split(' ')[0]}</strong>
        <ArrowRight size={14} />
        <strong>{to.id === me ? 'you' : to.name.split(' ')[0]}</strong>
      </span>
      <strong>{money(debt.amount)}</strong>
    </div>
    <SettlementExplanation group={group} debt={debt} fromName={from.id === me ? 'You' : from.name} toName={to.id === me ? 'you' : to.name} me={me} />
    {review ? <form className="form-stack payment-review" onSubmit={e => {
      e.preventDefault(); try {
        const paid = cents(amount); if (!paid || paid > debt.amount) throw new Error(`Enter a payment between ₹0.01 and ${money(debt.amount)}.`);
        if (!participant) throw new Error('Only the payer or recipient can record this payment.');
        save(group, { id: uid(), description: `${from.name.split(' ')[0]} paid ${to.name.split(' ')[0]}`, amount: paid, category: 'Settlement', date, splitType: 'SETTLEMENT', excluded: true, splits: group.members.map(m => ({ memberId: m.id, paid: m.id === from.id ? paid : 0, owed: m.id === to.id ? paid : 0 })) });
      } catch (e) { setError((e as Error).message); }
    }}>
      <div className="form-grid">
        <Field label="Amount paid · INR">
          <input autoFocus inputMode="decimal" required value={amount} onChange={e => setAmount(e.target.value)} />
        </Field>
        <Field label="Payment date">
          <input type="date" required value={date} max={localDate()} onChange={e => setDate(e.target.value)} />
        </Field>
      </div>
      <p className="helper">{transfer > 0 && transfer <= debt.amount ? `${money(debt.amount - transfer)} of this suggested payment will remain. ` : ''}This records money already transferred. faircrumb does not send or verify payments.</p>
      {to.upi && from.id === me && transfer > 0 && transfer <= debt.amount && <a className="button" href={`upi://pay?pa=${encodeURIComponent(to.upi)}&pn=${encodeURIComponent(to.name)}&am=${(transfer / 100).toFixed(2)}&cu=INR`}>Open UPI for {money(transfer)}<ArrowUpRight size={14} />
      </a>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="row">
        <button type="submit" className="button primary grow">Confirm payment <Check size={14} />
        </button>
        <button type="button" className="button" onClick={() => setReview(false)}>Cancel</button>
      </div>
    </form> : <button type="button" className="button primary small-button" disabled={!participant} onClick={() => setReview(true)}>Record payment <ArrowRight size={14} />
    </button>}
  </div>;
}
