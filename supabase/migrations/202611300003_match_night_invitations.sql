begin;

create table private.match_invitations (
 id uuid primary key default gen_random_uuid(),
 session_id uuid not null references app.match_sessions(id) on delete restrict,
 organizer_id uuid not null references auth.users(id) on delete restrict,
 token_hash text not null unique check(token_hash~'^[a-f0-9]{64}$'),
 recipient_email text,
 recipient_player_id uuid references private.players(id) on delete restrict,
 claimant_id uuid references auth.users(id) on delete restrict,
 claimant_player_id uuid references private.players(id) on delete restrict,
 state text not null default 'issued' check(state in ('issued','requested','accepted','declined','revoked')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '24 hours'),
 check(recipient_email is null or recipient_player_id is null),
 check((claimant_id is null)=(claimant_player_id is null)),
 check(state not in ('requested','accepted','declined') or claimant_id is not null)
);
create index match_invites_by_night on private.match_invitations(session_id,expires_at);
create index match_invites_by_organizer on private.match_invitations(organizer_id,created_at);
alter table private.match_invitations enable row level security;
revoke all on private.match_invitations from public,anon,authenticated;

create function private.previous_match_opponents(p_player uuid)
returns table(player_id uuid, latest date) language sql stable set search_path='' as $$
 select opponent.player_id,max(s.occurred_on)
 from app.match_sessions s
 join app.session_participants own on own.session_id=s.id and own.player_id=p_player
 join app.session_participants opponent on opponent.session_id=s.id and opponent.player_id<>own.player_id
 where s.status='finalized' and s.result_quality='approved' and app.session_visible(s.group_id,s.id)
 group by opponent.player_id
$$;

create function app.create_match_invite(p_session uuid,p_token_hash text,p_email text default null,p_player uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); own_email text:=private.verified_email(uid); own_player uuid;
 address text:=nullif(lower(trim(p_email)),''); s app.match_sessions; i private.match_invitations;
begin
 if own_email is null then raise exception 'verified_email_required' using errcode='42501'; end if;
 if p_token_hash is null or p_token_hash!~'^[a-f0-9]{64}$'
  or (address is not null and (p_player is not null or length(address)>254 or address!~'^[^[:space:]@]+@[^[:space:]@]+$')) then
  raise exception 'invalid_match_invitation' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('pule/match-invitations/'||uid::text,0));
 select * into s from app.match_sessions where id=p_session and group_id is null and organizer_user_id=uid for update;
 if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
 select * into i from private.match_invitations where token_hash=p_token_hash;
 if found then
  if i.session_id=p_session and i.organizer_id=uid and i.recipient_email is not distinct from address
   and i.recipient_player_id is not distinct from p_player then return i.id; end if;
  raise exception 'invalid_match_invitation' using errcode='22023';
 end if;
 if s.status<>'draft' then raise exception 'match_roster_locked' using errcode='55000'; end if;
 select player_id into own_player from private.player_account_links where user_id=uid;
 if own_player is null or address=own_email or p_player=own_player then
  raise exception 'match_invitation_recipient_unavailable' using errcode='42501'; end if;
 if p_player is not null and not exists(
  select 1 from private.previous_match_opponents(own_player) p
  join private.player_account_links l on l.player_id=p.player_id
  where p.player_id=p_player and not exists(
   select 1 from app.session_participants where session_id=s.id and player_id=p.player_id)
 ) then raise exception 'match_invitation_recipient_unavailable' using errcode='42501'; end if;
 if (select count(*) from private.match_invitations where organizer_id=uid and created_at>now()-interval '24 hours')>=40 then
  raise exception 'match_invitation_limit' using errcode='55000';
 end if;
 insert into private.match_invitations(session_id,organizer_id,token_hash,recipient_email,recipient_player_id)
 values(s.id,uid,p_token_hash,address,p_player) returning id into i.id;
 return i.id;
end $$;

-- The bearer secret permits an intentionally small preview. The match ID
-- and all roster data remain behind participant authorisation.
create function app.preview_match_invite(p_token text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare i private.match_invitations; s app.match_sessions; uid uuid:=auth.uid(); state text;
 own uuid; email text;
begin
 if p_token is null or p_token!~'^[a-f0-9]{64}$' then return jsonb_build_object('status','invalid'); end if;
 select * into i from private.match_invitations where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 if not found then return jsonb_build_object('status','invalid'); end if;
 select * into s from app.match_sessions where id=i.session_id;
 if i.state='accepted' and i.claimant_id=uid and app.session_visible(null,s.id) then
  return jsonb_build_object('status','joined','match_id',s.id,'match_status',s.status);
 end if;
 if i.state='revoked' then state:='revoked';
 elsif i.state='declined' then state:=case when i.claimant_id=uid then 'declined' else 'invalid' end;
 elsif s.status<>'draft' or i.state='accepted' then state:='closed';
 elsif i.expires_at<=now() then state:='expired';
 elsif i.state='requested' then state:=case when i.claimant_id=uid then 'pending' else 'invalid' end;
 else
  email:=private.verified_email(uid);
  select player_id into own from private.player_account_links where user_id=uid;
  state:=case when uid is not null and (
   (i.recipient_email is not null and email is distinct from i.recipient_email)
   or (i.recipient_player_id is not null and own is distinct from i.recipient_player_id)
  ) then 'restricted' else 'open' end;
 end if;
 if state not in ('open','pending') then return jsonb_build_object('status',state); end if;
 return jsonb_build_object('status',state,'match_status',s.status,'venue',s.venue_name,
  'organizer',(select private.match_player_name(null,player_id) from private.player_account_links where user_id=s.organizer_user_id));
end $$;

create function private.add_invited_participant(p_session uuid,p_player uuid) returns void
language plpgsql set search_path='' as $$
begin
 insert into app.session_participants(session_id,player_id,side)
 select p_session,p_player,coalesce(max(side),0)+1 from app.session_participants where session_id=p_session
 on conflict(session_id,player_id) do nothing;
 if found then update app.match_sessions set revision=revision+1 where id=p_session; end if;
end $$;

create function app.accept_match_invite(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); email text:=private.verified_email(uid); pid uuid;
 i private.match_invitations; s app.match_sessions; digest text;
begin
 if email is null then raise exception 'verified_email_required' using errcode='42501'; end if;
 if p_token is null or p_token!~'^[a-f0-9]{64}$' then return jsonb_build_object('status','invalid'); end if;
 select player_id into pid from private.player_account_links where user_id=uid;
 if pid is null then raise exception 'linked_player_required' using errcode='42501'; end if;
 digest:=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 select * into i from private.match_invitations where token_hash=digest;
 if not found then return jsonb_build_object('status','invalid'); end if;
 -- The same night lock serializes acceptance, approval, roster edits and Start.
 select * into s from app.match_sessions where id=i.session_id for update;
 select * into i from private.match_invitations where token_hash=digest for update;
 if i.state<>'issued' or s.status<>'draft' or i.expires_at<=clock_timestamp() or s.organizer_user_id=uid
  or (i.recipient_email is not null and i.recipient_email<>email)
  or (i.recipient_player_id is not null and i.recipient_player_id<>pid) then
  return app.preview_match_invite(p_token);
 end if;
 if i.recipient_email is not null or i.recipient_player_id is not null then
  perform private.add_invited_participant(s.id,pid);
  update private.match_invitations set claimant_id=uid,claimant_player_id=pid,state='accepted' where id=i.id;
  set constraints all immediate;set constraints all deferred;
  return jsonb_build_object('status','joined','match_id',s.id,'match_status',s.status);
 end if;
 update private.match_invitations set claimant_id=uid,claimant_player_id=pid,state='requested' where id=i.id;
 return jsonb_build_object('status','pending');
end $$;

create function app.decide_match_invite(p_session uuid,p_invite uuid,p_decision text) returns text
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); s app.match_sessions; i private.match_invitations; next_state text;
begin
 if private.verified_email(uid) is null then raise exception 'verified_email_required' using errcode='42501'; end if;
 next_state:=case p_decision when 'approve' then 'accepted' when 'decline' then 'declined' when 'revoke' then 'revoked' end;
 if next_state is null then raise exception 'invalid_match_invitation_decision' using errcode='22023'; end if;
 select * into s from app.match_sessions where id=p_session and group_id is null and organizer_user_id=uid for update;
 if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
 select * into i from private.match_invitations where id=p_invite and session_id=s.id and organizer_id=uid for update;
 if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
 if i.state=next_state then return i.state; end if;
 if s.status<>'draft' then raise exception 'match_roster_locked' using errcode='55000'; end if;
 if i.expires_at<=clock_timestamp() or not (
   (p_decision='revoke' and i.state in ('issued','requested')) or
   (p_decision in ('approve','decline') and i.state='requested')
 ) then raise exception 'match_invitation_unavailable' using errcode='55000'; end if;
 if p_decision='approve' then
  if private.verified_email(i.claimant_id) is null or not exists(
   select 1 from private.player_account_links where user_id=i.claimant_id and player_id=i.claimant_player_id
  ) then raise exception 'match_invitation_recipient_unavailable' using errcode='42501'; end if;
  perform private.add_invited_participant(s.id,i.claimant_player_id);
 end if;
 update private.match_invitations set state=next_state where id=i.id;
 set constraints all immediate;set constraints all deferred;
 return next_state;
end $$;

create function app.get_match_invites(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s app.match_sessions; uid uuid:=auth.uid(); pid uuid;
begin
 select * into s from app.match_sessions where id=p_session and group_id is null and organizer_user_id=uid;
 if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
 select player_id into pid from private.player_account_links where user_id=uid;
 return jsonb_build_object('revision',s.revision,'status',s.status,
  'invites',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'state',i.state,
    'name',coalesce(private.match_player_name(null,coalesce(i.claimant_player_id,i.recipient_player_id)),i.recipient_email),
    'expires_at',i.expires_at) order by i.created_at desc),'[]')
   from private.match_invitations i where i.session_id=s.id and i.state in ('issued','requested') and i.expires_at>now()),
  'opponents',case when s.status='draft' then (select coalesce(jsonb_agg(jsonb_build_object('id',o.player_id,
    'name',private.match_player_name(null,o.player_id)) order by o.latest desc nulls last,o.player_id),'[]')
   from (select p.* from private.previous_match_opponents(pid) p join private.player_account_links l on l.player_id=p.player_id
    where not exists(select 1 from app.session_participants where session_id=s.id and player_id=p.player_id)
    order by p.latest desc nulls last,p.player_id limit 15) o) else '[]'::jsonb end);
end $$;

revoke all on function private.previous_match_opponents(uuid),private.add_invited_participant(uuid,uuid),
 app.create_match_invite(uuid,text,text,uuid),app.preview_match_invite(text),app.accept_match_invite(text),
 app.decide_match_invite(uuid,uuid,text),app.get_match_invites(uuid) from public,anon,authenticated;
grant execute on function app.preview_match_invite(text) to anon,authenticated;
grant usage on schema app to anon;
-- An unauthenticated preview requires schema usage. Refuse to widen that
-- usage if another app object already has an unexpected anonymous grant.
-- The existing Storage fence is the only exception and always denies anon.
do $$ begin
 if exists(select 1 from pg_proc p where p.pronamespace='app'::regnamespace
  and p.oid not in ('app.preview_match_invite(text)'::regprocedure,'app.can_upload_frame_replay(text,text,jsonb)'::regprocedure)
  and has_function_privilege('anon',p.oid,'EXECUTE'))
 or exists(select 1 from pg_class c where c.relnamespace='app'::regnamespace and c.relkind in ('r','p','v','m','f')
  and (has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   or has_any_column_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then
  raise exception 'unexpected_anon_app_privilege: % / %',
    (select array_agg(p.oid::regprocedure) from pg_proc p where p.pronamespace='app'::regnamespace
      and p.oid not in ('app.preview_match_invite(text)'::regprocedure,'app.can_upload_frame_replay(text,text,jsonb)'::regprocedure)
  and has_function_privilege('anon',p.oid,'EXECUTE')),
    (select array_agg(c.oid::regclass) from pg_class c where c.relnamespace='app'::regnamespace and c.relkind in ('r','p','v','m','f')
      and (has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       or has_any_column_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,REFERENCES')));
 end if;
end $$;
grant execute on function app.create_match_invite(uuid,text,text,uuid),app.accept_match_invite(text),
 app.decide_match_invite(uuid,uuid,text),app.get_match_invites(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
