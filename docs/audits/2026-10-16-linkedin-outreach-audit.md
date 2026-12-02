# ProSWPPP LinkedIn outreach audit

Reviewed 16 October 2026. Company scope: `13105180`. This is an audit and proposed build plan. No invitations, DMs, CRM changes, campaign activation, account-link creation or new subscriptions were performed.

## Finding

The agreed LinkedIn outreach system is unfinished. The current application provides LinkedIn reminder filters and shared SDR infrastructure. Its channel-specific invitation, messaging, acceptance, reply and delivery workers have not been implemented in the examined code. The missing sender connection prevents live verification; most software construction and failure testing can proceed independently.

## Evidence and scope

- GitHub main and the live app `/api/version` both resolved to `bddb499b38d86c7d47ed0d75131deacbb583ce62`. The application audit was refreshed from the earlier cached `fc63c547` reference. The four intervening files concern sales-history attribution and reporting, with no LinkedIn integration added. The working checkout remains on its existing older main; unrelated work was preserved.
- Full ProSWPPP n8n inventory: 57 workflows, pagination complete, node parameters included, read at 15:55 UTC. The only LinkedIn references occur in two inactive enrichment workflows, as contact scoring or a `linkedin_url` field. No LinkedIn outreach engine was identified. This conclusion covers this instance and the examined app, not every possible private project.
- A fresh read-only production schema query found no table names containing `linkedin` or `unipile`. Recorded message providers were Apollo and Gmail. Current app configuration contained no LinkedIn/Unipile variable names.
- The last successful saved account listing, October 10, did not contain Derek on the previously used Unipile instance. A later October 12 check returned 401. An October 16 read-only account check was blocked by the local outbound-action guard, which classified it as a message send. It was not retried. Current account connection and credential validity remain unverified. The October 6 hosted link expired that day.

Raw receipts are in [the audit evidence directory](/Users/ivanmanfredi/.local/state/proswppp-sdr-delivery/2026-10-16-linkedin-audit): `code-audit.txt`, `db-readonly.json`, `n8n-inventory.json`, `n8n-match-context.json`, and `provider-audit.txt`. No credential values are included in these documents.

## Capability audit

| Capability | Current state | Required work |
| --- | --- | --- |
| Audience and sequence direction | Saved decisions | Convert to versioned campaign configuration and eligibility checks |
| Sender connection | Unknown currently | Verify Derek identity, instance, API version, account/product health and scope |
| Lead sourcing | Proposed audience; no reviewed live LinkedIn cohort proved | Stage exact profiles with source evidence, deduplicate people and review CRM links |
| Invitations and existing connections | No worker found | Provider adapter, pending-invite checks and durable action ledger |
| Acceptance and first DM | Agreed same-day direction; no worker found | Verified relationship events, delay-aware scheduling and actual send receipts |
| No-reply follow-ups | Automatic behavior agreed; waits and final copy unset | Approved schedule, fresh conversation checks and bounded worker |
| Reply stop and staff draft | Email infrastructure exists | LinkedIn events, cross-channel person identity, cancellation and private drafts |
| Staff send control | No verified LinkedIn route | Direct conversation link tested on the real account, with human native LinkedIn sending |
| Duplicate and uncertain outcomes | Apollo-specific protection exists | LinkedIn account/person/step ledger with no blind retry after uncertainty |
| Reporting | Email facts and exact CRM attribution exist | Separate LinkedIn observations, honest denominators and attributable outcomes |

## Highest priority design findings

1. Existing provider operations are Apollo-specific. Reusing their contact/campaign schema as a LinkedIn sender would omit the sender account and LinkedIn person identity. Build a separate ledger using the existing locking and receipt patterns.
2. Email reply guards do not observe LinkedIn replies. A verified identity must stop future app prospecting across the person's projects. The current `stopOwnedEnrollment()` helper inspects membership and records protected/unresolved state; it performs no native removal. Keep active or unknown native Apollo memberships out of the initial LinkedIn cohort. Report app holds and native-stop status separately.
3. The existing customer helper can return unknown or fail open. LinkedIn sending must treat incomplete customer, owner, conversation or identity evidence as held.
4. Existing private follow-up drafts are keyed to email/project/author. LinkedIn drafts need independent channel and conversation keys to preserve staff edits and avoid overwriting email drafts.
5. The existing Unipile v1 service documents acceptance-event delays up to eight hours. Keep actual acceptance, observation and message times separate. Same-day detection cannot be guaranteed. Use event-first detection and bounded, randomly spaced recovery reads. [Provider source](https://developer.unipile.com/docs/detecting-accepted-invitations).
6. Bind the initial adapter to the existing approved api38 v1 DSN capacity. Use v1 JSON invitations, multipart messaging and a configured static webhook secret. A v2 migration requires separate setup/access and is outside this initial plan. [V1 webhooks](https://developer.unipile.com/docs/webhooks-2), [messages](https://developer.unipile.com/docs/send-messages), [migration requirements](https://developer.unipile.com/v2.0/docs/transfer-accounts-subscription).

## Reuse and architecture decision

Recommended: an app-owned LinkedIn channel in the existing Node/Express/Postgres application. Reuse session/owner visibility, source-aware CRM reads, active controls, job receipts and handoff patterns. Keep LinkedIn identity, action, event and draft storage separate from email-shaped records. Pipedrive remains the staff workspace. A source conversation link supports native staff replies; a second mandatory inbox is excluded.

Alternatives considered: an n8n-owned sender would create another owner of person state and concurrency; an entirely separate service would add deployment and handoff work. Neither offers a demonstrated benefit for the initial channel. No n8n workflow changes are required by this proposal.

## Profile-source finding

A read-only text-presence check at 16:04 UTC found zero `linkedin.com/in/` values in 32,676 mirrored CRM person records. This is a bounded mirror/source check, not proof that every upstream source lacks profiles. Exact-profile sourcing and reviewed identity matching remain build inputs; no live cohort was selected.

## Build boundary

Build before connection: schema, candidate review, provider fixtures, authenticated event ingestion, sequence decisions, cross-channel stops, private drafts, reconciliation, reporting and complete simulated journeys. Connection-dependent: exact account/Classic permissions, real payload and link verification, measured account limits, real source cohort, and controlled live sends after authorization.

See [the design](../superpowers/specs/2026-10-16-linkedin-outreach-design.md) and [the implementation plan](../superpowers/plans/2026-10-16-linkedin-outreach.md).

## Finalization

Finalized after Ivan explicitly approved saving documents only. The corrected offline design and eight-task plan received an independent builder check with no remaining offline-plan blocker. Implementation and live outreach remain unstarted. The initial draft copies are preserved in the private evidence directory.
