-- Disposable local fixtures only. Reuse the independent match setup as
-- history to verify previous-guest and venue suggestions.
\ir match_night_foundation.sql

set role authenticated;
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000001';
select gen_random_uuid() as create_draft,gen_random_uuid() as save_venue,gen_random_uuid() as discard \gset
select app.create_match_night(:'create_draft',null,'UTC')->>'session_id' as lobby \gset
select test.ok(app.create_match_night(gen_random_uuid(),null,'UTC')->>'session_id'=:'lobby','another tab opens the same draft');
select test.ok(app.get_match_lobby_options(:'lobby')#>>'{match,session,status}'='draft','same match ID restores draft');
select test.ok(app.get_match_lobby_options(:'lobby')->'venues' ? 'Local hall','venue suggestions use authorised history');
select test.ok((app.get_match_lobby_options(:'lobby')#>'{previous_guests,0,played}')='true'::jsonb,'eligible previous guest comes from completed history');
select app.update_match_lobby(:'save_venue',:'lobby',1,'venue',null,' New hall ');
select test.ok(app.update_match_lobby(:'save_venue',:'lobby',1,'venue',null,'New hall')->>'revision'='2','exact mutation retry is idempotent');
select test.ok(app.get_match_lobby_options(:'lobby')#>>'{match,session,venue_name}'='New hall','saved venue persists');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,1,%L,null,%L)',:'lobby','venue','Stale hall'),'40001','stale revision rejects changes');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,2,%L,%L)',:'lobby','previous_guest',:'participant'),'42501','known registered opponents cannot be added without acceptance');
select app.update_match_lobby(gen_random_uuid(),:'lobby',2,'previous_guest',:'guest');
select app.update_match_lobby(gen_random_uuid(),:'lobby',3,'breaker',:'guest');
select test.ok(app.get_match_lobby_options(:'lobby')#>>'{match,session,initial_breaker_id}'=:'guest','breaker is saved on the draft');
select test.denied(format('select app.start_match_night(gen_random_uuid(),%L,4,%L)',:'lobby',:'organizer'),'40001','start cannot override the stored breaker');
select app.update_match_lobby(gen_random_uuid(),:'lobby',4,'remove',:'guest');
select test.ok(app.get_match_lobby_options(:'lobby')#>'{match,session,initial_breaker_id}'='null'::jsonb,'removing the breaker clears the selection');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,5,%L,%L)',:'lobby','remove',:'organizer'),'42501','organiser cannot remove own identity');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000002';
select test.denied(format('select app.get_match_lobby_options(%L)',:'lobby'),'42501','outsider lacks roster and settings access');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,5,%L)',:'lobby','cancel'),'42501','outsider cannot cancel');
reset role;
insert into app.session_participants(session_id,player_id,side) values(:'lobby',:'participant',2);
set role authenticated;
select test.ok(app.get_match_lobby_options(:'lobby')->'can_manage'='false'::jsonb,'accepted participant sees read-only lobby');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,5,%L,null,%L)',:'lobby','venue','Another hall'),'42501','accepted participant cannot edit draft');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000001';
select app.add_match_guest(gen_random_uuid(),:'lobby',5,'Unplayed guest','unplayed@example.invalid')->>'player_id' as unplayed \gset
select app.update_match_lobby(:'discard',:'lobby',6,'cancel');
select test.ok(app.update_match_lobby(:'discard',:'lobby',6,'cancel')->>'revision'='7','cancel recovery is idempotent');
select test.ok(not exists(select 1 from jsonb_array_elements(app.get_my_play_nights()) n where n->>'id'=:'lobby'),'discarded drafts do not appear in Play');
select test.ok(app.get_my_performance()#>>'{totals,nights}'='1','discarded draft does not enter sporting statistics');
select app.create_match_night(gen_random_uuid(),null,'UTC')->>'session_id' as next_lobby \gset
select test.ok(:'next_lobby'<>:'lobby','a fresh setup gets a new identity only after discard');
select app.update_match_lobby(gen_random_uuid(),:'next_lobby',1,'previous_guest',:'unplayed');
select test.ok(app.get_match_lobby_options(:'next_lobby')#>>'{match,session,venue_name}'='Local hall','next draft defaults to the last authorised venue');
select app.update_match_lobby(gen_random_uuid(),:'next_lobby',2,'venue',null,'Return hall');
select app.update_match_lobby(gen_random_uuid(),:'next_lobby',3,'breaker',:'unplayed');
select test.ok(app.start_match_night(gen_random_uuid(),:'next_lobby',4,:'unplayed')#>>'{session,id}'=:'next_lobby','lobby starts the same match, using the saved venue and breaker');
select test.ok(app.get_match_lobby_options(:'next_lobby')#>>'{match,session,status}'='active','existing lobby route can resume live match');
select test.denied(format('select app.update_match_lobby(gen_random_uuid(),%L,5,%L,%L)',:'next_lobby','remove',:'unplayed'),'55000','after start the draft roster stays locked');
reset role;
