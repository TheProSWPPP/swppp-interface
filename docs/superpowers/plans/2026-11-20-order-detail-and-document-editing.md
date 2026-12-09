# Pro SWPPP order detail and document editing implementation plan

**Goal.** Staff can see how far an order has progressed, resolve a failed lookup, verify a value on the original drawing, and edit the same job-order PDF their colleagues use in Dropbox.

**Design reference.** Use [the branded page comparison](</Users/ivanmanfredi/Desktop/Ivan - Content System/work/swppp-branded-preview/current-vs-proposed.html>) for layout and [the source-document prototype](</Users/ivanmanfredi/Desktop/Ivan - Content System/work/swppp-source-review/current-vs-proposed.html>) for document interactions. Both are offline prototypes. The document prototype edits a template populated with example values. Production editing must start from the latest bytes of the team's generated file.

**Starting evidence.** The generator configuration references the 2026 job-order template. It has 19 AcroForm fields. In a local two-save test, the default PDF writer failed while updating the rich-text Project Description appearance. Updating only the two edited plain-text fields and their appearances preserved both values, the inspected rich-text field properties, and all 19 fields. PDF text extraction confirmed both edits were visible. A staff-edited generated file, a Dropbox write, and preservation of arbitrary annotations still need testing. The 64-page civil set used for the viewer is one historical example. The accuracy of field extraction across customers remains unmeasured.

## 1. Establish which generated documents can be edited safely

- [ ] From completed orders, obtain a fresh generated job order and a copy staff have edited with their usual PDF editor. Include an older template if available. Inventory representative cover letters, notices and manually prepared SWPPPs separately. Record document type, template version if known, editable fields, annotations, signatures and flattening. Keep original files in the team's existing storage.
- [ ] On test copies, change one supported field, save, reopen in the team's editor, change another field, and reopen in the interface. Compare field values, field types, annotation content, page count and before/after page renders outside the edited area. Include rich text, long values, punctuation and a read-only or flattened file.
- [ ] Classify each tested document as editable in the interface, previewable with editing in Dropbox, or unavailable. Preserve signed documents through the preview path. An uncertain format gets a working Open in Dropbox action.
- [ ] Exercise revision-checked writes on a dedicated Dropbox test copy. Open the same revision twice, save an external edit, then attempt the stale save. Verify Dropbox rejects the stale upload, the app retains the draft, the file identity stays stable and the existing link opens the latest saved version.

**Completion criterion.** A team-edited generated PDF survives the round trip with its prior edits and annotations intact. Enable write access only for the document families and editing operations that pass. Historical drawing evaluation can start alongside this work.

## 2. Make order progress readable in the existing page

**Entry points.** Extend `src/components/ProjectDetail.tsx`. Read existing lookup results through `src/projectRetrigger.ts` and generation receipts through `lib/projectGenerationResults.js`. Use `src/index.css`, the production logo, and the workspace Open Sans font.

- [ ] Keep Customer Details, Project Details, Location & Environmental and SWPPP Specifics on the left. Keep Quick Links, Status & Actions, Documents to be Generated and Financials on the right. Add mobile jump links to Actions and Documents. Compare both versions using the same fixtures.
- [ ] In Status & Actions show intake and environmental review, followed by approval, generation and package review. Display “Generating” only after acknowledgement. Display delivery only when a delivery record exists. Old orders with missing receipts show “Unverified.”
- [ ] Show Waterbodies, Soil, Endangered Species and MS4 in four compact rows. Pair color with a status word. Clicking or pressing Enter expands the provider note and exposes a jump to the exact field. Keep “No result found,” “Provider unavailable” and “Needs staff review” distinct wherever the source distinguishes them.
- [ ] Keep the civil-plan approval gate and industrial manual route. Preserve staff-entered values on refresh and previous files when an order reopens. Give each document a stable key independent of its display label, including Oklahoma NOI and NOT.
- [ ] Use short transitions for expansion and focus. Support keyboard, touch and reduced motion. Test the complete, partial-success, queued, failed, manual and legacy paths in the existing ProjectDetail and retrigger test suites.

**Staff acceptance.** On a generated order with failed Soil, an employee can identify the failure, read the reason and reach Soil Data without leaving the order. The package and delivery states remain independently legible.

## 3. Make retries and partial failures recoverable

- [ ] Bind each approval to a run ID and snapshot of generation inputs. Audit the existing digest and receipt checks before adding storage. Record dispatch durably and reconcile approvals awaiting acknowledgement. A timeout during submission must be recoverable without creating a second run.
- [ ] Normalize the actual observed environmental-provider error shapes, retain successful lookups and preserve manually entered values. Treat unresolved review flags according to the order's existing approval rules. Verify acreage ranges and numeric zero survive refresh.
- [ ] Accept a file as available only when the provider records a successful output for the matching order, run and document key. Deduplicate retries. A late receipt from an earlier run belongs in history. Before regenerating a team-edited file, keep the edited revision and identify which file a new run will produce.
- [ ] Replay a duplicate approval, provider outage, timeout after upload, late receipt, and success on only some documents. Check both persisted state and staff-facing status. Read the complete workspace n8n protocol before any workflow implementation or live verification.

**Completion criterion.** A retry converges on one run and the right per-file outcomes. Staff can see which action to take when a lookup fails or generation stalls.

## 4. Preview and edit the actual Dropbox file

**Proposed interfaces.** Add an authenticated project-document service alongside the existing project API in `server.js`. Resolve `projectId + documentKey` server-side to the authorized Dropbox file. Return file ID, revision, content type and verified editing capabilities. For a save, accept the base revision, a request ID and only the changed field values. Keep Dropbox credentials server-side.

- [ ] Add quick previews to existing document rows. Hover or keyboard focus shows a first page where available. Click or tap opens the full reader with filename, revision and Open in Dropbox. Clearly label a blank template, a generated file and a previous run's output.
- [ ] Open the latest saved Dropbox bytes when editing. Persist a recoverable private draft keyed by staff member, project, file ID and base revision. Show “Draft saved” separately from “Saved to Dropbox.” Clear or expire local data according to the app's staff-session policy.
- [ ] Implement **Save to Dropbox** as one revision-checked write to the same file. Update only supported edited fields and their appearances. Validate the new PDF before upload. After success, record the returned file ID, revision, editor and time. If the response is lost, reconcile the file revision and uploaded content before retrying.
- [ ] On conflict, retain the draft, reread Dropbox, and show the latest values beside the employee's changes. Permit reapplication of independent changes to the latest bytes. A same-field conflict requires a staff choice. Preserve external annotations through the operation.
- [ ] Start with document-only edits. A change to a value also stored on the order, such as disturbed acreage, should offer a distinct **Update order field** action with the existing field-conflict check. If one save succeeds and the other fails, report each outcome separately. An update to generation inputs marks affected outputs for review.
- [ ] Expand to other documents one template family at a time using the compatibility tests in phase 1. Verify draft restoration after refresh, file rename or move, missing/deleted file, access denial, simultaneous staff edits and failed upload.

**Staff acceptance.** A teammate's earlier Dropbox edit appears on open. A change saved from the interface appears when the same Dropbox file is reopened. A concurrent edit is preserved and a failed save leaves a recoverable draft.

## 5. Link extracted values to drawing evidence

**Entry points.** Extend `lib/planScan.js`, its existing tests, and the analysis display in `ProjectDetail.tsx`. Attach the source revision or content hash to each analysis. Store PDF page number, printed sheet number, quote, extraction method, and page-relative bounds when the location can be verified.

- [ ] Support page search, zoom, sheet navigation and a return to the originating order field. Highlight exact label/value/unit matches on the cited page. For repeated labels show candidate locations. For image-only evidence open the cited sheet; add a box only when a validated OCR or image location is available.
- [ ] Tighten the current quote verifier. Add the known regression where disturbed area is 4 acres and total parcel area is 12 acres. It must reject “Disturbed area 12 acres” as an exact match. Also cover rotated sheets, ambiguous units, duplicate labels and repeated title blocks.
- [ ] Distinguish printed, calculated and estimated values in the interface. Calculations expose inputs and units. Assumed corridor widths and scale estimates require staff review before acceptance. Keep existing staff values, including legitimate zeroes. Store reviewer corrections for later assessment.
- [ ] Bind highlights to the exact drawing revision. When an addendum replaces the source, keep the earlier analysis labeled with its revision and offer analysis of the replacement. Preserve per-pass evidence quality when the scanner falls back to whole-PDF analysis.

**Staff acceptance.** An employee can verify why an acreage was suggested, inspect the relevant sheet, and accept or correct it. A missing or ambiguous label cannot acquire an exact-match badge.

## 6. Benchmark historical orders before expanding autofill

- [ ] Inventory completed jobs with accessible original drawings, addenda, staff-reviewed order values and the matching drawing revision. Record missing files and broken links as coverage gaps. Keep production orders read-only during replays.
- [ ] Sample across drawing firms, digital PDFs, image-only scans, mixed sets, site developments and linear projects. Include large sets where relevant information may fall outside the eight close-read pages. Group revisions and near-duplicate plans together before splitting development and holdout sets.
- [ ] Have staff label each target independently of the extractor. Record the accepted value and unit, whether it was printed or derived, the supporting sheet and location, and whether the answer came from outside the drawing. Resolve disputed labels before scoring. Start with disturbed acreage, site address and receiving water.
- [ ] Run the existing extractor and proposed evidence rules on the same frozen inputs. Report counts and denominators for correct values, correct pages, correct highlights, appropriate blanks and unsupported autofills. Report by field and drawing format. Track processing failures, latency, cost and staff correction time. Treat repeated revisions as one job family in the summary.
- [ ] Agree on acceptable error rates with staff before inspecting holdout results. Use the held-out results to decide field by field which values can prefill, which should be suggestions, and which require manual entry. Show sample size and uncertainty, especially for rare scans. Preserve the evaluation set and rerun it after model or prompt changes.

## Rollout and recovery

Release read-only status and previews first. Pilot Dropbox writes on verified job-order files with a small staff group. Turn on evidence links and expand autofill separately so a problem in one feature can be isolated. Track stale-save conflicts, failed writes, duplicate files, unsupported autofills and staff corrections. If write behavior regresses, disable interface writes while preserving drafts and direct Dropbox access. For extraction regressions, return the affected field to staff review. Keep published or filed documents traceable to the revision used.

**Verification commands.** Run the relevant Vitest suites as each task lands, then `npm test` and `npm run build`. Exercise the staff workflows at phone, tablet and desktop widths. Use test-folder Dropbox receipts and reopened file bytes to verify writes. Use independently reviewed historical jobs to verify extraction accuracy. Unit tests alone answer neither question.
