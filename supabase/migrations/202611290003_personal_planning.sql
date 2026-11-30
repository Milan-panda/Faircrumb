alter table public.personal_expenses
 add column kind text not null default 'expense' check (kind in ('expense','income')),
 add column repeats_monthly boolean not null default false,
 add column repeat_until date,
 drop constraint personal_expenses_category_check,
 add constraint personal_expenses_category_check check (
  (kind='expense' and category in ('Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Other'))
  or (kind='income' and category in ('Salary','Freelance','Interest','Other income'))
 ),
 add constraint personal_expenses_recurrence_check check (
  (not repeats_monthly and repeat_until is null)
  or (repeats_monthly and kind='expense' and (repeat_until is null or repeat_until between date and date '9999-12-31'))
 );
grant update(repeat_until) on public.personal_expenses to authenticated;
create index personal_expenses_recurring on public.personal_expenses(profile_id,id) where repeats_monthly;

create table public.personal_budgets (
 profile_id uuid not null references public.profiles(id) on delete cascade,
 month date not null check (month between date '0001-01-01' and date '9999-12-01' and extract(day from month)=1),
 category text not null check (category in ('Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Other')),
 amount bigint not null check (amount between 1 and 999999999999),
 primary key(profile_id,month,category)
);
alter table public.personal_budgets enable row level security;
revoke all on public.personal_budgets from public,anon,authenticated;
grant select,insert,update,delete on public.personal_budgets to authenticated;
create policy own_personal_budgets on public.personal_budgets for all to authenticated
 using (profile_id=(select public.current_profile_id()))
 with check (profile_id=(select public.current_profile_id()));
