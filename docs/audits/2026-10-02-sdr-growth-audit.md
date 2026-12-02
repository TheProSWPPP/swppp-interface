# ProSWPPP SDR audit: October 2, 2026

Payment is confirmed by Ivan. The engagement is $2,000/month. This audit supports the agreed sequence: improve SDR, add a LinkedIn touch, then scope more lead sources. The inspection portal, SEO, ads and document expansion remain separate priorities for later cycles.

## What Ivan should take away

The strongest immediate opportunity is recovering a steady supply of relevant projects and making every interested reply and open bid get a next action. The current dashboard cannot measure that reliably. Build the KPI view first, together with its data contract, and expose the operational gaps while repairing them.

Why activity slowed: September's large lead batch entered Pipedrive on September 7. The current active CRM inventory contains only three leads created after that batch, dated September 14, 18 and 22. There are no October additions in that inventory. As the initial messages from the batch finished, the system increasingly sent follow-ups. Campaign conflicts and stranded drafts further restrict enrollment. The exact contribution of each restriction needs the eligibility funnel and job logs described in the plan.

This explains an outreach pattern. It does not establish that SDR caused the company's sales decline.

## Fresh evidence and scope

Reads performed October 2, approximately 21:26–21:39 UTC. Production app and local checkout match commit `5ba708cb49440f79211030b4bf664565ebbc7613`, branch `main`.

| Source | Coverage |
|---|---|
| Interface lead inventory | All 59 pages, 11,613 rows and 11,613 unique IDs |
| Pipedrive current leads | All 13 pages, 6,476 non-archived leads |
| Pipedrive won deals | All four pages, 1,730 retained won deals |
| Pipedrive open activities | All 306 returned open activities |
| Apollo message history | 76 requests, 7,273 unique records across six sequences |
| Construction SDR subset | Five SWPPP sequences, 6,224 records; MSGP reported separately |
| Draft problems | Latest 200 failed, latest 200 rejected, all 12 returned pending |
| Gmail | Overview and safe thread-list searches across seven accounts |
| n8n | 51 workflows; latest 250 executions, plus ten-run histories for selected jobs and two failure details |
| Code | Dashboard, API routes, sync, enrollment, collision guard, reply watcher, engagement poll, outreach ledger and tests |

Apollo history was paged to a short final page per sequence. This is a snapshot of retained current sequences, not all outreach ever performed by staff. Metrics below use UTC provider completion dates. The product specification standardises business reporting on America/Chicago.

Raw buyer records and credentials stay outside committed artifacts. The sanitized baseline accompanies this report. Runtime records were not edited. Login updated the normal last-login timestamp. Local documentation and build output were created. No workflow was triggered, activated or deployed; no outreach or CRM record was written. The legacy projects GET and upload-list GET were avoided because code inspection showed business-data mutations in those read routes.

## 1. Sales and the honest ROI baseline

| Month | Won deals | Booked USD | Average won deal |
|---|---:|---:|---:|
| June | 23 | $56,589 | $2,460 |
| July | 33 | $76,414 | $2,316 |
| August | 23 | $58,429 | $2,540 |
| September, full month | 21 | $51,665 | $2,460 |
| October 1–2 at the audit | 0 | $0 | Unavailable |

September booked value fell 11.6% from August. October is an incomplete period. Won time is CRM timing; booked value does not establish collected cash or profit. These totals include all channels.

July–September average: $186,508 / 77 = **$2,422.18 per won deal**. Four incremental average-sized wins would add about **$9,689 booked value**, or 4.84 times the fee. Six would add $14,533; seven $16,955. These are scenarios, with no guaranteed number of extra orders or first-month attribution.

“1% more conversion” requires a denominator. One percentage point of additional contact-to-win conversion on 1,000 eligible unique contacts means ten extra wins, approximately $24,222 booked at this average. A 1% relative increase on 22 wins means 0.22 expected extra wins, approximately $533. Neither is an observed improvement. Use an explicit extra-wins target and measure source-linked results.

At 50% contribution margin, two average-sized extra collected wins would cover a $2,000 fee; at 30%, three would. Collections, margin and sales-cycle lag require Derek/accounting input. Do not sum portal subscription savings, booked revenue and sales profit as if they were the same return.

## 2. Actual SDR activity and replenishment

| UTC month | Recorded completed-date activity | Provider status completed | First-step activity | Follow-up activity | First-seen recipients |
|---|---:|---:|---:|---:|---:|
| July | 1,696 | 1,656 | 813 | 883 | 770 |
| August | 1,639 | 1,547 | 838 | 801 | 751 |
| September | 2,530 | 2,416 | 1,331 | 1,199 | 1,101 |
| October 1–2 | 54 | 54 | 2 | 52 | 1 |

Recorded activity includes failed/bounce/spam records carrying a completion timestamp. Provider “completed” is a sending-status observation and does not prove inbox placement. First-seen means an email address new to this retained five-sequence history; it is not a newly acquired company or a first-ever staff contact. Slight differences from September 30 figures reflect refreshed retained provider history and a later cutoff.

September activity rose 54.4% from August, while booked sales declined. Within September, however, supply fell sharply:

| Per weekday | September 1–14: ten weekdays | September 15–30: twelve weekdays |
|---|---:|---:|
| Recorded activity | 151.3 | 84.8 |
| First-step activity | 100.5 | 27.2 |
| First-seen recipients | 92.0 | 15.1 |

Fresh recipient intake fell 83.6%. Ordinary weekdays are used, with no holiday adjustment. The initial batch's follow-ups explain why activity can remain substantial after new-contact intake falls.

Of active Pipedrive records created in September, **1,272 were added September 7 and only three after it**. This agrees with the previously recorded September 5 upload processed September 7. Archived/deleted leads and other staff channels are excluded from this creation count, so it does not prove nobody sourced any other leads.

The current pre-exclusion clear + triggered date pool is 241 under the 30-day grace window, including 117 stored valid addresses. Of those 241 candidates, 238 are still in the active CRM response. The wider 60/90-day windows produce 410/576 candidates, but older-project relevance has not been established. The real sendable pool is smaller after draft history, prior sends, customer suppression, contact cooldown and live Apollo membership checks. Widening dates alone will not resolve all blockers.

## 3. Draft enrollment and repeat contact

Latest 200 failed drafts:

| Recorded reason | Count |
|---|---:|
| Campaign collision, finished wording | 91 |
| Campaign collision, active wording | 85 |
| Job change | 20 |
| Invalid email | 3 |
| No email | 1 |

Campaign conflicts account for **88% of this sample**, not 88% of all leads. Existing `lib/apolloCollision.js` already checks membership and releases only finished memberships. The repair is to investigate why the remaining contacts cannot enroll, record a reason and retry date, and recover genuinely eligible projects. Replacing that guard with unconditional removal would cut across existing conversations.

There are 12 pending drafts, oldest September 19, with no persisted refusal reason. Latest 200 rejected drafts contain 111 expired unapproved at 14 days, 56 superseded by Pipedrive outreach, and 33 without a rejection reason. The automatic enrollment helper logs refused HTTP responses but does not persist ordinary retryable refusals. Pending auto-switch drafts have a resume path; ordinary pending automatic drafts do not get the same recovery.

Duplication has several meanings. There are seven additional active CRM rows sharing an exact normalised title and person ID, which require review. Repeated contacts across different projects are common and may be legitimate. The September Apollo sample has zero repeated exact enrollment-step identities and zero same-recipient, same-subject, same-body, same-step completed pairs within 24 hours. This narrow check does not cover staff `.com` mail or prove the whole system is duplicate-free.

The older client memory documents cross-channel repeat contact from a separate `.com` sending lane. Keep it as an investigation lead, not a current measured count. A complete duplication audit needs message-level `.com` history, actual project identity, reply/stop timestamps and current sending rules. The existing outreach ledger overwrites the latest row per lead/source; its row count cannot count all emails.

## 4. Pipedrive reconciliation

The interface retains **5,137 records absent from the current non-archived Pipedrive list**. It has 11,613 rows; Pipedrive has 6,476 active leads, all already present in the mirror. Exactly 6,476 mirror records were synced within the last 12 hours.

A selected 12-record check of the extra mirror rows returned ten archived leads and two HTTP 404s. Six archived examples were archived today; four older examples were archived in July–September. A 404 may mean deletion or access loss. The selection is not random, so do not extrapolate its proportions to all 5,137 rows.

Code in `lib/pipedriveSync.js` upserts what Pipedrive currently returns without retiring records that disappear from a complete sweep. Therefore old mirrored records remain visible and can inflate inventory/state metrics. No checked sample establishes a local enrollment after its confirmed archive time.

Plan: retain history, add active/archived/missing/unknown CRM status, retire absent records only after a demonstrably complete sync, and validate live lead status at send time. A failed/partial API sweep must never archive the remainder of the book. Reconcile contact, company, stage, owner, sequence and deal-conversion links. Keep technical state in Postgres; the client's saved rule prohibits new visible Pipedrive custom fields.

## 5. Follow-ups and Apollo polling

AGC, CM and LBA are active three-step sequences. Award-only is active one-step. PB is inactive one-step; confirm its intended behavior before changing it. At the snapshot, 47 SWPPP messages are scheduled: seven step two and forty step three. None is overdue by its provider due timestamp.

Local state labels 2,350 leads sent/enrolled; 1,295 have reached their recorded last step and 241 have a past next-send timestamp. These are reconciliation candidates. Neither number proves missed delivery. The UI needs explicit completed, waiting, paused, replied, failed and unknown states.

The LBA history contains **3,303 records across 34 pages**. Production `lib/apolloEngagementPoll.js` limits each sequence to 25 pages. At this size, a nominal full sweep cannot read LBA's complete retained history. The watermark condition also does not explicitly require every sequence to have reached a short final page, so truncation can be misrepresented as completion. Its step aggregation is keyed only by contact ID and updates all local sends with that contact ID, which can mix different campaigns/projects for the same buyer.

The stored `engagement_last_full_scan_at` is September 6, despite a designed three-hour full-scan cadence. The exact reason for this stale timestamp is unverified without app runtime logs/database observability. Investigate loop execution, errors, budget, write failures and deployment state before any manual poll. A repair must preserve the previous backfill controls so historical discoveries do not suddenly create hundreds of CRM notes or stop live conversations.

`GET /api/sdr/outbox` inspects only the first 100 records across its configured campaigns and can serve a stale cache without exposing its age. It is unsuitable as a full follow-up completion denominator. Use a persisted, complete read model with explicit coverage/freshness.

The MSGP sequence called “TEST — do not activate” is currently active and has 1,049 retained message records. It is a separate permit channel. The title alone does not establish unauthorized activation; confirm the intended state and owner before changing it. Its activity must remain separate from construction SDR KPIs.

## 6. Reply handling and mailbox health

All seven `.co` accounts are connected and returned safe thread-list searches. Recent 30-day sent searches returned 81 matching “Reply” threads across them: admin 22, dc 17, jg 7, mh 6, pm 8, sr 10, th 11. Each search is capped at 25. This supports forwarding activity, not forwarding completeness, recipient receipt or staff response.

The overview contains 140 threads, 60 inbound, with 30 meeting the interface's “needs reply” conditions. Declines, automatic mail and resolved conversations in `.com` or phone may be included. Review intent and other staff contact before calling them buyer opportunities. Six reply-related CRM tasks remain open: three July permit tasks and three September 28–29 SDR tasks. The three recent SDR tasks are assigned to Derek and their message history was sent from Derek's `.co` account, so this sample does not demonstrate an ownership error. All seven mailboxes have configured Pipedrive user mappings.

The Gmail watcher claims a message before downstream actions. A failed forward, Apollo stop or CRM task can then be skipped on future passes. It reads the latest 25 inbox threads from seven days without paging. Token/list failures are quietly skipped. A reply event written before task creation can suppress another attempt for 48 hours even when the task failed. Unknown-contact replies are claimed without a durable matching queue. It matches participants to one lead using `LIMIT 1`, making replies ambiguous when one contact has several projects.

Plan: message identity + separate durable action states for detection, classification, sequence stop, forwarding, task and note; retry each unfinished action; explicit owner routing; unmatched/ambiguous review queue; pagination/checkpoint; heartbeat and oldest pending action. Detect any human reply separately from positive intent. Preserve stop-on-reply and unsubscribe handling for both sending lanes.

Current trailing-14-day health: **7 bounce-labelled leads / 218 tracked leads = 3.21%**. This improved from September 30's 5.18%, but small denominators and incomplete polling make it unsuitable as a complete deliverability measure. Current caps total 200 local enrollments/day, and the app counter shows three today. That counter excludes most provider follow-up emails and staff `.com` mail.

| Mailbox | Daily local cap | 14-day bounces / tracked leads | September activity | September first steps |
|---|---:|---:|---:|---:|
| admin | 25 | 2 / 25 | 333 | 173 |
| dc | 40 | 1 / 42 | 414 | 226 |
| jg | 25 | 1 / 33 | 338 | 192 |
| mh | 35 | 2 / 38 | 470 | 232 |
| pm | 25 | 1 / 30 | 336 | 173 |
| sr | 25 | 0 / 24 | 329 | 167 |
| th | 25 | 0 / 26 | 310 | 168 |

September has 114 bounce/spam-flagged activity records / 2,530, or 4.51%. Its unit/window differs from the local 14-day lead-health metric. Some stored health dates are June or null. NeverBounce is enabled with 8,524 reported credits. Verification code intentionally permits some soft/unknown/error conditions; show those separately and preserve the saved policy until reviewed. DNS authentication, Gmail reputation, inbox placement and complete `.com` delivery health were not verified.

## 7. Why the current dashboard needs a revamp

`DashboardView` in `src/components/SdrInterface.tsx` counts the latest 200 drafts from `/api/sdr/drafts`. These cards are a bounded sample. Its “Sent” label represents draft enrollment status, which is not individual messages sent. Lifetime engagement tables use a different, larger universe: **203 reply-bearing drafts / 3,545 sent drafts = 5.73%**.

The summary joins engagement events to every sent draft by lead ID. A reply can consequently credit several enrollments of the same lead. There is no date-window/cohort restriction, positive-reply definition, deduplicated contact funnel, close rate, sales attribution or data freshness. “By sender” groups assigned users rather than real outbound mailbox identity. Engagement failures are silently hidden in the UI.

The replacement should answer: Are we reaching enough relevant buyers? Which senders/sources work? Is anyone waiting for a response? Are quotes and wins increasing? What is blocking the next send? It needs a shared date range, clear denominators, drill-downs, explicit unknowns and a compact work queue.

## 8. Current n8n failures and misleading completion

51 workflows, 24 active; 22 are regular active workflows and two are error triggers. Four of the 22 regular workflows reference a shared error handler. The remaining 18 may have inline handling; missing a shared handler does not prove no handling.

Latest 250 executions span approximately 08:48–21:00 UTC: 217 success, 33 errors. Thirty-two errors are CMD Per-Lead Processor; the remaining error is CMD Smart Refresh - Daily. A sampled Browserless Contacts request returned HTTP 408 timeout. A sampled daily refresh aborted after five consecutive scraper failures. Its last three retained runs are errors. Browserless budget exhaustion is a hypothesis in the error text, not a verified account balance or root cause.

The SDR daily/hourly processors and lead scoring show recent successful runs. The hourly queue processor recovers orphaned webhook work; it is not the app's hourly automatic enrollment loop. The app's reply watch and engagement poll run outside n8n and need their own health signals.

The active cleanup workflow automatically marks overdue activities matching “sequence email N to be auto-sent” as done. That is housekeeping, not proof an email was sent. Completion KPIs must use provider evidence; preserve planned/expired/actually completed distinctions. Do not score staff performance from these auto-closed rows.

## 9. Call-specific growth opportunities

1. **Warmer invited bids:** inspect existing invitations, open quotes, deadlines and next actions with Milo/Terry. Start with one usable source/export. Missing Start dates must have a dedicated invitation policy; do not silently skip them through the cold auto-outreach SQL date comparison.
2. **Reply quality:** classify interested, pricing/question, referral, later, negative, wrong person, unsubscribe, automatic. September provider flags contain 7 question rows, 4 referral rows, 22 negatives, 4 wrong-person rows and 32 unclassified rows. These are flags on outbound records, with no reliable reply-arrival timestamp or positive-conversion denominator.
3. **Fresh supply:** establish a named owner and recurring import schedule; measure imported → active project → relevant contact → verified → eligible → first touch. Show days of eligible supply and the next batch due.
4. **LinkedIn follow-up:** one customer ICP, identified account/sender, short personal introduction, spaced touches, rep-owned tasks and suppression on reply/win/stop. Derek explicitly dislikes immediate generic pitches. Start as a small observable pilot before broader automation; no 800-DM guarantee.
5. **Sales follow-through:** every actionable reply/open quote gets an owner, response target and next action. Track quotes, wins, booked value and collections by verified project/source.

Acquisition outreach to owners of SWPPP companies serves another purpose and needs separate campaign/outcome reporting. The inspection portal, Claude coaching, state documents, SEO, urgent-intent ads, reactivation and VSL stay in the later backlog. Their requirements and ROI remain unverified.

## Validation and remaining evidence

Existing suite: **23 test files / 296 tests passed**. Production build passed. The build warns about a 958.54 kB JavaScript chunk; lazy loading the isolated dashboard is sensible during its extraction. These checks establish a clean baseline, not correctness of the missing operational behavior.

Remaining access/evidence: Derek's Railway runtime/database observability, `.com` mail automation/history, exact platform list and exports, open bid/quote inventory, LinkedIn account/proposal, team response history, verified deal/project attribution, margins and collections. No production fix is claimed in this audit.

Diagnostic outputs in this private audit inadvertently included existing credential values when inspecting a credential file and an n8n error context. The deliverables omit them. Affected references: Railway token, Pipedrive API token, Apollo API key, CMD login password and Browserless API token. Treat them as exposed in this conversation. Confirm current validity/ownership, then coordinate replacement in the app environment, n8n credentials/nodes and dependent clients before revoking the old values. No credential rotation or external account change was made here.

## Subsequent implementation evidence — October 3

The local dashboard implementation preserves this original snapshot. Reconciliation against the saved audit export reproduced September's 2,416 completed provider messages and July–September's $186,508 across 77 wins ($2,422.18 mean). No production change has been applied. Full acceptance and remaining release gates: `2026-10-03-dashboard-acceptance.md`.
