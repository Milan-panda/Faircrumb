create table public.personal_expenses (
 id uuid primary key default gen_random_uuid(),
 profile_id uuid not null references public.profiles(id) on delete cascade,
 description text not null check (length(trim(description)) between 1 and 120),
 amount bigint not null check (amount between 1 and 999999999999),
 category text not null check (category in ('Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Other')),
 date date not null check (date between date '0001-01-01' and date '9999-12-31')
);

create index personal_expenses_owner_date on public.personal_expenses(profile_id,date desc,id);
alter table public.personal_expenses enable row level security;
revoke all on public.personal_expenses from public,anon,authenticated;
grant select,insert,delete on public.personal_expenses to authenticated;
grant update(description,amount,category,date) on public.personal_expenses to authenticated;
create policy own_personal_expenses on public.personal_expenses for all to authenticated
 using (profile_id=(select public.current_profile_id()))
 with check (profile_id=(select public.current_profile_id()));
