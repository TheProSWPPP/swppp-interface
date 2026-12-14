# Civil review for newly created orders

This feature is opt-in per environment. The automatic reader uses local PDF text, optional OCR and drawing geometry. It makes no model API calls. The separate staff-initiated plan analysis retains its usual behavior and pricing.

## How it works

- A single SQL statement inserts both the project and its enrollment in `civil_review_jobs` through `POST /api/projects`. If either insert fails, neither commits. There is no backfill or bulk enrollment endpoint. An edit, a restored order, a failed duplicate insert or a PDF upload cannot enroll an old project.
- A single worker checks enrolled IDs every minute. It reads active orders by ID, checks the creation timestamp and compares the saved project name, site address, disturbed acres, scope and construction activities. It only updates review metadata in its own table. The Dropbox adapter exposes only configuration, listing and download.
- A direct Dropbox PDF share takes precedence. Otherwise the worker can inspect the immediate project folder using the existing Dropbox bridge. It requires a supported folder link and exactly one recognizable civil PDF within the bridge's 20 MiB limit. It rejects ambiguous selections and changed download revisions.
- For an enrolled order, a normal analysis upload also leaves a separate private PDF copy before temporary-file cleanup. If the source is missing or inaccessible, staff can use **Add PDF for review only**. This sends a PDF directly to the private review store and skips the order analysis and save paths. Uploads and direct downloads are limited to 300 MiB.
- A failed attempt or missing source is retried after 15 minutes. A new copy or changed order inputs can be checked sooner. A plan already captured is a snapshot. Replacing a remote file at an unchanged URL does not itself trigger another download.
- The worker writes PDFs and reports under private, versioned object keys with conditional creation, rechecks the order after processing, and serves only the current report to authenticated project users. Archived orders, mismatched identities and older versions are withheld. A saved local copy of a report remains a snapshot.

## Reading the result

Click a comparison or map marker to see the highlighted drawing crop and PDF page. Only explicit disturbed-acreage labels count as acreage evidence. Address candidates and topic matches need judgment. Notes, legends and details may describe work outside the project. Pins locate text. They do not prove where controls were installed.

The terrain view requires a readable scale and enough spatially linked elevations. It interpolates between supported points, with an adjustable vertical exaggeration. Arrows display local downhill direction. This is not a runoff simulation or a substitute for checking the grading plan. Missing evidence remains visible as a manual check.

Only the first three sparse sheets receive optional OCR. The worker accepts up to 400 pages and limits report generation to four minutes and 32 MiB of HTML.

## Storage and restart behavior

The bucket is separate from the application filesystem. Local paths are temporary scratch directories. The worker stores a plan pointer only after a successful upload, downloads a fresh copy for rendering, checks its SHA-256, and records the report version only after storage succeeds. A restart picks up unfinished jobs from PostgreSQL. Replaying a publication cannot replace an existing object. A saved order edit puts the job back on the next scan. The server checks the current fields and plan before returning a report.

Only the application creation endpoint enrolls orders. If a browser upload is interrupted before the plan pointer commits, supply the PDF again. A direct link or folder can be retried automatically. User-initiated standard analysis still has its existing save behavior. Review-only uploads never invoke that path.

The bucket holds confidential drawings and reports. Keep it private, monitor usage, and apply the business retention policy there. Removing an order permanently removes its queue row via a foreign key. The worker does not delete bucket objects. An archived order cannot serve a review.

## Configuration

Use one application replica. PostgreSQL must support creating the review table on first enable. The service needs a private Railway bucket, configured via `CIVIL_REVIEW_BUCKET`, `CIVIL_REVIEW_KEY`, and `CIVIL_REVIEW_SECRET`. Provide credentials only to the backend. The server passes the renderer a limited environment with no application secrets and uses an unprivileged user on Linux when the server runs as root.

The service builds with `npm run build && sh tools/civil-review/build.sh`, with python3-pip installed at build time. The runtime needs matching Python 3, Tesseract with English data, libgomp1 and the existing Ghostscript package. The optional `CIVIL_REVIEW_PYTHON` selects a Python executable. Set `CIVIL_REVIEW_ENABLED=true` to enable the queue. To stop new enrollment, processing and viewing, set the flag to false and redeploy. Existing queue records and objects survive a restart.

## Verification

Use a disposable local PostgreSQL database for `SDR_TEST_DATABASE_URL`. Tests use synthetic records and an in-memory object store. The runtime check creates its own PDF without reading orders or connecting to storage.

```sh
node_modules/.bin/vitest run lib/__tests__/civilReview{,Storage}.test.js
(cd tools/civil-review && PYTHONPATH=vendor python3 -m unittest -v)
node tools/civil-review/smoke.js
```

## Civil drawings and environmental screening

The drawing viewer reads a private PDF only for the current completed review. It checks the stored file hash and review identity before serving the PDF. For an older order, **Choose original PDF** opens a local file in the browser. Confirm the revision before relying on its page numbers. Text highlights locate searchable labels only. Choosing a local file does not run OCR, generate terrain or attach the file to the order.

The site limits overlay requires one closed vector path on an explicitly named project boundary or limits of disturbance layer, a supported WGS84 GeoPDF viewport with four consistent corners and a nearby order pin. Ambiguous or unreferenced drawings have no boundary overlay. Check limits against the survey.

Newly enrolled orders with usable coordinates get a read-only public GIS check in the background. Results are cached in memory for up to six hours. Opening the environmental panel can retrieve a fresh check for any order after a cache miss or restart. The app supplies coordinates to the public layers and may look up a conflicting drawing address through municipal or Census geocoding. The saved order is unchanged. An empty result at a pin does not establish site-wide conditions or rule out a hazard. Operators, boundaries and applicability require independent confirmation.
