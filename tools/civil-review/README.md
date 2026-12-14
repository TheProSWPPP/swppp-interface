# Civil review for newly created orders

This is an opt-in, single-instance pilot. Production is unchanged. The automatic reader uses local PDF text, optional OCR and drawing geometry. It makes no model API calls. The separate staff-initiated plan analysis retains its usual behavior and pricing.

## How it works

- Only a successful PostgreSQL insert through `POST /api/projects` creates an enrollment. There is no backfill or bulk enrollment endpoint. An edit, a restored order, a failed duplicate insert or a PDF upload cannot enroll an old project.
- A single worker checks enrolled IDs every minute. It reads active orders by ID, checks the creation timestamp and compares the saved project name, site address, disturbed acres, scope and construction activities. It never writes to the order database. The Dropbox adapter exposes only configuration, listing and download.
- A direct Dropbox PDF share takes precedence. Otherwise the worker can inspect the immediate project folder using the existing Dropbox bridge. It requires a supported folder link and exactly one recognizable civil PDF within the bridge's 20 MiB limit. It rejects ambiguous selections and changed download revisions.
- For an enrolled order, a normal analysis upload also leaves a separate private PDF copy before temporary-file cleanup. If the source is missing or inaccessible, staff can use **Add PDF for review only**. This sends a PDF directly to the private review store and skips the order analysis and save paths. Uploads and direct downloads are limited to 300 MiB.
- A failed attempt or missing source is retried after 15 minutes. A new copy or changed order inputs can be checked sooner. A plan already captured is a snapshot. Replacing a remote file at an unchanged URL does not itself trigger another download.
- The worker writes copies and reports under new content hashes, rechecks the order after processing, and serves only the current report to authenticated project users. Archived orders, mismatched identities and older versions are withheld. A saved local copy of a report remains a snapshot.

## Reading the result

Click a comparison or map marker to see the highlighted drawing crop and PDF page. Only explicit disturbed-acreage labels count as acreage evidence. Address candidates and topic matches need judgment. Notes, legends and details may describe work outside the project. Pins locate text. They do not prove where controls were installed.

The terrain view requires a readable scale and enough spatially linked elevations. It interpolates between supported points, with an adjustable vertical exaggeration. Arrows display local downhill direction. This is not a runoff simulation or a substitute for checking the grading plan. Missing evidence remains visible as a manual check.

Only the first three sparse sheets receive optional OCR. The worker accepts up to 400 pages and limits report generation to four minutes and 32 MiB of HTML.

## Local setup

Use an isolated PostgreSQL database, a fresh private directory **outside the checkout**, and one Node process. Never point a test at a live order database. Install Tesseract on PATH for scanned plans.

```sh
python3 -m venv /tmp/civil-review-env
/tmp/civil-review-env/bin/python -m pip install -r tools/civil-review/requirements.txt
export CIVIL_REVIEW_PYTHON=/tmp/civil-review-env/bin/python
export CIVIL_REVIEW_DIR="$(mktemp -d /tmp/civil-review.XXXXXXXX)"
export CIVIL_REVIEW_ENABLED=true
```

With those settings the application enables the worker only when a PostgreSQL pool is present and the store is private (mode 0700). The default is off. Leave the feature flag unset to disable enrollment, processing and viewing. No data migration is needed.

```sh
node_modules/.bin/vitest run lib/__tests__/civilReview.test.js
(cd tools/civil-review && "$CIVIL_REVIEW_PYTHON" -m unittest -v)
```

For a local acceptance test, create one fixture before enabling the flag and a second through the normal create endpoint after enabling it. Check the first returns 204 at its civil-review endpoint. Supply a PDF on the second and confirm the worker publishes a versioned report. Repeat the run, compare the order rows and their PostgreSQL row versions, and verify archiving the fixture makes its report unavailable.

## Before deployment

Provision persistent private storage that supports hard links, isolate PDF processing with resource limits, and decide retention and access rules for stored copies. No automatic purge runs. Monitor free space and enrollment failures. File enrollment follows the database insert and is separate from its transaction. A crash or storage failure in that gap can leave an order without a review. The system prioritizes saving the order and never scans historical orders to recover missed enrollments. Orders created outside the application endpoint would need their own creation hook.
