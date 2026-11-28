alter table public.profiles alter column username drop not null;
alter table private.invites add column recipient_email text, add column declined_at timestamptz;
create index invites_email_inbox on private.invites(recipient_email, created_at desc)
 where used_at is null and revoked_at is null and declined_at is null;

revoke execute on function public.register_profile(text,text,text),
 public.find_or_create_friend(text,text), public.create_person_invite(uuid,text),
 public.accept_person_invite(text), public.create_group_invite(uuid),
 public.list_group_invites(uuid), public.revoke_group_invite(uuid),
 public.accept_group_invite(text) from authenticated;

create function private.verified_account_email() returns text
language sql stable security definer set search_path='' as $$
 select lower(trim(email)) from auth.users where id=auth.uid()
 and not is_anonymous and email_confirmed_at is not null
 and coalesce(encrypted_password,'')<>'' and email like '%@%.%'
 and lower(email) not like '%.internal'
$$;

create function public.ensure_email_profile() returns jsonb
language plpgsql security definer set search_path='' as $$
declare display text;
begin
 if private.verified_account_email() is null then raise exception 'Verify your email and sign in with your password.'; end if;
 select left(nullif(trim(raw_user_meta_data->>'display_name'),''),60) into display from auth.users where id=auth.uid();
 insert into public.profiles(auth_id,display_name)
 values(auth.uid(),coalesce(display,'Member')) on conflict(auth_id) do nothing;
 return public.my_profile();
end $$;

create function public.create_email_invite(p_group uuid,p_email text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid=public.current_profile_id(); email text=lower(trim(p_email)); secret text; i private.invites; g public.ledger_groups;
begin
 if private.verified_account_email() is null or me is null then raise exception 'Verified account required'; end if;
 if email is null or length(email)>254 or email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or email like '%.internal' then raise exception 'Enter a valid email address'; end if;
 select * into g from public.ledger_groups where id=p_group for update;
 if g.id is null or not (g.document->'members' @> jsonb_build_array(jsonb_build_object('id',me::text))) then raise exception 'Group membership required'; end if;
 if email=private.verified_account_email() then raise exception 'You are already in this group'; end if;
 update private.invites set revoked_at=now() where group_id=p_group and recipient_email=email
  and used_at is null and revoked_at is null and declined_at is null and expires_at>now();
 secret=encode(extensions.gen_random_bytes(24),'hex');
 insert into private.invites(kind,group_id,created_by,token_hash,recipient_email)
 values('group',p_group,me,encode(extensions.digest(secret,'sha256'),'hex'),email) returning * into i;
 return jsonb_build_object('id',i.id,'token',secret,'email',email,'expiresAt',i.expires_at);
end $$;

create function public.list_email_invites(p_group uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid=public.current_profile_id();
begin
 if private.verified_account_email() is null or me is null or not exists(
  select 1 from public.ledger_groups where id=p_group and document->'members' @> jsonb_build_array(jsonb_build_object('id',me::text))
 ) then raise exception 'Group membership required'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',id,'email',recipient_email,'createdAt',created_at,'expiresAt',expires_at,
  'status',case when used_at is not null then 'accepted' when declined_at is not null then 'declined'
   when revoked_at is not null then 'revoked' when expires_at<=now() then 'expired' else 'active' end)
  order by created_at desc,id) from (select * from private.invites where group_id=p_group and created_by=me
   and recipient_email is not null order by created_at desc,id limit 30) i),'[]'::jsonb);
end $$;

create function public.revoke_email_invite(p_invite uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if private.verified_account_email() is null then raise exception 'Verified account required'; end if;
 update private.invites set revoked_at=now()
 where id=p_invite and recipient_email is not null and created_by=public.current_profile_id()
 and used_at is null and declined_at is null and revoked_at is null;
end $$;

create function private.email_invite_card(i private.invites,g public.ledger_groups) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',i.id,'groupId',g.id,'groupName',g.document->>'name','inviterName',p.display_name,
  'expiresAt',i.expires_at,'accepted',i.used_at is not null)
 from public.profiles p where p.id=i.created_by
$$;

create function public.email_invite_inbox() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(private.email_invite_card(i,g) order by i.created_at desc,i.id),'[]'::jsonb)
 from private.invites i join public.ledger_groups g on g.id=i.group_id
 where i.recipient_email=private.verified_account_email() and i.used_at is null
 and i.revoked_at is null and i.declined_at is null and i.expires_at>now()
$$;

create function public.open_email_invite(p_token text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare i private.invites; g public.ledger_groups;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{48}$' then raise exception 'Invalid invitation link'; end if;
 select * into i from private.invites where token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
  and recipient_email=private.verified_account_email();
 if i.id is null then raise exception 'This invitation is unavailable for your email. Sign in with the email it was sent to.'; end if;
 if i.used_by=public.current_profile_id() or (i.used_at is null and i.declined_at is null and i.revoked_at is null and i.expires_at>now()) then
  select * into g from public.ledger_groups where id=i.group_id;
  return private.email_invite_card(i,g);
 end if;
 raise exception 'This invitation has been declined, revoked, expired, or already used.';
end $$;

create function public.respond_email_invite(p_invite uuid,p_accept boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare i private.invites; g public.ledger_groups; me uuid=public.current_profile_id(); email text=private.verified_account_email();
begin
 if me is null or email is null then raise exception 'Verified account required'; end if;
 select * into i from private.invites where id=p_invite and recipient_email=email;
 if i.id is null then raise exception 'Invitation unavailable for your email'; end if;
 -- Serialize membership writes and use the same lock order as invitation creation.
 select * into g from public.ledger_groups where id=i.group_id for update;
 select * into i from private.invites where id=p_invite for update;
 if g.id is null or i.id is null then raise exception 'Invitation unavailable'; end if;
 if p_accept is true and i.used_by=me
  and g.document->'members' @> jsonb_build_array(jsonb_build_object('id',me::text)) then
  return jsonb_build_object('group',g.document,'groupId',g.id);
 end if;
 if p_accept is false and i.declined_at is not null then return null; end if;
 if p_accept is null or i.used_at is not null or i.revoked_at is not null or i.declined_at is not null or i.expires_at<=now() then
  raise exception 'This invitation is no longer active';
 end if;
 if not p_accept then
  update private.invites set declined_at=now() where id=i.id;
  return null;
 end if;

 if not (g.document->'members' @> jsonb_build_array(jsonb_build_object('id',me::text))) then
  if jsonb_array_length(g.document->'members')>=100 then raise exception 'This group already has 100 members'; end if;
  g.document=jsonb_set(g.document,'{members}',(g.document->'members')||jsonb_build_array((select public.profile_json(p) from public.profiles p where p.id=me)));
  g.document=jsonb_set(g.document,'{audit}',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'at',now(),
   'actor',(select display_name from public.profiles where id=me),'action','Joined through invite','description','Accepted a group invitation'))||coalesce(g.document->'audit','[]'::jsonb));
  g.document=jsonb_set(g.document,'{revision}',to_jsonb(g.revision+1));
  if octet_length(g.document::text)>1048576 then raise exception 'Group document has reached its size limit'; end if;
  update public.ledger_groups set document=g.document,revision=revision+1,updated_at=now() where id=g.id;
 end if;
 update private.invites set used_by=me,used_at=now() where id=i.id;
 return jsonb_build_object('group',g.document,'groupId',g.id);
end $$;

revoke all on function private.verified_account_email(), private.email_invite_card(private.invites,public.ledger_groups)
 from public,anon,authenticated;
revoke all on function public.ensure_email_profile(), public.create_email_invite(uuid,text), public.list_email_invites(uuid),
 public.revoke_email_invite(uuid), public.email_invite_inbox(), public.open_email_invite(text), public.respond_email_invite(uuid,boolean)
 from public,anon,authenticated;
grant execute on function public.ensure_email_profile(), public.create_email_invite(uuid,text), public.list_email_invites(uuid),
 public.revoke_email_invite(uuid), public.email_invite_inbox(), public.open_email_invite(text), public.respond_email_invite(uuid,boolean)
 to authenticated;

create or replace function public.notification_feed() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
 'unread',(select count(*) from public.notifications where recipient_id=public.current_profile_id() and read_at is null),
 'items',coalesce((select jsonb_agg(to_jsonb(n) order by n.created_at desc,n.id desc) from
 (select * from public.notifications where recipient_id=public.current_profile_id() order by created_at desc,id desc limit 100) n),'[]'::jsonb),
 'invites',public.email_invite_inbox())
$$;

create function public.update_email_profile(p_name text,p_upi text,p_username text) returns void
language plpgsql security definer set search_path='' as $$
declare handle text=nullif(lower(trim(p_username)),'');
begin
 if private.verified_account_email() is null or public.current_profile_id() is null then raise exception 'Verified account required'; end if;
 if handle is not null and handle !~ '^[a-z0-9_]{3,24}$' then raise exception 'Use 3–24 letters, numbers, or underscores for your username'; end if;
 begin
  update public.profiles set username=handle where auth_id=auth.uid();
 exception when unique_violation then
  raise exception 'That username is already in use';
 end;
 perform public.update_profile(p_name,p_upi);
end $$;
revoke all on function public.update_email_profile(text,text,text) from public,anon,authenticated;
grant execute on function public.update_email_profile(text,text,text) to authenticated;

-- Group document writes can edit expenses but cannot add someone by profile ID.
alter function public.save_group(jsonb,integer) set schema private;
revoke all on function private.save_group(jsonb,integer) from public,anon,authenticated;
create function public.save_group(p_document jsonb,p_expected integer) returns integer
language plpgsql security definer set search_path='' as $$
declare me uuid=public.current_profile_id(); existing_members jsonb;
begin
 if me is null or private.verified_account_email() is null then raise exception 'Verified account required'; end if;
 select document->'members' into existing_members from public.ledger_groups where id=(p_document->>'id')::uuid for update;
 if existing_members is not null and not (existing_members @> jsonb_build_array(jsonb_build_object('id',me::text))) then
  raise exception 'Group membership required';
 end if;
 if jsonb_typeof(p_document->'members')='array' and exists(
  select 1 from jsonb_array_elements(p_document->'members') m
  where m->>'id'<>me::text and not coalesce(existing_members @> jsonb_build_array(jsonb_build_object('id',m->>'id')),false)
 ) then raise exception 'New members must accept a group invitation'; end if;
 return private.save_group(p_document,p_expected);
end $$;
revoke all on function public.save_group(jsonb,integer) from public,anon,authenticated;
grant execute on function public.save_group(jsonb,integer) to authenticated;
