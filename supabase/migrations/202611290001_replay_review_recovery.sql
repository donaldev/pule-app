begin;

-- Rejected candidates remain outside the public-facing workspace and My Shots.
create function app.list_rejected_replay_shots(p_frame uuid,p_path text)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
   'storage_path',p.storage_path,'candidate_key',s.candidate_key,'shot_number',s.shot_number,'revision',r.revision,
   'effective_replay_start_ms',case when bounds.usable then greatest(s.segment_replay_start_ms,
     s.segment_replay_start_ms+r.edited_source_start_ms-s.segment_source_start_ms) else s.replay_start_ms end,
   'effective_replay_end_ms',case when bounds.usable then least(s.segment_replay_end_ms,
     s.segment_replay_start_ms+r.edited_source_end_ms-s.segment_source_start_ms) else s.replay_end_ms end
 ) order by s.shot_number),'[]'::jsonb)
 from app.frame_replays p
 join private.frame_replay_shots s on s.frame_id=p.frame_id
 join private.frame_replay_shot_reviews r on r.frame_id=s.frame_id and r.source_sha256=s.source_sha256 and r.candidate_key=s.candidate_key
 cross join lateral (select
    r.edited_source_start_ms >= s.segment_source_start_ms and r.edited_source_end_ms <= s.segment_source_end_ms
    and s.segment_replay_start_ms+r.edited_source_start_ms-s.segment_source_start_ms < s.segment_replay_end_ms as usable) bounds
 where p.frame_id=p_frame and p.storage_path=p_path and r.rejected
   and auth.uid() is not null and app.session_visible(p.group_id,p.session_id) and private.replay_frame_eligible(p_frame)
$$;

create function app.reset_replay_shot_review(p_frame uuid,p_path text)
returns integer language plpgsql security definer set search_path='' as $$
declare owner_group uuid; reset_count integer;
begin
 select group_id into owner_group from app.frame_replays where frame_id=p_frame and storage_path=p_path;
 if auth.uid() is null or not found then
   raise exception 'replay_shot_review_denied' using errcode='42501';
 end if;
 perform set_config('lock_timeout','5s',true);
 perform pg_advisory_xact_lock_shared(hashtextextended('match-lifecycle/'||owner_group::text,0));
 perform pg_advisory_xact_lock(hashtextextended('pule/replay-upload-control',0));
 if not private.replay_frame_eligible(p_frame) or not exists (
   select 1 from app.frame_replays p where p.frame_id=p_frame and p.storage_path=p_path
     and p.group_id=owner_group and app.session_visible(p.group_id,p.session_id)
 ) then
   raise exception 'replay_shot_review_denied' using errcode='42501';
 end if;
 update private.frame_replay_shot_reviews r set accepted=false,rejected=false,revision=r.revision+1
 from private.frame_replay_shots s
 where s.frame_id=p_frame and s.frame_id=r.frame_id and s.source_sha256=r.source_sha256
   and s.candidate_key=r.candidate_key and (r.accepted or r.rejected);
 get diagnostics reset_count = row_count;
 return reset_count;
end $$;

revoke all on function app.list_rejected_replay_shots(uuid,text),app.reset_replay_shot_review(uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function app.list_rejected_replay_shots(uuid,text),app.reset_replay_shot_review(uuid,text) to authenticated;
commit;
