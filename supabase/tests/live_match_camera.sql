insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at)
select ('28000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 'camera'||n||'@example.invalid',now(),now()-interval '1 hour' from generate_series(1,3)n;
insert into auth.identities(user_id,provider,identity_data)
select id,'email',jsonb_build_object('email',email,'email_verified',true) from auth.users
where id::text like '28000000%';

select gen_random_uuid() as device, gen_random_uuid() as second_device \gset
select test.ok(not has_function_privilege('anon','app.match_camera_heartbeat(uuid,uuid,text,uuid)','execute')
 and not has_function_privilege('anon','app.request_match_camera_frame(uuid,uuid,uuid)','execute')
 and not has_table_privilege('authenticated','private.match_camera','select'),'camera transport has no anonymous or direct table access');
set role authenticated;
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000001';
select app.initialize_my_player(gen_random_uuid(),'Scorer')->>'id' as scorer \gset
select app.create_match_night(gen_random_uuid(),'Camera hall','UTC')->>'session_id' as night \gset
select app.get_match_join_link(:'night') as token \gset
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000002';
select app.initialize_my_player(gen_random_uuid(),'Camera player')->>'id' as player \gset
select app.accept_match_invite(:'token');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000001';
select app.start_match_night(gen_random_uuid(),:'night',2,:'scorer');
select test.denied(format('select app.match_camera_heartbeat(%L,%L,%L,null)',:'night',:'device','ready'),'42501','controller cannot report camera status');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000003';
select test.denied(format('select app.match_camera_heartbeat(%L,%L,%L,null)',:'night',:'device','ready'),'42501','outsider cannot join camera transport');
select test.denied(format('select app.get_match_camera(%L)',:'night'),'42501','outsider cannot read camera state');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000002';
select test.ok(app.get_my_match_overview(false)#>>'{active,id}'=:'night'
 and app.get_session_state(:'night')->>'can_set_up_camera'='true'
 and app.get_session_state(:'night')->>'can_score'='false','linked participant can resume the night and set up a camera');
select test.ok(app.match_camera_heartbeat(:'night',:'device','ready',null)->>'state'='connected','camera claims a lease');
select test.ok(app.match_camera_heartbeat(:'night',:'second_device','ready',null)->>'state'='occupied','second tab cannot replace a live camera');
select test.denied(format('select app.match_camera_heartbeat(%L,%L,%L,%L)',:'night',:'device','recording',gen_random_uuid()),'22023','camera cannot report an unrequested frame');

set request.jwt.claim.sub='28000000-0000-0000-0000-000000000001';
select app.start_frame(gen_random_uuid(),:'night',3,array[:'scorer',:'player']::uuid[],:'scorer')#>>'{frames,0,id}' as frame \gset
select test.ok(not app.request_match_camera_frame(:'night',:'second_device',:'frame')
 and not app.request_match_camera_frame(:'night',:'device',gen_random_uuid())
 and app.request_match_camera_frame(:'night',:'device',:'frame'),'only the leased camera and an exact active frame can be selected');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000002';
select test.denied(format('select app.request_match_camera_frame(%L,%L,%L)',:'night',:'device',:'frame'),'42501','camera participant cannot issue requests');
select test.ok(app.match_camera_heartbeat(:'night',:'device','recording',:'frame')->>'frame_id'=:'frame','camera receives and reports exact frame');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000001';
select test.ok(app.get_match_camera(:'night')->>'state'='recording','controller sees reported recording state');
select app.complete_frame(gen_random_uuid(),:'night',4,:'frame',:'scorer',0,0,false,'regular');
select test.ok(not app.request_match_camera_frame(:'night',:'device',:'frame'),'completed frame cannot be requested again');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000002';
select test.ok(app.match_camera_heartbeat(:'night',:'device','ready',null)->'frame_id'='null'::jsonb,'completed frame stops the recording');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000001';
select app.start_frame(gen_random_uuid(),:'night',5,array[:'scorer',:'player']::uuid[],:'player')#>>'{frames,1,id}' as omitted \gset
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000002';
select test.ok(app.match_camera_heartbeat(:'night',:'device','ready',null)->'frame_id'='null'::jsonb,'omitting the next frame leaves camera ready');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000001';
select app.complete_frame(gen_random_uuid(),:'night',6,:'omitted',:'scorer',0,0,false,'regular');
select app.finalize_session(gen_random_uuid(),:'night',7);
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000002';
select test.ok(app.match_camera_heartbeat(:'night',:'device','ready',null)->>'state'='closed','finalization closes camera transport');
reset role;

set role authenticated;
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000001';
select app.create_match_night(gen_random_uuid(),'Second camera hall','UTC')->>'session_id' as abandoned \gset
select app.update_match_lobby(gen_random_uuid(),:'abandoned',1,'established_opponent',:'player');
select app.start_match_night(gen_random_uuid(),:'abandoned',2,:'scorer');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000002';
select app.match_camera_heartbeat(:'abandoned',:'device','ready',null);
reset role;
update private.match_camera set expires_at=now()-interval '1 second' where session_id=:'abandoned';
set role authenticated;
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000001';
select test.ok(app.get_match_camera(:'abandoned')->>'state'='disconnected','expired camera is disconnected');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000002';
select test.ok(app.match_camera_heartbeat(:'abandoned',:'second_device','ready',null)->>'state'='connected','a new device can acquire an expired lease');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000001';
select app.remove_match(gen_random_uuid(),:'abandoned',3,'abandon');
set request.jwt.claim.sub='28000000-0000-0000-0000-000000000002';
select test.denied(format('select app.match_camera_heartbeat(%L,%L,%L,null)',:'abandoned',:'second_device','ready'),'42501','abandonment revokes camera access');
reset role;
select test.ok(not exists(select 1 from private.match_camera where session_id=:'abandoned'),'abandonment removes the camera lease');
