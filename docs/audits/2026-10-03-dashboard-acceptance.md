# Dashboard implementation acceptance — October 3

Local branch `feat/sdr-growth-dashboard`, base `5ba708c`. The existing production app is unchanged. Local reporting migration rehearsed in isolated Postgres schemas; no live server startup, outreach changes or production data writes.

## Calculation evidence

- Original 23 test files / 296 tests pass unchanged. New complete run: 29 files / 351 tests, including real SQL integration.
- Independently importing the saved audit observations produced 6,224 construction SDR facts across seven real mailboxes. September: 2,416 completed messages, 1,195 completed follow-ups, company won value $51,665.
- July–September: 77 unique valued USD wins, $186,508 total, $2,422.181818 average. Repeat deals and enrollments do not alter the mean; other currencies and missing values reduce coverage.
- Human reply rate remains unavailable for the historical import because Apollo reply flags are not real received messages and no complete inbox collection receipt was supplied.
- Restricted-mailbox, forged-filter, cohort timing, automatic/negative reply, repeated-message, stale/missing history and currency fixtures pass.

## Interface acceptance

T3 top-level desktop snapshot captured. Native resize disconnected the browser; same-origin frames in the same T3 browser exercised actual 390×844, 1280×800 and 1440×900 inner viewports. No main overflow; all details start closed. At 390, the sender table scrolls within its 356px container while the page remains 390px. Main controls meet 44px targets; keyboard Enter opens sender details. Loading, empty, unknown, stale, failed refresh with retained values and successful retry exercised. Examples in the dev preview are explicitly labelled fixtures, not live data.

Build passes and the dashboard is a separate lazy chunk. Existing main-chunk warning remains. New frontend files lint clean; the unchanged DraftEditor effect has a pre-existing ESLint violation. Interface interaction binding count remains 175 before/after extraction, with new dashboard bindings added.

## Release gates still open

Production schema baseline/backup and explicit migration; completed provider/inbox/deal history collection; real received-message → quote → win evidence; existing authenticated rep acceptance; reviewed production deployment; next natural reporting collection. Due-step completion, confirmed duplicates, eligible supply, quote mapping and collected payments remain unavailable until the separate data/reliability work supplies evidence.

Do not advertise the local preview as live or promise attributed sales from company totals. UI/API rollback retains additive reporting facts. The saved original audit remains dated and unchanged.

## Independent review and correction

Fresh whole-branch review found six important reporting issues; each now has a failing-then-passing isolated SQL regression fixture. Replies require the cohort's project/source evidence; project first touches are separate from contact deduplication; inbox event coverage is independent of Apollo; deal coverage must reach the 60-day observation horizon and affects freshness/attention; established quote history survives stage advancement; verified same-project evidence can upgrade unknown deal origin. The final suite covers all six fixes. No critical issue was reported.

Deferred minor: on Chicago's first day of a month, “This month, complete days” has a zero-length window and currently gives the generic retryable error. Use last 7/30 days or custom dates until this preset is disabled for that day. This should be polished before production release.

## Implementation decisions

- External temporary worktree and existing dependency installation avoided main-branch/dependency changes. Cost if unsuitable: relocate/reinstall.
- USD averages use total unique known value / unique valued wins, with missing-value coverage. Cost if Derek wants another definition: revise it explicitly.
- No production DB backup/access was established, so migration rehearsal and historical import were local; collection hooks remain disabled. Cost: release setup is still required.
- Vitest discovers frontend display tests as well as backend tests. Cost: modest discovery overhead.
- Existing Pro SWPPP styling and T3 browser take precedence over founder-brand/alternate-browser skill defaults. Cost: restyle only if requested.
- Due-step completion, confirmed duplication, reconciled supply and action backlogs stay unavailable until evidence exists. Cost: further data/reliability work.
- Same-origin T3 frames replaced the broken native resize for three actual viewport sizes. Cost: repeat top-level viewport checks before release.
- Preserve the feature branch for local review; production release remains separate. Cost: later integration/deployment step.

Execution ledger and exact rulings are preserved in [2026-10-03-dashboard-execution.md](2026-10-03-dashboard-execution.md). The reviewed worktree has moved into the client repository's ignored `.worktrees/sdr-growth-dashboard` folder; main remains at the production baseline. No publishing or merge was performed.
