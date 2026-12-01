-- Let a bearer invite link prefill its intended email before the recipient signs in.
-- Only the 192-bit token holder can inspect this small invite summary.
create function public.preview_email_invite(p_token text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare i private.invites; g public.ledger_groups; inviter text; invite_status text;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{48}$' then
  return jsonb_build_object('status','invalid');
 end if;
 select * into i from private.invites
 where kind='group' and recipient_email is not null
  and token_hash=encode(extensions.digest(p_token,'sha256'),'hex');
 if i.id is null then return jsonb_build_object('status','invalid'); end if;
 select * into g from public.ledger_groups where id=i.group_id;
 select display_name into inviter from public.profiles where id=i.created_by;
 invite_status=case
  when i.used_at is not null then 'accepted'
  when i.declined_at is not null then 'declined'
  when i.revoked_at is not null then 'revoked'
  when i.expires_at<=now() then 'expired'
  else 'active'
 end;
 return jsonb_build_object(
  'status',invite_status,
  'email',i.recipient_email,
  'groupName',g.document->>'name',
  'inviterName',inviter,
  'expiresAt',i.expires_at
 );
end $$;
revoke all on function public.preview_email_invite(text) from public,authenticated;
grant execute on function public.preview_email_invite(text) to anon,authenticated;
