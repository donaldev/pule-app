-- Synthetic authenticated identities with no shared group.
insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at)
select ('24000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 'join'||n||'@example.invalid',now(),now()-interval '1 hour' from generate_series(1,6)n;
insert into auth.identities(user_id,provider,identity_data)
select id,'email',jsonb_build_object('email',email,'email_verified',true) from auth.users
where id::text like '24000000%';
set role authenticated;
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000001';
select app.initialize_my_player(gen_random_uuid(),'Organiser')->>'id' as organizer \gset
select app.create_match_night(gen_random_uuid(),'Pool hall','UTC')->>'session_id' as night \gset
select app.get_match_join_link(:'night') as token \gset
select test.ok(app.get_match_join_link(:'night')=:'token','distributing the same link reuses one credential');
select test.ok(not (app.get_join_lobby_overview(:'night') ? 'invites'),'lobby has no legacy invitation list');
reset role;
select test.ok(not exists(select 1 from private.match_invitations where session_id=:'night'),'link retrieval issues no invitation records');
set role anon;
set request.jwt.claim.sub='';
select test.ok(app.preview_match_invite(:'token')=jsonb_build_object('status','open','match_status','draft','venue','Pool hall','organizer','Organiser'),'signed-out preview is limited');
select test.denied(format('select app.accept_match_invite(%L)',:'token'),'42501','anonymous caller cannot join');
select test.denied(format('select app.get_match_join_link(%L)',:'night'),'42501','anonymous caller cannot retrieve link');
reset role;

set role authenticated;
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000002';
select app.initialize_my_player(gen_random_uuid(),'Joined player')->>'id' as player \gset
select test.denied(format('select app.get_match_lobby_options(%L)',:'night'),'42501','preview does not grant lobby access');
select test.denied(format('select app.get_match_join_link(%L)',:'night'),'42501','only the organiser can retrieve a live token');
select test.ok(app.accept_match_invite(:'token')->>'match_id'=:'night','Join immediately enters the existing lobby');
select test.ok(app.accept_match_invite(:'token')->>'status'='joined','joining again is idempotent');
select test.ok(app.get_match_lobby_options(:'night')#>>'{match,session,revision}'='2','retry does not bump roster revision');
select test.ok(app.get_match_lobby_options(:'night')->'can_manage'='false'::jsonb,'participant cannot manage lobby');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,2,%L,null,%L)',:'night','venue','Other'),'42501','participant cannot edit setup');

set request.jwt.claim.sub='24000000-0000-0000-0000-000000000003';
select app.initialize_my_player(gen_random_uuid(),'Removed player')->>'id' as removed \gset
select test.ok(app.accept_match_invite(:'token')->>'status'='joined','same token can independently admit another player');

-- Archived records simulate production invites from before this migration.
reset role;
insert into private.match_invitations(session_id,organizer_id,token_hash,recipient_email,state,claimant_id,claimant_player_id)
values(:'night','24000000-0000-0000-0000-000000000001',encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),
 'join2@example.invalid','accepted','24000000-0000-0000-0000-000000000002',:'player'),
 (:'night','24000000-0000-0000-0000-000000000001',encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex'),
 'join4@example.invalid','issued',null,null);
set role authenticated;
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000002';
select test.ok(app.preview_match_invite(repeat('a',64))->>'match_id'=:'night','accepted legacy link resumes its own authorised participant');
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000003';
select test.ok(app.preview_match_invite(repeat('a',64))->>'status'='closed','accepted legacy link cannot be reused by a different person');

set request.jwt.claim.sub='24000000-0000-0000-0000-000000000001';
select app.update_match_lobby(gen_random_uuid(),:'night',3,'remove',:'removed');
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000003';
select test.ok(app.accept_match_invite(:'token')->>'status'='closed','removed participant cannot regain access from the same link');
select test.denied(format('select app.get_session_state(%L)',:'night'),'42501','removed participant cannot read the match directly');
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000004';
select app.initialize_my_player(gen_random_uuid(),'Late player');
select test.ok(app.accept_match_invite(repeat('b',64))->>'status'='closed','unused targeted legacy link never becomes an open grant');

set request.jwt.claim.sub='24000000-0000-0000-0000-000000000001';
select app.start_match_night(gen_random_uuid(),:'night',4,:'organizer');
select test.denied(format('select app.get_match_join_link(%L)',:'night'),'55000','organiser cannot recover credentials after start');
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000004';
select test.ok(app.accept_match_invite(:'token')->>'status'='closed','late join rejected after roster locking');
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000002';
select test.ok(app.preview_match_invite(:'token')->>'match_status'='active','confirmed participant can reopen current match');
select test.denied(format('select app.start_frame(gen_random_uuid(),%L,5,array[%L,%L]::uuid[],%L)',:'night',:'organizer',:'player',:'organizer'),'42501','joining never grants scorer rights');
reset role;
select test.ok((select seed_a is null and seed_b is null from private.match_join_links where session_id=:'night'),'locking erases recoverable credential material');
select test.ok(to_regprocedure('app.create_match_invite(uuid,text,text,uuid)') is null
 and to_regprocedure('app.decide_match_invite(uuid,uuid,text)') is null,'retired issuance and approval RPCs are gone');
select test.ok(not exists(select 1 from app.group_memberships where user_id::text like '24000000%'),'joining never creates group memberships');

set role authenticated;
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000001';
select app.create_match_night(gen_random_uuid(),null,'UTC')->>'session_id' as cancelled \gset
select app.get_match_join_link(:'cancelled') as cancelled_token \gset
select app.update_match_lobby(gen_random_uuid(),:'cancelled',1,'cancel');
select test.ok(app.preview_match_invite(:'cancelled_token')->>'status'='closed','discarding closes the credential');
select app.create_match_night(gen_random_uuid(),'Concurrent hall','UTC');
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000005';
select app.initialize_my_player(gen_random_uuid(),'Concurrent player one');
set request.jwt.claim.sub='24000000-0000-0000-0000-000000000006';
select app.initialize_my_player(gen_random_uuid(),'Concurrent player two');
reset role;
