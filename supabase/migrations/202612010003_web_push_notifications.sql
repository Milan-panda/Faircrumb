-- Per-device Web Push subscriptions. The endpoint and encryption keys are
-- private to the account that owns the device subscription.
create extension if not exists pg_net with schema extensions;

create table public.push_subscriptions (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  primary key (profile_id, endpoint)
);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
create policy push_subscriptions_own on public.push_subscriptions
  for all to authenticated
  using (profile_id = (select public.current_profile_id()))
  with check (profile_id = (select public.current_profile_id()));

-- Supabase Vault must contain project_url and push_webhook_secret. The secret
-- is read at runtime so it is not copied into migration SQL or trigger source.
create or replace function private.dispatch_push_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_url text;
  webhook_secret text;
begin
  select decrypted_secret into project_url
    from vault.decrypted_secrets where name = 'project_url' limit 1;
  select decrypted_secret into webhook_secret
    from vault.decrypted_secrets where name = 'push_webhook_secret' limit 1;
  if project_url is null or webhook_secret is null then
    raise warning 'Web Push delivery is not configured in Supabase Vault.';
    return new;
  end if;
  perform net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/push-notifications',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || webhook_secret
    ),
    body := jsonb_build_object('notification_id', new.id)
  );
  return new;
end;
$$;

revoke all on function private.dispatch_push_notification() from public, anon, authenticated;
create trigger dispatch_push_notification
  after insert on public.notifications
  for each row execute function private.dispatch_push_notification();
