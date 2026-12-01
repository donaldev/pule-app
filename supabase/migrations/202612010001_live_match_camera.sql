begin;

create function private.is_match_participant(p_session uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from app.session_participants p
  join private.player_account_links l using(player_id)
  where p.session_id=p_session and l.user_id=auth.uid()
 )
$$;

create function private.can_control_match_camera(p_session uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from app.match_sessions s
  where s.id=p_session and s.status='active' and app.session_visible(s.group_id,s.id)
  and case when s.group_id is null then s.scorer_user_id=auth.uid()
   else exists(select 1 from app.group_memberships m where m.group_id=s.group_id
    and m.user_id=auth.uid() and m.status='active'
    and (m.role in ('owner','admin') or (m.role='scorer' and s.scorer_user_id=auth.uid())))
  end
 )
$$;
revoke all on function private.is_match_participant(uuid), private.can_control_match_camera(uuid) from public,anon,authenticated;

create or replace function app.get_session_state(p_session uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s app.match_sessions; can_score boolean;
begin
 select * into s from app.match_sessions where id=p_session;
 if not found or not (app.session_visible(s.group_id,s.id)
  or (s.status='active' and private.is_match_participant(s.id))) then
  raise exception 'session_access_denied' using errcode='42501';
 end if;
 can_score:=private.can_control_match_camera(s.id);
 return private.session_state(p_session)||jsonb_build_object(
  'can_score',can_score,
  'can_set_up_camera',s.status='active' and not can_score and private.is_match_participant(s.id)
 ) || case when s.group_id is null then jsonb_build_object(
  'can_abandon',s.status='active' and s.organizer_user_id=auth.uid()
 ) else '{}'::jsonb end;
end $$;

do $$
declare definition text:=pg_get_functiondef('app.get_my_match_overview(boolean)'::regprocedure);
 old_clause text := $clause$   and app.session_visible(s.group_id,s.id)
   and (s.scorer_user_id=auth.uid() or exists(
    select 1 from app.session_participants p join linked l using(player_id) where p.session_id=s.id
   ) or exists(
    select 1 from app.group_memberships m where m.group_id=s.group_id and m.user_id=auth.uid()
     and m.status='active' and m.role in ('owner','admin')
   ))$clause$;
begin
 if strpos(definition,old_clause)=0 then raise exception 'unexpected_match_overview_baseline'; end if;
 execute replace(definition,old_clause,
  '   and (private.is_match_participant(s.id) or private.can_control_match_camera(s.id))');
end $$;

create table private.match_camera (
 session_id uuid primary key references app.match_sessions(id) on delete cascade,
 camera_user_id uuid not null,
 device_id uuid not null,
 expires_at timestamptz not null,
 state text not null check (state in ('ready','recording','saving','unavailable')),
 state_frame_id uuid,
 requested_frame_id uuid
);
alter table private.match_camera enable row level security;
revoke all on table private.match_camera from public,anon,authenticated;

-- A short lease binds a single camera tab to its authenticated participant.
create function app.match_camera_heartbeat(p_session uuid,p_device uuid,p_state text,p_frame uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare camera private.match_camera; instant timestamptz:=clock_timestamp();
begin
 if not private.is_match_participant(p_session) or private.can_control_match_camera(p_session) then
  raise exception 'match_camera_access_denied' using errcode='42501';
 end if;
 if not exists(select 1 from app.match_sessions s where s.id=p_session and s.status='active') then
  return jsonb_build_object('state','closed');
 end if;
 if p_device is null or p_state is null or p_state not in ('ready','recording','saving','unavailable')
  or ((p_state in ('recording','saving')) <> (p_frame is not null))
  or (p_frame is not null and not exists(select 1 from private.match_camera c
   where c.session_id=p_session and c.camera_user_id=auth.uid() and c.device_id=p_device
    and c.requested_frame_id=p_frame and c.expires_at>instant)) then
  raise exception 'invalid_camera_state' using errcode='22023';
 end if;
 insert into private.match_camera as current_camera
  (session_id,camera_user_id,device_id,expires_at,state,state_frame_id)
 values(p_session,auth.uid(),p_device,instant+interval '8 seconds',p_state,p_frame)
 on conflict(session_id) do update set
  camera_user_id=excluded.camera_user_id,device_id=excluded.device_id,expires_at=excluded.expires_at,
  state=excluded.state,state_frame_id=excluded.state_frame_id,
  requested_frame_id=case when current_camera.expires_at>instant then current_camera.requested_frame_id end
 where current_camera.expires_at<=instant
  or (current_camera.device_id=p_device and current_camera.camera_user_id=auth.uid())
 returning * into camera;
 if not found then return jsonb_build_object('state','occupied'); end if;
 return jsonb_build_object('state','connected','frame_id',(
  select f.id from app.frames f join app.match_sessions s on s.id=f.session_id
  where s.id=p_session and s.status='active' and f.id=camera.requested_frame_id
   and f.status in ('running','paused')
 ));
end $$;

create function app.get_match_camera(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not private.can_control_match_camera(p_session) then
  raise exception 'match_camera_access_denied' using errcode='42501';
 end if;
 return coalesce((select jsonb_build_object('state',c.state,'device_id',c.device_id,'frame_id',c.state_frame_id)
  from private.match_camera c where c.session_id=p_session and c.expires_at>now()),
  jsonb_build_object('state','disconnected'));
end $$;

create function app.request_match_camera_frame(p_session uuid,p_device uuid,p_frame uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not private.can_control_match_camera(p_session) then
  raise exception 'match_camera_access_denied' using errcode='42501';
 end if;
 update private.match_camera c set requested_frame_id=p_frame
 where c.session_id=p_session and c.device_id=p_device and c.expires_at>clock_timestamp()
  and (c.state='ready' or c.requested_frame_id=p_frame)
  and exists(select 1 from app.frames f where f.session_id=p_session
   and f.id=p_frame and f.status in ('running','paused'));
 return found;
end $$;

revoke all on function app.match_camera_heartbeat(uuid,uuid,text,uuid),
 app.get_match_camera(uuid), app.request_match_camera_frame(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function app.match_camera_heartbeat(uuid,uuid,text,uuid),
 app.get_match_camera(uuid), app.request_match_camera_frame(uuid,uuid,uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
