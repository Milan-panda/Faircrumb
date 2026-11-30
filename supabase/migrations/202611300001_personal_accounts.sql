create table public.personal_accounts (
 id uuid primary key default gen_random_uuid(),
 profile_id uuid not null references public.profiles(id) on delete cascade,
 name text not null check(length(trim(name)) between 1 and 60),
 kind text not null check(kind in ('bank','cash','credit')),
 opening_balance bigint not null default 0 check(opening_balance between -999999999999 and 999999999999),
 currency text not null default 'INR' check(currency='INR'),
 created_at timestamptz not null default now()
);
alter table public.personal_accounts enable row level security;
revoke all on public.personal_accounts from public,anon,authenticated;
grant select,insert,update,delete on public.personal_accounts to authenticated;
create policy own_personal_accounts on public.personal_accounts for all to authenticated
 using(profile_id=(select public.current_profile_id()))
 with check(profile_id=(select public.current_profile_id()));

alter table public.personal_expenses add column account_id uuid references public.personal_accounts(id) on delete set null;
create index personal_expenses_account_date on public.personal_expenses(account_id,date desc);
grant update(account_id) on public.personal_expenses to authenticated;

create table public.personal_transfers (
 id uuid primary key default gen_random_uuid(),
 profile_id uuid not null references public.profiles(id) on delete cascade,
 from_account uuid not null references public.personal_accounts(id) on delete restrict,
 to_account uuid not null references public.personal_accounts(id) on delete restrict,
 amount bigint not null check(amount between 1 and 999999999999),
 date date not null,
 description text not null default 'Transfer' check(length(trim(description)) between 1 and 120),
 check(from_account<>to_account)
);
create index personal_transfers_owner_date on public.personal_transfers(profile_id,date desc,id);
alter table public.personal_transfers enable row level security;
revoke all on public.personal_transfers from public,anon,authenticated;
grant select,insert,update,delete on public.personal_transfers to authenticated;
create policy own_personal_transfers on public.personal_transfers for all to authenticated
 using(profile_id=(select public.current_profile_id()))
 with check(
  profile_id=(select public.current_profile_id())
  and exists(select 1 from public.personal_accounts a where a.id=from_account and a.profile_id=profile_id)
  and exists(select 1 from public.personal_accounts a where a.id=to_account and a.profile_id=profile_id)
);

create function public.delete_personal_account(p_account uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.personal_accounts where id=p_account and profile_id=public.current_profile_id()) then
  raise exception 'Account not found';
 end if;
 if exists(select 1 from public.personal_expenses where account_id=p_account)
   or exists(select 1 from public.personal_transfers where from_account=p_account or to_account=p_account) then
  raise exception 'Move or remove this account’s transactions before deleting it';
 end if;
 delete from public.personal_accounts where id=p_account and profile_id=public.current_profile_id();
end $$;
revoke all on function public.delete_personal_account(uuid) from public,anon;
grant execute on function public.delete_personal_account(uuid) to authenticated;
