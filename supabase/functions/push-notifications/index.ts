import { createClient } from 'npm:@supabase/supabase-js@2.105.1';
import webpush from 'npm:web-push@3.6.7';

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const webhookSecret = Deno.env.get('PUSH_WEBHOOK_SECRET');
const vapidPublicKey = Deno.env.get('PUSH_VAPID_PUBLIC_KEY');
const vapidPrivateKey = Deno.env.get('PUSH_VAPID_PRIVATE_KEY');
const vapidSubject = Deno.env.get('PUSH_VAPID_SUBJECT');

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  if (!webhookSecret || request.headers.get('Authorization') !== `Bearer ${webhookSecret}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!supabaseUrl || !serviceRoleKey || !vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
    return Response.json({ error: 'Push delivery is not configured.' }, { status: 503 });
  }
  let notificationId: string;
  try {
    const payload = await request.json();
    if (typeof payload.notification_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.notification_id)) throw new Error();
    notificationId = payload.notification_id;
  } catch {
    return Response.json({ error: 'A valid notification_id is required.' }, { status: 400 });
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const db = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: notification, error: notificationError } = await db.from('notifications')
    .select('id,recipient_id,actor_name,group_name,description,amount,share')
    .eq('id', notificationId).maybeSingle();
  if (notificationError) return Response.json({ error: notificationError.message }, { status: 500 });
  if (!notification) return Response.json({ delivered: 0 });

  const { data: subscriptions, error: subscriptionError } = await db.from('push_subscriptions')
    .select('endpoint,p256dh,auth').eq('profile_id', notification.recipient_id);
  if (subscriptionError) return Response.json({ error: subscriptionError.message }, { status: 500 });

  const formatINR = (paise: number) => new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 2,
  }).format(paise / 100);
  const message = JSON.stringify({
    title: 'New group expense',
    body: `${notification.actor_name} added ${notification.description} in ${notification.group_name} · ${formatINR(notification.amount)} total · your share ${formatINR(notification.share)}.`,
    url: '/?notifications=1',
    tag: `faircrumb-expense-${notification.id}`,
  });
  let delivered = 0;
  await Promise.all((subscriptions || []).map(async subscription => {
    try {
      await webpush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, message, { TTL: 60 * 60 * 24 });
      delivered++;
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await db.from('push_subscriptions').delete().eq('profile_id', notification.recipient_id).eq('endpoint', subscription.endpoint);
      }
      console.error('Push delivery failed', { statusCode, message: (error as Error).message });
    }
  }));
  return Response.json({ delivered });
});
