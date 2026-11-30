begin;

alter table private.matchups add column organizer_id uuid;
alter table private.matchups drop constraint matchups_player_ids_key;
create unique index matchups_shared_roster on private.matchups(player_ids) where organizer_id is null;
create unique index matchups_organizer_roster on private.matchups(organizer_id,player_ids) where organizer_id is not null;

create table private.player_setup_contexts (
 user_id uuid primary key references auth.users(id) on delete cascade,
 group_id uuid not null unique references app.groups(id) on delete restrict
);
alter table private.player_setup_contexts enable row level security;
revoke all on private.player_setup_contexts from public,anon,authenticated;

-- Identify self-created contexts by trusted linkage evidence, never by name.
create function private.my_setup_context(p_user uuid) returns uuid
language sql stable set search_path='' as $$
 select coalesce(
  (select c.group_id from private.player_setup_contexts c where c.user_id=p_user),
  (select p.origin_group_id from private.player_account_links l
    join private.players p on p.id=l.player_id
    where l.user_id=p_user and l.verified_by=p_user
      and l.verification_reference like 'confirmed-account-self-initialization/%')
 )
$$;

create function app.prepare_my_play() returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); pid uuid; gid uuid; label text;
begin
 if private.verified_email(uid) is null then
  raise exception 'verified_email_required' using errcode='42501';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('pule/identity-links',0));
 select l.player_id,gp.display_name into pid,label from private.player_account_links l
 join private.players p on p.id=l.player_id
 join app.group_players gp on gp.player_id=p.id and gp.group_id=p.origin_group_id
 where l.user_id=uid;
 if not found then raise exception 'linked_player_required' using errcode='42501'; end if;
 gid:=private.my_setup_context(uid);
 if gid is null then
  insert into app.groups(name,timezone) values('Pool matches','UTC') returning id into gid;
  insert into app.group_memberships(group_id,user_id,role) values(gid,uid,'owner');
  insert into app.group_players(group_id,player_id,display_name) values(gid,pid,label);
  insert into private.player_setup_contexts(user_id,group_id) values(uid,gid);
 elsif private.require_role(gid) <> 'owner' then
  raise exception 'setup_context_unavailable' using errcode='42501';
 end if;
 set constraints all immediate;set constraints all deferred;
 return jsonb_build_object('id',gid,'group_id',gid);
end $$;
revoke all on function private.my_setup_context(uuid),app.prepare_my_play() from public,anon,authenticated;
grant execute on function app.prepare_my_play() to authenticated;

create or replace function app.get_my_matchups() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('player_id',(select player_id from private.player_account_links where user_id=auth.uid()),
 'setup_group_id',c.id,
 'setup_has_matches',exists(select 1 from app.match_sessions s where s.group_id=c.id and app.session_visible(s.group_id,s.id)),
 'matchups',coalesce((select jsonb_agg(jsonb_build_object('group_id',m.group_id,'player_ids',m.player_ids) order by m.group_id)
 from private.matchups m where app.is_member(m.group_id)),'[]'::jsonb))
 from (select private.my_setup_context(auth.uid()) id) c where auth.uid() is not null
$$;
create or replace function app.resolve_matchup(p_operation uuid,p_players uuid[],p_timezone text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); ids uuid[]:=private.canonical_players(p_players); gid uuid; answer jsonb; cached private.write_operations; created boolean:=false; organizer uuid;
 request jsonb:=jsonb_build_object('action','resolve_matchup','group_id',null,'data',jsonb_build_object('players',p_players,'timezone',p_timezone));
begin
 if uid is null or p_operation is null then raise exception 'authentication_and_operation_required' using errcode='42501'; end if;
 if coalesce(cardinality(ids),0)<2 or cardinality(ids)<>cardinality(p_players) or array_ndims(p_players)<>1 or array_position(p_players,null) is not null then
 raise exception 'distinct_players_required' using errcode='22023'; end if;
 if not exists(select 1 from pg_catalog.pg_timezone_names where name=p_timezone) then raise exception 'invalid_timezone' using errcode='22023'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text||'/'||p_operation::text,0));
 select * into cached from private.write_operations where actor_id=uid and operation_id=p_operation;
 if found then
 if cached.request<>request then raise exception 'idempotency_key_reused_with_different_request' using errcode='22023'; end if;
 if private.require_role(cached.group_id) not in ('scorer','admin','owner') then raise exception 'matchup_unavailable' using errcode='42501'; end if;
 return cached.response;
 end if;
 -- Each identity must already be visible through a context the caller may score in.
 -- Identity ownership is deliberately not inferred from membership or display names.
 if exists(select 1 from unnest(ids) p where not exists(
 select 1 from app.group_players gp join app.group_memberships mm on mm.group_id=gp.group_id join app.groups g on g.id=gp.group_id
 where gp.player_id=p and gp.status='active' and mm.user_id=uid and mm.status='active'
 and mm.role in ('owner','admin','scorer') and g.status='active')) then
 raise exception 'matchup_unavailable' using errcode='42501'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('matchup/'||ids::text,0));
 select group_id into gid from private.matchups where player_ids=ids and organizer_id is null;
 -- Never grant access to a pre-existing container. A verified player on this
 -- roster can use a separate context for new matches only.
 if gid is not null and not exists(
   select 1 from app.group_memberships m join app.groups g on g.id=m.group_id
   where m.group_id=gid and m.user_id=uid and m.status='active' and g.status='active'
     and m.role in ('owner','admin','scorer')
 ) then
  if private.verified_email(uid) is not null and exists(
    select 1 from private.player_account_links l where l.user_id=uid and l.player_id=any(ids)
  ) then
   organizer:=uid;
   select group_id into gid from private.matchups where player_ids=ids and organizer_id=uid;
  else
   raise exception 'matchup_unavailable' using errcode='42501';
  end if;
 end if;
 if gid is not null then
  if private.require_role(gid) not in ('scorer','admin','owner') then raise exception 'matchup_unavailable' using errcode='42501'; end if;
 else
 created:=true;
 insert into app.groups(name,timezone) values('Pool matches',p_timezone) returning id into gid;
 insert into app.group_memberships(group_id,user_id,role) values(gid,uid,'owner');
 insert into app.group_players(group_id,player_id,display_name)
 select gid, player_id,display_name from (
 select distinct on(gp.player_id) gp.player_id,gp.display_name from app.group_players gp
 join app.group_memberships mm on mm.group_id=gp.group_id join app.groups g on g.id=gp.group_id
 where gp.player_id=any(ids) and gp.status='active' and mm.user_id=uid and mm.status='active'
 and mm.role in ('owner','admin','scorer') and g.status='active' order by gp.player_id,gp.group_id) names;
 if not exists(select 1 from app.rule_versions where group_id=gid and rules_status='verified' and validation_version=1)
 then raise exception 'standard_scoring_missing' using errcode='23514'; end if;
 insert into private.matchups(group_id,player_ids,organizer_id) values(gid,ids,organizer);
 insert into private.matchup_players select gid,unnest(ids);
 end if;
 answer:=jsonb_build_object('id',gid,'group_id',gid,'player_ids',ids,'matchup',true,'created',created);
 set constraints all immediate;
 set constraints all deferred;
 insert into private.write_operations(actor_id,operation_id,group_id,request,response) values(uid,p_operation,gid,request,answer);
 insert into private.setup_events(group_id,actor_id,operation_id,action,saved_result) values(gid,uid,p_operation,'resolve_matchup',answer);
 return answer;
end $$;
notify pgrst,'reload schema';
commit;
