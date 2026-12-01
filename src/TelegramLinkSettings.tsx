import { useCallback, useEffect, useState } from 'react';
import { MessageCircle, RefreshCw, Unlink } from 'lucide-react';
import { supabase } from './lib/supabase';

type LinkStatus = { linked: boolean; username?: string | null; linkedAt?: string };
type LinkCode = { code: string; expiresAt: string };
const botUsername = (import.meta.env.VITE_TELEGRAM_BOT_USERNAME || '').replace(/^@/, '');
const validBotUsername = /^[A-Za-z0-9_]{5,32}$/.test(botUsername) && botUsername !== 'your_bot_username';

export default function TelegramLinkSettings({ demo, online }: { demo: boolean; online: boolean }) {
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [code, setCode] = useState<LinkCode | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async (): Promise<LinkStatus | undefined> => {
    if (!supabase || demo || !online) { setLoading(false); return undefined; }
    const { data, error: rpcError } = await supabase.rpc('telegram_link_status');
    if (rpcError) throw rpcError;
    setStatus(data as LinkStatus);
    return data as LinkStatus;
  }, [demo, online]);

  useEffect(() => {
    let active = true;
    void refresh().catch(e => { if (active) setError((e as Error).message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]);

  useEffect(() => {
    if (!code || status?.linked || !online || demo) return;
    const timer = setInterval(() => {
      void refresh().then(next => { if (next?.linked) setCode(null); }).catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [code, status?.linked, online, demo, refresh]);

  async function createCode() {
    if (!supabase) return;
    setBusy(true); setError('');
    try {
      const { data, error: rpcError } = await supabase.rpc('telegram_create_link_code');
      if (rpcError) throw rpcError;
      setCode(data as LinkCode);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function disconnect() {
    if (!supabase) return;
    setBusy(true); setError('');
    try {
      const { error: rpcError } = await supabase.rpc('telegram_disconnect');
      if (rpcError) throw rpcError;
      setStatus({ linked: false }); setCode(null); setConfirmDisconnect(false);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const expired = !code || new Date(code.expiresAt).getTime() <= Date.now();
  const botLink = code && validBotUsername ? `https://t.me/${botUsername}?start=${code.code}` : '';
  return <section className="panel settings-panel telegram-link-panel">
    <div className="panel-heading"><div><h3>Telegram</h3><p className="helper">Check balances and add expenses from a private chat with the faircrumb bot.</p></div><MessageCircle size={19} /></div>
    {demo && <p className="helper">Connect a signed-in faircrumb account to link Telegram.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {!demo && status?.linked ? <>
      <p className="helper" role="status">Connected{status.username ? ` as @${status.username}` : ''}. Use the bot’s private chat to view balances or add expenses.</p>
      {confirmDisconnect ? <div className="row"><button type="button" className="button danger" disabled={busy} onClick={() => void disconnect()}>Disconnect Telegram</button><button type="button" className="button" onClick={() => setConfirmDisconnect(false)}>Keep connected</button></div>
        : <button type="button" className="button" disabled={busy || !online} onClick={() => setConfirmDisconnect(true)}><Unlink size={15} />Disconnect</button>}
    </> : <>
      {!validBotUsername && !demo && <p className="helper">The bot username has not been configured for this deployment yet.</p>}
      {code && !expired && <div className="telegram-link-code">
        <p className="helper">This one-time code expires at {new Date(code.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Open the bot and tap Start to connect.</p>
        <code>{code.code}</code>
        {botLink && <a className="button primary" href={botLink} target="_blank" rel="noopener noreferrer">Open faircrumb bot</a>}
      </div>}
      {code && expired && <p className="helper">The link code expired. Create a new one to connect.</p>}
      <button type="button" className="button primary" disabled={demo || !online || busy || loading || !validBotUsername} onClick={() => void createCode()}>
        <RefreshCw size={15} />{busy ? 'Creating link…' : code && !expired ? 'Create a new link code' : 'Connect Telegram'}
      </button>
      {loading && <p className="helper" role="status">Checking Telegram connection…</p>}
    </>}
  </section>;
}
