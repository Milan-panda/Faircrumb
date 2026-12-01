import { useEffect, useState } from 'react';
import { Bell, Settings, X } from 'lucide-react';
import { browserPushEnabled, enableBrowserPush, pushConfigured, pushSupport } from './lib/push';

type BannerState = 'hidden' | 'prompt' | 'blocked';
const dismissedKey = (profileId: string) => `faircrumb-push-prompt-dismissed-${profileId}`;

export default function PushPromptBanner({ profileId, demo, online, openSettings, notify }: {
  profileId: string;
  demo: boolean;
  online: boolean;
  openSettings: () => void;
  notify: (message: string) => void;
}) {
  const [state, setState] = useState<BannerState>('hidden');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function check() {
      if (demo || !online || !pushConfigured() || !pushSupport()) return;
      try {
        const enabled = await browserPushEnabled();
        let dismissed = false;
        try { dismissed = localStorage.getItem(dismissedKey(profileId)) === 'true'; } catch { /* Use this view only if storage is blocked. */ }
        if (!active) return;
        if (enabled || dismissed) setState('hidden');
        else setState(Notification.permission === 'denied' ? 'blocked' : 'prompt');
      } catch {
        if (active) setState('hidden');
      }
    }
    void check();
    return () => { active = false; };
  }, [profileId, demo, online]);

  function dismiss() {
    try { localStorage.setItem(dismissedKey(profileId), 'true'); } catch { /* Dismiss for the current view if storage is blocked. */ }
    setState('hidden');
  }

  async function enable() {
    setBusy(true); setError('');
    try {
      await enableBrowserPush(profileId);
      setState('hidden');
      notify('Push notifications enabled on this device.');
    } catch (e) {
      setError((e as Error).message);
      if (Notification.permission === 'denied') setState('blocked');
    } finally { setBusy(false); }
  }

  if (state === 'hidden') return null;
  const blocked = state === 'blocked';
  return <aside className={`push-prompt-banner${blocked ? ' blocked' : ''}`} aria-label="Push notification setup">
    <span className="push-prompt-icon" aria-hidden="true"><Bell size={19} /></span>
    <div className="push-prompt-copy">
      <strong>{blocked ? 'Notifications are blocked' : 'Stay in the loop'}</strong>
      <span>{blocked ? 'Allow notifications for faircrumb in your browser settings, then enable them in the app.' : 'Get an alert when someone adds a group expense that includes you.'}</span>
      {error && <small role="alert">{error}</small>}
    </div>
    {blocked ? <button type="button" className="button" onClick={openSettings}><Settings size={15} />Notification settings</button>
      : <button type="button" className="button primary" disabled={busy} onClick={() => void enable()}><Bell size={15} />{busy ? 'Enabling…' : 'Enable notifications'}</button>}
    <button type="button" className="icon-button push-prompt-dismiss" aria-label="Dismiss notification prompt" onClick={dismiss}><X size={16} /></button>
  </aside>;
}
