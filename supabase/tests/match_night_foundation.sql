-- Local synthetic records. Registered roster entry simulates the future
-- authorised acceptance transaction. No invitation or consent mutation API.
insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at)
select n, email, now(), now()-interval '1 hour' from (values
 ('21000000-0000-0000-0000-000000000001'::uuid,'organizer@example.invalid'),
 ('21000000-0000-0000-0000-000000000002'::uuid,'participant@example.invalid'),
 ('21000000-0000-0000-0000-000000000003'::uuid,'outsider@example.invalid')
) a(n,email);
insert into auth.identities(user_id,provider,identity_data)
select id,'email',jsonb_build_object('email',email,'email_verified',true) from auth.users
where id::text like '21000000%';
create table test.foundation_before as select
 (select count(*) from app.groups) as groups,
 (select md5(string_agg(to_jsonb(s)::text,',' order by id)) from app.match_sessions s) as sessions;
grant select on test.foundation_before to authenticated;
set role authenticated;
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000002';
select app.initialize_my_player(gen_random_uuid(),'Same name')->>'id' as participant \gset
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000001';
select gen_random_uuid() as identity_op, gen_random_uuid() as create_op, gen_random_uuid() as guest_op, gen_random_uuid() as start_op \gset
select app.initialize_my_player(:'identity_op','Same name')->>'id' as organizer \gset
select test.ok(:'participant'<>:'organizer','equal names never merge sporting identities');
select test.ok(app.get_my_player_initialization()->'group_id'='null'::jsonb,'new identities require no group');
select test.ok(app.lookup_operation_receipt(:'identity_op')->>'status'='confirmed_committed','group-free identity operation is recoverable');
select app.create_match_night(:'create_op','Local hall','UTC')->>'session_id' as match_id \gset
select test.ok(app.create_match_night(:'create_op','Local hall','UTC')->>'session_id'=:'match_id','creation retries return one match ID');
select test.denied(format('select app.start_match_night(gen_random_uuid(),%L,1,%L)',:'match_id',:'organizer'),'23514','a one-person roster cannot start');
select app.add_match_guest(:'guest_op',:'match_id',1,'Guest','guest@example.invalid')->>'player_id' as guest \gset
select test.ok(app.add_match_guest(:'guest_op',:'match_id',1,'Guest','guest@example.invalid')->>'player_id'=:'guest','guest retry preserves identity and roster');
select test.denied(format('select app.add_match_guest(gen_random_uuid(),%L,2,%L,%L)',:'match_id','Imposter','participant@example.invalid'),'23505','cannot create duplicate guest using registered email');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000002';
select test.denied(format('select app.get_session_state(%L)',:'match_id'),'42501','unjoined player cannot preview full roster');
reset role;
insert into app.session_participants(session_id,player_id,side) values(:'match_id',:'participant',3);
set role authenticated;
select test.ok(jsonb_array_length(app.get_session_state(:'match_id')->'participants')=3,'authorised participant sees the shared draft');
select test.denied(format('select app.start_match_night(gen_random_uuid(),%L,2,%L)',:'match_id',:'participant'),'42501','participant cannot start the match');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000001';
select test.denied(format('select app.start_match_night(gen_random_uuid(),%L,1,%L)',:'match_id',:'organizer'),'40001','stale draft version cannot start');
select app.start_match_night(:'start_op',:'match_id',2,:'organizer');
select test.ok(app.start_match_night(:'start_op',:'match_id',2,:'organizer')#>>'{session,id}'=:'match_id','start retry keeps one match ID');
select test.ok(app.lookup_operation_receipt(:'start_op')->>'status'='confirmed_committed','start has ordinary scoring recovery evidence');
select test.denied(format('select app.add_match_guest(gen_random_uuid(),%L,3,%L,%L)',:'match_id','Late','late@example.invalid'),'55000','start locks roster even for organiser');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000002';
select test.ok((app.get_session_state(:'match_id')->>'can_score')::boolean is false,'participant snapshot is read-only');
select test.denied(format('select app.start_frame(gen_random_uuid(),%L,3,array[%L,%L]::uuid[],%L)',:'match_id',:'organizer',:'participant',:'organizer'),'42501','participant cannot score');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000001';
select test.denied(format('select app.delegate_match_scoring(gen_random_uuid(),%L,3,%L)',:'match_id',:'guest'),'42501','unlinked guest cannot be delegated scoring');
select app.delegate_match_scoring(gen_random_uuid(),:'match_id',3,:'participant');
select test.denied(format('select app.start_frame(gen_random_uuid(),%L,4,array[%L,%L]::uuid[],%L)',:'match_id',:'organizer',:'participant',:'organizer'),'42501','organiser must be the assigned scorer to score');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000002';
select test.ok((app.get_session_state(:'match_id')->>'can_score')::boolean,'delegated participant can score');
select app.start_frame(gen_random_uuid(),:'match_id',4,array[:'organizer',:'participant']::uuid[],:'organizer')#>>'{frames,0,id}' as frame_id \gset
select app.complete_frame(gen_random_uuid(),:'match_id',5,:'frame_id',:'organizer',0,0,false,'regular');
select app.finalize_session(gen_random_uuid(),:'match_id',6);
select test.denied(format('select app.correct_frame(gen_random_uuid(),%L,7,%L,%L,0,0,%L)',:'match_id',:'frame_id',:'participant','No grant'),'42501','scorer role alone cannot amend completed results');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000001';
select app.correct_frame(gen_random_uuid(),:'match_id',7,:'frame_id',:'participant',0,0,'Reviewed winner');
select test.ok(app.get_session_state(:'match_id')#>>'{session,status}'='finalized','audited correction does not reopen the match');
select test.ok(app.get_my_performance()#>>'{totals,nights}'='1','independent night counted once');
select test.ok(jsonb_array_length(app.get_my_frame_summary()->'nights')=1,'frame statistics use the existing engine');
reset role;
select test.denied(format('delete from app.session_participants where session_id=%L and player_id=%L',:'match_id',:'guest'),'55000','database enforces the locked roster');
select test.ok((select groups=(select count(*) from app.groups) from test.foundation_before),'no setup or matchup group provisioned');
select test.ok((select sessions=(select md5(string_agg(to_jsonb(s)::text,',' order by id)) from app.match_sessions s where group_id is not null) from test.foundation_before),'legacy match rows unchanged');
select :'match_id'||'/'||:'frame_id'||'.mp4' as replay_path \gset
insert into app.frame_replays(session_id,frame_id,storage_path) values(:'match_id',:'frame_id',:'replay_path');
insert into storage.objects(bucket_id,name) values('frame-replays',:'replay_path');
set role authenticated;
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000002';
select test.ok(jsonb_array_length(app.get_session_state(:'match_id')->'corrections')=1,'participant sees audited correction');
select test.ok(app.get_my_performance()#>>'{totals,nights}'='1','participant gets personal statistics');
select test.ok(not exists(select 1 from storage.objects where name=:'replay_path'),'participant has no recording access without consent');
select test.ok(app.get_frame_replay_shot_workspace(:'frame_id') is null,'shot workspace cannot bypass consent');
reset role;
insert into private.frame_recording_consents values(:'frame_id',:'organizer'),(:'frame_id',:'participant');
set role authenticated;
select test.ok(exists(select 1 from storage.objects where name=:'replay_path'),'valid participant and consent permit exact published object');
set request.jwt.claim.sub='21000000-0000-0000-0000-000000000003';
select test.denied(format('select app.get_session_state(%L)',:'match_id'),'42501','outsider cannot read the independent match');
select test.ok(not exists(select 1 from storage.objects where name=:'replay_path'),'outsider cannot read consented object');
reset role;
