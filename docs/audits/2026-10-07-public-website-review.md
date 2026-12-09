# Pro SWPPP public website review

Reviewed October 7, 2026. Scope: homepage at desktop 1440x900 and mobile-width 375x812; order, estimate and quiz entry pages at desktop. Read-only. No form submissions, test leads, messages or site changes.

## Finding

There are concrete mobile-layout defects, opportunities to improve the route to an estimate, and inconsistent proof data. The old report's claim that schema is absent is contradicted by the current page. Reviews, certification badges, an estimate page and a qualification quiz already exist. Conversion improvement remains a hypothesis until measured against the real funnel.

## Priority corrections

### Mobile opening loses the main promise

The desktop hero explains the 72-hour guarantee. At 375px, the rendered page has no h1 and the opening only presents a brief service line and order button. The guarantee reappears much farther down. The large mobile header consumes roughly 195px, nearly a quarter of an 812px viewport. Keep the service, delivery promise, primary action and compact proof together above the first scroll.

### Existing estimate route needs better placement

The mobile homepage's estimate button starts around y=2296px. The main hero action opens the detailed three-step order form. This is useful for ready buyers; price-seeking visitors need an equally clear route to the existing estimate form. Test a prominent estimate CTA beside a clearly labeled order route and phone option. Preserve the working order flow and its integrations.

The estimate page already explains the next steps and likely response time. Its form requests contact information, project/location information and an optional drawings link. Retain useful context and evaluate actual form abandonment before cutting fields.

### Confirmed empty mobile benefits panel

A separate fresh 375px load reproduced the first benefits tab as an empty black 360px-high panel. The active content container is visible, opacity1 and 360px tall; its inner content has zero height and no visible text. This is independent of hidden captcha/tracking iframes. Desktop shows the map and explanatory text. Inspect Divi mobile content variants and the tab script; preserve the intended information.

### Narrow final heading and inconsistent visual treatment

The final mobile heading has only about120px of text width inside a252px CTA block, forcing six short lines. Expand the text measure and reduce excessive inner spacing. The lower page mixes heavy uppercase headings, light-blue-on-white panels, pill and rectangular CTAs and varied type treatments. Standardize their roles within Pro SWPPP's navy/blue/orange identity. Retain the actual team photo, Derek's identity and certification proof.

### Proof data disagrees

The hero and counter show181 Google reviews; the visible Google widget shows5.0 based on184 reviews. The Organization/ProfessionalService schema lists4.9 and41 reviews. Verify the authoritative rating source and update all representations consistently. The PDF's148-review count is also older than the current display. These are observed representations, not an independent verification of Google ratings.

### Repetitive copy obscures useful detail

The benefits navigation contains ten broad claims, including overlapping support/reassurance points. Condense where they repeat and use the space to explain deliverables, quote inputs, state coverage, support boundaries and what starts the72-hour clock. Clarify the difference between delivering a plan and ongoing on-site compliance. Derek should approve the factual scope and guarantee terms. Replace unsupported superiority with documented proof where possible.

## Speed and stability measurements

Local Chrome, three fresh-context runs per viewport; values are harness medians. No mobile CPU/network throttling. Desktop and mobile runs overlapped, so timings are preliminary and may include local contention. These are lab observations, not real-user Core Web Vitals or a PageSpeed score.

| Observation | Desktop | Mobile width |
|---|---:|---:|
| LCP (largest content render) |3.36s|2.38s|
| Layout-shift measure reported by harness |0.005|0.130|
| Load event |7.95s|8.56s|
| Resource requests |116|109|
| Transfer visible to Resource Timing |1.57MB|1.50MB|

Both viewport passes measured41 script resources and12 font resources. Approximate measured payload:634KB scripts and393KB fonts. reCAPTCHA was the largest individual script at347KB. Third-party cross-origin timing restrictions can undercount transfer sizes. A repeatable JavaScript error, Unexpected token 'class', appeared; its source and user impact remain unlocated.

Investigate unused font weights/icon fonts, duplicated tracking initialization, loading nonessential widgets at the right point, hero resource priority and reserved widget dimensions. Two distinct Microsoft Clarity tag URLs were present; confirm whether both are intended before changing either. Do not remove captcha or tags without checking form protection and conversion tracking.

Google PageSpeed API returned a quota-exceeded response. No field performance verdict or INP result was obtained. Standard Google guidance targets LCP <=2.5s and CLS <=0.1 at the75th percentile of real visits. The local measurements warrant follow-up but cannot establish whether the site passes those field thresholds. Source: https://web.dev/articles/defining-core-web-vitals-thresholds/

## What the earlier PDF gets wrong or leaves unproven

| PDF claim | Current evidence |
|---|---|
| Lacks schema markup | Schema contains WebPage, WebSite, Organization/ProfessionalService, Service and other entities. Rating accuracy needs correction. |
| Limited live reviews/few third-party badges | Google review widget, CPESC/BBB proof, company logos and award imagery are visibly present. Improve accuracy and selection before adding more widgets. |
| Low interactivity | Existing quiz, multi-step order form and estimate form provide meaningful interactions. Added effects are not an established conversion need. |
| Forms work/basic tracking present | Forms render; GA4, Google Ads, GTM and Clarity scripts are present. Successful submission, CRM delivery, deduplication and conversion-event accuracy were not tested. |
| Mobile-friendly, speed could improve | No whole-page horizontal overflow at375px, but mobile content is missing in important places. Speed needs a controlled test and real-user evidence. |
| No public pricing | Order-page content includes optional service prices; a base plan price was not established in this review. Pricing clarity can be improved without inventing a universal fee. |

## Additional readability evidence

The deterministic detector reported white text on the light-blue #6b9ed1 panel at2.8:1 contrast, below the3:1 large-text threshold. The screenshots confirm this color pairing on the report-inclusions panel. Darken that background or use dark text. Other generic detector warnings were not promoted without a specific visual defect; clipping of carousel tracks is intentional.

## Proposed sequence

1. Reproduce and fix the empty mobile tab, missing hero promise and cramped final CTA; investigate the JavaScript error.
2. Reconcile ratings and validate the existing lead/order event chain with a separately authorized end-to-end test.
3. Prepare a local homepage revision that brings the estimate route forward, simplifies repeated copy and retains current branding/proof.
4. Run isolated performance tests and optimize measured costs. Establish mobile/desktop conversion baselines by traffic source before claiming any lift.

This is an audit and planning recommendation. No redesign or production deployment occurred.

## Evidence and limits

Private evidence: /Users/ivanmanfredi/.local/state/proswppp-sdr-delivery/2026-10-07-website-review/
- 1440x900.json and375x812.json: design-metrics harness,3 performance runs each.
- inspection.json: rendered DOM, schema, scripts, form fields and links.
- desktop-top.png, home-1440-*.png, home-375-*.png: full homepage section coverage.
- mobile-confirmation.json and mobile-tab-confirmation.png: separate mobile reproduction.
- get-your-swppp.png, swppp-estimate.png and quiz-form.png: entry views only.

The T3 browser became explicitly unavailable; fallback used local Playwright/Chrome. Initial curl requests were Cloudflare-blocked; no findings use the challenge page. No standing Pro SWPPP visual anchor was available, so this establishes a descriptive baseline without an invented design score. Ivan's personal brand rules were not applied to Derek's site.

Harness CTA detection missed the principal custom buttons; actual rendered links were used. High words-per-viewport values counted offscreen carousel content and were rejected as density evidence. Hidden iframe counts were not treated as blank sections. Headless desktop/mobile-size checks do not replace real-phone interaction, analytics, accessibility testing or end-to-end form testing.

Public pages inspected: https://proswppp.com/ ; https://proswppp.com/get-your-swppp/ ; https://proswppp.com/swppp-estimate/ ; https://proswppp.com/quiz-form/
