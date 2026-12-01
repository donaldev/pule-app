begin;

-- A sporting player explicitly lets one organiser record future match
-- nights with them. This grants no group role, scoring role or other reads.
create table private.established_opponent_permissions (
 id uuid primary key default gen_random_uuid(),
 organizer_id uuid not null references auth.users(id) on delete restrict,
 player_id uuid not null references private.players(id) on delete restrict,
 granted_by uuid not null references auth.users(id) on delete restrict,
 granted_at timestamptz not null default now(),
 revoked_at timestamptz,
 unique(organizer_id,player_id),
 check(organizer_id<>granted_by)
);
alter table private.established_opponent_permissions enable row level security;
revoke all on private.established_opponent_permissions from public,anon,authenticated;

create function private.can_add_established_opponent(p_organizer uuid,p_player uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select 1 from private.established_opponent_permissions g
   join private.player_account_links l on l.player_id=g.player_id and l.user_id=g.granted_by
   where g.organizer_id=p_organizer and g.player_id=p_player and g.revoked_at is null
   and private.verified_email(g.granted_by) is not null)
$$;

create function app.allow_established_opponent(p_session uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); s app.match_sessions; pid uuid;
begin
 if private.verified_email(uid) is null then raise exception 'verified_email_required' using errcode='42501'; end if;
 select * into s from app.match_sessions where id=p_session and group_id is null and status='draft' for share;
 if not found or s.organizer_user_id=uid or not app.session_visible(null,p_session) then
  raise exception 'session_access_denied' using errcode='42501'; end if;
 select player_id into pid from private.player_account_links where user_id=uid;
 if pid is null or not exists(select 1 from app.session_participants where session_id=s.id and player_id=pid) then
  raise exception 'session_access_denied' using errcode='42501'; end if;
 insert into private.established_opponent_permissions(organizer_id,player_id,granted_by)
 values(s.organizer_user_id,pid,uid)
 on conflict(organizer_id,player_id) do update
  set granted_by=excluded.granted_by,granted_at=clock_timestamp(),revoked_at=null
  where established_opponent_permissions.revoked_at is not null
     or established_opponent_permissions.granted_by<>excluded.granted_by;
 return true;
end $$;

create function app.get_my_playing_permissions() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'organiser',
   private.match_player_name(null,o.player_id)) order by g.granted_at desc),'[]'::jsonb)
 from private.established_opponent_permissions g
 join private.player_account_links self on self.user_id=g.granted_by and self.player_id=g.player_id
 join private.player_account_links o on o.user_id=g.organizer_id
 where g.granted_by=auth.uid() and g.revoked_at is null
$$;

create function app.revoke_playing_permission(p_permission uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'authentication_required' using errcode='42501'; end if;
 update private.established_opponent_permissions g set revoked_at=coalesce(revoked_at,clock_timestamp())
 where g.id=p_permission and g.granted_by=auth.uid();
 if not found then raise exception 'playing_permission_unavailable' using errcode='42501'; end if;
 return true;
end $$;

-- Keep the current lobby transaction, roster checks and write receipts.
create function pg_temp.patch_established(target regprocedure, needle text, replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'unexpected_established_opponent_baseline: %',target;
 end if;
 execute replace(definition,needle,replacement);
end $$;

select pg_temp.patch_established('app.update_match_lobby(uuid,uuid,bigint,text,uuid,text)',
 $old$'venue','breaker','remove','previous_guest','cancel'$old$,
 $new$'venue','breaker','remove','previous_guest','established_opponent','cancel'$new$);
select pg_temp.patch_established('app.update_match_lobby(uuid,uuid,bigint,text,uuid,text)',
 $old$when 'previous_guest' then$old$, $new$
 when 'established_opponent' then
  -- A concurrent revocation must either precede the add and deny it or
  -- follow an already authorised add. Do not mutate earlier matches.
  perform 1 from private.established_opponent_permissions g
  join private.player_account_links l on l.player_id=g.player_id and l.user_id=g.granted_by
  where g.organizer_id=uid and g.player_id=p_player and g.revoked_at is null
    and private.verified_email(g.granted_by) is not null for share of g;
  if not found then raise exception 'playing_permission_unavailable' using errcode='42501'; end if;
  insert into app.session_participants(session_id,player_id,side)
  select s.id,p_player,coalesce(max(side),0)+1 from app.session_participants where session_id=s.id
  on conflict(session_id,player_id) do nothing;
 when 'previous_guest' then$new$);

select pg_temp.patch_established('app.get_match_lobby_options(uuid)',
 $old$'can_manage',s.organizer_user_id=uid and s.status='draft',$old$, $new$
 'can_manage',s.organizer_user_id=uid and s.status='draft',
 'can_allow_readd',s.status='draft' and s.organizer_user_id<>uid and own is not null
  and not private.can_add_established_opponent(s.organizer_user_id,own),$new$);
select pg_temp.patch_established('app.get_join_lobby_overview(uuid)',
 $old$'name',private.match_player_name(null,o.player_id))$old$,
 $new$'name',private.match_player_name(null,o.player_id),'can_add',private.can_add_established_opponent(uid,o.player_id))$new$);

-- Personal History has its own narrow projection for group-free results.
-- Reuse the authoritative scoring calculation and current match permissions.
create function app.get_my_independent_history() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'session',jsonb_build_object('id',s.id,'status',s.status,'record_kind',s.record_kind,
   'venue_name',s.venue_name,'occurred_on',s.occurred_on),
  'participants',(select jsonb_agg(jsonb_build_object('player_id',p.player_id,'side',p.side,
   'display_name',private.match_player_name(null,p.player_id)) order by p.side)
   from app.session_participants p where p.session_id=s.id),
  'scores',(select jsonb_object_agg(sc.player_id,sc.frames_won) from private.session_scores(s.id) sc)
 ) order by s.occurred_on desc nulls last,s.occurred_at desc nulls last,s.id),'[]'::jsonb)
 from (
  select n.* from app.match_sessions n
  join app.session_participants p on p.session_id=n.id
  join private.player_account_links self on self.player_id=p.player_id and self.user_id=auth.uid()
  where n.group_id is null and n.status='finalized' and n.result_quality='approved' and app.session_visible(null,n.id)
  order by n.occurred_on desc nulls last,n.occurred_at desc nulls last,n.id limit 100
 ) s
$$;

revoke all on function private.can_add_established_opponent(uuid,uuid),app.allow_established_opponent(uuid),
 app.get_my_playing_permissions(),app.revoke_playing_permission(uuid),app.get_my_independent_history() from public,anon,authenticated;
grant execute on function app.allow_established_opponent(uuid),app.get_my_playing_permissions(),
 app.revoke_playing_permission(uuid),app.get_my_independent_history() to authenticated;

notify pgrst,'reload schema';
commit;
