# SDR metrics API

Authenticated `GET /api/sdr/metrics`. Uses the existing SDR bearer identity and mailbox visibility. Query `from` inclusive / `to` exclusive are Chicago calendar dates, maximum 366 days. `mailbox` is intersected with permissions; source is a parameterised value. Restricted and sender-filtered views never include company totals.

Each metric has `value`, `state`, optional `reason`, `numerator` and `denominator`. Examples:

```json
{"value":0,"state":"available"}
{"value":null,"state":"unavailable","reason":"reporting_not_initialized"}
{"value":0.05,"state":"partial","numerator":5,"denominator":100,"reason":"cohort_maturing_30_days"}
```

`freshness.last_complete_at` is the oldest successful complete Apollo/Gmail collection across visible mailboxes and the complete deal collection, never the last attempt. More than 24 hours old is stale. Missing complete collection is unknown. `coverage` exposes provider history, project and reply links, and linked deal value coverage. Actual completions do not prove delivery.

Collectors must record `sdr_job_runs` with job `apollo_messages`, `gmail_messages`, or `pipedrive_deals`; scope is a mailbox (deals use `company`). Complete counts include calendar `from`/`to` and Apollo `history_complete:true` only after complete retained-history paging. Record `complete` only after all fact writes succeed. Partial/error runs never qualify as complete. Do not save raw errors, message bodies or credentials. These collection hooks remain disabled until the separately planned pagination/receipt repairs and historical reconciliation are approved for release.

Company USD totals and averages use unique Pipedrive deal IDs with known USD values. Unknown-valued or other-currency wins make USD value coverage partial and are excluded from the mean denominator. Linked values require explicit project/source evidence and authorised outbound history before the win. This establishes a linked outcome, not causal ROI. Collected revenue, confirmed duplicate rate and due-step completion remain unavailable until their evidence sources exist.

Schema absence returns a useful unavailable response. Other database failures return 503 with `metrics_unavailable`, without private error details. The additive migration is not run automatically at startup.

Reply event totals require independent inbox coverage of the selected event window. Contact reply denominators deduplicate addresses across project-aware first-touch cohorts; source filtering follows first-touch provenance. Project conversion requires deal collection through the 60-day observation horizon, capped at the current Chicago day. Old or missing deal collection is visible in freshness and attention.
