# Experience refinement

## Resolved — downloaded shots on Android

Individual shot downloads played in Google Photos but showed no gallery
duration. Android’s video picker reported 0.00 and sharing failed. Full replay
downloads showed a duration. The shot exporter used fragmented MP4, with zero
durations and empty sample tables in the initial movie metadata.

Acceptance criteria

- [x] Export `.mp4` files with MIME type `video/mp4`, a finalized non-fragmented
  movie, populated sample tables and positive movie and track durations.
- [x] H.264 video and AAC audio where present decode successfully. Preserve the
  saved trim, audio synchronisation, display orientation and framing.
- [x] Verify both keyframe-aligned and between-keyframe trims, very short clips,
  and silent source footage. Copy compatible packets when the trim permits.
- [x] On physical Android, confirm that the gallery and share picker display the
  duration and that Google Photos and a messaging app can send the clip to
  another person who can play it.


## Physical Android verification

All eight essential checks passed on the physical Android device, as reported
by the user.

- [x] Table Focus.
- [x] Continuous playback.
- [x] Individual shot looping.
- [x] 0.5× slow motion.
- [x] Fullscreen playback.
- [x] Shot review.
- [x] My Shots.
- [x] Sharing downloaded individual shots.

## Milestone tracking

A checked item records completed work. Phase notes distinguish implementation,
local validation and physical verification. Deferred items are recorded for
future planning. Work proceeds one phase at a time.

## Phase 1 — Complete shot footage

User feedback: shots rarely start too late but frequently finish too early. Full replays also cut action off prematurely.

- [x] Inspect existing detection, padding and segment merging.
- [x] Preserve existing starting padding.
- [x] Initially increase ending padding by approximately three seconds for both individual shots and generated full replay segments.
- [x] Evaluate further extension where continued ball motion is reliably detected.
- [x] Retain additional footage for manual boundary editing.
- [x] Preserve accurate source-to-replay timestamp mapping.
- [x] Prevent clips crossing discontinuous replay segments.
- [x] Preserve existing shot classification logic.
- [x] Validate shot completeness against representative local footage.
- [x] Measure changes in replay duration, storage size and processing time.
- [x] Ensure existing storage and processing limits remain respected.
- [x] Historical replays can only be extended within retained footage.

### Phase 1 verification

New replays keep the two-second lead-in. The default shot tail increases
from 0.5 to 3.5 seconds. The rendered segment keeps up to another 0.5 seconds
for manual extension. Nearby padded shots still merge into one continuous
segment. All ranges stay inside the source and the rendered segment.

Local end-to-end worker measurements on two existing fixtures are shown
below. Storage is in decimal MB. Elapsed times are single runs on this Mac.

| Fixture | Replay length | Output size | Worker time | Rendered segments |
| --- | ---: | ---: | ---: | ---: |
| 35-second sample | 22.82 → 33.22 s | 1.31 → 1.87 MB | 9.31 → 12.17 s | 3 → 3 |
| 311-second complete frame | 200.78 → 260.04 s | 15.90 → 21.23 MB | 157.63 → 162.71 s | 20 → 16 |

The new renders decoded successfully and remained within existing limits.
All 44 candidate identities, motion timestamps, start bounds and confidence
classifications matched the baseline. Forty-three shots gained at least
2.22 seconds. The remaining shot reached the source’s end already.
Forty-one shots had at least 0.5 seconds of extension room. The historical
fixture produced identical bounds and classifications before and after.

Tail samples showed settling footage and some intervening player movement
and cue preparation. The motion detector responds to table activity, and
the frozen vacancy classifier checks for evidence of movement during a
candidate. The existing signals do not reliably identify a ball that is
still rolling beyond the new tail. Phase 1 uses fixed padding.

- [x] Implement fixed longer tails and retained edit handles for new replays.
- [x] Validate local replay output, indexed intervals, edit handles and historical behaviour.
- [ ] Verify shot completeness and editing on a physical Android device.
- [ ] Revisit adaptive extension when reliable continued ball-motion evidence is available.

## Phase 2 — Immersive review and Table Focus

Production is serving commit `848a48b` after Supabase migration
`202611280002`. The live build includes the review player, Table Focus,
signed URL recovery and the existing MP4 exporter. The migration audit found
no changes to published replay records, storage references, shot boundaries,
reviews, favourites or access policies. Four indexed historical replays have
stored calibration. Replays without valid calibration use Original view.
[Cloudflare Pages deployment](https://dash.cloudflare.com/?to=/0b582c39aad4b61b13f4728c59299bb7/pages/view/pule-app/0a8f7c06-c11c-4353-9569-2c0c76da58fe)

- [x] Dedicated immersive review experience with substantially larger video.
- [x] Maximise available screen space for footage.
- [x] Automatically play and continuously loop each candidate.
- [x] Automatically advance and play the next candidate after Keep or Reject.
- [x] Resume at the next unreviewed candidate.
- [x] Visual review progress bar.
- [x] Immediate undo.
- [x] Compact secondary previous/next controls and swipe navigation.
- [x] Simplified Keep, Reject and Adjust Clip actions.
- [x] Replace Save and Finish Review with Done because decisions already persist.
- [x] Handle mobile autoplay restrictions gracefully.
- [x] Introduce Table Focus using stored table calibration to centre and magnify the playing area.
- [x] Retain sufficient surrounding context to see cue action.
- [x] Provide Original view toggle.
- [x] Preserve manual pinch zoom, pan and reset.
- [x] Keep zoom purely visual, without modifying stored videos or exports.
- [x] Gracefully handle missing or invalid calibration.

Review uses the saved clip boundaries and one video element. Keep and Reject
persist immediately. Undo reverses the last decision, and reopening review
starts at the next unreviewed candidate. When autoplay is blocked, Play
starts the loop.

Table Focus uses the exact published replay’s stored calibration and MP4
orientation. If the calibration or video geometry is unavailable or invalid,
review opens with original framing. The zoom only affects the player.

- [x] Verify shot review and Table Focus on physical Android.
- [ ] Verify manual pinch and pan on physical Android.

## Phase 3 — Premium playback experience

- [x] Separate shot gallery browsing from immersive playback.
- [x] Compact familiar media icons instead of oversized text buttons.
- [x] Translucent fullscreen controls with subtle gradients.
- [x] Automatically hide controls during playback.
- [x] One integrated timeline rather than duplicate marker rows.
- [x] Clear shot position indicator, e.g. Shot 7 of 25.
- [x] Continuous chronological playback.
- [x] Optional individual shot looping.
- [x] Add 0.5x slow-motion playback.
- [x] Smooth transitions without unnecessary player reloads or black flashes.
- [x] Preserve playback state during rotation and fullscreen changes.
- [x] Optimise landscape viewing.
- [x] Highlight active thumbnails with a brass border.
- [x] Automatically scroll active thumbnails into view.
- [x] Compact favourite and download icons.
- [x] Overflow menu for secondary actions.
- [x] Human-readable playback timestamps with precise times retained for boundary editing.
- [x] Clearly distinguish watchable shots from candidates awaiting review.
- [x] Keep confidence classifications within review rather than dominating finished viewing.

Finished playback and My Shots share a single video surface, timeline and
playback options. The replay gallery retains the active thumbnail when
returning from playback. Continuous playback follows the displayed order.
Table Focus uses the stored calibration. Zoom and playback speed affect
only viewing, and the boundary editor retains millisecond precision.

- [x] Verify continuous playback, looping, slow motion, fullscreen and downloaded-shot sharing on physical Android.
- [ ] Verify preservation of position and manual zoom during rotation on physical Android.

## Phase 4 — Shot discoverability

Production is serving commit `4eb5a39`, including the Phase 2 deployment note
from `d887db7`. [Cloudflare Pages deployment](https://dash.cloudflare.com/?to=/0b582c39aad4b61b13f4728c59299bb7/pages/view/pule-app/67bc59a4-9160-4955-a2cb-d5000da111de)

- [x] Establish a consistent target icon representing Pule Shots.
- [x] Display target indicators on indexed replays in Match History and My Replays.
- [x] Display actual watchable shot counts and review availability.
- [x] Target action opens Shots directly.
- [x] Replay action opens Full Replay.
- [x] Simplify match replay rows.
- [x] Remove duplicated frame numbers.
- [x] Reduce excessive nested containers.
- [x] Do not display unnecessary missing-index warnings for older replays.
- [x] Use actual metadata rather than hardcoded counts.

- [ ] Verify replay and Shots actions on a physical Android device.

## Phase 5 — Account and My Shots redesign

Production is serving commit `e55f059`. The live assets include the updated
Account and My Shots layouts. [Cloudflare Pages deployment](https://dash.cloudflare.com/?to=/0b582c39aad4b61b13f4728c59299bb7/pages/view/pule-app/16e2a42c-35e4-4976-9694-33098666f993)

### Account
- [x] Redesign around the existing linked sporting player identity rather than authentication details.
- [x] Player identity header with appropriate avatar or initials.
- [x] Attractive personal collection cards for My Replays and My Shots.
- [x] Separate player invitations from authentication settings.
- [x] Organise sign-in and security settings.
- [x] Organise advanced settings.
- [x] Reduce sign-out prominence.
- [x] Improve spacing and information hierarchy.
- [x] Preserve all existing account functionality and permissions.

### My Shots
- [x] Personal collection presentation rather than a basic video folder.
- [x] Saved shot count.
- [x] Newest-first sorting.
- [x] Thumbnail duration overlays.
- [x] Visible play indicators.
- [x] Frame numbers and useful match metadata.
- [x] Improved thumbnail composition.
- [x] Reuse the shared immersive player.
- [x] Preserve favourite and download functionality.

My Shots sorts by match date, newest first, using existing replay metadata.
The earlier physical My Shots check covers the deployed collection. The Phase 5
layout still needs a visual check on a physical device.

## Phase 6 — Visual and interaction polish

Production is serving commit `95499de`. The live build includes direct Table
Focus and speed controls and the revised loop indicator. [Cloudflare Pages deployment](https://dash.cloudflare.com/?to=/0b582c39aad4b61b13f4728c59299bb7/pages/view/pule-app/d8251e8f-6d41-4286-a427-70e03e1df8f0)

Reinforce the premium traditional pool hall aesthetic.

Compare the suggested reference palette with the existing design tokens.
- [x] Evaluate deep charcoal (#0E1510) against existing design tokens.
- [x] Evaluate felt green (#14372A) against existing design tokens.
- [x] Evaluate brass (#C5A36A) against existing design tokens.
- [x] Evaluate warm ivory (#F2EBDD) against existing design tokens.
- [x] Evaluate walnut (#4A3426) against existing design tokens.
- [x] Evaluate muted sage (#A5B3A7) against existing design tokens.

### Requirements
- [x] Add a dedicated pool table icon for Table Focus beside fullscreen.
- [x] Make playback speed directly accessible.
- [x] Use a single subtle brass selection border.
- [x] Add consistent thumbnail play icons and duration overlays across replay galleries.
- [x] Replace “watchable” with “shots”.
- [x] Reduce gallery header height and excessive player padding.
- [x] Make loop and continuous playback indicators clearer.
- [x] Distinguish shot duration from the full replay timeline.
- [x] Remove inappropriate bright lime-green accents.
- [x] Brass primary actions.
- [x] Subtle secondary controls.
- [x] Muted destructive action styling.
- [x] Reduce excessive walnut surfaces.
- [x] Flatter layouts with fewer nested containers.
- [x] Consistent typography, spacing and corner radii.
- [x] Consistent button hierarchy.
- [x] Accessible contrast and touch targets.
- [x] Subtle favourite animation.
- [x] Haptic feedback where supported.
- [x] Stable thumbnail loading placeholders without layout shifts.
- [x] Clear download progress and completion feedback.
- [x] Preserve gallery scroll position.
- [x] Preserve review progress.
- [x] Smooth, predictable zoom and navigation gestures.

Replay and collection surfaces use the reference charcoal, felt, ivory and
sage. Existing brass (`#C5A46A`) and walnut (`#4B3325`) are close to the
reference and remain shared tokens. Replay surfaces use walnut sparingly and
scope brass accents to avoid changing scoring and statistics.

Download feedback indicates preparation and when the browser download starts.
Gallery scroll is restored on return, and the active shot is brought into view
when playback advances. Review decisions continue to persist as they are made.

- [ ] Confirm Phase 6 visuals, touch gestures and haptics on physical Android.

### Review recovery and replay rows

- [x] Let authorised reviewers preview and restore rejected candidates, including when every candidate was rejected.
- [x] Confirm review reset before clearing decisions and retain saved boundaries and favourite records.
- [x] Offer Full Replay from an empty Shots gallery.
- [x] Use readable review labels, brass Keep, muted Reject and compact secondary controls with an accessible Done action.
- [x] Align Play, Shots and Download actions across Match Replays, Frame History and My Replays.
- [x] Confirm Soho, 25 October 2026, Frame 10 retains both rejected candidates and its published replay object.

Reset returns candidates to their original confidence classifications. A possible
shot must be kept again before it can appear in My Shots. The saved favourite
record and any edited boundaries remain attached to the candidate.

The recovery controls require Supabase migration `202611290001`.
The Soho production audit was read-only. Both candidates remain rejected.

### Final Shots and branded startup

- [x] Apply migration `202611290001` and publish review recovery.
- [x] Put a prominent recovery action in the all-rejected gallery for authorised reviewers.
- [x] Compact the review controls, place Play/Pause on the video and replace the progress bar with muted brass.
- [x] Simplify Account separators while retaining control and keyboard focus boundaries.
- [x] Use the Pule wordmark and a reusable reduced-motion-aware cue animation for launch and appropriate loading states.
- [x] Physically verify golden-break restoration for Soho, 25 October 2026, Frame 10.
- [ ] Confirm final visual acceptance on physical Android.
- [ ] Verify longer shot buffers in new real-world recordings.
- [ ] Adaptively extend shots once reliable continued ball-motion detection is available.

- [x] Use one Edit Shots entry with All, Kept and Rejected filters and confirmed reset in the review menu.
- [x] Add Golden Breaks to My Shots for linked-player golden-break wins with exactly one playable candidate.
- [x] Centre candidate status between Previous and Next, with equal primary controls and compact secondary actions.

The Android individual MP4 sharing verification remains complete.
[Stats & App Experience](STATS_EXPERIENCE.md) is the next planned milestone.

## Deferred future ideas

These ideas are outside the current milestone implementation.
- [ ] Custom favourite shot names.
- [ ] Social sharing features.
- [ ] Richer player profiles.
- [ ] Match highlights.
- [ ] Pule Vision and trained ball detection models.
- [ ] Advanced shot statistics.
- [ ] Remaining historical replay backfill research.

## Release safeguards

- [x] Preserve published replay videos.
- [x] Preserve saved shot boundaries and historical records.
- [x] Preserve review decisions.
- [x] Preserve favourites.
- [x] Preserve replay permissions.
- [x] Preserve signed URL playback recovery.
- [x] Preserve the non-fragmented MP4 exporter from `4a6f09c`.
- [x] Verify Android gallery duration and close the export blocker.
- [x] Verify Android messaging and sharing for downloaded shots.
- [x] Leave existing production replays in place without regeneration.

- [x] Run focused local checks for each implemented phase.
- [x] Record local validation and physical verification separately.
- [x] Commit Phase 1 locally.
- [x] Keep Phase 1 off the remote branch pending review.
- [x] Keep Phase 1 out of production pending review.
- [x] Leave hosted migrations untouched.
