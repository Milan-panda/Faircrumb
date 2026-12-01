alter table public.personal_expenses
 drop constraint personal_expenses_category_check,
 add constraint personal_expenses_category_check check (
  (kind='expense' and category in (
   'Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Transport','Health & medical',
   'Shopping','Entertainment','Education','Insurance','Personal care','Subscriptions','Home maintenance',
   'Gym Fees','Sports','Gym Essentials','Investments','SIP','Other'
  ))
  or (kind='income' and category in (
   'Salary','Freelance','Business income','Interest','Dividends','Rental income','Pension','Cashback','Other income'
  ))
 );

alter table public.personal_budgets
 drop constraint personal_budgets_category_check,
 add constraint personal_budgets_category_check check (
  category in (
   'Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Transport','Health & medical',
   'Shopping','Entertainment','Education','Insurance','Personal care','Subscriptions','Home maintenance',
   'Gym Fees','Sports','Gym Essentials','Investments','SIP','Other'
  )
 );

-- Keep server validation in step with the categories presented by the app and bot.
do $migration$
declare
 old_categories text := $old$'Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Gym Fees','Sports','Gym Essentials','Other'$old$;
 new_categories text := $new$'Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Transport','Health & medical','Shopping','Entertainment','Education','Insurance','Personal care','Subscriptions','Home maintenance','Gym Fees','Sports','Gym Essentials','Investments','SIP','Other'$new$;
 definition text;
 routine_name text;
 routine regprocedure;
begin
 foreach routine_name in array array[
  'private.save_group(jsonb,integer)',
  'public.telegram_save_group_expense(text,uuid,integer,jsonb)',
  'public.telegram_add_personal_expense(text,text,bigint,text,date,uuid)'
 ] loop
  routine=to_regprocedure(routine_name);
  -- Telegram migrations may not be installed in projects that haven't enabled the bot.
  if routine is null then continue; end if;
  definition=pg_get_functiondef(routine);
  if position(old_categories in definition)=0 then
   if position(new_categories in definition)>0 then continue; end if;
   raise exception 'Could not find expected category validation in %',routine;
  end if;
  execute replace(definition,old_categories,new_categories);
 end loop;
end
$migration$;

