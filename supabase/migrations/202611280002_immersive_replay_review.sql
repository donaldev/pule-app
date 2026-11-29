-- Read geometry for the exact published object under the existing replay visibility rule.
create function app.get_replay_table_calibration(p_frame uuid,p_path text)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('corners',j.corners,'width',j.source_width,'height',j.source_height)
 from app.frame_replays r
 join private.frame_replay_jobs j on j.output_path=r.storage_path and j.state='completed'
 join private.frame_replay_uploads u on u.id=j.upload_id and u.frame_id=r.frame_id
 where r.frame_id=p_frame and r.storage_path=p_path and j.corners is not null
   and auth.uid() is not null and app.session_visible(r.group_id,r.session_id)
$$;
revoke all on function app.get_replay_table_calibration(uuid,text) from public,anon,authenticated;
grant execute on function app.get_replay_table_calibration(uuid,text) to authenticated;

-- Undo Keep through the same permissions, revision checks and row lock as Keep.
do $$
declare
 d text:=pg_get_functiondef('app.review_frame_replay_shot(uuid,text,text,integer,text,integer,integer)'::regprocedure);
 actions text:='(''accept'',''reject'',''restore'',''edit'',''reset_bounds'')';
 branch text:='elsif p_action=''reject'' then';
begin
 if strpos(d,actions)=0 or strpos(d,branch)=0 then
   raise exception 'Unexpected replay shot review function';
 end if;
 d:=replace(d,actions,'(''accept'',''unaccept'',''reject'',''restore'',''edit'',''reset_bounds'')');
 execute replace(d,branch,'elsif p_action=''unaccept'' then r.accepted:=false; '||branch);
end $$;
