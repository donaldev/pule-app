-- Use the existing caller-visible shot workspace and only return unambiguous winners.
create function app.get_my_golden_breaks() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(shot.item || jsonb_build_object(
   'frame_id',f.id,'frame_number',f.frame_number,'venue_name',v.display_name,
   'occurred_on',m.occurred_on,'opponent',op.names
 ) order by m.occurred_on desc nulls last,m.id,f.frame_number),'[]'::jsonb)
 from app.frames f
 join app.match_sessions m on m.id=f.session_id and m.group_id=f.group_id
 join app.venues v on v.id=m.venue_id and v.group_id=m.group_id
 join app.frame_replays replay on replay.frame_id=f.id
 cross join lateral (
   select jsonb_agg(item)->0 as item
   from jsonb_array_elements(app.get_frame_replay_shot_workspace(f.id)->'shots') item
   where item->>'confidence'='high' or item->>'accepted'='true'
   having count(*)=1
 ) shot
 cross join lateral (
   select string_agg(gp.display_name,' · ' order by fp.side) as names
   from app.frame_participants fp
   join app.group_players gp on gp.group_id=fp.group_id and gp.player_id=fp.player_id
   where fp.frame_id=f.id and fp.player_id<>f.winner_id
 ) op
 where auth.uid() is not null and f.status='completed' and f.special_event='golden_break'
   and exists (
     select 1 from private.player_account_links l where l.user_id=auth.uid() and l.player_id=f.winner_id
   )
   and app.session_visible(f.group_id,f.session_id)
$$;
revoke all on function app.get_my_golden_breaks() from public,anon,authenticated,service_role;
grant execute on function app.get_my_golden_breaks() to authenticated;
