import { createClient } from 'npm:@supabase/supabase-js@2.105.1';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
const webhookSecret = Deno.env.get('TELEGRAM_WEBHOOK_SECRET');
const db = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
const api = (method: string) => `https://api.telegram.org/bot${botToken}/${method}`;
const expenseCategories = ['Food & drinks', 'Travel', 'Stay', 'Groceries', 'Rent', 'Utilities', 'Transport', 'Health & medical', 'Shopping', 'Entertainment', 'Education', 'Insurance', 'Personal care', 'Subscriptions', 'Home maintenance', 'Gym Fees', 'Sports', 'Gym Essentials', 'Investments', 'SIP', 'Other'];
const incomeCategories = ['Salary', 'Freelance', 'Interest', 'Other income'];
const moneyFormatter = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const money = (paise: number) => moneyFormatter.format(paise / 100);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

type Group = { id: string; revision: number; document: { id: string; name: string; members: { id: string; name: string }[]; expenses: { splits: { memberId: string; paid: number; owed: number }[] }[]; defaultSplit?: { participants: string[] } } };
type Account = { id: string; name: string; kind: 'bank' | 'cash' | 'credit'; opening_balance: number };
type Context = { profileId: string; profileName: string; telegramUserId: string; chatId: string; groups: Group[]; accounts: Account[] };
type Session = { step: string; kind?: 'group' | 'personal'; groupId?: string; expectedRevision?: number; description?: string; amount?: number; payerId?: string; participants?: string[]; exactShares?: Record<string, number>; exactIndex?: number; splitType?: 'EQUAL' | 'EXACT'; category?: string; accountId?: string | null };
type Keyboard = { inline_keyboard: { text: string; callback_data: string }[][] };

async function telegram(method: string, payload: Record<string, unknown>) {
  const response = await fetch(api(method), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.description || `Telegram ${method} failed.`);
  return result.result;
}

async function send(chatId: string, text: string, keyboard?: Keyboard) {
  return await telegram('sendMessage', { chat_id: Number(chatId), text: text.slice(0, 4000), ...(keyboard ? { reply_markup: keyboard } : {}) });
}

async function editKeyboard(chatId: string, messageId: number, keyboard: Keyboard) {
  await telegram('editMessageReplyMarkup', { chat_id: Number(chatId), message_id: messageId, reply_markup: keyboard });
}

async function answerCallback(id: string) {
  try { await telegram('answerCallbackQuery', { callback_query_id: id }); } catch { /* The callback may have expired. */ }
}

async function getContext(telegramUserId: string, chatId?: string): Promise<Context | null> {
  const { data, error } = await db.rpc('telegram_get_context', { p_telegram_user_id: telegramUserId });
  if (error) throw error;
  if (!data) return null;
  if (chatId && data.chatId !== chatId) return null;
  return data as Context;
}

async function getSession(telegramUserId: string): Promise<Session | null> {
  const { data, error } = await db.from('telegram_bot_sessions').select('state,updated_at').eq('telegram_user_id', telegramUserId).maybeSingle();
  if (error) throw error;
  if (data && Date.now() - new Date(data.updated_at).getTime() > 24 * 60 * 60 * 1000) {
    await clearSession(telegramUserId);
    return null;
  }
  return data?.state as Session | null;
}

async function setSession(telegramUserId: string, chatId: string, state: Session) {
  const { error } = await db.from('telegram_bot_sessions').upsert({ telegram_user_id: telegramUserId, chat_id: chatId, state, updated_at: new Date().toISOString() }, { onConflict: 'telegram_user_id' });
  if (error) throw error;
}

async function clearSession(telegramUserId: string) {
  const { error } = await db.from('telegram_bot_sessions').delete().eq('telegram_user_id', telegramUserId);
  if (error) throw error;
}

function keyboard(rows: { text: string; callback_data: string }[][]): Keyboard { return { inline_keyboard: rows }; }
function row(items: { text: string; callback_data: string }[]) { return items; }
function memberName(group: Group, id: string) { return group.document.members.find(member => member.id === id)?.name || 'Member'; }
function groupBalance(group: Group, profileId: string) {
  return group.document.expenses.reduce((total, expense) => total + expense.splits.reduce((net, split) => split.memberId === profileId ? net + split.paid - split.owed : net, 0), 0);
}
function allBalances(group: Group) {
  const result = Object.fromEntries(group.document.members.map(member => [member.id, 0])) as Record<string, number>;
  for (const expense of group.document.expenses) for (const split of expense.splits) result[split.memberId] = (result[split.memberId] || 0) + split.paid - split.owed;
  return result;
}
function parsePaise(raw: string, allowZero = false): number | null {
  const value = raw.trim().replace(/₹|INR/gi, '').replace(/\s/g, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.replace(/,/g, '').split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount) || amount > 999999999999 || (!allowZero && amount <= 0)) return null;
  return amount;
}

async function showBalance(chatId: string, context: Context) {
  if (!context.groups.length) return await send(chatId, 'You are not in any groups yet. Create or join one in faircrumb first.');
  const lines = context.groups.map(group => {
    const balance = groupBalance(group, context.profileId);
    return `${group.document.name}: ${balance > 0 ? `you are owed ${money(balance)}` : balance < 0 ? `you owe ${money(-balance)}` : 'all square'}`;
  });
  const net = context.groups.reduce((sum, group) => sum + groupBalance(group, context.profileId), 0);
  await send(chatId, `Your group balances\n${lines.join('\n')}\n\nOverall: ${net > 0 ? `you are owed ${money(net)}` : net < 0 ? `you owe ${money(-net)}` : 'all square'}`);
}

function monthAfter(month: string) {
  const date = new Date(`${month}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + 1); return date.toISOString().slice(0, 7);
}

async function showAccounts(chatId: string, context: Context) {
  if (!context.accounts.length) return await send(chatId, 'You have no Personal accounts yet. Add one in faircrumb Personal to see its balance here.');
  const [expensesResult, transfersResult] = await Promise.all([
    db.from('personal_expenses').select('account_id,amount,date,kind,repeats_monthly,repeat_until').eq('profile_id', context.profileId),
    db.from('personal_transfers').select('from_account,to_account,amount,date').eq('profile_id', context.profileId),
  ]);
  if (expensesResult.error) throw expensesResult.error;
  if (transfersResult.error) throw transfersResult.error;
  const currentMonth = today().slice(0, 7), currentDate = today();
  const lines = context.accounts.map(account => {
    let balance = account.opening_balance;
    for (const expense of expensesResult.data || []) {
      if (expense.account_id !== account.id) continue;
      const direction = account.kind === 'credit' ? 1 : -1;
      if (expense.repeats_monthly) {
        for (let month = expense.date.slice(0, 7); month <= currentMonth; month = monthAfter(month)) {
          const occurrenceDate = `${month}-${String(Math.min(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate(), Number(expense.date.slice(-2)))).padStart(2, '0')}`;
          if (occurrenceDate >= expense.date && occurrenceDate <= currentDate && (!expense.repeat_until || occurrenceDate <= expense.repeat_until)) balance += (expense.kind === 'income' ? -direction : direction) * expense.amount;
        }
      } else if (expense.date <= currentDate) balance += (expense.kind === 'income' ? -direction : direction) * expense.amount;
    }
    for (const transfer of transfersResult.data || []) {
      if (transfer.date > currentDate) continue;
      if (transfer.from_account === account.id) balance -= account.kind === 'credit' ? -transfer.amount : transfer.amount;
      if (transfer.to_account === account.id) balance += account.kind === 'credit' ? -transfer.amount : transfer.amount;
    }
    return `${account.name} (${account.kind}): ${money(balance)}`;
  });
  await send(chatId, `Your Personal account balances\n${lines.join('\n')}\n\nCredit account amounts show what you owe.`);
}

function participantKeyboard(group: Group, selected: string[]) {
  const members = group.document.members.map(member => ({ text: `${selected.includes(member.id) ? '✓' : '○'} ${member.name}`.slice(0, 60), callback_data: `tg:participant:${member.id}` }));
  const rows = members.map(item => [item]);
  rows.push([{ text: 'Done', callback_data: 'tg:participants-done' }]);
  rows.push([{ text: 'Cancel', callback_data: 'tg:cancel' }]);
  return keyboard(rows);
}

async function askNextDescription(chatId: string, userId: string, session: Session, text: string) {
  session.step = 'description';
  await setSession(userId, chatId, session);
  await send(chatId, text);
}

async function promptGroupPayer(chatId: string, group: Group) {
  const members = group.document.members;
  const rows = members.map(member => [{ text: member.name.slice(0, 60), callback_data: `tg:payer:${member.id}` }]);
  rows.push([{ text: 'Cancel', callback_data: 'tg:cancel' }]);
  await send(chatId, 'Who paid the full bill?', keyboard(rows));
}

async function promptCategory(chatId: string, kind: 'group' | 'personal') {
  const categories = kind === 'personal' ? expenseCategories : expenseCategories;
  const rows: { text: string; callback_data: string }[][] = [];
  for (let i = 0; i < categories.length; i += 2) rows.push(categories.slice(i, i + 2).map((category, offset) => ({ text: category, callback_data: `tg:category:${i + offset}` })));
  rows.push([{ text: 'Cancel', callback_data: 'tg:cancel' }]);
  await send(chatId, 'Choose a category:', keyboard(rows));
}

async function promptAccount(chatId: string, context: Context) {
  const rows = context.accounts.map(account => [{ text: `${account.name} · ${account.kind}`.slice(0, 60), callback_data: `tg:account:${account.id}` }]);
  rows.push([{ text: 'No account', callback_data: 'tg:account:none' }]);
  rows.push([{ text: 'Cancel', callback_data: 'tg:cancel' }]);
  await send(chatId, 'Which account should this expense use?', keyboard(rows));
}

function equalShares(total: number, participants: string[]) {
  const ids = [...participants].sort();
  const base = Math.floor(total / ids.length), remainder = total % ids.length;
  return Object.fromEntries(ids.map((id, index) => [id, base + (index < remainder ? 1 : 0)]));
}

async function showConfirmation(chatId: string, userId: string, session: Session, context: Context) {
  session.step = 'confirm';
  await setSession(userId, chatId, session);
  if (session.kind === 'personal') {
    const account = context.accounts.find(item => item.id === session.accountId);
    await send(chatId, `Review Personal expense\n${session.description}\n${money(session.amount!)} · ${session.category}\n${session.accountId ? account?.name || 'Account' : 'No account'} · ${today()}\n\nSave this expense?`, keyboard([[{ text: 'Confirm expense', callback_data: 'tg:confirm' }, { text: 'Cancel', callback_data: 'tg:cancel' }]]));
    return;
  }
  const group = context.groups.find(item => item.id === session.groupId)!;
  const participants = session.participants || [];
  const payer = memberName(group, session.payerId!);
  const splitLine = session.splitType === 'EXACT' ? participants.map(id => `${memberName(group, id)} ${money(session.exactShares?.[id] || 0)}`).join(', ') : `${participants.length} members split equally`;
  await send(chatId, `Review group expense\n${group.document.name} · ${session.description}\n${money(session.amount!)} · ${session.category}\nPaid by ${payer}\n${splitLine}\nDate ${today()}\n\nSave this expense?`, keyboard([[{ text: 'Confirm expense', callback_data: 'tg:confirm' }, { text: 'Cancel', callback_data: 'tg:cancel' }]]));
}

async function beginAdd(chatId: string, userId: string) {
  await setSession(userId, chatId, { step: 'kind' });
  await send(chatId, 'What would you like to add?', keyboard([
    [{ text: 'Group expense', callback_data: 'tg:kind:group' }],
    [{ text: 'Personal expense', callback_data: 'tg:kind:personal' }],
    [{ text: 'Cancel', callback_data: 'tg:cancel' }],
  ]));
}

async function handleText(chatId: string, userId: string, text: string, context: Context) {
  const session = await getSession(userId);
  if (!session) return await send(chatId, 'Use /add to start an expense, /balance to see group balances, or /help for commands.');
  if (session.step === 'description') {
    const description = text.trim();
    if (!description || description.length > 120) return await send(chatId, 'Use a description between 1 and 120 characters, then send it again.');
    session.description = description; session.step = 'amount';
    await setSession(userId, chatId, session);
    return await send(chatId, 'Enter the total amount in rupees, for example 1250.50.');
  }
  if (session.step === 'amount') {
    const amount = parsePaise(text);
    if (amount === null) return await send(chatId, 'Enter a positive amount in rupees with up to two decimal places.');
    session.amount = amount;
    if (session.kind === 'personal') {
      session.step = 'category'; await setSession(userId, chatId, session); return await promptCategory(chatId, 'personal');
    }
    session.step = 'payer'; await setSession(userId, chatId, session);
    const group = context.groups.find(item => item.id === session.groupId)!;
    return await promptGroupPayer(chatId, group);
  }
  if (session.step === 'exact-share') {
    const group = context.groups.find(item => item.id === session.groupId)!;
    const participants = session.participants || [];
    const memberId = participants[session.exactIndex || 0];
    const amount = parsePaise(text, true);
    if (amount === null) return await send(chatId, 'Enter a share in rupees with up to two decimal places. Zero is allowed.');
    session.exactShares = { ...(session.exactShares || {}), [memberId]: amount };
    session.exactIndex = (session.exactIndex || 0) + 1;
    if (session.exactIndex < participants.length) {
      await setSession(userId, chatId, session);
      return await send(chatId, `Enter ${memberName(group, participants[session.exactIndex])}’s share in rupees.`);
    }
    const sum = Object.values(session.exactShares).reduce((total, share) => total + share, 0);
    if (sum !== session.amount) {
      session.step = 'exact-share'; session.exactShares = {}; session.exactIndex = 0;
      await setSession(userId, chatId, session);
      return await send(chatId, `The shares add up to ${money(sum)}; the total is ${money(session.amount!)}. Let’s enter them again. ${memberName(group, participants[0])}’s share?`);
    }
    session.splitType = 'EXACT'; session.step = 'category'; await setSession(userId, chatId, session);
    return await promptCategory(chatId, 'group');
  }
  return await send(chatId, 'Use the buttons above to continue, or send /cancel to stop.');
}

async function finishExpense(chatId: string, userId: string, session: Session, context: Context) {
  if (session.kind === 'personal') {
    const { error } = await db.rpc('telegram_add_personal_expense', {
      p_telegram_user_id: userId,
      p_description: session.description,
      p_amount: session.amount,
      p_category: session.category,
      p_date: today(),
      p_account: session.accountId || null,
    });
    if (error) throw error;
    await clearSession(userId);
    return await send(chatId, `Personal expense saved: ${session.description} · ${money(session.amount!)}.`);
  }
  const group = context.groups.find(item => item.id === session.groupId);
  if (!group) throw new Error('You are no longer a member of that group. Start again.');
  const shareMap = session.splitType === 'EXACT' ? (session.exactShares || {}) : equalShares(session.amount!, session.participants || []);
  const expenseId = crypto.randomUUID();
  const expense = {
    id: expenseId,
    description: session.description,
    amount: session.amount,
    category: session.category,
    date: today(),
    splitType: session.splitType || 'EQUAL',
    excluded: false,
    ...(session.splitType === 'EXACT' ? { splitValues: Object.fromEntries(Object.entries(shareMap).map(([id, amount]) => [id, (amount / 100).toFixed(2)])) } : {}),
    splits: group.document.members.map(member => ({ memberId: member.id, paid: member.id === session.payerId ? session.amount : 0, owed: shareMap[member.id] || 0 })),
  };
  const { error } = await db.rpc('telegram_save_group_expense', { p_telegram_user_id: userId, p_group: group.id, p_expected: session.expectedRevision, p_expense: expense });
  if (error) throw error;
  await clearSession(userId);
  return await send(chatId, `Group expense saved: ${session.description} · ${money(session.amount!)} in ${group.document.name}. Included members will get their usual notification.`);
}

async function handleCommand(chatId: string, userId: string, text: string, fromUsername?: string) {
  const match = text.trim().match(/^\/([a-z]+)(?:@\w+)?(?:\s+(.+))?$/i);
  if (!match) return false;
  const command = match[1].toLowerCase(), argument = match[2]?.trim() || '';
  if (command === 'start') {
    if (argument) {
      const { data, error } = await db.rpc('telegram_consume_link_code', { p_code: argument, p_telegram_user_id: userId, p_chat_id: chatId, p_username: fromUsername || null });
      if (error) return await send(chatId, `${error.message} Open faircrumb Settings to create a fresh code.`);
      await send(chatId, `Connected to faircrumb, ${data.profileName}. You can now use /balance, /accounts, /groups, and /add. Keep this chat private.`);
    } else {
      const context = await getContext(userId, chatId);
      await send(chatId, context ? `You’re connected to faircrumb, ${context.profileName}. Use /help to see what I can do.` : 'Welcome to faircrumb. Connect your account from Settings in the faircrumb app, then open the bot using the link shown there.');
    }
    return true;
  }
  if (command === 'help') {
    await send(chatId, 'faircrumb bot commands\n/balance — group balances\n/accounts — Personal account balances\n/groups — your groups\n/add — add a group or Personal expense\n/cancel — stop the current entry\n/unlink — disconnect this Telegram account\n\nUse this bot in a private chat.');
    return true;
  }
  const context = await getContext(userId, chatId);
  if (!context) { await send(chatId, 'This private chat is not connected to faircrumb. Link it from faircrumb Settings first.'); return true; }
  if (command === 'unlink') {
    const { error } = await db.rpc('telegram_disconnect_chat', { p_telegram_user_id: userId });
    if (error) throw error;
    await send(chatId, 'Telegram has been disconnected from your faircrumb account.');
    return true;
  }
  if (command === 'cancel') {
    await clearSession(userId); await send(chatId, 'Expense entry cancelled.'); return true;
  }
  if (command === 'balance') { await showBalance(chatId, context); return true; }
  if (command === 'accounts') { await showAccounts(chatId, context); return true; }
  if (command === 'groups') {
    if (!context.groups.length) { await send(chatId, 'You are not in any groups yet.'); return true; }
    const buttons = context.groups.map(group => [{ text: group.document.name.slice(0, 60), callback_data: `tg:group-balance:${group.id}` }]);
    await send(chatId, 'Choose a group to see your balance:', keyboard(buttons)); return true;
  }
  if (command === 'add') { await beginAdd(chatId, userId); return true; }
  await send(chatId, 'I don’t recognize that command. Use /help for the available actions.');
  return true;
}

async function handleCallback(chatId: string, userId: string, messageId: number, callbackId: string, data: string, context: Context) {
  await answerCallback(callbackId);
  if (data === 'tg:cancel') { await clearSession(userId); return await send(chatId, 'Expense entry cancelled.'); }
  if (data.startsWith('tg:group-balance:')) {
    const group = context.groups.find(item => item.id === data.slice('tg:group-balance:'.length));
    if (!group) return await send(chatId, 'That group is no longer available.');
    const balances = allBalances(group);
    const balance = balances[context.profileId] || 0;
    const memberLines = group.document.members.map(member => {
      const net = balances[member.id] || 0;
      const label = net > 0 ? `is owed ${money(net)}` : net < 0 ? `owes ${money(-net)}` : 'all square';
      return `${member.id === context.profileId ? 'You' : member.name}: ${label}`;
    });
    return await send(chatId, `${group.document.name}\nYour balance: ${balance > 0 ? `you are owed ${money(balance)}` : balance < 0 ? `you owe ${money(-balance)}` : 'all square'}\n\nGroup net balances\n${memberLines.join('\n')}`);
  }
  const session = await getSession(userId);
  if (!session) return await send(chatId, 'This expense entry has expired. Use /add to start again.');

  if (data === 'tg:kind:group') {
    if (!context.groups.length) { await clearSession(userId); return await send(chatId, 'Create or join a group in faircrumb before adding a group expense.'); }
    session.kind = 'group'; session.step = 'group'; await setSession(userId, chatId, session);
    return await send(chatId, 'Choose a group:', keyboard(context.groups.map(group => [{ text: group.document.name.slice(0, 60), callback_data: `tg:choose-group:${group.id}` }])));
  }
  if (data === 'tg:kind:personal') {
    session.kind = 'personal'; await askNextDescription(chatId, userId, session, 'What was the expense for?'); return;
  }
  if (data.startsWith('tg:choose-group:')) {
    const groupId = data.slice('tg:choose-group:'.length);
    const group = context.groups.find(item => item.id === groupId);
    if (!group || session.kind !== 'group') return await send(chatId, 'That group is no longer available. Use /add to start again.');
    session.groupId = group.id; session.expectedRevision = group.revision;
    const defaults = group.document.defaultSplit?.participants?.filter(id => group.document.members.some(member => member.id === id));
    session.participants = defaults?.length ? defaults : group.document.members.map(member => member.id);
    return await askNextDescription(chatId, userId, session, `Adding an expense to ${group.document.name}. What was it for?`);
  }
  if (data.startsWith('tg:payer:') && session.kind === 'group' && session.step === 'payer') {
    const group = context.groups.find(item => item.id === session.groupId);
    const payerId = data.slice('tg:payer:'.length);
    if (!group?.document.members.some(member => member.id === payerId)) return await send(chatId, 'That group member is unavailable. Start again with /add.');
    session.payerId = payerId; session.step = 'participants';
    if (!session.participants?.length) session.participants = group.document.members.map(member => member.id);
    await setSession(userId, chatId, session);
    return await send(chatId, 'Choose who shares this expense. Tap members to include or remove them, then tap Done.', participantKeyboard(group, session.participants));
  }
  if (data.startsWith('tg:participant:') && session.step === 'participants') {
    const group = context.groups.find(item => item.id === session.groupId);
    const memberId = data.slice('tg:participant:'.length);
    if (!group?.document.members.some(member => member.id === memberId)) return await send(chatId, 'That group member is unavailable.');
    const selected = new Set(session.participants || []);
    selected.has(memberId) ? selected.delete(memberId) : selected.add(memberId);
    session.participants = [...selected]; await setSession(userId, chatId, session);
    return await editKeyboard(chatId, messageId, participantKeyboard(group, session.participants));
  }
  if (data === 'tg:participants-done' && session.step === 'participants') {
    if (!session.participants?.length) return await send(chatId, 'Select at least one member to share the expense.');
    session.step = 'split'; await setSession(userId, chatId, session);
    return await send(chatId, 'How should the selected members split it?', keyboard([
      [{ text: 'Split equally', callback_data: 'tg:split:equal' }],
      [{ text: 'Enter exact shares', callback_data: 'tg:split:exact' }],
      [{ text: 'Cancel', callback_data: 'tg:cancel' }],
    ]));
  }
  if (data === 'tg:split:equal' && session.step === 'split') {
    session.splitType = 'EQUAL'; session.step = 'category'; await setSession(userId, chatId, session); return await promptCategory(chatId, 'group');
  }
  if (data === 'tg:split:exact' && session.step === 'split') {
    const group = context.groups.find(item => item.id === session.groupId)!;
    session.splitType = 'EXACT'; session.step = 'exact-share'; session.exactShares = {}; session.exactIndex = 0;
    await setSession(userId, chatId, session);
    return await send(chatId, `Enter ${memberName(group, session.participants![0])}’s share in rupees.`);
  }
  if (data.startsWith('tg:category:') && session.step === 'category') {
    const category = expenseCategories[Number(data.slice('tg:category:'.length))];
    if (!category) return await send(chatId, 'Choose a category from the list.');
    session.category = category;
    if (session.kind === 'personal' && context.accounts.length) { session.step = 'account'; await setSession(userId, chatId, session); return await promptAccount(chatId, context); }
    return await showConfirmation(chatId, userId, session, context);
  }
  if (data.startsWith('tg:account:') && session.step === 'account') {
    const accountId = data.slice('tg:account:'.length);
    if (accountId !== 'none' && !context.accounts.some(account => account.id === accountId)) return await send(chatId, 'That account is unavailable.');
    session.accountId = accountId === 'none' ? null : accountId;
    return await showConfirmation(chatId, userId, session, context);
  }
  if (data === 'tg:confirm' && session.step === 'confirm') {
    try { return await finishExpense(chatId, userId, session, context); }
    catch (error) {
      await clearSession(userId);
      return await send(chatId, `I couldn’t save that expense: ${(error as Error).message}\nNo expense was saved. Use /add to try again.`);
    }
  }
  return await send(chatId, 'That action has expired. Use /add to start again.');
}

async function processUpdate(update: Record<string, unknown>) {
  const message = update.message as Record<string, any> | undefined;
  const callback = update.callback_query as Record<string, any> | undefined;
  const chat = message?.chat || callback?.message?.chat;
  const from = message?.from || callback?.from;
  if (!chat || !from || chat.type !== 'private' || !Number.isSafeInteger(from.id)) return;
  const chatId = String(chat.id), userId = String(from.id);
  if (message?.text) {
    if (await handleCommand(chatId, userId, message.text, from.username)) return;
    const context = await getContext(userId, chatId);
    if (!context) return await send(chatId, 'Connect this private chat to faircrumb in Settings first.');
    return await handleText(chatId, userId, message.text, context);
  }
  if (callback?.data) {
    const context = await getContext(userId, chatId);
    if (!context) { await answerCallback(callback.id); return await send(chatId, 'Connect this private chat to faircrumb in Settings first.'); }
    return await handleCallback(chatId, userId, callback.message.message_id, callback.id, callback.data, context);
  }
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!botToken || !webhookSecret || request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== webhookSecret) return new Response('Unauthorized', { status: 401 });
  let update: Record<string, unknown>;
  try { update = await request.json(); } catch { return new Response('Bad request', { status: 400 }); }
  const updateId = update.update_id;
  if (!Number.isSafeInteger(updateId)) return new Response('Bad request', { status: 400 });
  const { error: duplicate } = await db.from('telegram_bot_updates').insert({ update_id: updateId });
  if (duplicate?.code === '23505') return Response.json({ ok: true });
  if (duplicate) { console.error('Could not record Telegram update', duplicate.message); return new Response('Temporary database error', { status: 500 }); }
  if (Number(updateId) % 500 === 0) {
    const { error: cleanupError } = await db.from('telegram_bot_updates').delete().lt('received_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
    if (cleanupError) console.error('Could not prune old Telegram updates', cleanupError.message);
  }
  try {
    await processUpdate(update);
    return Response.json({ ok: true });
  } catch (error) {
    await db.from('telegram_bot_updates').delete().eq('update_id', updateId);
    console.error('Telegram update failed', (error as Error).message);
    return new Response('Temporary processing error', { status: 500 });
  }
});
