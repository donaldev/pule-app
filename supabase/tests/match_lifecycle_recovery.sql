-- Exercise authenticated callers and the actual scoring and removal commands.
insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at)
select ('27000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 'lifecycle'||n||'@example.invalid',now(),now()-interval '1 hour' from generate_series(1,3)n;
insert into auth.identities(user_id,provider,identity_data)
select id,'email',jsonb_build_object('email',email,'email_verified',true) from auth.users
where id::text like '27000000%';

set role authenticated;
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000001';
select app.initialize_my_player(gen_random_uuid(),'Organiser')->>'id' as organizer \gset
select app.create_match_night(gen_random_uuid(),'Saved hall','UTC')->>'session_id' as saved \gset
select app.get_match_join_link(:'saved') as token \gset
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000002';
select app.initialize_my_player(gen_random_uuid(),'Opponent')->>'id' as opponent \gset
select app.accept_match_invite(:'token');
select test.ok(app.get_my_match_overview(false)#>>'{lobby,id}'=:'saved'
 and app.get_my_match_overview(false)->'active'='null'::jsonb
 and app.get_match_lobby_options(:'saved')->>'can_manage'='false',
 'joined participant recovers an unstarted lobby with read-only access');
select app.create_match_night(gen_random_uuid(),'Accidental draft','UTC')->>'session_id' as own_draft \gset
select test.ok(app.get_my_match_overview(false)#>>'{lobby,id}'=:'saved',
 'joined lobby takes priority over a draft the participant previously opened');
select app.update_match_lobby(gen_random_uuid(),:'own_draft',1,'cancel',null);

set request.jwt.claim.sub='27000000-0000-0000-0000-000000000001';
select app.start_match_night(gen_random_uuid(),:'saved',2,:'organizer');
select test.ok(app.get_my_match_overview(true)#>>'{active,id}'=:'saved','organiser can resume an active independent night');
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000002';
select test.ok(app.get_match_lobby_options(:'saved')#>>'{match,session,status}'='active'
 and app.get_my_match_overview(false)#>>'{active,id}'=:'saved'
 and app.get_my_match_overview(false)->'lobby'='null'::jsonb
 and app.get_session_state(:'saved')->>'can_set_up_camera'='true'
 and app.get_session_state(:'saved')->>'can_score'='false',
 'started lobby remains readable and resolves to the camera-capable live match');
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000001';
select app.start_frame(gen_random_uuid(),:'saved',3,array[:'organizer',:'opponent']::uuid[],:'organizer')#>>'{frames,0,id}' as frame \gset
select app.complete_frame(gen_random_uuid(),:'saved',4,:'frame',:'organizer',0,0,false,'regular');
select app.finalize_session(gen_random_uuid(),:'saved',5);
select test.ok(app.get_my_match_overview(true)#>>'{latest,session,id}'=:'saved'
 and app.get_my_match_overview(true)#>>array['latest','scores',:'organizer']='1'
 and app.get_my_match_overview(false)->'active'='null'::jsonb,'finish saves the result and clears the active match');
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000002';
select test.ok(app.get_my_match_overview(false)='{"active":null,"lobby":null,"latest":null}'::jsonb,
 'finalized match clears the participant return destination');
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000001';

select app.create_match_night(gen_random_uuid(),'Removal lobby','UTC')->>'session_id' as removal_lobby \gset
select app.update_match_lobby(gen_random_uuid(),:'removal_lobby',1,'established_opponent',:'opponent');
select app.update_match_lobby(gen_random_uuid(),:'removal_lobby',2,'remove',:'opponent');
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000002';
select test.ok(app.get_my_match_overview(false)->'lobby'='null'::jsonb,'removed participant loses the lobby return destination');
select test.denied(format('select app.get_match_lobby_options(%L)',:'removal_lobby'),'42501','removed participant cannot reopen the lobby directly');
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000001';
select app.update_match_lobby(gen_random_uuid(),:'removal_lobby',3,'cancel',null);

select gen_random_uuid() as create_op, gen_random_uuid() as abandoned_op, gen_random_uuid() as frame_op \gset
select app.create_match_night(:'create_op','Discarded hall','UTC')->>'session_id' as abandoned \gset
select app.get_match_join_link(:'abandoned') as abandoned_token \gset
select app.update_match_lobby(gen_random_uuid(),:'abandoned',1,'established_opponent',:'opponent');
select app.start_match_night(gen_random_uuid(),:'abandoned',2,:'organizer');
select app.start_frame(gen_random_uuid(),:'abandoned',3,array[:'organizer',:'opponent']::uuid[],:'organizer')#>>'{frames,0,id}' as discard_frame \gset
select app.complete_frame(:'frame_op',:'abandoned',4,:'discard_frame',:'opponent',0,0,false,'regular');
select test.ok((app.get_session_state(:'abandoned')->>'can_abandon')::boolean,'independent organiser can abandon');
select test.denied(format('select app.remove_match(gen_random_uuid(),%L,4,%L)',:'abandoned','abandon'),'40001','stale revision cannot discard a match');

set request.jwt.claim.sub='27000000-0000-0000-0000-000000000002';
select test.ok(app.get_my_match_overview(false)#>>'{active,id}'=:'abandoned'
 and app.get_session_state(:'abandoned')->>'can_abandon'='false','participants can resume viewing without removal authority');
select test.denied(format('select app.remove_match(gen_random_uuid(),%L,5,%L)',:'abandoned','abandon'),'42501','participant cannot discard results');
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000003';
select test.ok(app.get_my_match_overview(true)='{"active":null,"lobby":null,"latest":null}'::jsonb,'outsider has no access');
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000001';
select app.remove_match(:'abandoned_op',:'abandoned',5,'abandon');
select test.ok(app.remove_match(:'abandoned_op',:'abandoned',5,'abandon')->>'removed'='true'
 and app.get_match_removal(:'abandoned')->>'mode'='abandon'
 and app.lookup_operation_receipt(:'abandoned_op')#>>'{saved,entity_id}'=:'abandoned','removal is idempotent and recoverable');
select test.denied(format('select app.create_match_night(%L,%L,%L)',:'create_op','Discarded hall','UTC'),'55000','old create retry cannot reopen the discarded match');
select test.ok(app.lookup_operation_receipt(:'frame_op')->>'status'='not_confirmed'
 and app.get_my_match_overview(true)#>>'{latest,session,id}'=:'saved'
 and app.get_my_match_overview(true)->'active'='null'::jsonb
 and app.get_my_player_stats()->>'nights'='1','discarded results do not appear in Home or statistics');
set request.jwt.claim.sub='27000000-0000-0000-0000-000000000002';
select test.ok(app.get_my_match_overview(false)='{"active":null,"lobby":null,"latest":null}'::jsonb,
 'abandonment clears the participant return destination');
select test.denied(format('select app.get_match_removal(%L)',:'abandoned'),'42501','participant cannot read the removal receipt');
reset role;
select test.ok(not exists(select 1 from app.match_sessions where id=:'abandoned')
 and not exists(select 1 from app.frames where session_id=:'abandoned')
 and not exists(select 1 from private.match_join_links where session_id=:'abandoned')
 and exists(select 1 from app.frames where session_id=:'saved'),'discard removes the match, frames and join link and preserves the finished night');

-- Legacy matches still resume and provide the latest result to linked players.
insert into private.player_account_links(player_id,user_id,verified_by,verification_reference)
values('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001',
 '20000000-0000-0000-0000-000000000001','synthetic lifecycle test');
set role authenticated;
set request.jwt.claim.sub='20000000-0000-0000-0000-000000000001';
select app.start_session(gen_random_uuid(),'10000000-0000-0000-0000-000000000001',
 '40000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001',
 array['30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000002']::uuid[],
 '30000000-0000-0000-0000-000000000001')#>>'{session,id}' as legacy \gset
select test.ok(app.get_my_match_overview(true)#>>'{active,id}'=:'legacy'
 and app.get_my_match_overview(true)#>>'{latest,session,id}' is not null,'legacy active match and completed history remain visible');
reset role;
