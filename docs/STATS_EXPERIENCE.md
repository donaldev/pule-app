# Stats & App Experience

This milestone is planned. It starts with an audit of the current experience and preserves the Phase 6 replay work.

## Phase 1 — Statistics architecture and UX audit

- [x] Audit existing statistics, calculations, data fetching and chart implementation.
- [x] Identify duplication between Home, My Stats, Rivalries and Leaderboards.
- [x] Establish a clear, distinct purpose for each screen.
- [x] Identify useful existing data that is currently difficult to access.
- [x] Review the current chart library and interaction limitations.
- [x] Determine whether improving the existing implementation or replacing the chart library is justified.
- [x] Preserve accurate sporting records, calculation rules, draw handling and permissions.
- [x] Avoid introducing unnecessary dependencies.

## Phase 2 — My Stats redesign

My Stats opens with plain-English answers to how you are playing, what is
working, where to improve, whether you are improving and what you have achieved.
Use Shots-inspired felt and charcoal surfaces, ivory text and restrained brass.
Lead with form, streaks, strengths, improvement opportunities and achievements.
Give each card one meaningful number, a short explanation and a visible sample.
Use compact bars, form indicators and sparklines in CSS or SVG. Detailed charts
and individual-night drill-downs are optional. Recharts remains available for
detail where justified. The overview does not require picking a date or chart.

### Screen responsibilities

| Screen | Purpose |
| --- | --- |
| Home | Start or resume play, see the latest result and open replay collections. Show one compact personal highlight. |
| My Stats | See form, change over time, strengths, improvement opportunities and records. |
| Rivalries | Compare performance against a chosen opponent using the same eligible personal observations. |
| Leaderboards | See group rank, its basis and tie handling. |

### Insight catalogue and coverage

| Insight | Evidence and limits |
| --- | --- |
| Form, night win rate and streaks | Existing approved results and streak calculations. Exclude draws from decisive win rate and report them separately. Keep ranges when same-day order is uncertain. |
| Recent versus prior performance | Compare the latest five completed nights against the preceding five. Suppress if ten nights cannot be reliably selected because of missing dates or a same-day tie across either cutoff. |
| Win rate by duration | Use recorded winners and server-measured durations. Compare fixed bands under 3, 3–under 6, and 6+ minutes. |
| Fouls per frame and results with or without fouls | Use only known foul counts. A recorded zero is valid. Frame results also require a known winner. Describe associations without inferring causation. |
| Break hold and steal | Use recorded breakers and known winners. Report wins and opportunities separately. |
| Early, middle and late match performance | Use relative thirds of reconciled head-to-head night sequences of at least three frames. Incomplete sequences are excluded. |
| Fastest wins, comebacks and golden breaks | Reuse existing frame analytics and their coverage. Distinguish server-measured from unverified imported durations for records. |
| Shot counts, potting accuracy and shot efficiency | Deferred until shot detection and player attribution can support authoritative measures. |

Comparison results retain both denominators. The initial minimum is eight
observations in each sample before exposing a difference. A UI still needs to
decide which differences are worth highlighting. Missing results must remain
unavailable, and denominators must never be inferred from score-only history.

- [x] Share the caller-scoped personal performance request across Stats and Rivalries for the lifetime of the Stats screen.
- [x] Share the frame-summary request across My Stats and Frame Insights.
- [x] Add reusable period, coverage and comparison calculations without changing the current presentation.

- [ ] Personal performance, consistency, improvement and recent form.
- [ ] Use shared time filters in optional detail views. Choose comparison windows automatically for the overview.
- [ ] Useful aggregate statistics by default.
- [ ] Rolling averages and historical comparisons.
- [ ] Night and frame performance.
- [ ] Breaking performance, fouls, winning styles and playing pace.
- [ ] Automatically generated factual insights from existing recorded data.
- [ ] Reduce unnecessary dropdowns, date navigation, expandable sections and nested containers.
- [ ] Make meaningful insights immediately visible without requiring multiple interactions.
- [ ] Handle limited or missing data honestly.

- [x] Lead My Stats with recent form, current streak and personal achievements.
- [x] Surface the strongest supported improvement and decline from adjacent five-night groups. Require eight observations per sample (night win-rate comparisons cannot qualify) and a minimum observed change of five percentage points, or 0.10 fouls per recorded frame.
- [x] Keep existing career totals, charts and individual-night analysis under Detailed statistics.

## Phase 3 — Optional interactive charts

The current chart experience is too clunky and requires too much clicking and changing recorded nights.

- [ ] Mobile-first chart interactions.
- [ ] Tap and drag directly across charts to inspect data.
- [ ] Responsive tooltips and meaningful axis labels.
- [ ] Shared time filters where appropriate.
- [ ] Meaningful trends and rolling averages.
- [ ] Individual-night breakdowns available as optional drill-downs, not the default experience.
- [ ] Reduce separate date selectors, Previous/Next navigation and redundant detail panels.
- [ ] Consistent brass, ivory and muted green chart styling.
- [ ] Smooth, lightweight rendering.
- [ ] Accessible text alternatives.
- [ ] Preserve calculation accuracy.
- [ ] Do not replace the chart library without a clear technical justification.

## Phase 4 — Rivalries and Leaderboards

Rivalries should answer: How do I perform against this opponent?

- [x] Opponent-specific head-to-head records.
- [x] Competitive trends, streaks, recent form and meaningful comparisons.
- [x] Distinguish rivalry insights from general personal statistics.

Leaderboards should answer: Where do I rank among other players?

- [x] Meaningful group rankings.
- [x] Compact, readable presentation.
- [x] Avoid duplicating the Rivalries experience for two-player groups.
- [x] Preserve existing ranking rules and draw handling.
- [x] Design for future multiplayer groups and venue communities.

## Phase 5 — Home redesign

Home should be an actionable starting point, not another statistics dashboard.

- [x] Prioritise Start Match and Resume Match.
- [x] Latest result with direct access to match history.
- [x] Useful recent activity and personal highlights.
- [x] Convenient access to My Replays and My Shots.
- [x] Concise performance summary linking to Stats.
- [x] Remove the large permanent head-to-head card and unnecessary duplication of Rivalries and Leaderboards.
- [x] Make Home useful for new users with little or no playing history.
- [x] Avoid overcrowding the screen.

Home fetches details for only the latest completed night. The optional My Stats link uses existing group standings and needs at least eight decisive nights and a winning record. Draws are shown separately. My Stats hides its comparison section when no comparison qualifies.

## Phase 6 — Unified Pule design

Bring the rest of Pule up to the visual standard established by Shots.

- [x] Consistent premium pool hall aesthetic.
- [x] Dark charcoal backgrounds, felt-green surfaces, brass accents and warm ivory typography.
- [x] Selective use of walnut.
- [x] Fewer horizontal divider lines.
- [x] Fewer nested cards and excessive borders.
- [x] Consistent typography, spacing, icons, buttons, cards and selection states.
- [x] Improved information density.
- [x] Consistent navigation and page headers.
- [x] Consistent branded loading experiences.
- [x] Accessible contrast and touch targets.
- [x] Preserve the speed and simplicity of live match scoring.

- [x] Rivalries: refine head-to-head and recent-form spacing and align optional details with the shared Stats visual hierarchy.
- [x] Leaderboards: use compact place badges, show shared leaders consistently and simplify ranking copy.

Implementation aligns scoreboard typography, live scoring selections, Home result metadata,
recent form (oldest to newest), standings, and loading indicators across the affected screens.
Sporting calculations, permissions and the accepted page layouts are preserved.

### Physical-device verification

- [ ] Check live scoring selection contrast, keyboard focus and touch targets.
- [ ] Check scoreboard readability, recent-form order, and shared leaderboard places on narrow screens.
- [ ] Check Home group and venue/date labels, and confirm consistent loading and navigation on device.
