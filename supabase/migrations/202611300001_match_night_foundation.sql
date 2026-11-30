begin;

-- Legacy composite keys remain in force for group nights. Independent nights
-- use the same match, frame and player IDs with no community foreign key.
alter table private.players alter column origin_group_id drop not null,
 add column independent_display_name text check(length(trim(independent_display_name)) between 1 and 100),
 add check(origin_group_id is not null or independent_display_name is not null);
alter table app.rule_versions alter column group_id drop not null;
create unique index independent_rule_label on app.rule_versions(label) where group_id is null;
insert into app.rule_versions(group_id,label,rules_status,validation_version,breaker_policy)
 values(null,'Pule standard','verified',1,'explicit_per_frame');

alter table app.match_sessions alter column group_id drop not null, alter column venue_id drop not null,
 add column organizer_user_id uuid references auth.users on delete restrict,
 add column venue_name text check(length(trim(venue_name)) between 1 and 160);
alter table app.match_sessions drop constraint match_sessions_status_check,
 add check(status in ('draft','active','finalized','abandoned')),
 add check((group_id is null and organizer_user_id is not null and venue_name is not null and venue_id is null
   and season_id is null and origin='native') or
   (group_id is not null and organizer_user_id is null and venue_id is not null and status<>'draft')),
 add check(status<>'draft' or (started_at is null and occurred_at is null and occurred_on is null
   and initial_breaker_id is null and finalized_at is null and timezone_snapshot is not null));

do $$
declare old_check name;
begin
 select conname into strict old_check from pg_constraint
 where conrelid='app.match_sessions'::regclass and contype='c'
 and pg_get_constraintdef(oid) like '%scorer_user_id IS NOT NULL%';
 execute format('alter table app.match_sessions drop constraint %I',old_check);
 select conname into strict old_check from pg_constraint
 where conrelid='app.match_sessions'::regclass and contype='c'
 and pg_get_constraintdef(oid) like '%initial_breaker_id IS NOT NULL%';
 execute format('alter table app.match_sessions drop constraint %I',old_check);
end $$;

alter table app.match_sessions add check(
 (origin='native' and result_authority='native_frames' and record_kind='frame_log' and import_batch_id is null
  and legacy_match_id is null and scorer_user_id is not null
  and (status='draft' or (started_at is not null and occurred_at is not null and occurred_on is not null
   and date_precision='instant' and timezone_snapshot is not null and initial_breaker_id is not null)))
 or (origin='imported' and result_authority='approved_historical_reported' and import_batch_id is not null and legacy_match_id is not null));
alter table app.match_sessions add foreign key(rule_version_id) references app.rule_versions(id) on delete restrict;
alter table app.session_participants alter column group_id drop not null,
 add foreign key(session_id) references app.match_sessions(id) on delete restrict,
 add foreign key(player_id) references private.players(id) on delete restrict;
alter table app.match_sessions add foreign key(id,initial_breaker_id)
 references app.session_participants(session_id,player_id) deferrable initially deferred;
alter table app.frames alter column group_id drop not null,
 add foreign key(session_id) references app.match_sessions(id) on delete restrict,
 add unique(session_id,id);
alter table app.frame_participants alter column group_id drop not null,
 add foreign key(session_id,frame_id) references app.frames(session_id,id) on delete restrict,
 add foreign key(session_id,player_id) references app.session_participants(session_id,player_id) on delete restrict;
alter table app.frames
 add foreign key(id,winner_id) references app.frame_participants(frame_id,player_id) deferrable initially deferred,
 add foreign key(id,breaker_id) references app.frame_participants(frame_id,player_id) deferrable initially deferred,
 add foreign key(id,offender_id) references app.frame_participants(frame_id,player_id) deferrable initially deferred;
alter table private.write_operations alter column group_id drop not null;
alter table private.match_events alter column group_id drop not null,
 add foreign key(session_id) references app.match_sessions(id) on delete restrict;
alter table app.frame_replays alter column group_id drop not null,
 add foreign key(session_id,frame_id) references app.frames(session_id,id) on delete cascade;

-- MATCH SIMPLE skips composite checks for NULL. Require scope equality in
-- addition to the standalone relationships above, including privileged writes.
create function private.check_match_scope() returns trigger language plpgsql set search_path='' as $$
declare scope uuid; state text;
begin
 select group_id,status into strict scope,state from app.match_sessions
 where id=case when tg_op='DELETE' then old.session_id else new.session_id end for share;
 if tg_op<>'DELETE' and new.group_id is distinct from scope then
  raise exception 'match_scope_mismatch' using errcode='23514';
 end if;
 if tg_table_name='session_participants' then
  if scope is null and state<>'draft' then raise exception 'match_roster_locked' using errcode='55000'; end if;
  if tg_op='UPDATE' and new.session_id<>old.session_id then
   raise exception 'participant_match_immutable' using errcode='23514';
  end if;
 elsif tg_table_name='frames' and state='draft' then
  raise exception 'match_not_started' using errcode='55000';
 end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
create trigger match_roster_scope before insert or update or delete on app.session_participants
 for each row execute function private.check_match_scope();
do $$ declare relation regclass; begin
 foreach relation in array array['app.frames','app.frame_participants','private.match_events','app.frame_replays']::regclass[] loop
  execute format('create trigger match_scope before insert or update on %s for each row execute function private.check_match_scope()',relation);
 end loop;
end $$;

create function private.match_player_name(p_group uuid,p_player uuid) returns text
language sql stable set search_path='' as $$
 select coalesce(
  (select g.display_name from app.group_players g where g.group_id=p_group and g.player_id=p_player),
  (select coalesce(p.independent_display_name,g.display_name) from private.players p
   left join app.group_players g on (g.group_id,g.player_id)=(p.origin_group_id,p.id) where p.id=p_player))
$$;

create or replace function app.session_visible(p_group uuid,p_session uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(
  select 1 from app.match_sessions s where s.id=p_session and s.group_id is not distinct from p_group
  and s.status<>'abandoned'
  and case when s.group_id is not null then app.batch_visible(s.group_id,s.import_batch_id)
   else s.organizer_user_id=auth.uid() or exists(
    select 1 from app.session_participants p join private.player_account_links l on l.player_id=p.player_id
    where p.session_id=s.id and l.user_id=auth.uid()) end)
$$;

-- Separate authority for future explicit amendments. Organisers may correct
-- completed frames without reopening the night or changing its participants.
create table private.match_amendment_grants (
 session_id uuid references app.match_sessions(id) on delete restrict,
 user_id uuid references auth.users(id) on delete restrict,
 primary key(session_id,user_id)
);
alter table private.match_amendment_grants enable row level security;
revoke all on private.match_amendment_grants from public,anon,authenticated;

create function private.can_amend_match(p_session uuid,p_user uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select 1 from app.match_sessions s where s.id=p_session and s.group_id is null and
 (s.organizer_user_id=p_user or exists(
  select 1 from private.match_amendment_grants g
  join private.player_account_links l on l.user_id=g.user_id
  join app.session_participants p on p.session_id=s.id and p.player_id=l.player_id
  where g.session_id=s.id and g.user_id=p_user)))
$$;

-- Independent replay reads only opt in through private per-frame consent.
-- The existing upload ledger continues to reject independent recording
-- reservations until the consent and upload lifecycle are wired end to end.
create table private.frame_recording_consents (
 frame_id uuid not null,
 player_id uuid not null,
 primary key(frame_id,player_id),
 foreign key(frame_id,player_id) references app.frame_participants(frame_id,player_id) on delete cascade
);
alter table private.frame_recording_consents enable row level security;
revoke all on private.frame_recording_consents from public,anon,authenticated;

create function app.replay_visible(p_group uuid,p_session uuid,p_frame uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select app.session_visible(p_group,p_session) and
 (p_group is not null or exists(
  select 1 from app.frames f where f.id=p_frame and f.session_id=p_session and f.group_id is null and f.status='completed'
  and (select count(*) from private.frame_recording_consents c where c.frame_id=f.id)=2))
$$;
revoke all on function app.replay_visible(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function app.replay_visible(uuid,uuid,uuid) to authenticated;
create policy replay_consent_fence on app.frame_replays as restrictive for select to authenticated
 using(app.replay_visible(group_id,session_id,frame_id));

-- Patch the deployed engine in place so both match modes use the same frame
-- validation, revisions, operation receipts, correction audit and scoring.
create function pg_temp.replace_definition(target regprocedure, old_text text, new_text text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
 if (length(definition)-length(replace(definition,old_text,'')))/length(old_text)<>1 then
  raise exception 'unexpected match foundation baseline: % / %',target,old_text;
 end if;
 execute replace(definition,old_text,new_text);
end $$;

select pg_temp.replace_definition('private.check_session_integrity()',
 'select * into s from app.match_sessions where id=sid;', $sql$
 select * into s from app.match_sessions where id=sid;
 if not found then return null; end if;
 if s.group_id is null and not exists(select 1 from app.rule_versions r
   where r.id=s.rule_version_id and r.group_id is null and r.rules_status='verified') then
  raise exception 'independent_rules_required' using errcode='23514';
 end if;
 if s.status='draft' then return null; end if;$sql$);
select pg_temp.replace_definition('private.session_state(uuid)', $old$
 'participants',coalesce((select jsonb_agg(jsonb_build_object('player_id',p.player_id,'side',p.side,'display_name',gp.display_name) order by p.side)
 from app.session_participants p join app.group_players gp on gp.group_id=p.group_id and gp.player_id=p.player_id where p.session_id=s.id),'[]'::jsonb),
$old$, $new$
 'participants',coalesce((select jsonb_agg(jsonb_build_object('player_id',p.player_id,'side',p.side,'display_name',
  private.match_player_name(p.group_id,p.player_id)) order by p.side)
 from app.session_participants p where p.session_id=s.id),'[]'::jsonb),
$new$);

select pg_temp.replace_definition('private.scoring_command(text,uuid,uuid,bigint,jsonb)', $old$
 if p_action='start_session' then gid:=(p_data->>'group_id')::uuid;
 else
 select group_id into gid from app.match_sessions where id=sid;
 if gid is null then raise exception 'session_access_denied' using errcode='42501'; end if;
 end if;
 r:=private.require_role(gid);
 if r not in ('scorer','admin','owner') then raise exception 'scoring_permission_required' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text||'/'||p_operation::text,0));
 if p_action<>'start_session' then
 select * into s from app.match_sessions where id=sid and group_id=gid for update;
 if s.scorer_user_id is distinct from uid and r not in ('admin','owner') then
 raise exception 'assigned_scorer_required' using errcode='42501'; end if;
 end if;
$old$, $new$
 if p_action<>'start_session' then
  select group_id into gid from app.match_sessions where id=sid;
  if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
 end if;
 if p_action='start_session' or gid is not null then
  r:=private.require_role(gid);
  if r not in ('scorer','admin','owner') then raise exception 'scoring_permission_required' using errcode='42501'; end if;
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text||'/'||p_operation::text,0));
 if p_action<>'start_session' then
  select * into s from app.match_sessions where id=sid and group_id is not distinct from gid for update;
  if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
  if gid is null then
   if not app.session_visible(null,sid) or not (
    case when p_action in ('start_independent_match','delegate_match_scoring') then s.organizer_user_id=uid
    when s.status='finalized' and p_action='correct_frame' then private.can_amend_match(sid,uid)
    else s.scorer_user_id=uid end
   ) then raise exception 'assigned_scorer_required' using errcode='42501'; end if;
  elsif p_action in ('start_independent_match','delegate_match_scoring') or (s.scorer_user_id is distinct from uid and r not in ('admin','owner')) then
   raise exception 'assigned_scorer_required' using errcode='42501'; end if;
 end if;
$new$);
select pg_temp.replace_definition('private.scoring_command(text,uuid,uuid,bigint,jsonb)',
 'cached.group_id<>gid', 'cached.group_id is distinct from gid');
select pg_temp.replace_definition('private.scoring_command(text,uuid,uuid,bigint,jsonb)',
 $$if s.status<>'active' then raise exception 'session_not_active' using errcode='55000'; end if;$$,
 $$if not (s.status='active' and p_action<>'start_independent_match'
   or s.status='draft' and p_action='start_independent_match' and gid is null
   or s.status='finalized' and p_action='correct_frame' and gid is null) then
  raise exception 'session_not_active' using errcode='55000'; end if;$$);
select pg_temp.replace_definition('private.scoring_command(text,uuid,uuid,bigint,jsonb)',
 $$elsif p_action='start_frame' then$$, $sql$
 elsif p_action='start_independent_match' then
  if (select count(*) from app.session_participants where session_id=sid)<2 then
   raise exception 'session_requires_at_least_two_participants' using errcode='23514';
  end if;
  if not exists(select 1 from app.session_participants p
   where p.session_id=sid and p.player_id=(p_data->>'breaker_id')::uuid) then
   raise exception 'initial_breaker_must_participate' using errcode='23514';
  end if;
  instant:=clock_timestamp();
  update app.match_sessions set status='active', started_at=instant, occurred_at=instant,
   occurred_on=(instant at time zone s.timezone_snapshot)::date, date_precision='instant',
   initial_breaker_id=(p_data->>'breaker_id')::uuid where id=sid;
 elsif p_action='delegate_match_scoring' then
  if not exists(select 1 from app.session_participants p
   join private.player_account_links l on l.player_id=p.player_id
   where p.session_id=sid and p.player_id=(p_data->>'player_id')::uuid) then
   raise exception 'scorer_must_be_linked_participant' using errcode='42501';
  end if;
  update app.match_sessions set scorer_user_id=(
   select l.user_id from private.player_account_links l where l.player_id=(p_data->>'player_id')::uuid
  ) where id=sid;
 elsif p_action='start_frame' then$sql$);
select pg_temp.replace_definition('private.scoring_command(text,uuid,uuid,bigint,jsonb)',
 'and session_id=sid and group_id=gid for update','and session_id=sid and group_id is not distinct from gid for update');

create function app.create_match_night(p_operation uuid,p_venue text,p_timezone text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); pid uuid; sid uuid; rules uuid; cached private.write_operations;
 venue text:=trim(p_venue); answer jsonb; request jsonb;
begin
 if p_operation is null or private.verified_email(uid) is null then
  raise exception 'verified_email_and_operation_required' using errcode='42501';
 end if;
 select player_id into pid from private.player_account_links where user_id=uid for share;
 if not found then raise exception 'linked_player_required' using errcode='42501'; end if;
 if venue is null or length(venue) not between 1 and 160 or venue~'[[:cntrl:]]'
  or not exists(select 1 from pg_timezone_names where name=p_timezone) then
  raise exception 'valid_venue_and_timezone_required' using errcode='22023';
 end if;
 request:=jsonb_build_object('action','create_match_night','venue',venue,'timezone',p_timezone);
 perform pg_advisory_xact_lock(hashtextextended(uid::text||'/'||p_operation::text,0));
 select * into cached from private.write_operations where actor_id=uid and operation_id=p_operation;
 if found then
  if cached.request<>request then raise exception 'idempotency_key_reused_with_different_request' using errcode='22023'; end if;
  return cached.response;
 end if;
 select id into strict rules from app.rule_versions where group_id is null and label='Pule standard' and rules_status='verified';
 insert into app.match_sessions(status,rule_version_id,organizer_user_id,scorer_user_id,venue_name,timezone_snapshot,
 origin,record_kind,result_authority,date_precision)
 values('draft',rules,uid,uid,venue,p_timezone,'native','frame_log','native_frames','unknown') returning id into sid;
 insert into app.session_participants(session_id,player_id,side) values(sid,pid,1);
 set constraints all immediate;set constraints all deferred;
 answer:=jsonb_build_object('session_id',sid);
 insert into private.write_operations(actor_id,operation_id,request,response) values(uid,p_operation,request,answer);
 return answer;
end $$;

create function app.add_match_guest(p_operation uuid,p_session uuid,p_expected_revision bigint,p_name text,p_email text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); s app.match_sessions; pid uuid; cached private.write_operations;
 email text:=lower(trim(p_email)); label text:=trim(p_name); request jsonb; answer jsonb;
begin
 if p_operation is null or private.verified_email(uid) is null then
  raise exception 'verified_email_and_operation_required' using errcode='42501'; end if;
 if email is null or length(email)>254 or email!~'^[^[:space:]@]+@[^[:space:]@]+$'
  or label is null or length(label) not between 1 and 100 or label~'[[:cntrl:]]' then
  raise exception 'valid_guest_name_and_email_required' using errcode='22023'; end if;
 request:=jsonb_build_object('action','add_match_guest','session_id',p_session,'expected_revision',p_expected_revision,'name',label,'email',email);
 perform pg_advisory_xact_lock(hashtextextended('pule/identity-links',0));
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
 if exists(select 1 from private.players_for_email(email)) then raise exception 'guest_email_unavailable' using errcode='23505'; end if;
 insert into private.players(independent_display_name) values(label) returning id into pid;
 insert into private.player_guest_emails(player_id,normalized_email,recorded_by,source) values(pid,email,uid,'new_guest');
 insert into app.session_participants(session_id,player_id,side)
 select s.id,pid,coalesce(max(side),0)+1 from app.session_participants where session_id=s.id;
 update app.match_sessions set revision=revision+1 where id=s.id;
 set constraints all immediate;set constraints all deferred;
 answer:=jsonb_build_object('session_id',s.id,'player_id',pid,'revision',s.revision+1);
 insert into private.write_operations(actor_id,operation_id,request,response) values(uid,p_operation,request,answer);
 return answer;
end $$;

create function app.start_match_night(p_operation uuid,p_session uuid,p_expected_revision bigint,p_breaker uuid)
returns jsonb language sql security definer set search_path='' as $$
 select private.scoring_command('start_independent_match',p_operation,p_session,p_expected_revision,jsonb_build_object('breaker_id',p_breaker))
$$;
create function app.delegate_match_scoring(p_operation uuid,p_session uuid,p_expected_revision bigint,p_player uuid)
returns jsonb language sql security definer set search_path='' as $$
 select private.scoring_command('delegate_match_scoring',p_operation,p_session,p_expected_revision,jsonb_build_object('player_id',p_player))
$$;
revoke all on function app.create_match_night(uuid,text,text),app.add_match_guest(uuid,uuid,bigint,text,text),
 app.start_match_night(uuid,uuid,bigint,uuid),app.delegate_match_scoring(uuid,uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function app.create_match_night(uuid,text,text),app.add_match_guest(uuid,uuid,bigint,text,text),
 app.start_match_night(uuid,uuid,bigint,uuid),app.delegate_match_scoring(uuid,uuid,bigint,uuid) to authenticated;

-- Make independent registration group-free and retain the existing claim
-- guard, verified Auth checks, linkage lock and exact operation recovery.
select pg_temp.replace_definition('app.initialize_my_player(uuid,text)', $old$
 -- One private identity-origin/setup context; no match session or matchup is created.
 insert into app.groups(name,timezone) values('Pool matches','UTC') returning id into gid;
 insert into app.group_memberships(group_id,user_id,role) values(gid,uid,'owner');
 insert into private.players(origin_group_id) values(gid) returning id into pid;
 insert into app.group_players(group_id,player_id,display_name) values(gid,pid,label);
$old$, $new$
 insert into private.players(independent_display_name) values(label) returning id into pid;
$new$);
select pg_temp.replace_definition('app.lookup_operation_receipt(uuid)',
 'p.origin_group_id=op.group_id', 'p.origin_group_id is not distinct from op.group_id');
select pg_temp.replace_definition('app.lookup_operation_receipt(uuid)',
 ' select m.role into member_role', $sql$
 if op.group_id is null then
  session_id:=(op.response#>>'{session,id}')::uuid;
  if not app.session_visible(null,session_id) or not exists(
   select 1 from app.match_sessions s where s.id=session_id and s.group_id is null
   and (s.scorer_user_id=uid
    or (op.request->>'action' in ('start_independent_match','delegate_match_scoring') and s.organizer_user_id=uid)
    or (op.request->>'action'='correct_frame' and private.can_amend_match(s.id,uid)))) then
   return jsonb_build_object('status','not_confirmed');
  end if;
  return jsonb_build_object('status','confirmed_committed','operation_id',op.operation_id,'actor_id',uid,
   'group_id',null,'command',op.request,'saved',jsonb_build_object('kind','scoring',
   'session_id',session_id,'revision',op.response#>'{session,revision}'),'committed_at',op.committed_at);
 end if;
 select m.role into member_role$sql$);

-- Keep the caller-independent scoring snapshot stable for receipts and audit.
select pg_temp.replace_definition('app.get_session_state(uuid)',
 'return private.session_state(p_session);', $sql$
 if s.group_id is null then
  return private.session_state(p_session) || jsonb_build_object('can_score',
   s.status='active' and s.scorer_user_id=auth.uid());
 end if;
 return private.session_state(p_session);$sql$);
select pg_temp.replace_definition('private.session_state(uuid)',
 $$to_jsonb(s)-'scorer_user_id'$$, $$to_jsonb(s)-'scorer_user_id'-'organizer_user_id'$$);

select pg_temp.replace_definition('app.get_my_matchups()',
 $$'matchups',coalesce$$, $sql$
 'player_name',(select private.match_player_name(null,l.player_id)
  from private.player_account_links l where l.user_id=auth.uid()),
 'matchups',coalesce$sql$);

select pg_temp.replace_definition('app.get_my_performance()',
 'app.batch_visible(s.group_id,s.import_batch_id)', 'app.session_visible(s.group_id,s.id)');
select pg_temp.replace_definition('app.get_my_performance()',
 $$'name',gp.display_name,'frames_won',sc.frames_won) order by gp.player_id)
 from private.session_standings(s.id) sc join app.group_players gp on gp.group_id=s.group_id and gp.player_id=sc.player_id$$,
 $$'name',private.match_player_name(s.group_id,sc.player_id),'frames_won',sc.frames_won) order by sc.player_id)
 from private.session_standings(s.id) sc$$);
select pg_temp.replace_definition('app.get_my_player_stats()',
 'app.batch_visible(s.group_id,s.import_batch_id)', 'app.session_visible(s.group_id,s.id)');
select pg_temp.replace_definition('app.get_my_player_stats()',
 '(select gp.display_name from app.group_players gp join private.players p on p.id=gp.player_id and p.origin_group_id=gp.group_id join identity i on i.player_id=gp.player_id limit 1)',
 '(select private.match_player_name(null,player_id) from identity)');
select pg_temp.replace_definition('app.get_my_frame_summary(uuid)',
 'app.batch_visible(s.group_id,s.import_batch_id)', 'app.session_visible(s.group_id,s.id)');

select pg_temp.replace_definition('private.check_replay_frame()',
 'group_id=new.group_id', 'group_id is not distinct from new.group_id');
select pg_temp.replace_definition('app.list_frame_replay_shots(uuid)',
 'app.session_visible(p.group_id,p.session_id)', 'app.replay_visible(p.group_id,p.session_id,p.frame_id)');
select pg_temp.replace_definition('app.get_frame_replay_shot_workspace(uuid)',
 'app.session_visible(p.group_id,p.session_id)', 'app.replay_visible(p.group_id,p.session_id,p.frame_id)');
select pg_temp.replace_definition('app.get_replay_table_calibration(uuid,text)',
 'app.session_visible(r.group_id,r.session_id)', 'app.replay_visible(r.group_id,r.session_id,r.frame_id)');

revoke all on function private.check_match_scope(),private.match_player_name(uuid,uuid),
 private.can_amend_match(uuid,uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
