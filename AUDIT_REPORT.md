# SurveyDraft NG — Repository Audit, Technical Review & QA

Audit date: 2026-12-01 · Branch: `audit/full-repo-review` (from `main` at `8cbd0f9`) · Nothing was deployed.

## 1. Scope and limits of this audit

**Done:** every module outside `App.jsx` was read in full (`geometry`, `traverse`, `drawing`, `survey-plan`, `project-store`, `cloud-sync`, `sheet-text`, `worker.js`, `service-worker.js`, `vite.config.js`, `wrangler.json`, SQL files, all four test files). `App.jsx` (1,785 lines) was reviewed by targeted reading of persistence, sync, import, restore, export and rendering paths, not line by line. Computations were checked against independent calculations. The live D1 schema was queried read-only; nothing in Cloudflare was changed.

**Not possible here (no network, no browser):** `npm install` (so `jose`, `vite`, `react` missing), `npm run build`, the 6 Worker-auth tests, any browser or print test, PDF viewing. **Results below therefore do not claim a passing build or browser QA.**

**Test results actually executed**

| Run | Result |
|---|---|
| Original `main`, `node --test` on 4 files | 95 passed, 1 failed (the Worker-auth file could not load: `jose` not installed) |
| This branch, 4 runnable files (computation, audit-fixes, app-contract, sheet-text) | 138 passed, 0 failed; plus 11 Worker tests (6 auth, 5 routes) run against a local stand-in for `jose` |
| New tests run against original code (new exports stubbed) | 20 of 26 failed as intended; the 6 that passed are benchmark/guard tests of behaviour that was already correct |
| `npm run build` | **Not run** (dependencies unavailable) |
| JSX syntax | `App.jsx` and `main.jsx` parse with esbuild (syntax only; no bundle or runtime check) |

## 2. What was verified as correct

- Distance, whole-circle azimuth, polygon area (translated shoelace), perimeter and orientation agree with independent calculation.
- Self-intersection and zero-length-segment detection work for the cases tested.
- Bowditch and Transit corrections follow the standard rules; matched a separate hand calculation to 1e-9 (new test).
- Plan scale: a 100 m side at 1:1000 plots as exactly 100.000 mm; feet convert with 0.3048 m/ft; the A4/A3 PDF MediaBox is exactly 595.2756 × 841.8898 pt and 841.8898 × 1190.5512 pt (new tests). **This is software verification only; physical print measurement is still required.**
- Worker: JWT checked for issuer, audience, RS256 signature and lifetime; every query is scoped by `owner_id`; project ID and file ID formats are validated; file downloads are forced to `application/octet-stream` attachments; update conflicts use a conditional `UPDATE ... WHERE updated_at = ?`.
- No coordinate transformation or datum parameters exist in the code. CRS is a declared label only, flagged UNCONFIRMED on the sheet until confirmed. No invented constants found.

## 3. Findings

Status: **Fixed** = changed and tested on this branch. **Open** = not changed.

### CRITICAL

**C1 — Cloud sync can silently overwrite newer cloud work (data loss).** Fixed.
`App.jsx` `syncOneProject` (orig. ~L667–691). The client listed cloud projects and sent `remote.updatedAt` from that fresh list as `expectedUpdatedAt`, so the Worker's stale-update check always passed. Local-vs-cloud decisions used device clocks. Edit on device A, sync, edit on device B without pulling, sync: B's copy replaces A's.
Fix: per-project sync baseline stored on the device (`cloud-sync.mjs`: `planCloudSync`, `get/setCloudBaseline`); a write is allowed only if the cloud copy is still the one this device last synced; otherwise a conflict is raised and nothing is overwritten. Baselines are set on upload, update, pull and identical-content checks. Sync now fetches one project instead of the full list.
Residual: first sync after upgrade has no baseline and falls back to the old timestamp rule once. Tests: 6 `planCloudSync`/baseline tests plus contract tests.

**C2 — PDF silently deletes non-ASCII characters (wrong content on a legal document).** Fixed.
`survey-plan.mjs` `pdfSafeText` (orig. ~L426). Owner "Adébáyọ Ṣóyínká" printed as "ADBY YNK" while the preview showed it correctly. Bearings lost ′ and ″ (printed "N 45 deg 12 30.0 E").
Fix: WinAnsi/Latin-1 characters now encode correctly (é, °, ², prime marks as ' and "). Characters the base font cannot draw (e.g. Yoruba ọ, ẹ, ṣ) are replaced by the base letter or "?", never dropped, and `describePdfTextLoss()` lists them; both export paths ask for confirmation showing exactly what will change. **Follow-up (fixed):** the PDF now embeds DejaVu Sans regular and bold (`pdf-font.mjs`, fonts shipped with their licence), so Yoruba letters print exactly; verified by extracting text and rendering with poppler. Italic sheet text still uses Helvetica-Oblique (Latin-1 only, with the same confirmation prompt) because no italic font is bundled.
Tests: encoding, loss reporting, `describePdfTextLoss`.

### HIGH

**H1 — Script injection through restored backups or cloud projects.** Fixed.
`createProjectRecord` copied `sheetText` with `structuredClone` (no validation); `renderSurveyPlanSvg` wrote `xMm` and other fields raw into attributes, and the SVG is inserted with `dangerouslySetInnerHTML`. A crafted `.surveydraft.json` could add event-handler attributes (reproduced with `onmouseover`); in the app's origin that can call the authenticated cloud API. Layer colours reaching `createSurveyPlanModel` unvalidated had the same path.
Fix: sheet text is rebuilt through `createSheetText` on load and again inside the plan model; layers are normalised in the model; every SVG number and attribute is coerced or escaped. Tests parse the SVG structurally to confirm only renderer-emitted tags and attributes appear.
Open (defence in depth): add a Content-Security-Policy (see M6).

**H2 — Fixed sheet elements were outside the fit and collision checks.** Fixed.
North arrow and "GRID NORTH" were not reserved: a 40 × 150 m parcel at 1:1000 overlapped them yet `fit.fits` was true. The corner "SCALE 1:n" text sat on the coordinate schedule for 29–30 points.
Fix: north-arrow zone reserved; parcel lines, annotation lines and label anchors that enter it block the plan and PDF with a specific message; labels avoid it; the corner scale text moved beside the graphical scale. Tests include moving the plan with placement offsets to clear the arrow.
Note: template layout is a surveyor-review item; the north-arrow position was not changed.

**H3 — Restoring a backup silently replaced a local project with the same ID.** Fixed (confirmation added in `restoreProjectBackup`).

**H4 — CSV import skipped invalid rows, plotted a different polygon and replaced existing points without asking.** Fixed (`parseCoordinateCsv` returns `skippedRowCount`; the app confirms skipped rows and replacement).

### MEDIUM

| ID | Finding | Status |
|---|---|---|
| M1 | A closing row repeating the first beacon ID was rejected as a duplicate (`validateCoordinatePoints`) | Fixed + test |
| M2 | Bearings could print "N 90° 00′ 00.0″ E" / "N 0° 00′ 00.0″ W" after rounding (`azimuthToQuadrantBearing`) | Fixed + test |
| M3 | `isClosedWithinTolerance` used a fixed 1e-12 absolute tolerance, so a perfect closed traverse with ~1 km sides reported "not closed" and a meaningless precision of ~6e15 (`traverse.mjs`) | Fixed + test |
| M4 | `sync_events` table was missing from `surveydraft-schema.sql` (it exists in the deployed D1); a project create returned 500 after inserting if the audit write failed (`worker.js`) | Schema and Worker fixed. Worker change checked for syntax only; its tests need `jose`. |
| M5 | `GET /api/projects` returns full JSON of up to 500 projects (up to 1 MiB each) and the old sync called it once per project | Fixed: `?summary=1` list mode (no project JSON), the app lists summaries and fetches one project to pull or sync; route tests added |
| M6 | No Content-Security-Policy header | Report-only header added (observes, blocks nothing). Enforcing it is Open and needs browser testing: `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'` (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`); needs browser testing |
| M7 | Docs claimed A4/A3 landscape; code and UI are portrait only; test count claim (100) not reproducible | Docs corrected |
| M8 | Dense or tall parcels, or more than 30 vertices with a schedule, are blocked from export; no landscape or larger sheets | Fixed: A4/A3/A2/A1 in portrait and landscape, same fit and north-arrow gates, exact MediaBox tests. Continuation sheets remain Open. Template layout on the new sizes is unreviewed by a surveyor |
| M9 | `ft` is treated as the international foot (0.3048); US survey foot is not distinguished; `usft` (1200/3937 m) added next to the international foot; sheet area is labelled "GRID AREA" with its unit. **Wording needs licensed-surveyor review**; ground-area or scale-factor reduction is not computed |
| M10 | Autosave is last-write-wins across browser tabs; a new unsaved project is not autosaved | Fixed: unload warning for edited, never-saved projects; a tab refuses to save over a project another tab saved after it was opened (manual saves can override after a prompt) |
| M11 | Cloud ownership is the Access `sub`; changing identity provider would orphan existing cloud data | Open (design note) |

### LOW

- Closing-point detection and zero-length checks use an absolute 1e-9 tolerance; self-intersection epsilon mixes length and area units (works in practice).
- CSV numbers accept forms like `0x10`; no decimal-comma or thousands-separator handling (rows are reported, not silently accepted).
- PDF text width and centring use an approximate 0.5 em; sheet-text font family is ignored in the PDF; dash patterns differ slightly from the preview.
- Title-block text-obstacle estimator is conservative and reports tiny overlaps that are not visible.
- Annotation text labels are not collision-checked against each other.
- `/api/health` is public and reports configuration state; `POST /api/projects` reveals whether an ID exists under another owner (single-owner today).
- No per-user file-count or quota limit; KV free-tier write limits can be exhausted.
- A failed second step in project or file deletion can leave a record without content (or content without a record).

## 4. Architecture and dependency assessment

React 19 + Vite 8 PWA, plain ES-module computation core separated from UI (good), Worker + D1 + KV, one runtime dependency beyond React (`jose`). The flat layout is respected. `App.jsx` at ~1,800 lines holds all state and persistence logic; splitting persistence/sync into modules (as done for `planCloudSync`) is the safest route to testability. No unnecessary dependencies were added.

## 5. Test coverage gaps (still open)

- Many `app-contract` tests only match source text; there are no browser or component tests and no print/scale measurement test on a real PDF.
- Worker routes are only partly tested: project list/get/create now have route tests with a fake D1. Still untested: JWT success path, wrong audience/expired/tampered token, update 409/428 conflict handling, file upload limits and file routes. The Worker tests need `jose` installed; here they were run against a local stand-in for `jose`, not the real library.
- No test parses the generated PDF with an independent reader.
- No property-based or large-vertex-count tests for the geometry module; no test of IndexedDB behaviour.
- No independent benchmark data reviewed by a licensed surveyor.

## 6. Recommended implementation sequence

1. Install dependencies and run `npm run build`; confirm the 6 Worker-auth tests pass; deploy only via a reviewed merge to `main`.
2. Browser QA of the changed flows: sync across two browsers, backup restore, CSV import prompts, PDF export prompt, sheet preview.
3. Add Worker route tests with fake bindings (M5 server-side summary list at the same time).
4. Report-only CSP, then enforce (M6).
5. Decide landscape / larger sheet / continuation sheets (M8) and foot definition and ground-vs-grid area labelling (M9) with a licensed surveyor.
6. Embedded font for Yoruba letters (C2 residual).
7. Multi-tab save protection (M10).

## 7. Release-readiness assessment

**Not ready for professional use.** Software defects that could lose data, print wrong text or expose the session are fixed on this branch but are **unreleased and untested in a browser or build**. Release gates that remain: the build and Worker tests, browser QA, physical print-scale measurement, review of the template and all printed wording by a licensed surveyor, and independent computation benchmarks. The sheet correctly stays marked DRAFT; the app must not be described as producing certified or lodgement-ready plans.
