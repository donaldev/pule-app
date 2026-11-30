begin;

-- Venue and breaker can be unset while the lobby is being configured.
-- Cancelled, unplayed drafts remain recoverable as operation evidence only.
do $$
declare c record; removed integer:=0;
begin
 for c in select conname,pg_get_constraintdef(oid) as body from pg_constraint
  where conrelid='app.match_sessions'::regclass and contype='c'
 loop
  if c.body like '%organizer_user_id IS NOT NULL%'
     or (c.body like '%started_at IS NULL%' and c.body like '%initial_breaker_id IS NULL%')
     or c.body like '%scorer_user_id IS NOT NULL%' then
   execute format('alter table app.match_sessions drop constraint %I',c.conname);
   removed:=removed+1;
  end if;
 end loop;
 if removed<>3 then raise exception 'unexpected_match_lobby_constraints'; end if;
end $$;

alter table app.match_sessions
 add constraint match_scope_and_venue check(
  (group_id is null and organizer_user_id is not null and venue_id is null and season_id is null and origin='native'
    and (venue_name is not null or started_at is null))
  or (group_id is not null and organizer_user_id is null and venue_id is not null and status<>'draft')),
 add constraint match_draft_timing check(
  status<>'draft' or (started_at is null and occurred_at is null and occurred_on is null
    and finalized_at is null and timezone_snapshot is not null)),
 add constraint match_native_timing check(
  (origin='native' and result_authority='native_frames' and record_kind='frame_log' and import_batch_id is null
   and legacy_match_id is null and scorer_user_id is not null
   and ((group_id is null and status in ('draft','abandoned') and started_at is null
     and occurred_at is null and occurred_on is null and finalized_at is null and timezone_snapshot is not null)
    or (status<>'draft' and started_at is not null and occurred_at is not null and occurred_on is not null
     and date_precision='instant' and timezone_snapshot is not null and initial_breaker_id is not null)))
  or (origin='imported' and result_authority='approved_historical_reported' and import_batch_id is not null and legacy_match_id is not null));
create unique index one_open_lobby_per_organizer on app.match_sessions(organizer_user_id)
 where group_id is null and status='draft';
create index session_participants_player_history on app.session_participants(player_id,session_id);
create index independent_nights_by_organizer on app.match_sessions(organizer_user_id,status) where group_id is null;

-- Preserve the existing engine, receipt signature and Phase 2 RPC.
create function pg_temp.patch_lobby(target regprocedure, old_text text, new_text text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
 if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then
  raise exception 'unexpected_lobby_migration_baseline: % / %',target,old_text;
 end if;
 execute replace(definition,old_text,new_text);
end $$;

select pg_temp.patch_lobby('app.create_match_night(uuid,text,text)',
 $$venue is null or length(venue) not between 1 and 160 or venue~'[[:cntrl:]]'$$,
 $$(venue is not null and (length(venue) not between 1 and 160 or venue~'[[:cntrl:]]'))$$);
select pg_temp.patch_lobby('app.create_match_night(uuid,text,text)',
 ' select id into strict rules', $sql$
 perform pg_advisory_xact_lock(hashtextextended('pule/open-lobby/'||uid::text,0));
 select id into sid from app.match_sessions where organizer_user_id=uid and group_id is null and status='draft' for update;
 if found then
  answer:=jsonb_build_object('session_id',sid);
  insert into private.write_operations(actor_id,operation_id,request,response) values(uid,p_operation,request,answer);
  return answer;
 end if;
 select id into strict rules$sql$);
select pg_temp.patch_lobby('private.check_session_integrity()',
 $$if s.status='draft' then return null; end if;$$,
 $$if s.status='draft' or (s.group_id is null and s.status='abandoned' and s.started_at is null)
   then return null; end if;$$);
select pg_temp.patch_lobby('private.scoring_command(text,uuid,uuid,bigint,jsonb)',
 $$elsif p_action='start_independent_match' then$$, $sql$
 elsif p_action='start_independent_match' then
  if s.venue_name is null then raise exception 'match_venue_required' using errcode='23514'; end if;
  if s.initial_breaker_id is not null and s.initial_breaker_id is distinct from (p_data->>'breaker_id')::uuid then
   raise exception 'draft_breaker_changed' using errcode='40001'; end if;
$sql$);

-- A previous encounter grants no access to a registered account. An
-- unclaimed guest must be the organiser's own recorded guest and either
-- share authorised history or have been created by this lobby flow.
create function private.can_reuse_lobby_guest(p_user uuid,p_player uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select 1 from private.player_guest_emails g where g.player_id=p_player and g.recorded_by=p_user)
 and not exists(select 1 from private.player_account_links where player_id=p_player)
 and (exists(
  select 1 from private.write_operations o where o.actor_id=p_user and o.group_id is null
   and o.request->>'action'='add_match_guest' and o.response->>'player_id'=p_player::text)
 or exists(
  select 1 from app.session_participants guest
  join app.match_sessions s on s.id=guest.session_id
  join app.session_participants self on self.session_id=s.id
  join private.player_account_links l on l.player_id=self.player_id and l.user_id=p_user
  where guest.player_id=p_player and s.status='finalized' and s.result_quality='approved'
    and app.session_visible(s.group_id,s.id)))
$$;

create function app.get_my_play_nights() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'status',s.status,'venue',s.venue_name,
  'revision',s.revision,'created_at',s.created_at) order by s.created_at desc),'[]'::jsonb)
 from app.match_sessions s
 where s.group_id is null and s.status in ('draft','active') and auth.uid() is not null
 and (s.organizer_user_id=auth.uid() or s.id in (
  select p.session_id from app.session_participants p
  join private.player_account_links l on l.player_id=p.player_id where l.user_id=auth.uid()
 ))
$$;

create function app.get_match_lobby_options(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s app.match_sessions; uid uuid:=auth.uid(); own uuid;
begin
 select * into s from app.match_sessions where id=p_session and group_id is null;
 if not found or not app.session_visible(null,p_session) then
  raise exception 'session_access_denied' using errcode='42501'; end if;
 select player_id into own from private.player_account_links where user_id=uid;
 return jsonb_build_object(
 'match',private.session_state(s.id),
 'can_manage',s.organizer_user_id=uid and s.status='draft',
 'players',(select coalesce(jsonb_agg(jsonb_build_object('id',p.player_id,'organizer',p.player_id=o.player_id,
     'registered',l.player_id is not null) order by p.side),'[]')
   from app.session_participants p
   join private.player_account_links o on o.user_id=s.organizer_user_id
   left join private.player_account_links l on l.player_id=p.player_id where p.session_id=s.id),
 'venues',case when s.organizer_user_id=uid then (select coalesce(jsonb_agg(name order by latest desc,name),'[]') from (
   select coalesce(m.venue_name,v.display_name) as name,max(m.occurred_on) as latest
   from app.session_participants p join app.match_sessions m on m.id=p.session_id
   left join app.venues v on v.id=m.venue_id and v.group_id=m.group_id
   where p.player_id=own and m.status='finalized' and m.result_quality='approved'
   and app.session_visible(m.group_id,m.id) and coalesce(m.venue_name,v.display_name) is not null
   group by 1 order by latest desc nulls last,name limit 12) recent) else '[]'::jsonb end,
 'previous_guests',case when s.organizer_user_id=uid and s.status='draft' then (select coalesce(jsonb_agg(jsonb_build_object(
   'id',opponent.player_id,'name',private.match_player_name(null,opponent.player_id),
   'played',opponent.latest is not null) order by opponent.latest desc nulls last,opponent.player_id),'[]') from (
    select g.player_id,history.latest from private.player_guest_emails g
    cross join lateral (
     select max(m.occurred_on) as latest
     from app.session_participants self join app.match_sessions m on m.id=self.session_id
     join app.session_participants opponent on opponent.session_id=m.id and opponent.player_id=g.player_id
     where self.player_id=own and m.status='finalized' and m.result_quality='approved'
      and app.session_visible(m.group_id,m.id)) history
    where g.recorded_by=uid and private.can_reuse_lobby_guest(uid,g.player_id)
    order by history.latest desc nulls last,g.player_id limit 20) opponent) else '[]'::jsonb end);
end $$;

create function app.update_match_lobby(
 p_operation uuid,p_session uuid,p_expected_revision bigint,p_action text,p_player uuid default null,p_venue text default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s app.match_sessions; uid uuid:=auth.uid(); cached private.write_operations; request jsonb; answer jsonb;
 label text:=trim(p_venue);
begin
 if p_operation is null or private.verified_email(uid) is null then
  raise exception 'verified_email_and_operation_required' using errcode='42501'; end if;
 if p_action is null or p_action not in ('venue','breaker','remove','previous_guest','cancel') then
  raise exception 'invalid_lobby_action' using errcode='22023'; end if;
 request:=jsonb_build_object('action','update_match_lobby','session_id',p_session,'expected_revision',p_expected_revision,
  'change',p_action,'player',p_player,'venue',label);
 if p_action='previous_guest' then
  perform pg_advisory_xact_lock(hashtextextended('pule/identity-links',0));
 end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text||'/'||p_operation::text,0));
 select * into s from app.match_sessions where id=p_session and group_id is null and organizer_user_id=uid for update;
 if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
 select * into cached from private.write_operations where actor_id=uid and operation_id=p_operation;
 if found then
  if cached.request<>request then raise exception 'idempotency_key_reused_with_different_request' using errcode='22023'; end if;
  return cached.response;
 end if;
 if s.status<>'draft' then raise exception 'match_roster_locked' using errcode='55000'; end if;
 if s.revision is distinct from p_expected_revision then raise exception 'session_revision_conflict' using errcode='40001'; end if;
 case p_action
 when 'venue' then
  if label is null or length(label) not between 1 and 160 or label~'[[:cntrl:]]' then
   raise exception 'valid_venue_required' using errcode='22023'; end if;
  update app.match_sessions set venue_name=label where id=s.id;
 when 'breaker' then
  if not exists(select 1 from app.session_participants where session_id=s.id and player_id=p_player) then
   raise exception 'initial_breaker_must_participate' using errcode='23514'; end if;
  update app.match_sessions set initial_breaker_id=p_player where id=s.id;
 when 'remove' then
  if exists(select 1 from private.player_account_links where user_id=uid and player_id=p_player) then
   raise exception 'organizer_cannot_be_removed' using errcode='42501'; end if;
  if s.initial_breaker_id=p_player then update app.match_sessions set initial_breaker_id=null where id=s.id; end if;
  delete from app.session_participants where session_id=s.id and player_id=p_player;
  if not found then raise exception 'lobby_player_unavailable' using errcode='23514'; end if;
 when 'previous_guest' then
  if not private.can_reuse_lobby_guest(uid,p_player) then raise exception 'guest_unavailable' using errcode='42501'; end if;
  insert into app.session_participants(session_id,player_id,side)
  select s.id,p_player,coalesce(max(side),0)+1 from app.session_participants where session_id=s.id
  on conflict(session_id,player_id) do nothing;
 when 'cancel' then
  update app.match_sessions set status='abandoned' where id=s.id;
 end case;
 update app.match_sessions set revision=revision+1 where id=s.id;
 set constraints all immediate;set constraints all deferred;
 answer:=jsonb_build_object('session_id',s.id,'revision',s.revision+1);
 insert into private.write_operations(actor_id,operation_id,request,response) values(uid,p_operation,request,answer);
 return answer;
end $$;

revoke all on function private.can_reuse_lobby_guest(uuid,uuid),app.get_my_play_nights(),app.get_match_lobby_options(uuid),
 app.update_match_lobby(uuid,uuid,bigint,text,uuid,text) from public,anon,authenticated;
grant execute on function app.get_my_play_nights(),app.get_match_lobby_options(uuid),
 app.update_match_lobby(uuid,uuid,bigint,text,uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
