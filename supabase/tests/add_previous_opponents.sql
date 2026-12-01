-- Local synthetic players. Shared completed history is the only new source
-- of direct-add eligibility. Joining with a link is unchanged.
insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at)
select ('26000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 'previous'||n||'@example.invalid',now(),now()-interval '1 hour' from generate_series(1,3)n;
insert into auth.identities(user_id,provider,identity_data)
select id,'email',jsonb_build_object('email',email,'email_verified',true) from auth.users
where id::text like '26000000%';
set role authenticated;
set request.jwt.claim.sub='26000000-0000-0000-0000-000000000001';
select app.initialize_my_player(gen_random_uuid(),'Organiser')->>'id' as organizer \gset
select app.create_match_night(gen_random_uuid(),'Local hall','UTC')->>'session_id' as first_night \gset
select app.get_match_join_link(:'first_night') as token \gset
set request.jwt.claim.sub='26000000-0000-0000-0000-000000000002';
select app.initialize_my_player(gen_random_uuid(),'Previous player')->>'id' as opponent \gset
select app.accept_match_invite(:'token');
set request.jwt.claim.sub='26000000-0000-0000-0000-000000000003';
select app.initialize_my_player(gen_random_uuid(),'Unrelated organiser')->>'id' as stranger \gset
select app.create_match_night(gen_random_uuid(),'Other hall','UTC')->>'session_id' as other_night \gset

set request.jwt.claim.sub='26000000-0000-0000-0000-000000000001';
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,2,%L,%L)',:'first_night','established_opponent',:'opponent'),'42501','uncompleted shared play is not history');
select app.start_match_night(gen_random_uuid(),:'first_night',2,:'organizer');
select app.start_frame(gen_random_uuid(),:'first_night',3,array[:'organizer',:'opponent']::uuid[],:'organizer')#>>'{frames,0,id}' as frame \gset
select app.complete_frame(gen_random_uuid(),:'first_night',4,:'frame',:'organizer',0,0,false,'regular');
select app.finalize_session(gen_random_uuid(),:'first_night',5);
select app.create_match_night(gen_random_uuid(),null,'UTC')->>'session_id' as next_night \gset
select test.ok(app.get_join_lobby_overview(:'next_night')->'opponents' @> jsonb_build_array(jsonb_build_object('id',:'opponent')),'completed opponent is listed without a grant');
select test.ok(not (app.get_match_lobby_options(:'next_night') ? 'can_allow_readd'),'lobby omits retired permission state');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,1,%L,%L)',:'next_night','established_opponent',:'stranger'),'42501','an arbitrary registered UUID cannot be added');
set request.jwt.claim.sub='26000000-0000-0000-0000-000000000003';
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,1,%L,%L)',:'other_night','established_opponent',:'opponent'),'42501','another organiser cannot reuse someone else’s history');
select test.denied(format('select app.get_session_state(%L)',:'first_night'),'42501','other accounts still cannot see the completed match');
set request.jwt.claim.sub='26000000-0000-0000-0000-000000000002';
select test.denied(format('select app.get_session_state(%L)',:'next_night'),'42501','history by itself grants no read of a new match');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,1,%L,%L)',:'next_night','established_opponent',:'opponent'),'42501','only the organiser can add');
set request.jwt.claim.sub='26000000-0000-0000-0000-000000000001';
select gen_random_uuid() as operation \gset
select app.update_match_lobby(:'operation',:'next_night',1,'established_opponent',:'opponent');
select test.ok(app.update_match_lobby(:'operation',:'next_night',1,'established_opponent',:'opponent')->>'revision'='2','repeat operation is idempotent');
select test.ok(jsonb_array_length(app.get_match_lobby_options(:'next_night')#>'{match,participants}')=2,'Add adds one player without their device');
select app.update_match_lobby(gen_random_uuid(),:'next_night',2,'remove',:'opponent');
select test.ok(jsonb_array_length(app.get_match_lobby_options(:'next_night')#>'{match,participants}')=1,'organiser can still remove a player');
select app.update_match_lobby(gen_random_uuid(),:'next_night',3,'established_opponent',:'opponent');
select app.start_match_night(gen_random_uuid(),:'next_night',4,:'organizer');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,5,%L,%L)',:'next_night','established_opponent',:'opponent'),'55000','Add obeys roster locking');
set request.jwt.claim.sub='26000000-0000-0000-0000-000000000002';
select test.ok(app.get_session_state(:'next_night')->'can_score'='false'::jsonb,'added opponent gets participant access only');
select test.ok(jsonb_array_length(app.get_my_independent_history())=1,'existing completed match remains in personal history');
reset role;
select test.ok(to_regprocedure('app.get_my_playing_permissions()') is null
 and to_regprocedure('app.allow_established_opponent(uuid)') is null
 and to_regprocedure('app.revoke_playing_permission(uuid)') is null,'retired permission endpoints removed');
