begin;

create function pg_temp.patch_previous_opponents(target regprocedure, needle text, replacement text)
returns void language plpgsql as $$
declare definition text:=pg_get_functiondef(target);
begin
 if (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 then
  raise exception 'unexpected_previous_opponent_baseline: %',target;
 end if;
 execute replace(definition,needle,replacement);
end $$;

-- Use the same linked-player and authorised shared-history scope as the
-- opponent list. The existing lobby update validates the organiser, revision
-- and draft state and holds the match row lock through the insert.
select pg_temp.patch_previous_opponents('app.update_match_lobby(uuid,uuid,bigint,text,uuid,text)', $old$
  -- A concurrent revocation must either precede the add and deny it or
  -- follow an already authorised add. Do not mutate earlier matches.
  perform 1 from private.established_opponent_permissions g
  join private.player_account_links l on l.player_id=g.player_id and l.user_id=g.granted_by
  where g.organizer_id=uid and g.player_id=p_player and g.revoked_at is null
    and private.verified_email(g.granted_by) is not null for share of g;
  if not found then raise exception 'playing_permission_unavailable' using errcode='42501'; end if;$old$, $new$
  if not exists(
   select 1 from private.player_account_links self
   join app.session_participants own on own.player_id=self.player_id
   join app.match_sessions prior on prior.id=own.session_id
   join app.session_participants opponent on opponent.session_id=prior.id
     and opponent.player_id=p_player and opponent.player_id<>own.player_id
   join private.player_account_links linked_opponent on linked_opponent.player_id=opponent.player_id
   where self.user_id=uid and prior.status='finalized' and prior.result_quality='approved'
     and app.session_visible(prior.group_id,prior.id)
  ) then raise exception 'previous_opponent_unavailable' using errcode='42501'; end if;$new$);

select pg_temp.patch_previous_opponents('app.get_match_lobby_options(uuid)', $old$
 'can_allow_readd',s.status='draft' and s.organizer_user_id<>uid and own is not null
  and not private.can_add_established_opponent(s.organizer_user_id,own),$old$, '');
select pg_temp.patch_previous_opponents('app.get_join_lobby_overview(uuid)',
 $old$,'can_add',private.can_add_established_opponent(uid,o.player_id)$old$, '');

drop function app.allow_established_opponent(uuid);
drop function app.get_my_playing_permissions();
drop function app.revoke_playing_permission(uuid);
drop function private.can_add_established_opponent(uuid,uuid);

-- Retain earlier grants solely as private audit data, with no runtime use.
comment on table private.established_opponent_permissions is
 'Retired playing-permission grants retained as private audit data. No effect on roster authorisation.';

notify pgrst,'reload schema';
commit;
