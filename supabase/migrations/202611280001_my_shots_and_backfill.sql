begin;

alter table private.frame_replay_shots add column timeline_basis text not null default 'source'
 check (timeline_basis in ('source','replay'));

create function app.get_my_shots() returns jsonb
language sql stable security definer set search_path='' as $$
 with saved_frames as (
   select distinct f.frame_id from private.frame_replay_shot_favourites f where f.actor_id=auth.uid()
 )
 select coalesce(jsonb_agg(item || jsonb_build_object(
   'frame_id',f.id,'frame_number',f.frame_number,'venue_name',v.display_name,'occurred_on',m.occurred_on,
   'opponent',op.names
 ) order by m.occurred_on desc nulls last,m.id,f.frame_number,(item->>'effective_replay_start_ms')::int),'[]'::jsonb)
 from saved_frames saved
 join app.frames f on f.id=saved.frame_id
 join app.match_sessions m on m.id=f.session_id and m.group_id=f.group_id
 join app.venues v on v.id=m.venue_id and v.group_id=m.group_id
 cross join lateral jsonb_array_elements(app.get_frame_replay_shot_workspace(f.id)->'shots') item
 cross join lateral (
   select string_agg(gp.display_name, ' · ' order by fp.side) as names
   from app.frame_participants fp join app.group_players gp on gp.group_id=fp.group_id and gp.player_id=fp.player_id
   where fp.frame_id=f.id and exists (
     select 1 from app.frame_participants self join private.player_account_links l on l.player_id=self.player_id
     where self.frame_id=f.id and l.user_id=auth.uid()
   ) and not exists (
     select 1 from private.player_account_links l where l.player_id=fp.player_id and l.user_id=auth.uid()
   )
 ) op
 where item->>'favourite'='true' and (item->>'confidence'='high' or item->>'accepted'='true')
$$;

-- A backfill only reads published objects and uses calibration from the exact
-- completed job that produced that object. Older uploads may have no job.
create function app.get_replay_shot_backfill_targets(p_frames uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(target) order by frame_id),'[]'::jsonb) from (
   select p.frame_id,p.storage_path,j.corners,j.source_width,j.source_height
   from app.frame_replays p
   left join private.frame_replay_jobs j on j.output_path=p.storage_path and j.state='completed'
     and exists(select 1 from private.frame_replay_uploads u where u.id=j.upload_id and u.frame_id=p.frame_id)
   where (p_frames is null or p.frame_id=any(p_frames))
   and not exists(select 1 from private.frame_replay_shots s where s.frame_id=p.frame_id)
   order by p.frame_id limit 500
 ) target
$$;

create function app.install_replay_shot_backfill(p_frame uuid,p_path text,p_hash text,p_shots jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare owner_group uuid; inserted integer;
begin
 if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_shots) is distinct from 'array'
 then raise exception 'invalid_replay_backfill' using errcode='22023'; end if;
 if jsonb_array_length(p_shots) not between 1 and 10000 or octet_length(p_shots::text)>6000000
 then raise exception 'invalid_replay_backfill' using errcode='22023'; end if;
 select group_id into owner_group from app.frame_replays where frame_id=p_frame and storage_path=p_path;
 if not found then return false; end if;
 perform set_config('lock_timeout','5s',true);
 perform pg_advisory_xact_lock_shared(hashtextextended('match-lifecycle/'||owner_group::text,0));
 perform pg_advisory_xact_lock(hashtextextended('pule/replay-upload-control',0));
 if not exists(select 1 from app.frame_replays p join storage.objects o on o.bucket_id='frame-replays' and o.name=p.storage_path
   where p.frame_id=p_frame and p.storage_path=p_path and p.group_id=owner_group)
   or not exists(select 1 from private.frame_replay_jobs j join private.frame_replay_uploads u on u.id=j.upload_id
      where u.frame_id=p_frame and j.output_path=p_path and j.state='completed' and j.corners is not null)
   or exists(select 1 from private.frame_replay_shots where frame_id=p_frame)
 then return false; end if;
 insert into private.frame_replay_shots(
  frame_id,source_sha256,timeline_basis,candidate_key,shot_number,confidence,motion_start_ms,motion_end_ms,
  source_start_ms,source_end_ms,replay_start_ms,replay_end_ms,
  segment_source_start_ms,segment_source_end_ms,segment_replay_start_ms,segment_replay_end_ms
 )
 select p_frame,p_hash,'replay',s.candidate_key,s.shot_number,s.confidence,s.motion_start_ms,s.motion_end_ms,
  s.replay_start_ms,s.replay_end_ms,s.replay_start_ms,s.replay_end_ms,
  s.segment_replay_start_ms,s.segment_replay_end_ms,s.segment_replay_start_ms,s.segment_replay_end_ms
 from jsonb_to_recordset(p_shots) as s(candidate_key text,shot_number integer,confidence text,
  motion_start_ms integer,motion_end_ms integer,replay_start_ms integer,replay_end_ms integer,
  segment_replay_start_ms integer,segment_replay_end_ms integer)
 where s.segment_replay_start_ms<=s.motion_start_ms and s.motion_end_ms<=s.segment_replay_end_ms;
 get diagnostics inserted=row_count;
 if inserted<>jsonb_array_length(p_shots) then raise exception 'invalid_replay_backfill_timeline' using errcode='22023'; end if;
 return true;
end $$;

revoke all on function app.get_my_shots(),app.get_replay_shot_backfill_targets(uuid[]),
 app.install_replay_shot_backfill(uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function app.get_my_shots() to authenticated;
grant execute on function app.get_replay_shot_backfill_targets(uuid[]),
 app.install_replay_shot_backfill(uuid,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
