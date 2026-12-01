# Play Together

**Approved product direction. Next milestone, ahead of Shots-first video architecture.** The implementation sequence and data model below are proposals. This assessment is based on repository code and migrations. It does not establish current production account links or memberships.

## Product direction

Every registered player can organise a match night without first joining or creating a group. A mobile-first lobby shows tonight’s roster, venue and first breaker. The organiser can share one join link with previous opponents or new players by QR, share sheet, mail or copy, and add guests. Joining requires a verified, linked account and server authorisation. Guests can securely claim their history after registering. Starting the night locks the roster. Participants get their own history, statistics, rivalries and authorised recordings without access to unrelated matches.

## Baseline before Phase 2

- **First sign-in.** Auth supports email/password and Google. A user with a verified email and no identity conflict gets a durable sporting player UUID, an account link and an automatically created private “Pool matches” group they own. If profile metadata lacks a usable name, Pule prompts for one. An existing identity link is reused. Claim evidence or an outstanding invitation can route the user to claim their existing identity before setup. Home starts empty. Play can add an email-backed guest and select a venue and breaker, but it cannot invite an arbitrary registered player into tonight’s roster.
- **Sean and Alan.** There is no dependable independent path if Alan is visible only in Donal’s context or is solely a registered player elsewhere. Sean must first have his own linked account, and both player IDs must already be visible to him through contexts he can score in. If an exact Sean–Alan matchup already exists, he must also be authorised to score in it. If he satisfies those prerequisites, he can start without Donal. Otherwise the current flow cannot add Alan or bypass the existing group. Adding a duplicate guest is not a solution. The older identity deployment note records Sean as unlinked at that time, which does not prove his current status.
- **Match creation.** Play already has roster, venue, standard rules and breaker selection. `resolve_matchup` resolves the exact set of visible player IDs to a group. Sessions, group-player rows, venues and rule versions share that group scope, and scoring requires a group role. The registered-matchup integrity check enforces the exact roster. The start command, persisted participant records, revision checks and operation receipts supply the foundation for locking the roster and keeping retries safe.
- **Invites and claims.** Current Account invitations require a verified, linked owner/admin who plays in the existing matchup. A recipient-bound, hashed, expiring, revocable token claims the specified player identity and can grant scorer membership in that group. The UI creates a private copyable link and sends no email. Guest creation currently requires an email and checks for duplicates. The Google claim prompt also requires a unique unlinked identity, verified email and a live authorised invitation. These are useful safeguards, but the existing invitation grants group-level rights and is not a lobby invitation.
- **Access and derived data.** History and session reads are group-scoped. `session_visible` also gates published replay storage access and shot metadata. My Stats and Rivalries already reuse identity-linked participant summaries, but those summaries still depend on group/import visibility. My Replays additionally filters by the uploader of the exact object, so it is not itself a complete participant replay library. Read access to published clips must stay separate from upload, source access, deletion and shot-review privileges.

Repository references: [onboarding](../supabase/migrations/202611080001_automatic_player_identity.sql), [matchup resolution](../supabase/migrations/202611040003_automatic_matchups.sql), [identity invitations](../supabase/migrations/202611050001_player_identity.sql), [guest claims](../supabase/migrations/202611050002_guest_email_required.sql), [Play setup](../src/features/connected/SetupViews.tsx), [session access](../supabase/migrations/202611030001_foundation.sql), [replay storage policies](../supabase/migrations/202611100001_frame_replays.sql), [My Replays scope](../supabase/migrations/202611230002_my_replays_uploader.sql).

## Architectural decision before deployment

**The original Phase 2 is superseded.** Commit `3617bfc` is a local proof that a verified, linked player can start separately with already selectable opponents. It leaves the group authorization model intact and adds a personal setup mapping and organiser-specific duplicates of canonical roster groups. It still cannot bring two unrelated new accounts together or give an accepted participant a private view of just that night. Keep the onboarding guidance, verified linking, and tested use of existing scoring and recovery. Replace the new setup mapping and roster-group fallback in the release candidate. Do not apply the superseded `202611300001_independent_player_onboarding.sql` migration from that commit. Self-initialization already provisions a private origin group on the existing schema. Remove that dependency as part of the new model, leaving existing origin evidence intact.

| Approach | Trade-off |
| --- | --- |
| Extend the existing model | Fastest initially, but creating or sharing a group per roster makes membership do double duty as participation, repeats venue and rules setup, and risks exposing unrelated history. |
| Selectively refactor around match-level access | Recommended. Keep sporting IDs, match and frame IDs, scoring commands, revision control and replay objects. Decouple new nights from required group context and move new-night authorization to the match. Requires deliberate work on composite foreign keys and read policies. |
| Build a separate replacement match model | Clean schema in isolation, but splits scoring, media and analytics across two systems or requires a risky bulk migration. Reconsider only if the selective path cannot preserve data integrity without sustained dual writes. |

### Target data and permission model

- **Account and sporting player.** Auth establishes who is signed in. A verified account link establishes which durable player UUID represents them. Guest players have the same sporting IDs and can appear in multiple nights before claiming. Preserve the current unique account/player links and verified-email checks. Decouple provisioning a player's identity from creating a community. Preserve existing origin and verification evidence as provenance.
- **Match night.** One stable match ID from draft lobby through completion. Store an organiser account, match state and revision, venue (or the approved venue snapshot), applicable rule version and first breaker. Group or league association is optional context. It does not confer access to a private new night. Rules and venue references for independent play need a scope that does not require membership. Preserve historical venue names, timezones and rule provenance. Keep league and venue-hosted competition behaviour out of this milestone.
- **Roster and roles.** One participant row per match/player UUID, with order and participation status before start. The organiser manages the lobby and normally scores, with explicit match-scoped scorer and amendment permissions. A participant gets read access via their own verified identity and roster row. A separate organiser relationship allows future non-playing organisers without making them appear in sporting stats. No permanent friendship, scorer role or account linkage arises from playing together.
- **Previous opponents.** Derive a deduplicated list of player UUIDs from the caller's authorised co-participation history. This is a shortcut to add a player who has granted permission or to share the join link. Shared history grants no permission by itself and exposes no email, other groups or matches.
- **Guest claims.** Reuse private claim evidence, verified recipient identity, authorised sponsorship and transactional uniqueness. Claim the existing UUID so all eligible history follows it. Deduplicate by trusted evidence, never display names. If an account is already linked or evidence conflicts, retain both identities and use a reviewed resolution with an audit trail. Keep guest claiming distinct from joining tonight's lobby. Existing verified-email guest handling is a viable first release baseline.

Use a central match-read predicate in RLS, snapshot and history RPCs, stats, replay metadata, shots and signed-URL issuance. Keep uploader controls, source objects, shot editing and scoring mutations behind separate checks. Apply existing membership, import, scoring and replay permissions to legacy records. My Replays can retain its uploader-management semantics while participant replay discovery comes through authorised match history. Existing reads to assess include [session visibility and composite keys](../supabase/migrations/202611030001_foundation.sql), [scoring commands](../supabase/migrations/202611030003_rotating_players.sql) and [personal summaries](../supabase/migrations/202611050004_personal_performance.sql).

### Lobby, join link and match lifecycle

1. A verified player opens or resumes a mobile-first draft with roster, recent opponents, venue, first breaker and guest controls.
2. Add player opens one reusable lobby-scoped join link. QR, native sharing, email and copying distribute the same credential. Sharing creates no invitation, approval request or recipient record. Keep secrets out of logs and analytics.
3. A signed-out visitor sees only the organiser, venue and match status. The same-origin join route survives sign-in, registration and same-browser email verification. On another browser, reopen the original link after confirming the account.
4. **Join match night** immediately adds the verified, linked player to the existing lobby. Retries return the same destination and reuse the same roster entry. Only authorised participants can view the full roster. The organiser can remove a player before start, after which that player cannot rejoin from the link.
5. Join, roster changes and Start serialize on the match row. Starting or discarding the lobby closes the link to new participants and erases recoverable token entropy. Confirmed participants can still follow the link to their current match state, subject to the usual session permission check. Starting preserves the match ID and locks the roster.

### Shared live match

Use the existing Supabase client and consider private database-originated Realtime Broadcast on a match-specific topic. The current connected scoring route loads server state and handles scoring receipts. It does not itself subscribe participants to shared lobby or frame changes. Broadcast lightweight state or revision notifications only, with channel authorization scoped to the match. Refetch an authorised snapshot on initial entry, notification, reconnect, focus and on revision gaps, and fall back to bounded refresh when the stream is unavailable. Treat the database as authoritative, including after access changes, without assuming channel revocation is instantaneous. [Supabase Realtime database changes](https://supabase.com/docs/guides/realtime/subscribing-to-database-changes) · [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization)

Participants on their devices see lobby updates and transition automatically to a read-only live view with score, current frame, breaker and progress. Refresh and reconnect resolve against the current match status. Scoring, corrections and finalisation still use existing command, revision and recovery patterns with explicit scorer checks. Other participants can put their phones away after joining. Their devices never gate progression during play.

### Revised implementation and migration sequence

1. **Schema and permissions first.** Agree the match/identity/community split and explicit permissions. Preserve the existing IDs by adding relations and moving new-night references away from mandatory group composite keys with validated match-level constraints. Keep a clear legacy permission branch for existing records and avoid a parallel writable scoring engine. Reconcile history, analytics and replay object access against representative legacy records before enabling independent writes. No bulk relinking, reclassification, recording moves or permission expansion for legacy rows.
2. **Revise onboarding and deliver the draft lobby.** Replace Phase 2's local group fallback with account-linked provisioning and match-scoped setup. Reuse login, verified claims, venue/rules selection and scoring recovery. Ship organiser/guest play behind a staged rollout after proving that new and existing accounts can start independently without lineage or permission changes.
3. **Add shared joining and live viewing.** Deliver the reusable join link and resume deep links, then authorised Realtime snapshots and participant history, insights and media access. Validate two new accounts meeting, regular opponents rematching with separate roster consent, a player organising across different groups, multiplayer scored on one phone, and a guest later claiming multiple nights. Exercise link forwarding, concurrent join/start, duplicate retries, unauthorised reads and reconnect. Keep historical and current media contracts intact.
4. **Roll out after parity and access checks.** Verify legacy imports, multiple communities, scoring and recording compatibility before switching defaults. Stage behind a release gate so new writes can be disabled without reverting legitimate new matches. Defer league administration, non-playing organiser UX and venue competitions while keeping the model compatible with them.

### Approved product decisions

- One reusable join link per open lobby replaces the approval-based design. The verified player explicitly joins and enters the lobby immediately. Before joining they see only organiser, venue and status. The organiser can remove players before starting. Joining grants no other resources or scoring privileges.
- The organiser is the default scorer and can delegate to an authorised participant. Other participants can follow play with read-only access.
- The organiser or a separately authorised amendment role may correct completed results. Keep an audit trail and show corrections to participants.
- Match participation grants access to associated published recordings and shots only where recording consent and privacy controls permit it. It does not grant upload, review, deletion or source-object access.
- Claims require verified ownership or explicit authorisation. Leave ambiguous claims unresolved without merging sporting identities.

### Revised Phase 2 delivery

The local [match-night foundation migration](../supabase/migrations/202611300001_match_night_foundation.sql)
replaces the unpublished same-version migration from `3617bfc`. Verify that
the old migration has never been applied before using this release. Existing
groups, identities, fixture times, recordings and permission branches are
retained. New verified identities use no setup group. Existing verified
guest claims and historic links continue to work.

New independent nights use the existing session ID from draft to completion.
They use a venue name and timezone snapshot, shared verified standard rules,
explicit roster rows and the existing assigned scorer field. Community
association can be added separately from permission scope. Start, guest
creation and scoring use the same database row and revision. The roster
trigger rejects changes after start. The existing engine handles frame
scoring, audits, completion and recovery. Read-only participants use the
same authorised snapshot, while scoring delegation is a match-scoped RPC
and completed amendments use separate permission. Personal Stats and
Rivalries can read completed independent results using the existing
calculations.

The foundation includes private per-frame consent and read gates for replay
metadata, private objects, calibration and shots. Existing recording
workflows remain group-backed. Independent upload reservations stay closed
until consent capture and upload, processing and revocation are wired end
to end. Existing signed links retain their existing expiry behaviour.
Group-free guests have a permanent UUID and private email evidence. Their
new claim authorisation flow is deferred, with ambiguous claims held rather
than duplicating identities.

The shared lobby and invitations, participant history discovery in the UI,
delegation and amendment controls, and live synchronisation are deferred.
Local database coverage simulates a trusted accepted roster entry and
consent. It does not represent an implemented join or consent workflow.
Production applied the revised Phase 2 migration and serves `7b6aad2`.
The prior migration was absent from the production ledger before deployment,
and its setup-context table and RPC remain absent.

### Phase 3 delivery — Persistent pre-match lobby

Deployed from `45d72c5` with migration `202611300002`. Play opens or resumes the organiser’s one open draft.
The lobby URL is `#/play/night/<match-id>` and remains a valid entry after
start, when it opens the same match's scoring view. Sign-in and same-browser
confirmation preserve this allowlisted destination. Future invitations can
land here after their own server-authorised acceptance.

The roster marks the organiser and distinguishes registered players and guests.
The organiser can create email-backed unclaimed guests, reuse eligible guests
from authorised history or their own previous drafts, remove players, add or
reuse a venue, and select the first breaker. A prior match grants no permission
to add a registered opponent. That requires invitation acceptance in the next
phase. Independently created guest claims are still deferred.

The match row stores draft settings. Changes use the current revision and
actor-owned operation receipts. Start uses existing scoring recovery, checks
venue, roster and breaker under the match lock, and locks the roster. Discarded
drafts have no sporting result and disappear from Play. The organiser can
resume independent or legacy live matches from Play.

[202611300002_persistent_match_lobby.sql](../supabase/migrations/202611300002_persistent_match_lobby.sql)
was applied after confirming no duplicate open independent drafts.
The public Cloudflare Pages build serves the Phase 3 lobby.

### Historical Phase 4 delivery — Superseded approval-based invitations

Production serves commit `12c4944` from `https://pule-app.pages.dev/`. The Add
player panel offers a QR code, native link
sharing with a copy fallback, targeted email links and invitations for
previous registered opponents derived from authorised history. Existing
guest choices remain available. QR codes are generated on-device with the
MIT-licensed `qrcode-generator` package. There is no direct match-invitation
email sender. The targeted flow opens a prefilled message in the organiser’s
email app and also offers a copyable link.

Each single-use invitation expires after 24 hours and stores only a hash of
its random secret. Open links need a join request and organiser approval.
Email targets must match the verified account email. Previous-opponent
targets are bound to the linked sporting player. Possession of an unused
link reveals only organiser name, venue and match status. The intended
participant gains roster access after acceptance and any required approval.
A reopened accepted link leads the authorised participant to the current
match state.

Acceptance, approval and Start serialize on the same match row. Retries are
idempotent and roster entries are unique. A cancelled or started lobby denies
new join requests and approvals. The organiser can approve or decline a join
request and revoke pending invitations. Short foreground refresh checks update
the organiser’s requests and waiting recipients without live scoring sync.
The allowlisted invite destination survives sign-up, same-browser confirmation
and OAuth. If confirmation is completed elsewhere, reopen the original
invitation in the browser where you sign in.

[202611300003_match_night_invitations.sql](../supabase/migrations/202611300003_match_night_invitations.sql)
was applied in production and the migration ledger is up to date. Cloudflare
Pages reported a successful deployment. The existing anonymous Storage fence
continues to deny writes.

A signed-out Chrome smoke check confirmed the live lobby route requires
sign-in and the live Supabase preview safely rejects an unknown invitation.
The deployed lobby builds links from the browser origin. With a synthetic
preview and the provider handoff intercepted, the production client used
`https://pule-app.pages.dev/` as its OAuth callback and retained the original
invitation route in same-browser storage. No production match, invitation
or account was created during the check.

Physical-device acceptance remains open for scanning a QR code on a second
phone, native share and copy fallback, opening and sending the targeted
invite in a mail app, and completing actual sign-in or registration and
returning to the correct lobby. Also verify organiser approval and the
waiting recipient’s transition on two devices. Independent guest claiming,
full live synchronisation, scorer delegation UI and recording uploads
remain deferred.

### Historical production feedback — Direct lobby and clearer invitations

Physical testing on `12c4944` found an extra setup screen, two outstanding
entries after opening the QR twice, and background scrolling behind Add player.

Play and Start a new match now open the persistent lobby directly. In-progress
matches remain reachable from the lobby, including when an unfinished scoring
action needs recovery. New drafts default to the most recent recorded venue
from authorised completed play. Existing drafts keep their saved choices, and
first-time players still choose a venue.

The lobby suggests up to three registered opponents. Suggestions prioritise
matches played together in the last 90 days and exclude confirmed players.
More suggestions remain in Add player. Every registered opponent still needs
to accept their invitation.

QR and Share use one unclaimed, unexpired open link for the same draft,
including across devices. Only the verified organiser can retrieve it.
Acceptance still uses the token hash and requires approval. The migration
keeps private entropy for reuse and clears it when the link is claimed or
revoked. Expired entropy is cleared on the next open. Older links remain
valid until their original expiry or revocation. The lobby shows join
requests and targeted invitations. Unused open links can be revoked from
Add player.

The Add player dialog freezes the background while keeping its own content
scrollable. Closing it restores the previous page position.

Migration [202611300004_lobby_invitation_refinement.sql](../supabase/migrations/202611300004_lobby_invitation_refinement.sql)
supports open-link reuse, opponent ranking and venue defaults. Physical
rechecks remain open for repeated QR/share openings, second-phone scanning
and approval, recent-opponent invitations, direct lobby and active-match
recovery, and dialog scrolling and position restoration on mobile.

### Simplified join links — Current design

This supersedes targeted invitations, pending invitations, join requests,
and approval, decline and revocation workflows from `12c4944` and `c84d6f5`.
Direct lobby access, recent opponents, draft venue defaults and dialog scroll
locking remain. Recent opponents open the same share controls, and guest
fields are behind Add a guest. Email opens the organiser’s mail app with
the join link and no preselected recipient.

[202611300005_reusable_match_join_links.sql](../supabase/migrations/202611300005_reusable_match_join_links.sql)
adds one private credential per match, produced on demand for the verified
organiser, and records pre-start removals. Old invitation records are kept
for compatibility only. An already accepted legacy link can still resume
the same authorised participant's match. All other legacy links are closed
and need replacing with the new join link. Cached clients may need to
refresh after rollout.

Physical checks remain for scanning the same QR from multiple phones,
sharing and email, actual sign-in or registration and returning to the
correct lobby, and blocking a removed player on a second device. Full live
synchronisation, independent guest claims and independent recording uploads
remain outside this change.

### Direct Add for established opponents

A verified participant can allow the organiser in a shared draft to add them
to future match nights. The permission applies to that organiser and sporting
identity and can be removed in Account under **Playing permissions**. It does
not grant scorer rights, group membership or access to other matches. Legacy
group roles and identity claims retain their original scope. They are not
converted into independent playing permissions.

Recent opponents with an active grant show **Add**. The existing lobby
transaction validates the grant, adds one roster entry and preserves start
locking and retry behaviour. Other opponents can join by the reusable link.
The organiser can remove directly added players while the draft is open.
A revoked grant blocks future additions. Already saved rosters and sporting
results remain intact.

Completed independent nights appear in each registered participant’s
**My history** and use the existing personal statistics calculations. A
directly added player does not need to open the lobby or use a second phone
for the result to count.

[202611300006_established_opponent_permissions.sql](../supabase/migrations/202611300006_established_opponent_permissions.sql)
adds the scoped grant and a bounded read of independent results. Physical
checks remain for granting once, adding from another phone on a later night,
viewing that night in My history, and revoking in Account.
