-- Synthetic local checks only.
\ir automatic_player_identity.sql

set role authenticated;
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000001';
select test.ok(app.prepare_my_play()->>'group_id'=app.get_my_player_initialization()->>'group_id',
 'first-time player reuses their automatically created setup context');
select test.ok((app.get_my_matchups()->>'setup_has_matches')::boolean is false,'unused setup context can be hidden');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000006';
do $$
declare
 player jsonb:=app.initialize_my_player(gen_random_uuid(),'Google Person');
 own uuid:=(player->>'id')::uuid;
 setup_group uuid:=(player->>'group_id')::uuid;
 guest uuid; match_group uuid; venue uuid; rules uuid;
begin
 perform test.ok((select count(*)=1 from app.group_players where player_id=own and group_id=setup_group),
   'same-name registration establishes a separate sporting profile');
 guest:=(app.create_guest_with_email(gen_random_uuid(),setup_group,'First opponent','first-opponent@example.invalid')->>'id')::uuid;
 match_group:=(app.resolve_matchup(gen_random_uuid(),array[own,guest],'UTC')->>'group_id')::uuid;
 venue:=(app.create_venue(gen_random_uuid(),match_group,'Local first-match venue')->>'id')::uuid;
 select id into rules from app.rule_versions where group_id=match_group and rules_status='verified' limit 1;
 perform test.ok(app.start_session(gen_random_uuid(),match_group,venue,rules,array[own,guest],own)#>>'{session,status}'='active',
   'new registration can start its first match with an email-backed guest');
end $$;
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000005';
select test.denied('select app.prepare_my_play()','42501','unverified account cannot organise play');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000004';
select test.denied('select app.prepare_my_play()','42501','unclaimed account cannot create a second identity through Play');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000007';
select test.ok(app.prepare_my_play()=app.prepare_my_play(),'claimed player gets exactly one reusable setup context');
select test.ok(app.get_my_player_initialization()->>'id'='5c575a65-aa80-590a-843a-0dfc7d5c1d89','independent setup preserves the claimed UUID');
reset role;

-- A linked participant can already know an opponent from a separate authorised
-- source without having access to their existing exact-roster scoring context.
update app.group_memberships set status='revoked'
 where user_id='21000000-0000-0000-0000-000000000007' and group_id='383bd6df-9050-4d1c-b48f-d2a0f3349517';
insert into app.group_players(group_id,player_id,display_name)
select group_id,'acc51043-01a0-507d-8fdd-ae0729e9fe68','Known opponent'
from private.player_setup_contexts where user_id='21000000-0000-0000-0000-000000000007';

set role authenticated;
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000007';
do $$
declare
 own uuid:='5c575a65-aa80-590a-843a-0dfc7d5c1d89';
 opponent uuid:='acc51043-01a0-507d-8fdd-ae0729e9fe68';
 legacy uuid:='383bd6df-9050-4d1c-b48f-d2a0f3349517';
 op uuid:=gen_random_uuid(); gid uuid; venue uuid; rules uuid; night uuid;
begin
 gid:=(app.resolve_matchup(op,array[own,opponent],'UTC')->>'group_id')::uuid;
 perform test.ok(gid<>legacy,'existing private exact-roster context does not block independent play');
 perform test.ok(gid=(app.resolve_matchup(gen_random_uuid(),array[opponent,own],'UTC')->>'group_id')::uuid,
  'independent context reuses the same exact roster');
 perform test.ok(app.lookup_operation_receipt(op)->>'status'='confirmed_committed','new context preserves receipt recovery');
 perform test.ok(not app.is_member(legacy),'prior permissions remain revoked');
 perform test.denied(format('select app.resolve_matchup(gen_random_uuid(),array[%L,%L]::uuid[],%L)',own,'30000000-0000-0000-0000-000000000003','UTC'),
  '42501','private opponent UUID cannot be added by guessing');
 venue:=(app.create_venue(gen_random_uuid(),gid,'Local test venue')->>'id')::uuid;
 select id into rules from app.rule_versions where group_id=gid and rules_status='verified' limit 1;
 night:=(app.start_session(gen_random_uuid(),gid,venue,rules,array[own,opponent],own)#>>'{session,id}')::uuid;
 perform test.ok(app.get_session_state(night)#>>'{session,status}'='active','player starts a match through existing scoring');
 perform set_config('request.jwt.claim.sub','21000000-0000-0000-0000-000000000002',true);
 perform test.denied(format('select app.get_session_state(%L)',night),'42501','unrelated account cannot read independent match');
end $$;
reset role;
set role anon;
select test.denied('select app.prepare_my_play()','42501','anonymous setup denied');
reset role;
