# ProSWPPP dashboard visual pass — 3 October 2026

Implemented locally on `feat/sdr-growth-dashboard`. No production publication, reporting migration, collection activation, email sending or CRM writes.

## Brief and direction

Ivan requested a nicer dashboard that looks like proswppp.com, is easy for a non-technical owner to understand, and has hover effects and animation. This is a bounded presentation pass over the existing dashboard. Existing authorization and standing instructions cover reversible implementation; no additional approval gate was introduced.

Reference: https://proswppp.com/ inspected in the T3 browser. Navy header `#0c2039`, heading blue `#173e66`, light blue `#6b9ed1`, orange `#ef7c3b`, white content. The site uses Open Sans. The dashboard now self-hosts the Latin variable Open Sans font, with its SIL OFL license, and falls back to Arial. The existing app shell and other outreach tabs are untouched.

Left-aligned compact navy title and orange refresh action → filters → four primary KPIs → reporting attention → sales/email metric switch → five initially collapsed details. Plain labels replace SDR/provider/cohort terminology on the overview; technical calculation detail remains available below. Do not turn the sales total into a claim of collected revenue or the send total into a claim of inbox delivery.

## What changed

- Emails sent, people emailed, reply rate and sales from outreach form the first row.
- Consistent Lucide icons, scoped color/type tokens, a restrained header and quieter supporting surfaces.
- Hover and focus explanations also open on click/tap, remain hoverable, and dismiss with Escape even when focus is outside the tooltip.
- Button feedback, row/card hover, rotating section chevrons and brief transform-only entrances. No counters that temporarily show false values. No fade on KPI numbers: reviewers correctly found that the initial fade made valid numbers look unavailable.
- Partial and unavailable states remain explicit. Zero, unavailable and no qualifying denominator stay distinct. Detailed groups start closed.
- Reduced-motion CSS disables dashboard animation/transition. The browser tool does not expose a reduced-motion emulation API; that rule was source checked rather than claimed as a runtime emulation test.

## Review and evidence

| Pillar | Result | Evidence and limits |
|---|---|---|
| Frictionless | PASS for local preview | Existing filters, comparison, refresh/retry, both metric modes, five details and navigation callbacks survive. Existing interactive binding count remains 14; tooltip interactions are additive. Enter opens sender detail. |
| Craft | PASS for local presentation, with release limitations | Two independent blinded screenshot reviewers preferred the revised version for plain language and website brand match. Both flagged muted figures and first-row height; number opacity now stays 1, header/card padding and descriptions were tightened. Available figures measured navy on white at 16.39:1, unavailable at 6.01:1. Real iframe widths 320/375/1440 had zero page overflow, minimum visible control height 44px and zero labels below 11px. This is sampled contrast and measured reflow, not a full accessibility certification. |
| Trustworthy | PASS for local preview | Empty, unknown, loading, partial, error and failed-refresh states inspected. A failed refresh retained 2,416 with an explicit stale warning; Retry recovered. Reporting warning counts now identify unknown-source contacts or affected senders rather than implying every count is a sales record. |

The two reviewers assessed still images only; no functionality was inferred from screenshots. Review used available agent models rather than unavailable Opus/Gemini providers. T3-native measurements replaced the skill's standalone Playwright harness and axe browser-context instructions because the platform requires its collaborative browser. No axe/whole-page a11y verdict, comparative page-weight score or performance-timing claim is made.

Sanitized measurement evidence: `2026-10-03-dashboard-visual-measurements.json`.
Final desktop capture: `/Users/ivanmanfredi/.t3/userdata/browser-artifacts/browser-screenshot-localhost-murko713-997d82fe.png`.

## Validation and rollout

Full suite: 29 files / 351 tests pass with local Postgres. Production build passes. Changed frontend files pass ESLint. Existing large-bundle and stale Browserslist warnings remain.

No backend metrics, window calculations, SQL, average formulas, API permissions or source attribution changed. Currency formatting still renders the historical weighted average $186,508 / 77 as $2,422.18. The preview is explicitly example data; its displayed single-month average is a separate fixture.

Production DB/schema baseline and backup, reporting collection, a real inbound-to-quote-to-win trace, live authenticated acceptance, and natural-run observation remain release gates in the saved implementation plan. The previously documented first-day-of-month empty-range preset edge case remains deferred; use 7/30-day or custom dates in that situation.
