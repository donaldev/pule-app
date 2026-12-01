begin;

-- Keep the active-match and latest-result contracts available to older clients.
create or replace function app.get_my_match_overview(p_include_latest boolean) returns jsonb
language sql stable security definer set search_path='' as $$
 with linked as (
  select player_id from private.player_account_links where user_id=auth.uid()
 ), active as (
  select s.id,coalesce(s.venue_name,v.display_name) as venue
  from app.match_sessions s
  left join app.venues v on (v.group_id,v.id)=(s.group_id,s.venue_id)
  where s.status='active'
   and (private.is_match_participant(s.id) or private.can_control_match_camera(s.id))
  order by (s.scorer_user_id=auth.uid()) desc nulls last,s.started_at desc nulls last,s.id
  limit 1
 ), lobby as (
  select s.id,s.venue_name as venue
  from app.match_sessions s
  where s.status='draft' and s.group_id is null
   and (s.organizer_user_id=auth.uid() or private.is_match_participant(s.id))
  -- Recover a joined lobby even if Play previously created the caller's own draft.
  order by (s.organizer_user_id=auth.uid()) asc,s.created_at desc,s.id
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
 select jsonb_build_object(
  'active',(select to_jsonb(active) from active),
  'lobby',(select to_jsonb(lobby) from lobby),
  'latest',(
   select jsonb_build_object(
    'session',jsonb_build_object('id',s.id,'status',s.status,'record_kind',s.record_kind,
     'venue_name',s.venue,'occurred_on',s.occurred_on),
    'participants',(select jsonb_agg(jsonb_build_object('player_id',p.player_id,'side',p.side,
     'display_name',private.match_player_name(s.group_id,p.player_id)) order by p.side)
     from app.session_participants p where p.session_id=s.id),
    'scores',(select jsonb_object_agg(sc.player_id,sc.frames_won) from private.session_scores(s.id) sc)
   ) from latest s
  )
 )
$$;
commit;
