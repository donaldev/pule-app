# Play Together

**Approved product direction. Next milestone, ahead of Shots-first video architecture.** The implementation sequence and data model below are proposals. This assessment is based on repository code and migrations. It does not establish current production account links or memberships.

## Product direction

Every registered player can organise a match night without first joining or creating a group. A mobile-first lobby shows tonight’s roster, venue and first breaker. The organiser can select previous opponents, invite registered or new players by QR code, email or link, and add guests. Invitations require server-side authorisation. Guests can securely claim their history after registering. Starting the night locks the roster. Participants get their own history, statistics, rivalries and authorised recordings without access to unrelated matches.

## Baseline before Phase 2

- **First sign-in.** Auth supports email/password and Google. A user with a verified email and no identity conflict gets a durable sporting player UUID, an account link and an automatically created private “Pool matches” group they own. If profile metadata lacks a usable name, Pule prompts for one. An existing identity link is reused. Claim evidence or an outstanding invitation can route the user to claim their existing identity before setup. Home starts empty. Play can add an email-backed guest and select a venue and breaker, but it cannot invite an arbitrary registered player into tonight’s roster.
- **Sean and Alan.** There is no dependable independent path if Alan is visible only in Donal’s context or is solely a registered player elsewhere. Sean must first have his own linked account, and both player IDs must already be visible to him through contexts he can score in. If an exact Sean–Alan matchup already exists, he must also be authorised to score in it. If he satisfies those prerequisites, he can start without Donal. Otherwise the current flow cannot add Alan or bypass the existing group. Adding a duplicate guest is not a solution. The older identity deployment note records Sean as unlinked at that time, which does not prove his current status.
- **Match creation.** Play already has roster, venue, standard rules and breaker selection. `resolve_matchup` resolves the exact set of visible player IDs to a group. Sessions, group-player rows, venues and rule versions share that group scope, and scoring requires a group role. The registered-matchup integrity check enforces the exact roster. The start command, persisted participant records, revision checks and operation receipts supply the foundation for locking the roster and keeping retries safe.
- **Invites and claims.** Current Account invitations require a verified, linked owner/admin who plays in the existing matchup. A recipient-bound, hashed, expiring, revocable token claims the specified player identity and can grant scorer membership in that group. The UI creates a private copyable link and sends no email. Guest creation currently requires an email and checks for duplicates. The Google claim prompt also requires a unique unlinked identity, verified email and a live authorised invitation. These are useful safeguards, but the existing invitation grants group-level rights and is not a lobby invitation.
- **Access and derived data.** History and session reads are group-scoped. `session_visible` also gates published replay storage access and shot metadata. My Stats and Rivalries already reuse identity-linked participant summaries, but those summaries still depend on group/import visibility. My Replays additionally filters by the uploader of the exact object, so it is not itself a complete participant replay library. Read access to published clips must stay separate from upload, source access, deletion and shot-review privileges.

Repository references: [onboarding](../supabase/migrations/202611080001_automatic_player_identity.sql), [matchup resolution](../supabase/migrations/202611040003_automatic_matchups.sql), [identity invitations](../supabase/migrations/202611050001_player_identity.sql), [guest claims](../supabase/migrations/202611050002_guest_email_required.sql), [Play setup](../src/features/connected/SetupViews.tsx), [session access](../supabase/migrations/202611030001_foundation.sql), [replay storage policies](../supabase/migrations/202611100001_frame_replays.sql), [My Replays scope](../supabase/migrations/202611230002_my_replays_uploader.sql).

## Minimum changes and phased plan

1. **Organiser and lobby.** Add a private lobby record with an organiser, state, venue, first breaker and roster. Reuse account links, sporting UUIDs, existing venue and rule handling, operation receipts, and Play controls. Start should validate the verified organiser, eligible roster, venue and breaker in one transaction, create a single session, and seal the roster. Keep existing group foreign keys initially by provisioning an internal scoring context automatically, isolated from legacy groups. Give the organiser the scoring role needed by existing commands. Groups remain internal plumbing for these nights and are not a player prerequisite. Populate previous opponents from the caller’s authorised shared nights. A previous meeting makes an opponent discoverable to the organiser, while consent or an existing explicit approval controls adding them.
2. **Lobby invitations and guest claims.** Add a narrowly scoped lobby invitation purpose and accept/revoke commands. Only authorised organisers can issue invites. Use the same short-lived, single-use token flow for QR, links and email delivery, bound to the intended account or a verified recipient email. If a QR is shared without a named recipient, require verified sign-in and organiser approval before joining. Acceptance must recheck scope, expiry, revocation, issuer authority and lobby state transactionally. It grants participation in that lobby only. Rate-limit issuance and avoid exposing account existence, email addresses or match data in unauthorised previews. Keep guest claim evidence private and distinct from lobby acceptance. Reuse the guest’s UUID after a verified, expressly authorised claim. Conflicts or already-linked identities need a reviewed resolution path instead of automatic merges. Launch with the current email-backed guest flow. If email-less guests are added later, define separate claim evidence and approval first.
3. **Participant history and media.** Extend session visibility only for explicitly eligible linked participants in new Play Together sessions. Preserve the legacy membership and import rules. Add or extend a personal session listing and make the history, detail, Stats and Rivalries readers work with that scope. Apply the exact session check to published replay metadata and signed URL issuance through existing private storage policies. Surface authorised recordings from the match or a participant-scoped replay listing while retaining uploader-only management rules. Partition checks by role and purpose so read access never implies editing scores, reviewing shots, signing unrelated objects or accessing source recordings.
4. **Compatibility and rollout.** Verify new-account setup, Sean organising with Alan, registered and newly registered invitees, post-match guest claiming, expired or forwarded invitations, concurrent accept/start and retry. Confirm participants can see their own matches and authorised footage, nonparticipants cannot, and legacy groups retain their current permissions. Reconcile existing sporting IDs, match records and totals before rollout. No historical data rewrite or identity remapping is planned.

## Phase 2 delivery — Independent player onboarding

Implemented locally. Existing verified-email setup and invitation claims remain
the identity entry points. A player with a claimed or other established UUID
can prepare their own Play setup without a legacy group role. New players reuse
the setup context created at registration and Play prompts them to add a first
opponent. Empty setup contexts are omitted from saved match selectors.

An exact roster already in another private group no longer blocks a verified
linked player on that roster from starting a separate match with opponents they
already have permission to select. The player gets no membership in the old
group and existing score and replay permissions remain in force. Existing
accessible roster contexts continue to work. Players outside the current
authorised player catalogue still need the later invitation milestone. Lobby,
QR invites, guest-claim redesign and expanded participant-only access remain
future work.

Apply [202611300001_independent_player_onboarding.sql](../supabase/migrations/202611300001_independent_player_onboarding.sql)
before releasing the frontend. It adds a private setup mapping and an
organiser-scoped roster fallback. Existing player, history and membership rows
are preserved. The migration has only been applied to a disposable local test
database.
