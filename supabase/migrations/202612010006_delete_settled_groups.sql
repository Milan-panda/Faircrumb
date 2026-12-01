create function public.delete_settled_group(p_group uuid) returns void
language plpgsql security definer set search_path=''
as $$
declare me uuid=public.current_profile_id(); g public.ledger_groups;
begin
 if me is null then raise exception 'Sign in to delete this group'; end if;
 select * into g from public.ledger_groups where id=p_group for update;
 if g.id is null then raise exception 'Group not found'; end if;
 if g.created_by<>me then raise exception 'Only the group creator can delete this group'; end if;
 if exists (
   select 1
   from jsonb_array_elements(g.document->'members') member
   where coalesce((
     select sum((split->>'paid')::numeric-(split->>'owed')::numeric)
     from jsonb_array_elements(g.document->'expenses') expense
     cross join lateral jsonb_array_elements(expense->'splits') split
     where split->>'memberId'=member->>'id'
   ),0)<>0
 ) then raise exception 'Settle all group balances before deleting it'; end if;
 delete from public.ledger_groups where id=p_group;
end $$;
revoke all on function public.delete_settled_group(uuid) from public,anon;
grant execute on function public.delete_settled_group(uuid) to authenticated;
