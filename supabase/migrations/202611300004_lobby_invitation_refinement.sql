begin;

-- Keep invitation hashes as the acceptance authority. The organiser-only
-- show/share operation can recover an unused open token from private entropy.
-- Removing that entropy on claim/revocation leaves only the original hash.
create table private.open_match_invite_entropy (
 invite_id uuid primary key references private.match_invitations(id) on delete cascade,
 seed_a uuid not null default gen_random_uuid(),
 seed_b uuid not null default gen_random_uuid()
);
alter table private.open_match_invite_entropy enable row level security;
revoke all on private.open_match_invite_entropy from public,anon,authenticated;

create function private.clear_open_match_invite_entropy() returns trigger
language plpgsql set search_path='' as $$
begin
 delete from private.open_match_invite_entropy where invite_id=new.id;
 return new;
end $$;
create trigger clear_open_match_invite_entropy after update of state on private.match_invitations
 for each row when (new.state<>'issued') execute function private.clear_open_match_invite_entropy();
revoke all on function private.clear_open_match_invite_entropy() from public,anon,authenticated;

create function app.get_open_match_invite(p_session uuid) returns text
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); s app.match_sessions; secret text; invite uuid;
 a uuid; b uuid;
begin
 if private.verified_email(uid) is null then raise exception 'verified_email_required' using errcode='42501'; end if;
 -- Same order as create_match_invite. Accept and Start use the same night lock.
 perform pg_advisory_xact_lock(hashtextextended('pule/match-invitations/'||uid::text,0));
 select * into s from app.match_sessions where id=p_session and group_id is null and organizer_user_id=uid for update;
 if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
 if s.status<>'draft' then raise exception 'match_roster_locked' using errcode='55000'; end if;
 delete from private.open_match_invite_entropy e using private.match_invitations i
 where e.invite_id=i.id and i.session_id=s.id and i.expires_at<=clock_timestamp();
 select encode(sha256(uuid_send(e.seed_a)||uuid_send(e.seed_b)),'hex') into secret
 from private.open_match_invite_entropy e join private.match_invitations i on i.id=e.invite_id
 where i.session_id=s.id and i.organizer_id=uid and i.state='issued'
   and i.recipient_email is null and i.recipient_player_id is null and i.expires_at>clock_timestamp();
 if found then return secret; end if;
 a:=gen_random_uuid();
 b:=gen_random_uuid();
 secret:=encode(sha256(uuid_send(a)||uuid_send(b)),'hex');
 invite:=app.create_match_invite(s.id,encode(sha256(convert_to(secret,'UTF8')),'hex'),null,null);
 insert into private.open_match_invite_entropy(invite_id,seed_a,seed_b) values(invite,a,b);
 return secret;
end $$;
revoke all on function app.get_open_match_invite(uuid) from public,anon,authenticated;
grant execute on function app.get_open_match_invite(uuid) to authenticated;

-- Apply a default only after the existing draft/receipt checks. Use nights
-- the linked organiser played in and can still view, across both schemas.
do $$
declare d text:=pg_get_functiondef('app.create_match_night(uuid,text,text)'::regprocedure);
 needle text:=' select id into strict rules from app.rule_versions';
begin
 if (length(d)-length(replace(d,needle,'')))/length(needle)<>1 then
  raise exception 'unexpected_match_start_baseline';
 end if;
 execute replace(d,needle,$sql$
 if venue is null then
  select coalesce(n.venue_name,v.display_name) into venue
  from app.session_participants p join app.match_sessions n on n.id=p.session_id
  left join app.venues v on (v.group_id,v.id)=(n.group_id,n.venue_id)
  where p.player_id=pid and n.status='finalized' and n.result_quality='approved' and n.occurred_on is not null
   and coalesce(n.venue_name,v.display_name) is not null and app.session_visible(n.group_id,n.id)
  order by n.occurred_on desc,n.occurred_at desc nulls last,n.id limit 1;
 end if;
 select id into strict rules from app.rule_versions$sql$);
end $$;

create or replace function app.get_match_invites(p_session uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s app.match_sessions; uid uuid:=auth.uid(); pid uuid;
begin
 select * into s from app.match_sessions where id=p_session and group_id is null and organizer_user_id=uid;
 if not found then raise exception 'session_access_denied' using errcode='42501'; end if;
 select player_id into pid from private.player_account_links where user_id=uid;
 return jsonb_build_object('revision',s.revision,'status',s.status,
  'invites',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'state',i.state,
    'name',coalesce(private.match_player_name(null,coalesce(i.claimant_player_id,i.recipient_player_id)),i.recipient_email),
    'unrestricted',i.recipient_email is null and i.recipient_player_id is null,
    'expires_at',i.expires_at) order by (i.state='requested') desc,i.created_at desc),'[]')
   from private.match_invitations i where i.session_id=s.id and i.state in ('issued','requested') and i.expires_at>now()),
  'opponents',case when s.status='draft' then (select coalesce(jsonb_agg(jsonb_build_object('id',o.player_id,
    'name',private.match_player_name(null,o.player_id))
    order by o.recent_count desc,o.latest desc nulls last,o.total desc,o.player_id),'[]')
   from (
    select opponent.player_id,max(n.occurred_on) as latest,
     count(*) filter(where n.occurred_on>=current_date-90) as recent_count,count(*) as total
    from app.session_participants own
    join app.match_sessions n on n.id=own.session_id
    join app.session_participants opponent on opponent.session_id=n.id and opponent.player_id<>own.player_id
    join private.player_account_links l on l.player_id=opponent.player_id
    where own.player_id=pid and n.status='finalized' and n.result_quality='approved'
     and app.session_visible(n.group_id,n.id)
     and not exists(select 1 from app.session_participants where session_id=s.id and player_id=opponent.player_id)
    group by opponent.player_id
    order by recent_count desc,latest desc nulls last,total desc,opponent.player_id limit 15
   ) o) else '[]'::jsonb end);
end $$;

notify pgrst,'reload schema';
commit;
