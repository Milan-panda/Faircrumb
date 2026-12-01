alter table public.personal_expenses
 drop constraint personal_expenses_category_check,
 add constraint personal_expenses_category_check check (
  (kind='expense' and category in ('Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Gym Fees','Sports','Gym Essentials','Other'))
  or (kind='income' and category in ('Salary','Freelance','Interest','Other income'))
 );

alter table public.personal_budgets
 drop constraint personal_budgets_category_check,
 add constraint personal_budgets_category_check check (
  category in ('Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Gym Fees','Sports','Gym Essentials','Other')
 );

-- Group expenses are validated by the private, versioned ledger writer.
do $migration$
declare
 definition text;
 old_categories text := $old$'Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Other','Settlement'$old$;
 new_categories text := $new$'Food & drinks','Travel','Stay','Groceries','Rent','Utilities','Gym Fees','Sports','Gym Essentials','Other','Settlement'$new$;
begin
 definition=pg_get_functiondef('private.save_group(jsonb,integer)'::regprocedure);
 if position(old_categories in definition)=0 then
  raise exception 'Could not find the expected category validation in private.save_group';
 end if;
 execute replace(definition,old_categories,new_categories);
end
$migration$;
