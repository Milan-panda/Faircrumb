import { supabase } from './supabase';

const publicKey = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY as string | undefined;

function applicationServerKey(value: string) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
}

export function pushSupport() {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function pushConfigured() {
  return !!publicKey;
}

export async function browserPushEnabled() {
  if (!pushSupport()) return false;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return !!(await registration?.pushManager.getSubscription());
}

export async function enableBrowserPush(profileId: string) {
  if (!supabase) throw new Error('Push notifications need a connected account.');
  if (!publicKey) throw new Error('Push notifications are not configured for this deployment yet.');
  if (!pushSupport()) throw new Error('This browser does not support push notifications.');
  if (!window.isSecureContext) throw new Error('Push notifications require HTTPS or localhost.');
  const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Notifications are blocked in browser settings. Allow them there, then try again.' : 'Notification permission was not granted.');
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration) throw new Error('The push service worker is not ready. Reload the installed app and try again.');
  const subscription = await registration.pushManager.getSubscription() || await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: applicationServerKey(publicKey),
  });
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!p256dh || !auth) throw new Error('The browser returned an incomplete push subscription.');
  const { error } = await supabase.from('push_subscriptions').upsert({ profile_id: profileId, endpoint: subscription.endpoint, p256dh, auth }, { onConflict: 'profile_id,endpoint' });
  if (error) throw new Error(error.message);
}

export async function disableBrowserPush(profileId: string) {
  if (!supabase || !pushSupport()) return;
  const registration = await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    const { error } = await supabase.from('push_subscriptions').delete().eq('profile_id', profileId).eq('endpoint', subscription.endpoint);
    if (error) throw new Error(error.message);
    await subscription.unsubscribe();
  }
}
