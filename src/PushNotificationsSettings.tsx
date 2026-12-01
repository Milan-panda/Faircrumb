import { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { disableBrowserPush, enableBrowserPush, browserPushEnabled, pushConfigured, pushSupport } from './lib/push';

export default function PushNotificationsSettings({ profileId, demo, online }: { profileId: string; demo: boolean; online: boolean }) {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void browserPushEnabled().then(value => { if (active) setEnabled(value); })
      .catch(() => { if (active) setEnabled(false); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const configured = pushConfigured();
  const supported = pushSupport();
  const permissionBlocked = supported && Notification.permission === 'denied';
  const unavailable = demo || !online || !configured || !supported;
  const status = demo ? 'Push notifications are available for signed-in accounts.'
    : !supported ? 'This browser does not support web push notifications.'
      : !configured ? 'Push notifications are not configured for this deployment yet.'
      : !online ? 'Connect to the internet to manage push notifications.'
        : permissionBlocked ? 'Notifications are blocked by your browser. Allow them for faircrumb in site settings, then try again.'
          : enabled ? 'This device will receive alerts when a new group expense includes you.'
            : 'Allow this device to show alerts when a new group expense includes you.';
  async function toggle() {
    setError(''); setBusy(true);
    try {
      if (enabled) { await disableBrowserPush(profileId); setEnabled(false); }
      else { await enableBrowserPush(profileId); setEnabled(true); }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="panel settings-panel">
    <div className="panel-heading"><div><h3>Push notifications</h3><p className="helper">{status}</p></div>{enabled ? <Bell size={19} /> : <BellOff size={19} />}</div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!demo && supported && configured && <button type="button" className={`button ${enabled ? '' : 'primary'} full`} disabled={unavailable || loading || busy} onClick={() => void toggle()}>
      {loading ? 'Checking this device…' : busy ? 'Saving…' : enabled ? 'Turn off on this device' : 'Enable on this device'}
    </button>}
  </section>;
}
