-- Synthetic unrelated accounts. No email delivery or production data.
insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at)
select ('22000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
 'invite'||n||'@example.invalid',now(),now()-interval '1 hour' from generate_series(1,5)n;
insert into auth.identities(user_id,provider,identity_data)
select id,'email',jsonb_build_object('email',email,'email_verified',true) from auth.users
where id::text like '22000000%';
set role authenticated;
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000002';
select app.initialize_my_player(gen_random_uuid(),'Recipient')->>'id' as recipient \gset
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000003';
select app.initialize_my_player(gen_random_uuid(),'Other participant');
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000004';
select app.initialize_my_player(gen_random_uuid(),'Declined player');
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000001';
select app.initialize_my_player(gen_random_uuid(),'Organiser')->>'id' as organizer \gset
select app.create_match_night(gen_random_uuid(),'Public hall','UTC')->>'session_id' as night \gset
select app.create_match_invite(:'night',encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),'INVITE2@example.invalid') as targeted \gset
select app.create_match_invite(:'night',encode(sha256(convert_to(repeat('b',64),'UTF8')),'hex')) as open_invite \gset
select app.create_match_invite(:'night',encode(sha256(convert_to(repeat('c',64),'UTF8')),'hex')) as decline_invite \gset
select app.create_match_invite(:'night',encode(sha256(convert_to(repeat('d',64),'UTF8')),'hex')) as revoke_invite \gset
select app.create_match_invite(:'night',encode(sha256(convert_to(repeat('e',64),'UTF8')),'hex')) as expired_invite \gset
select app.create_match_invite(:'night',encode(sha256(convert_to(repeat('f',64),'UTF8')),'hex'),'invite5@example.invalid') as late_invite \gset
select test.ok(app.create_match_invite(:'night',encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),'invite2@example.invalid')=:'targeted','same token and recipient retry reuses invitation');
select app.decide_match_invite(:'night',:'revoke_invite','revoke');
reset role;
update private.match_invitations set expires_at=now()-interval '1 minute' where id=:'expired_invite';

set role anon;
set request.jwt.claim.sub='';
select test.ok(app.preview_match_invite(repeat('a',64))=jsonb_build_object('status','open','match_status','draft','venue','Public hall','organizer','Organiser'),'anonymous preview exposes only limited details');
select test.ok(app.preview_match_invite('invalid')->>'status'='invalid','malformed token rejected');
select test.ok(app.preview_match_invite(repeat('d',64))->>'status'='revoked','withdrawn link is unavailable');
select test.ok(app.preview_match_invite(repeat('e',64))->>'status'='expired','expired link is unavailable');
select test.ok(not app.can_upload_frame_replay('unrelated','',null),'legacy anonymous storage fence still denies writes');
select test.denied($q$select app.get_my_play_nights()$q$,'42501','anonymous callers cannot list match nights');
select test.denied($q$select app.accept_match_invite(repeat('a',64))$q$,'42501','anonymous acceptance denied');
reset role;

set role authenticated;
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000003';
select test.ok(app.accept_match_invite(repeat('a',64))->>'status'='restricted','different verified email cannot accept targeted invitation');
select test.ok(app.accept_match_invite(repeat('e',64))->>'status'='expired','verified account cannot accept expired invitation');
select test.denied(format('select app.get_match_lobby_options(%L)',:'night'),'42501','token knowledge alone does not expose the lobby');
select test.ok(app.accept_match_invite(repeat('b',64))->>'status'='pending','open acceptance waits for approval');
select test.ok(app.accept_match_invite(repeat('b',64))->>'status'='pending','open acceptance retry does not add a participant');
select test.denied(format('select app.get_match_lobby_options(%L)',:'night'),'42501','pending requester does not see the roster');
select test.denied(format('select app.decide_match_invite(%L,%L,%L)',:'night',:'open_invite','approve'),'42501','requester cannot self-approve');
select test.denied('select * from private.match_invitations','42501','authenticated users cannot read invitation metadata directly');

set request.jwt.claim.sub='22000000-0000-0000-0000-000000000002';
select test.ok(app.accept_match_invite(repeat('a',64))->>'match_id'=:'night','targeted verified recipient joins without organiser approval');
select test.ok(app.accept_match_invite(repeat('a',64))->>'match_id'=:'night','targeted acceptance retry restores the same match');
select test.ok(jsonb_array_length(app.get_match_lobby_options(:'night')#>'{match,participants}')=2,'confirmed recipient sees roster, pending requester absent');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,2,%L,null,%L)',:'night','venue','Other hall'),'42501','confirmed participant cannot edit lobby');
select test.denied(format('select app.get_match_invites(%L)',:'night'),'42501','organiser invitation actions and addresses remain private');

set request.jwt.claim.sub='22000000-0000-0000-0000-000000000004';
select test.ok(app.accept_match_invite(repeat('c',64))->>'status'='pending','second open request awaits decision');
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000001';
select test.ok(app.decide_match_invite(:'night',:'open_invite','approve')='accepted','organiser grants pending roster membership');
select test.ok(app.decide_match_invite(:'night',:'open_invite','approve')='accepted','repeated decision has no duplicate side effect');
select app.decide_match_invite(:'night',:'decline_invite','decline');
select test.ok(jsonb_array_length(app.get_match_lobby_options(:'night')#>'{match,participants}')=3,'confirmed roster contains each participant exactly once');
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000004';
select test.ok(app.preview_match_invite(repeat('c',64))->>'status'='declined','declined recipient receives final status');
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000003';
select test.ok(app.preview_match_invite(repeat('b',64))->>'match_id'=:'night','approved recipient is directed into existing lobby');
select test.denied(format('select app.start_match_night(gen_random_uuid(),%L,3,%L)',:'night',:'recipient'),'42501','joining never grants scoring permissions');

set request.jwt.claim.sub='22000000-0000-0000-0000-000000000001';
select app.start_match_night(gen_random_uuid(),:'night',3,:'organizer');
select app.start_frame(gen_random_uuid(),:'night',4,array[:'organizer',:'recipient']::uuid[],:'organizer')#>>'{frames,0,id}' as frame \gset
select app.complete_frame(gen_random_uuid(),:'night',5,:'frame',:'organizer',0,0,false,'regular');
select app.finalize_session(gen_random_uuid(),:'night',6);
select test.ok(app.get_my_performance()#>>'{totals,nights}'='1','invited roster uses existing scoring and statistics');
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000005';
select app.initialize_my_player(gen_random_uuid(),'New player');
select test.ok(app.accept_match_invite(repeat('f',64))->>'status'='closed','newly registered intended recipient cannot join after start');
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000002';
select test.ok(app.preview_match_invite(repeat('a',64))->>'match_status'='finalized','accepted link restores completed match');
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000001';
select app.create_match_night(gen_random_uuid(),null,'UTC')->>'session_id' as next_night \gset
select test.ok(app.get_match_invites(:'next_night')->'opponents' @> jsonb_build_array(jsonb_build_object('id',:'recipient')),'authorised completed match produces previous opponent');
select app.create_match_invite(:'next_night',encode(sha256(convert_to(repeat('1',64),'UTF8')),'hex'),null,:'recipient');
select app.create_match_invite(:'next_night',encode(sha256(convert_to(repeat('9',64),'UTF8')),'hex'));
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000003';
select test.ok(app.accept_match_invite(repeat('1',64))->>'status'='restricted','previous-opponent invite is account-bound');
set request.jwt.claim.sub='22000000-0000-0000-0000-000000000002';
select test.ok(app.accept_match_invite(repeat('1',64))->>'match_id'=:'next_night','previous opponent accepts directly into the new match');
reset role;
select test.ok(not exists(select 1 from app.group_memberships where user_id::text like '22000000%'),'invitations grant no group membership');
