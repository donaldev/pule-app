begin;

-- One credential per persistent night. The hash remains as a locator for
-- authorised participants after locking. The organiser can recover the URL
-- only while the lobby is open.
create table private.match_join_links (
 session_id uuid primary key references app.match_sessions(id) on delete restrict,
 token_hash text not null unique check(token_hash~'^[a-f0-9]{64}$'),
 seed_a uuid,
 seed_b uuid,
 check((seed_a is null)=(seed_b is null))
);
create table private.match_join_removals (
 session_id uuid references app.match_sessions(id) on delete restrict,
 player_id uuid references private.players(id) on delete restrict,
 primary key(session_id,player_id)
);
alter table private.match_join_links enable row level security;
alter table private.match_join_removals enable row level security;
revoke all on private.match_join_links,private.match_join_removals from public,anon,authenticated;

create function private.disable_closed_match_join_link() returns trigger
language plpgsql set search_path='' as $$
begin
 update private.match_join_links set seed_a=null,seed_b=null where session_id=new.id;
 return new;
end $$;
create trigger disable_closed_match_join_link after update of status on app.match_sessions
 for each row when (old.status='draft' and new.status<>'draft')
 execute function private.disable_closed_match_join_link();

create function private.remember_match_roster_removal() returns trigger
language plpgsql set search_path='' as $$
begin
 insert into private.match_join_removals values(old.session_id,old.player_id) on conflict do nothing;
 return old;
end $$;
create trigger remember_match_roster_removal after delete on app.session_participants
 for each row when (old.group_id is null) execute function private.remember_match_roster_removal();

create function app.get_match_join_link(p_session uuid) returns text
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); s app.match_sessions; a uuid; b uuid; token text;
begin
 if private.verified_email(uid) is null then raise exception 'verified_email_required' using errcode='42501'; end if;
 select * into s from app.match_sessions where id=p_session and group_id is null and organizer_user_id=uid for update;
 if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
 if s.status<>'draft' then raise exception 'match_roster_locked' using errcode='55000'; end if;
 select seed_a,seed_b into a,b from private.match_join_links where session_id=s.id;
 if found then
  if a is null then raise exception 'match_roster_locked' using errcode='55000'; end if;
  return encode(sha256(uuid_send(a)||uuid_send(b)),'hex');
 end if;
 a:=gen_random_uuid(); b:=gen_random_uuid();
 token:=encode(sha256(uuid_send(a)||uuid_send(b)),'hex');
 insert into private.match_join_links(session_id,token_hash,seed_a,seed_b)
 values(s.id,encode(sha256(convert_to(token,'UTF8')),'hex'),a,b);
 return token;
end $$;

-- Keep the deployed URL and preview RPC compatible. Superseded invite
-- records can only restore access already held by their accepted claimant.
create or replace function app.preview_match_invite(p_token text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); digest text; s app.match_sessions;
 link private.match_join_links; archived private.match_invitations;
begin
 if p_token is null or p_token!~'^[a-f0-9]{64}$' then return jsonb_build_object('status','invalid'); end if;
 digest:=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 select * into link from private.match_join_links where token_hash=digest;
 if not found then
  select * into archived from private.match_invitations where token_hash=digest;
  if not found then return jsonb_build_object('status','invalid'); end if;
  if archived.state='accepted' and archived.claimant_id=uid and app.session_visible(null,archived.session_id) then
   select * into s from app.match_sessions where id=archived.session_id;
   return jsonb_build_object('status','joined','match_id',s.id,'match_status',s.status);
  end if;
  return jsonb_build_object('status','closed');
 end if;
 select * into s from app.match_sessions where id=link.session_id;
 if app.session_visible(null,s.id) then
  return jsonb_build_object('status','joined','match_id',s.id,'match_status',s.status);
 end if;
 if s.status<>'draft' or link.seed_a is null or exists(
  select 1 from private.match_join_removals r join private.player_account_links l using(player_id)
  where r.session_id=s.id and l.user_id=uid
 ) then return jsonb_build_object('status','closed'); end if;
 return jsonb_build_object('status','open','match_status',s.status,'venue',s.venue_name,
  'organizer',(select private.match_player_name(null,player_id)
     from private.player_account_links where user_id=s.organizer_user_id));
end $$;

alter function private.add_invited_participant(uuid,uuid) rename to add_joined_match_participant;

create or replace function app.accept_match_invite(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); pid uuid; sid uuid; s app.match_sessions;
begin
 if private.verified_email(uid) is null then raise exception 'verified_email_required' using errcode='42501'; end if;
 if p_token is null or p_token!~'^[a-f0-9]{64}$' then return jsonb_build_object('status','invalid'); end if;
 select player_id into pid from private.player_account_links where user_id=uid;
 if pid is null then raise exception 'linked_player_required' using errcode='42501'; end if;
 select session_id into sid from private.match_join_links
 where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
 if not found then return app.preview_match_invite(p_token); end if;
 -- Joining, organiser removal and starting serialize on this same row.
 select * into s from app.match_sessions where id=sid and group_id is null for update;
 if not found then return jsonb_build_object('status','invalid'); end if;
 if app.session_visible(null,s.id) then
  return jsonb_build_object('status','joined','match_id',s.id,'match_status',s.status);
 end if;
 if s.status<>'draft' or exists(select 1 from private.match_join_removals where session_id=s.id and player_id=pid)
  or not exists(select 1 from private.match_join_links where session_id=s.id and seed_a is not null)
 then return jsonb_build_object('status','closed'); end if;
 perform private.add_joined_match_participant(s.id,pid);
 set constraints all immediate;set constraints all deferred;
 return jsonb_build_object('status','joined','match_id',s.id,'match_status','draft');
end $$;

-- Retain old metadata for historical lookup, but retire all new issuance and
-- decision endpoints and remove recoverable seeds for superseded links.
drop function app.get_open_match_invite(uuid);
drop function app.create_match_invite(uuid,text,text,uuid);
drop function app.decide_match_invite(uuid,uuid,text);
drop function private.previous_match_opponents(uuid);
drop trigger clear_open_match_invite_entropy on private.match_invitations;
drop table private.open_match_invite_entropy;
drop function private.clear_open_match_invite_entropy();

-- Keep the existing history ranking and revision check, without exposing
-- old invitation records or email addresses to the current lobby.
alter function app.get_match_invites(uuid) rename to get_join_lobby_overview;
do $$
declare definition text:=pg_get_functiondef('app.get_join_lobby_overview(uuid)'::regprocedure);
 first_pos integer:=strpos(definition,chr(39)||'invites'||chr(39)||',');
 next_pos integer:=strpos(definition,chr(39)||'opponents'||chr(39)||',');
begin
 if first_pos<1 or next_pos<=first_pos then raise exception 'unexpected_lobby_overview_baseline'; end if;
 execute overlay(definition placing '' from first_pos for next_pos-first_pos);
end $$;

revoke all on function private.disable_closed_match_join_link(),private.remember_match_roster_removal(),
 app.get_match_join_link(uuid) from public,anon,authenticated;
grant execute on function app.get_match_join_link(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
