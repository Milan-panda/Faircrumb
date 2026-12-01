create table private.telegram_accounts (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  telegram_user_id text not null unique check (telegram_user_id ~ '^[0-9]{1,20}$'),
  chat_id text not null check (chat_id ~ '^-?[0-9]{1,20}$'),
  username text,
  linked_at timestamptz not null default now()
);

create table private.telegram_link_codes (
  code_hash text primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);
create index telegram_link_codes_profile on private.telegram_link_codes(profile_id,expires_at desc);

create table public.telegram_bot_sessions (
  telegram_user_id text primary key check (telegram_user_id ~ '^[0-9]{1,20}$'),
  chat_id text not null check (chat_id ~ '^-?[0-9]{1,20}$'),
  state jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.telegram_bot_sessions enable row level security;
revoke all on public.telegram_bot_sessions from public,anon,authenticated;
grant select,insert,update,delete on public.telegram_bot_sessions to service_role;

create table public.telegram_bot_updates (
  update_id bigint primary key,
  received_at timestamptz not null default now()
);
alter table public.telegram_bot_updates enable row level security;
revoke all on public.telegram_bot_updates from public,anon,authenticated;
grant select,insert,delete on public.telegram_bot_updates to service_role;

create function public.telegram_link_status() returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid=public.current_profile_id(); result jsonb;
begin
 if auth.uid() is null or me is null then raise exception 'Sign in to connect Telegram.'; end if;
 select jsonb_build_object('linked',true,'username',ta.username,'linkedAt',ta.linked_at)
 into result from private.telegram_accounts ta where ta.profile_id=me;
 return coalesce(result,jsonb_build_object('linked',false));
end $$;

create function public.telegram_create_link_code() returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid=public.current_profile_id(); code text; expires timestamptz=now()+interval '10 minutes';
begin
 if private.verified_account_email() is null or me is null then raise exception 'Verify your email and finish securing your account before linking Telegram.'; end if;
 code=encode(extensions.gen_random_bytes(24),'hex');
 delete from private.telegram_link_codes where profile_id=me and used_at is null;
 insert into private.telegram_link_codes(code_hash,profile_id,expires_at)
 values(encode(extensions.digest(code,'sha256'),'hex'),me,expires);
 return jsonb_build_object('code',code,'expiresAt',expires);
end $$;

create function public.telegram_disconnect() returns void
language plpgsql security definer set search_path='' as $$
declare me uuid=public.current_profile_id();
begin
 if auth.uid() is null or me is null then raise exception 'Sign in to disconnect Telegram.'; end if;
 delete from public.telegram_bot_sessions s using private.telegram_accounts a
  where a.profile_id=me and s.telegram_user_id=a.telegram_user_id;
 delete from private.telegram_accounts where profile_id=me;
 delete from private.telegram_link_codes where profile_id=me;
end $$;

create function public.telegram_consume_link_code(p_code text,p_telegram_user_id text,p_chat_id text,p_username text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c private.telegram_link_codes; me uuid; display text;
begin
 if p_code is null or p_code !~ '^[0-9a-f]{48}$' or p_telegram_user_id !~ '^[0-9]{1,20}$' or p_chat_id !~ '^-?[0-9]{1,20}$' then raise exception 'Invalid Telegram link code.'; end if;
 select * into c from private.telegram_link_codes
  where code_hash=encode(extensions.digest(p_code,'sha256'),'hex') for update;
 if c.profile_id is null or c.used_at is not null or c.expires_at<=now() then raise exception 'That link code is invalid or expired. Create a new one in faircrumb Settings.'; end if;
 me=c.profile_id;
 if exists(select 1 from private.telegram_accounts where telegram_user_id=p_telegram_user_id and profile_id<>me) then
  raise exception 'This Telegram account is already connected to another faircrumb account.';
 end if;
 if exists(select 1 from private.telegram_accounts where profile_id=me and telegram_user_id<>p_telegram_user_id) then
  raise exception 'Disconnect the existing Telegram account in faircrumb Settings first.';
 end if;
 select display_name into display from public.profiles where id=me;
 insert into private.telegram_accounts(profile_id,telegram_user_id,chat_id,username)
 values(me,p_telegram_user_id,p_chat_id,nullif(left(trim(coalesce(p_username,'')),64),''))
 on conflict(profile_id) do update set chat_id=excluded.chat_id,username=excluded.username,linked_at=now();
 update private.telegram_link_codes set used_at=now() where code_hash=c.code_hash;
 return jsonb_build_object('profileName',display);
end $$;

create function public.telegram_get_context(p_telegram_user_id text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare account private.telegram_accounts; p public.profiles; result jsonb;
begin
 if p_telegram_user_id is null or p_telegram_user_id !~ '^[0-9]{1,20}$' then return null; end if;
 select * into account from private.telegram_accounts where telegram_user_id=p_telegram_user_id;
 if account.profile_id is null then return null; end if;
 select * into p from public.profiles where id=account.profile_id;
 select jsonb_build_object(
  'profileId',p.id,'profileName',p.display_name,'telegramUserId',account.telegram_user_id,'chatId',account.chat_id,
  'groups',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'document',g.document,'revision',g.revision) order by g.updated_at desc)
    from public.ledger_groups g where g.document->'members' @> jsonb_build_array(jsonb_build_object('id',p.id::text))),'[]'::jsonb),
  'accounts',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'kind',a.kind,'opening_balance',a.opening_balance) order by a.created_at)
    from public.personal_accounts a where a.profile_id=p.id),'[]'::jsonb)
 ) into result;
 return result;
end $$;

create function public.telegram_disconnect_chat(p_telegram_user_id text) returns void
language plpgsql security definer set search_path='' as $$
begin
 delete from public.telegram_bot_sessions where telegram_user_id=p_telegram_user_id;
 delete from private.telegram_accounts where telegram_user_id=p_telegram_user_id;
end $$;

create function public.telegram_save_group_expense(p_telegram_user_id text,p_group uuid,p_expected integer,p_expense jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare
 me uuid; actor text; g public.ledger_groups; amount bigint; paid bigint=0; owed bigint=0;
 split jsonb; member_ids text[]; expense_ids text[]; next_revision integer; new_document jsonb; audit_event jsonb;
begin
 select ta.profile_id,p.display_name into me,actor from private.telegram_accounts ta
  join public.profiles p on p.id=ta.profile_id where ta.telegram_user_id=p_telegram_user_id;
 if me is null then raise exception 'Connect Telegram to your faircrumb account first.'; end if;
 select * into g from public.ledger_groups where id=p_group for update;
 if g.id is null or not g.document->'members' @> jsonb_build_array(jsonb_build_object('id',me::text)) then raise exception 'You are no longer a member of that group.'; end if;
 if g.revision<>p_expected then raise exception 'This group changed while you were entering the expense. Please start again.'; end if;
 if p_expense is null or jsonb_typeof(p_expense)<>'object' or not(p_expense ?& array['id','description','amount','category','date','splitType','excluded','splits'])
  or p_expense->>'id' is null or p_expense->>'description' is null or p_expense->>'amount' is null or p_expense->>'category' is null
  or p_expense->>'date' is null or p_expense->>'splitType' is null or p_expense->>'excluded' is null or p_expense->'splits' is null then raise exception 'Invalid expense details.'; end if;
 if p_expense->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid expense ID.'; end if;
 if jsonb_typeof(p_expense->'description')<>'string' or length(trim(p_expense->>'description')) not between 1 and 120 then raise exception 'Description must be 1–120 characters.'; end if;
 if jsonb_typeof(p_expense->'amount')<>'number' or (p_expense->>'amount')::numeric<>trunc((p_expense->>'amount')::numeric) then raise exception 'Amount must be a whole number of paise.'; end if;
 amount=(p_expense->>'amount')::bigint;
 if amount not between 1 and 999999999999 then raise exception 'Amount is outside the allowed range.'; end if;
 if jsonb_typeof(p_expense->'category')<>'string' or p_expense->>'category' not in ('Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Transport','Health & medical','Shopping','Entertainment','Education','Insurance','Personal care','Subscriptions','Home maintenance','Gym Fees','Sports','Gym Essentials','Investments','SIP','Other') then raise exception 'Choose a valid expense category.'; end if;
 if p_expense->>'date' !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Enter a valid expense date.'; end if;
 perform (p_expense->>'date')::date;
 if p_expense->>'splitType' not in ('EQUAL','EXACT') or jsonb_typeof(p_expense->'excluded')<>'boolean' or jsonb_typeof(p_expense->'splits')<>'array' then raise exception 'Invalid expense split.'; end if;
 if jsonb_array_length(p_expense->'splits')<1 then raise exception 'Choose at least one group member to split the expense.'; end if;
 select array_agg(m->>'id') into member_ids from jsonb_array_elements(g.document->'members') m;
 select array_agg(e->>'id') into expense_ids from jsonb_array_elements(coalesce(g.document->'expenses','[]'::jsonb)) e;
 if p_expense->>'id' is null or p_expense->>'id'=any(coalesce(expense_ids,'{}')) then raise exception 'Invalid or duplicate expense ID.'; end if;
 if (select count(distinct s->>'memberId') from jsonb_array_elements(p_expense->'splits') s)<>jsonb_array_length(p_expense->'splits') then raise exception 'A member appears more than once in the split.'; end if;
 for split in select value from jsonb_array_elements(p_expense->'splits') loop
  if not(split ?& array['memberId','paid','owed']) or jsonb_typeof(split->'paid')<>'number' or jsonb_typeof(split->'owed')<>'number' then raise exception 'Invalid member split.'; end if;
  if not(split->>'memberId'=any(member_ids)) or (split->>'paid')::numeric<0 or (split->>'owed')::numeric<0
    or (split->>'paid')::numeric>amount or (split->>'owed')::numeric>amount
    or (split->>'paid')::numeric<>(split->>'paid')::bigint or (split->>'owed')::numeric<>(split->>'owed')::bigint then raise exception 'Invalid member split.'; end if;
  paid=paid+(split->>'paid')::bigint; owed=owed+(split->>'owed')::bigint;
 end loop;
 if paid<>amount or owed<>amount then raise exception 'Paid and owed shares must each equal the total.'; end if;
 next_revision=g.revision+1;
 audit_event=jsonb_build_object('id',gen_random_uuid()::text,'at',now(),'actor',actor,'action','Added expense',
  'description',(p_expense->>'description')||' · ₹'||((amount::numeric/100)::text),'expenseId',p_expense->>'id','after',p_expense);
 new_document=jsonb_set(g.document,'{expenses}',coalesce(g.document->'expenses','[]'::jsonb)||jsonb_build_array(p_expense));
 new_document=jsonb_set(new_document,'{audit}',jsonb_build_array(audit_event)||coalesce(g.document->'audit','[]'::jsonb));
 new_document=jsonb_set(new_document,'{revision}',to_jsonb(next_revision));
 if octet_length(new_document::text)>1048576 then raise exception 'Group has reached its 1 MB ledger limit.'; end if;
 update public.ledger_groups set document=new_document,revision=next_revision,updated_at=now() where id=p_group;
 insert into public.notifications(recipient_id,actor_id,group_id,expense_id,actor_name,group_name,description,amount,share)
 select (s->>'memberId')::uuid,me,p_group,p_expense->>'id',actor,g.document->>'name',p_expense->>'description',amount,(s->>'owed')::bigint
 from jsonb_array_elements(p_expense->'splits') s
 where (s->>'memberId')::uuid<>me and ((s->>'paid')::bigint>0 or (s->>'owed')::bigint>0)
 on conflict(recipient_id,group_id,expense_id) do nothing;
 return next_revision;
end $$;

create function public.telegram_add_personal_expense(p_telegram_user_id text,p_description text,p_amount bigint,p_category text,p_date date,p_account uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid; id uuid;
begin
 select profile_id into me from private.telegram_accounts where telegram_user_id=p_telegram_user_id;
 if me is null then raise exception 'Connect Telegram to your faircrumb account first.'; end if;
 if p_description is null or length(trim(p_description)) not between 1 and 120 then raise exception 'Description must be 1–120 characters.'; end if;
 if p_amount is null or p_amount not between 1 and 999999999999 then raise exception 'Amount is outside the allowed range.'; end if;
 if p_category is null or p_category not in ('Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Transport','Health & medical','Shopping','Entertainment','Education','Insurance','Personal care','Subscriptions','Home maintenance','Gym Fees','Sports','Gym Essentials','Investments','SIP','Other') then raise exception 'Choose a valid personal expense category.'; end if;
 if p_date is null or p_date<date '0001-01-01' or p_date>date '9999-12-31' then raise exception 'Enter a valid expense date.'; end if;
 if p_account is not null and not exists(select 1 from public.personal_accounts a where a.id=p_account and a.profile_id=me) then raise exception 'That account is not available.'; end if;
 insert into public.personal_expenses(profile_id,description,amount,category,date,kind,repeats_monthly,account_id)
 values(me,trim(p_description),p_amount,p_category,p_date,'expense',false,p_account) returning public.personal_expenses.id into id;
 return id;
end $$;

revoke all on function public.telegram_link_status(),public.telegram_create_link_code(),public.telegram_disconnect() from public,anon;
grant execute on function public.telegram_link_status(),public.telegram_create_link_code(),public.telegram_disconnect() to authenticated;
revoke all on function public.telegram_consume_link_code(text,text,text,text),public.telegram_get_context(text),public.telegram_disconnect_chat(text),public.telegram_save_group_expense(text,uuid,integer,jsonb),public.telegram_add_personal_expense(text,text,bigint,text,date,uuid) from public,anon,authenticated;
grant execute on function public.telegram_consume_link_code(text,text,text,text),public.telegram_get_context(text),public.telegram_disconnect_chat(text),public.telegram_save_group_expense(text,uuid,integer,jsonb),public.telegram_add_personal_expense(text,text,bigint,text,date,uuid) to service_role;
