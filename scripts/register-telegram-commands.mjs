import { readFile } from 'node:fs/promises';

const env = await readFile(new URL('../supabase/.env.telegram.local', import.meta.url), 'utf8');
const token = env.match(/^\s*TELEGRAM_BOT_TOKEN\s*=\s*(.*?)\s*$/m)?.[1]?.replace(/^['"]|['"]$/g, '');

if (!token || /^(replace-|YOUR_)/i.test(token)) {
  throw new Error('Set TELEGRAM_BOT_TOKEN in supabase/.env.telegram.local first.');
}

const commands = [
  { command: 'start', description: 'Connect this bot to faircrumb' },
  { command: 'help', description: 'Show available commands' },
  { command: 'balance', description: 'View group balances' },
  { command: 'accounts', description: 'View Personal account balances' },
  { command: 'groups', description: 'List your groups' },
  { command: 'add', description: 'Add a group or Personal expense' },
  { command: 'cancel', description: 'Cancel the current expense entry' },
  { command: 'unlink', description: 'Disconnect Telegram from faircrumb' },
];

const response = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ commands, scope: { type: 'default' }, language_code: 'en' }),
});
const result = await response.json();
if (!response.ok || !result.ok) throw new Error(`Could not register bot commands: ${result.description || `HTTP ${response.status}`}`);

const verificationResponse = await fetch(`https://api.telegram.org/bot${token}/getMyCommands`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ scope: { type: 'default' }, language_code: 'en' }),
});
const verification = await verificationResponse.json();
if (!verificationResponse.ok || !verification.ok) throw new Error(`Could not verify bot commands: ${verification.description || `HTTP ${verificationResponse.status}`}`);
const registered = new Set((verification.result || []).map(({ command }) => command));
const missing = commands.filter(({ command }) => !registered.has(command));
if (missing.length) throw new Error(`Telegram did not return these commands: ${missing.map(({ command }) => `/${command}`).join(', ')}`);

console.log(`Registered and verified ${commands.length} Telegram commands: ${commands.map(({ command }) => `/${command}`).join(', ')}.`);
