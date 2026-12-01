begin;

alter table private.match_removals alter column group_id drop not null;

create function pg_temp.patch_lifecycle(target regprocedure, previous text, replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
 if strpos(definition,previous)=0 then
  raise exception 'unexpected_match_lifecycle_baseline: %',target;
 end if;
 execute replace(definition,previous,replacement);
end $$;

select pg_temp.patch_lifecycle('app.remove_match(uuid,uuid,bigint,text)', $old$
 if gid is null then raise exception 'match_unavailable' using errcode='42501'; end if;
 if private.require_role(gid) not in ('owner','admin') then raise exception 'match_removal_requires_owner_or_admin' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('match-lifecycle/'||gid::text,0));$old$, $new$
 if gid is not null then
  if private.require_role(gid) not in ('owner','admin') then raise exception 'match_removal_requires_owner_or_admin' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('match-lifecycle/'||gid::text,0));
 end if;$new$);

select pg_temp.patch_lifecycle('app.remove_match(uuid,uuid,bigint,text)', $old$
 if gid is null then raise exception 'match_unavailable' using errcode='42501'; end if;
 r:=private.require_role(gid);
 if r not in ('owner','admin') then raise exception 'match_removal_requires_owner_or_admin' using errcode='42501'; end if;
 perform 1 from app.group_memberships where group_id=gid and user_id=uid and status='active' and role in ('owner','admin') for share;
 if not found then raise exception 'match_unavailable' using errcode='42501'; end if;$old$, $new$
 if gid is null then
  if coalesce(s.organizer_user_id,d.actor_id) is distinct from uid or p_mode<>'abandon' then
   raise exception 'match_unavailable' using errcode='42501';
  end if;
 else
  r:=private.require_role(gid);
  if r not in ('owner','admin') then raise exception 'match_removal_requires_owner_or_admin' using errcode='42501'; end if;
  perform 1 from app.group_memberships where group_id=gid and user_id=uid and status='active' and role in ('owner','admin') for share;
  if not found then raise exception 'match_unavailable' using errcode='42501'; end if;
 end if;$new$);

select pg_temp.patch_lifecycle('app.remove_match(uuid,uuid,bigint,text)',
 $$group_id=gid and (request->>'session_id'=p_session::text or response#>>'{session,id}'=p_session::text)$$,
 $$group_id is not distinct from gid and (request->>'session_id'=p_session::text or response#>>'{session,id}'=p_session::text or response->>'session_id'=p_session::text)$$);
select pg_temp.patch_lifecycle('app.remove_match(uuid,uuid,bigint,text)', $old$
 delete from app.session_participants where session_id=p_session;
 delete from app.match_sessions where id=p_session;$old$, $new$
 if gid is null then
  insert into private.match_purge_scope values(txid_current(),'session_participants',p_session::text);
 end if;
 delete from app.session_participants where session_id=p_session;
 if gid is null then
  delete from private.match_join_links where session_id=p_session;
  delete from private.match_join_removals where session_id=p_session;
  delete from private.match_invitations where session_id=p_session;
  delete from private.match_amendment_grants where session_id=p_session;
 end if;
 delete from app.match_sessions where id=p_session;$new$);

select pg_temp.patch_lifecycle('private.check_match_scope()',
 $$if scope is null and state<>'draft' then$$, $sql$
 if scope is null and state<>'draft' and not (tg_op='DELETE' and exists(
  select 1 from private.match_purge_scope where transaction_id=txid_current()
   and table_name='session_participants' and row_key=old.session_id::text
 )) then$sql$);

-- Retry of a purged draft-creation request must never open a replacement lobby.
select pg_temp.patch_lifecycle('app.create_match_night(uuid,text,text)',
 ' select * into cached from private.write_operations',
 $sql$
 if exists(select 1 from private.purged_match_operations where actor_id=uid and operation_id=p_operation) then
  raise exception 'match_permanently_removed' using errcode='55000';
 end if;
 select * into cached from private.write_operations$sql$);

select pg_temp.patch_lifecycle('app.get_match_removal(uuid)',
 $$if not found or private.require_role(d.group_id) not in ('owner','admin') then$$,
 $$if not found or (case when d.group_id is null then d.actor_id is distinct from auth.uid()
  else private.require_role(d.group_id) not in ('owner','admin') end) then$$);
select pg_temp.patch_lifecycle('app.lookup_operation_receipt(uuid)', ' if op.group_id is null then', $sql$
 if op.group_id is null and op.request->>'action'='remove_match' then
  return jsonb_build_object('status','confirmed_committed','operation_id',op.operation_id,'actor_id',uid,
   'group_id',null,'command',op.request,'saved',jsonb_build_object('kind','setup','entity_id',op.response->>'id'),
   'committed_at',op.committed_at);
 end if;
 if op.group_id is null then$sql$);
select pg_temp.patch_lifecycle('app.get_session_state(uuid)',
 $$s.status='active' and s.scorer_user_id=auth.uid());$$,
 $$s.status='active' and s.scorer_user_id=auth.uid(),'can_abandon',s.status='active' and s.organizer_user_id=auth.uid());$$);

-- The app shell reads the active night across authorised relationships. Home
-- additionally reads a single completed result from the player's own history.
create function app.get_my_match_overview(p_include_latest boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 with linked as (
  select player_id from private.player_account_links where user_id=auth.uid()
 ), active as (
  select s.id,coalesce(s.venue_name,v.display_name) as venue
  from app.match_sessions s
  left join app.venues v on (v.group_id,v.id)=(s.group_id,s.venue_id)
  where s.status='active'
   and app.session_visible(s.group_id,s.id)
   and (s.scorer_user_id=auth.uid() or exists(
    select 1 from app.session_participants p join linked l using(player_id) where p.session_id=s.id
   ) or exists(
    select 1 from app.group_memberships m where m.group_id=s.group_id and m.user_id=auth.uid()
     and m.status='active' and m.role in ('owner','admin')
   ))
  order by (s.scorer_user_id=auth.uid()) desc nulls last,s.started_at desc nulls last,s.id
  limit 1
 ), latest as (
  select s.*,coalesce(s.venue_name,v.display_name) as venue
  from linked l
  join app.session_participants p using(player_id)
  join app.match_sessions s on s.id=p.session_id
  left join app.venues v on (v.group_id,v.id)=(s.group_id,s.venue_id)
  where p_include_latest and s.status='finalized' and s.result_quality='approved'
   and app.session_visible(s.group_id,s.id)
  order by s.occurred_on desc nulls last,s.occurred_at desc nulls last,s.id
  limit 1
 )
 select jsonb_build_object('active',(select to_jsonb(active) from active),'latest',(
  select jsonb_build_object(
   'session',jsonb_build_object('id',s.id,'status',s.status,'record_kind',s.record_kind,
    'venue_name',s.venue,'occurred_on',s.occurred_on),
   'participants',(select jsonb_agg(jsonb_build_object('player_id',p.player_id,'side',p.side,
    'display_name',private.match_player_name(s.group_id,p.player_id)) order by p.side)
    from app.session_participants p where p.session_id=s.id),
   'scores',(select jsonb_object_agg(sc.player_id,sc.frames_won) from private.session_scores(s.id) sc)
  ) from latest s
 ))
$$;
revoke all on function app.get_my_match_overview(boolean) from public,anon,authenticated;
grant execute on function app.get_my_match_overview(boolean) to authenticated;

commit;
