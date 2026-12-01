-- Local synthetic participants only. Existing scoring and personal history
-- should work for a player who never opens the directly added match.
insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at)
select ('25000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 'playing'||n||'@example.invalid',now(),now()-interval '1 hour' from generate_series(1,4)n;
insert into auth.identities(user_id,provider,identity_data)
select id,'email',jsonb_build_object('email',email,'email_verified',true) from auth.users
where id::text like '25000000%';

set role authenticated;
set request.jwt.claim.sub='25000000-0000-0000-0000-000000000001';
select app.initialize_my_player(gen_random_uuid(),'Organiser')->>'id' as organizer \gset
select app.create_match_night(gen_random_uuid(),'Pool hall','UTC')->>'session_id' as first_night \gset
select app.get_match_join_link(:'first_night') as token \gset
select test.denied(format('select app.allow_established_opponent(%L)',:'first_night'),'42501','organiser cannot grant permission to themselves');

set request.jwt.claim.sub='25000000-0000-0000-0000-000000000002';
select app.initialize_my_player(gen_random_uuid(),'Granting player')->>'id' as allowed \gset
select test.denied(format('select app.allow_established_opponent(%L)',:'first_night'),'42501','account outside the roster cannot grant');
select app.accept_match_invite(:'token');
select test.ok(app.get_match_lobby_options(:'first_night')->'can_allow_readd'='true'::jsonb,'confirmed participant can choose to grant once');
select test.ok(app.allow_established_opponent(:'first_night'),'confirmed player grants recurring recording permission');
select (app.get_my_playing_permissions()#>>'{0,id}')::uuid as permission \gset
select test.ok(app.allow_established_opponent(:'first_night') and jsonb_array_length(app.get_my_playing_permissions())=1,'grant is idempotent');
select test.ok(app.get_match_lobby_options(:'first_night')->'can_allow_readd'='false'::jsonb,'no recurring confirmation is offered after granting');

set request.jwt.claim.sub='25000000-0000-0000-0000-000000000003';
select app.initialize_my_player(gen_random_uuid(),'Opponent without grant')->>'id' as ungranted \gset
select app.accept_match_invite(:'token');
select test.ok(app.get_my_playing_permissions()='[]'::jsonb,'cannot list another account’s grants');
select test.denied(format('select app.revoke_playing_permission(%L)',:'permission'),'42501','cannot revoke another account’s grant');

set request.jwt.claim.sub='25000000-0000-0000-0000-000000000001';
select app.start_match_night(gen_random_uuid(),:'first_night',3,:'organizer');
select app.start_frame(gen_random_uuid(),:'first_night',4,array[:'organizer',:'allowed']::uuid[],:'organizer')#>>'{frames,0,id}' as frame \gset
select app.complete_frame(gen_random_uuid(),:'first_night',5,:'frame',:'organizer',0,0,false,'regular');
select app.finalize_session(gen_random_uuid(),:'first_night',6);
select app.create_match_night(gen_random_uuid(),null,'UTC')->>'session_id' as next_night \gset
select test.ok(app.get_join_lobby_overview(:'next_night')->'opponents' @> jsonb_build_array(jsonb_build_object('id',:'allowed','can_add',true)),'granted player shows Add');
select test.ok(app.get_join_lobby_overview(:'next_night')->'opponents' @> jsonb_build_array(jsonb_build_object('id',:'ungranted','can_add',false)),'shared history alone shows Share');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,1,%L,%L)',:'next_night','established_opponent',:'ungranted'),'42501','shared history alone does not permit adding');
select gen_random_uuid() as add_operation \gset
select app.update_match_lobby(:'add_operation',:'next_night',1,'established_opponent',:'allowed');
select test.ok(app.update_match_lobby(:'add_operation',:'next_night',1,'established_opponent',:'allowed')->>'revision'='2','add retries reuse the existing receipt');
select test.ok(jsonb_array_length(app.get_match_lobby_options(:'next_night')#>'{match,participants}')=2,'direct Add places exactly one player on the roster');
select app.update_match_lobby(gen_random_uuid(),:'next_night',2,'remove',:'allowed');
select test.ok(jsonb_array_length(app.get_match_lobby_options(:'next_night')#>'{match,participants}')=1,'organiser can remove a directly added player');
select app.update_match_lobby(gen_random_uuid(),:'next_night',3,'established_opponent',:'allowed');

set request.jwt.claim.sub='25000000-0000-0000-0000-000000000004';
select app.initialize_my_player(gen_random_uuid(),'Unrelated player');
select app.create_match_night(gen_random_uuid(),'Another hall','UTC')->>'session_id' as unrelated \gset
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,1,%L,%L)',:'unrelated','established_opponent',:'allowed'),'42501','another organiser cannot use a grant');
select test.denied(format('select app.get_session_state(%L)',:'next_night'),'42501','unrelated account cannot see the direct-add match');
select test.ok(app.get_my_independent_history()='[]'::jsonb,'history exposes no unrelated matches');

set request.jwt.claim.sub='25000000-0000-0000-0000-000000000001';
select app.start_match_night(gen_random_uuid(),:'next_night',4,:'organizer');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,5,%L,%L)',:'next_night','established_opponent',:'allowed'),'55000','permission cannot bypass roster lock');
select app.start_frame(gen_random_uuid(),:'next_night',5,array[:'organizer',:'allowed']::uuid[],:'organizer')#>>'{frames,0,id}' as next_frame \gset
select app.complete_frame(gen_random_uuid(),:'next_night',6,:'next_frame',:'allowed',0,0,false,'regular');
select app.finalize_session(gen_random_uuid(),:'next_night',7);
set request.jwt.claim.sub='25000000-0000-0000-0000-000000000002';
select test.ok(app.get_my_player_stats()->>'nights'='2' and app.get_my_player_stats()->>'wins'='1','directly added player receives completed personal statistics');
select test.ok(app.get_my_independent_history() @> jsonb_build_array(jsonb_build_object('session',jsonb_build_object('id',:'next_night'),'scores',jsonb_build_object(:'allowed',1))),'directly added player receives own scored result in History');
select test.ok(app.revoke_playing_permission(:'permission'),'player can revoke the permission');
select test.ok(app.get_my_playing_permissions()='[]'::jsonb,'revoked permission is removed from Account');
select test.ok(jsonb_array_length(app.get_my_independent_history())=2,'revoking leaves prior results intact');
set request.jwt.claim.sub='25000000-0000-0000-0000-000000000001';
select app.create_match_night(gen_random_uuid(),'Pool hall','UTC')->>'session_id' as after_revoke \gset
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,1,%L,%L)',:'after_revoke','established_opponent',:'allowed'),'42501','revocation blocks future Add operations');
reset role;
