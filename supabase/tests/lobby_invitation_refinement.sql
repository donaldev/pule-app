-- Local synthetic matches only.
insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at)
select ('23000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 'refine'||n||'@example.invalid',now(),now()-interval '1 hour' from generate_series(1,3)n;
insert into auth.identities(user_id,provider,identity_data)
select id,'email',jsonb_build_object('email',email,'email_verified',true) from auth.users
where id::text like '23000000%';
set role authenticated;
set request.jwt.claim.sub='23000000-0000-0000-0000-000000000001';
select app.initialize_my_player(gen_random_uuid(),'Organiser')->>'id' as organiser \gset
select app.create_match_night(gen_random_uuid(),null,'UTC')->>'session_id' as night \gset
select test.ok(app.get_match_lobby_options(:'night')#>'{match,session,venue_name}'='null'::jsonb,'new player has no invented default venue');
select app.update_match_lobby(gen_random_uuid(),:'night',1,'venue',null,'Played hall');
select app.get_open_match_invite(:'night') as first \gset
select test.ok(app.get_open_match_invite(:'night')=:'first','QR and share reuse the same unused token');
select test.ok(jsonb_array_length(app.get_match_invites(:'night')->'invites')=1,'reopening creates no duplicate records');
select test.ok(app.get_match_invites(:'night')#>'{invites,0,unrestricted}'='true'::jsonb,'unused open links are distinguishable from targeted invites');
select app.create_match_invite(:'night',encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex'),'refine3@example.invalid') as targeted \gset
select test.ok(app.get_match_invites(:'night')->'invites' @> jsonb_build_array(jsonb_build_object('id',:'targeted','unrestricted',false)),'targeted invite remains separately visible');
set request.jwt.claim.sub='23000000-0000-0000-0000-000000000002';
select app.initialize_my_player(gen_random_uuid(),'Opponent')->>'id' as opponent \gset
select test.denied(format('select app.get_open_match_invite(%L)',:'night'),'42501','recipient cannot obtain the organiser token');
select test.denied('select * from private.open_match_invite_entropy','42501','private seeds inaccessible to signed-in users');
select test.ok(app.accept_match_invite(:'first')->>'status'='pending','reused token still requires approval');
set request.jwt.claim.sub='23000000-0000-0000-0000-000000000001';
select (app.get_match_invites(:'night')->'invites'->0->>'id') as request_id \gset
select test.ok(app.get_match_invites(:'night')#>>'{invites,0,state}'='requested','join requests sort ahead of outstanding links');
select app.get_open_match_invite(:'night') as second \gset
select test.ok(:'first'<>:'second','claimed token is not issued to another player');
select app.decide_match_invite(:'night',:'request_id','approve');
select app.start_match_night(gen_random_uuid(),:'night',3,:'organiser');
select test.denied(format('select app.get_open_match_invite(%L)',:'night'),'55000','started night cannot issue or recover open tokens');
select app.start_frame(gen_random_uuid(),:'night',4,array[:'organiser',:'opponent']::uuid[],:'organiser')#>>'{frames,0,id}' as frame \gset
select app.complete_frame(gen_random_uuid(),:'night',5,:'frame',:'organiser',0,0,false,'regular');
select app.finalize_session(gen_random_uuid(),:'night',6);
select app.create_match_night(gen_random_uuid(),null,'UTC')->>'session_id' as next_night \gset
select test.ok(app.get_match_lobby_options(:'next_night')#>>'{match,session,venue_name}'='Played hall','new lobby defaults to most recent authorised venue');
select app.update_match_lobby(gen_random_uuid(),:'next_night',1,'venue',null,'My draft venue');
select test.ok(app.create_match_night(gen_random_uuid(),null,'UTC')->>'session_id'=:'next_night','existing draft is resumed directly');
select test.ok(app.get_match_lobby_options(:'next_night')#>>'{match,session,venue_name}'='My draft venue','opening preserves edited venue');
select test.ok(app.get_match_invites(:'next_night')->'opponents' @> jsonb_build_array(jsonb_build_object('id',:'opponent')),'recent confirmed opponent is suggested for a new lobby');
select app.get_open_match_invite(:'next_night') as expiring \gset
reset role;
update private.match_invitations set expires_at=clock_timestamp()-interval '1 second' where token_hash=encode(sha256(convert_to(:'expiring','UTF8')),'hex');
set role authenticated;
select test.ok(app.get_open_match_invite(:'next_night')<>:'expiring','expired token is replaced');
select test.ok(app.preview_match_invite(:'expiring')->>'status'='expired','expired link cannot be renewed by opening QR');
select app.get_open_match_invite(:'next_night') as before_revoke \gset
select app.decide_match_invite(:'next_night',(app.get_match_invites(:'next_night')#>>'{invites,0,id}')::uuid,'revoke');
select test.ok(app.preview_match_invite(:'before_revoke')->>'status'='revoked','revoked open token cannot be accepted');
set role anon;
select test.denied(format('select app.get_open_match_invite(%L)',:'next_night'),'42501','anonymous caller cannot retrieve an open token');
reset role;
