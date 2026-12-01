import { csvRows, localDate } from './domain';
import { isIncome, monthlySpending, spendingAmount, type PersonalExpense } from './personal';
import type { Group } from './domain';

export type InsightPeriod = 'all' | 'week' | 'month' | 'quarter' | 'year' | 'custom';
export type InsightRange = { start?: string; end: string; label: string; valid: boolean };
export type PersonalInsightEntry = { date: string; category: string; amount: number; kind: 'expense' | 'income'; description: string };

export function getInsightRange(period: InsightPeriod, customStart: string, customEnd: string, today = localDate()): InsightRange {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (period === 'all') return { end: today, label: 'All time', valid: true };
  if (period === 'year') return { start: `${year}-01-01`, end: today, label: `${year}`, valid: true };
  if (period === 'quarter') {
    const quarterMonth = Math.floor((month - 1) / 3) * 3 + 1;
    return { start: `${year}-${String(quarterMonth).padStart(2, '0')}-01`, end: today, label: 'This quarter', valid: true };
  }
  if (period === 'month') return { start: `${today.slice(0, 7)}-01`, end: today, label: 'This month', valid: true };
  if (period === 'week') {
    const startDate = new Date(`${today}T12:00:00`);
    startDate.setDate(startDate.getDate() - 6);
    return { start: localDate(startDate), end: today, label: 'Last 7 days', valid: true };
  }
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(customStart) && /^\d{4}-\d{2}-\d{2}$/.test(customEnd) && customStart <= customEnd;
  return { start: customStart || undefined, end: customEnd || today, label: 'Custom range', valid };
}

export function dateIsInRange(date: string, range: InsightRange) {
  return (!range.start || date >= range.start) && date <= range.end;
}

function monthAfter(month: string) {
  const date = new Date(`${month}-01T12:00:00`);
  date.setMonth(date.getMonth() + 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function getPersonalInsightEntries(records: PersonalExpense[], profileId: string, range: InsightRange, today = localDate()): PersonalInsightEntry[] {
  if (!range.valid) return [];
  const datedRecords = records.filter(record => record.date <= range.end);
  const fromMonth = (range.start || datedRecords.map(record => record.date).sort()[0] || today).slice(0, 7);
  const toMonth = range.end.slice(0, 7);
  const rows: PersonalInsightEntry[] = [];
  for (let month = fromMonth; month <= toMonth; month = monthAfter(month)) {
    for (const entry of monthlySpending(datedRecords, [], profileId, month)) {
      if (entry.source !== 'personal' || !dateIsInRange(entry.expense.date, range)) continue;
      rows.push({
        date: entry.expense.date,
        category: entry.expense.category,
        amount: spendingAmount(entry),
        kind: isIncome(entry) ? 'income' : 'expense',
        description: entry.expense.description,
      });
    }
  }
  return rows;
}

export function getGroupInsightExpenses(groups: Group[], range: InsightRange) {
  if (!range.valid) return [];
  return groups.flatMap(group => group.expenses.filter(expense => dateIsInRange(expense.date, range)).map(expense => ({ group, expense })));
}

export function personalInsightCsv(entries: PersonalInsightEntry[]) {
  return csvRows([
    ['Date', 'Type', 'Category', 'Description', 'Amount (INR)'],
    ...entries.map(entry => [entry.date, entry.kind === 'income' ? 'Income' : 'Expense', entry.category, entry.description, (entry.amount / 100).toFixed(2)]),
  ]);
}

export function getInsightBuckets(start: string, end: string) {
  const startDate = new Date(`${start}T12:00:00`);
  const endDate = new Date(`${end}T12:00:00`);
  const span = Math.floor((endDate.getTime() - startDate.getTime()) / 86400000) + 1;
  const step = span <= 14 ? 'day' : span <= 100 ? 'week' : span <= 730 ? 'month' : span <= 3650 ? 'quarter' : 'year';
  const buckets: { start: string; end: string; label: string }[] = [];
  let cursor = new Date(startDate);
  if (step === 'month') cursor.setDate(1);
  if (step === 'quarter') { cursor.setMonth(Math.floor(cursor.getMonth() / 3) * 3, 1); }
  if (step === 'year') cursor.setMonth(0, 1);
  while (cursor <= endDate) {
    const boundary = new Date(cursor);
    const bucketStart = localDate(boundary < startDate ? startDate : boundary);
    const next = new Date(cursor);
    if (step === 'day') next.setDate(next.getDate() + 1);
    else if (step === 'week') next.setDate(next.getDate() + 7);
    else if (step === 'month') next.setMonth(next.getMonth() + 1, 1);
    else if (step === 'quarter') next.setMonth(next.getMonth() + 3, 1);
    else next.setFullYear(next.getFullYear() + 1, 0, 1);
    const bucketEnd = new Date(next);
    bucketEnd.setDate(bucketEnd.getDate() - 1);
    const last = bucketEnd > endDate ? endDate : bucketEnd;
    const label = step === 'day'
      ? cursor.toLocaleDateString('en-IN', { weekday: 'short' })
      : step === 'week'
        ? `${cursor.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
        : step === 'quarter'
          ? `Q${Math.floor(cursor.getMonth() / 3) + 1} ${String(cursor.getFullYear()).slice(-2)}`
          : step === 'year'
            ? String(cursor.getFullYear())
            : cursor.toLocaleDateString('en-IN', { month: 'short', year: startDate.getFullYear() !== endDate.getFullYear() ? '2-digit' : undefined });
    buckets.push({ start: bucketStart, end: localDate(last), label });
    cursor = next;
  }
  return { buckets, step };
}
