# SurveyDraft NG — Development Roadmap

## Milestone 0 — Requirements and benchmark agreement
- Review reference plan layouts with practising licensed surveyors.
- Confirm terminology, expected fields, line styles and certification boundaries.
- Agree independent benchmark coordinates/computations.
- Document supported coordinate systems and units.
- Decide whether DXF export is required in the first release.

**Exit:** Requirements and test fixtures reviewed by domain professionals.

## Milestone 1 — Geometry core [IMPLEMENTED — VALIDATION PENDING]
- Coordinate types and validation.
- Distance and azimuth functions.
- Polygon closure, area and perimeter.
- Orientation, duplicate and self-intersection checks.
- Unit tests and numeric fixtures added in `computation.test.mjs`.
- The committed Node.js suite now contains 29 test cases (including three physical sheet/PDF layout checks); execute `npm test` in the project environment and independently review benchmark results before professional use.
- Additional independent benchmark review remains outstanding.

**Implemented:** `geometry.mjs` now contains coordinate validation, segment distances, whole-circle azimuths, quadrantal bearings, polygon area/perimeter, orientation diagnostics, repeated closing-point normalization and self-intersection detection. `traverse.mjs` contains traverse closure, relative precision, Bowditch adjustment and Transit adjustment.

**Validation pending:** Execute the committed Node.js test suite and compare results with independent surveyor-verified cases before relying on these routines for professional jobs.

## Milestone 2 — Coordinate import and projects [PARTIALLY IMPLEMENTED]
- CSV import and basic header mapping is implemented in the plotting workspace.
- Manual coordinate entry/editing is implemented in the plotting workspace.
- Point sequencing and validation UI.
- IndexedDB project save/open/delete is implemented in `project-store.mjs`; the saved-project list is hydrated on app startup so existing local projects remain visible after a browser reload.
- Once a project is first saved manually, subsequent coordinate, drawing, layer and plan-setting edits auto-save to that project after an 800 ms idle debounce; stale debounce timers are cancelled as further edits arrive.
- Versioned JSON project backup export/restore is implemented.
- Project model versioning exists; cloud synchronization remains outstanding.

**Exit:** User can import, correct, save and reopen project coordinates. The local IndexedDB and JSON backup workflow is implemented; browser-level verification remains required.

## Milestone 3 — Plotting studio [PARTIALLY IMPLEMENTED]
- Coordinate-space SVG rendering and point/segment labels are implemented.
- Coordinate-anchored roads, proposed roads, adjoining boundaries, reference lines and text labels are implemented.
- Four built-in layers plus up to 20 custom styled layers are supported.
- Layer visibility, edit locks and annotation reassignment are implemented and persisted.
- Road, adjoining-boundary and reference polylines support ordered coordinate input and vertex-list editing.
- Direct feature-edit mode selects contextual features and exposes draggable endpoints, polyline vertices and text anchors.
- Drawing-object changes support 50-step undo/redo; pointer drags and focused field edits are recorded as single actions. Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes while the drawing workspace is active.
- Arrow-key nudges move the selected feature handle by one screen pixel at the current view scale.
- Pointer coordinates are transformed back into project coordinate space. Zero-length line segments and duplicate adjacent polyline vertices are rejected.
- Parcel field coordinates are not directly draggable from the contextual drawing editor; raw survey coordinates remain separate from illustrative annotations.
- Screen-only zoom in/out, fit-to-view and pointer-drag panning are implemented; project coordinates and PDF page scale are unchanged.
- Thirty app-contract tests cover layer/polyline editing, coordinate conversion, edit-mode isolation, project persistence, PDF export and viewport wiring.

**Exit:** User can create and directly edit contextual linework independently from surveyed parcel coordinates. Browser-level pointer interactions, touch behaviour, persistence and printed PDF validation remain required. The combined Node.js suite defines 80 computation and app-contract tests.

## Milestone 4 — Layout and vector PDF [PARTIALLY IMPLEMENTED]
- A4/A3/A2/A1 portrait and landscape page model with a double-line border is implemented (continuation sheets are not).
- Scale conversion from project units to page millimetres is implemented.
- Fit warnings preserve the selected denominator; PDF export is blocked when the drawing does not fit.
- Editable owner, locality, LGA, state, surveyor, registration, plan number and date fields are implemented.
- Grid-north arrow, graphical scale, beacon IDs, boundary distances, quadrantal bearings and coordinate-reference note are implemented.
- SVG sheet preview and vector PDF export are implemented in `survey-plan.mjs`.
- Three template profiles, optional point-coordinate schedules (up to 30 points per sheet), manually entered scale-factor/vector notes and X/Y page shifts in millimetres are implemented.
- Physical layout, vector-rendering, layer visibility and persistence tests are defined; independent print measurement and licensed-surveyor review remain outstanding.
- The production build command now runs the Node.js test suite before Vite.

**Exit:** PDF passes independent page-size and physical-scale validation and the template is approved for the intended jurisdiction.

## Milestone 5 — Cloudflare hosting and cloud persistence
- A separate GitHub-linked Cloudflare Pages preview is deployed for QA on branch `cloudflare-preview`; production deployments are disabled. This is a test environment, not the planned production Workers deployment.
- Prepare the flat-root React/Vite PWA for Cloudflare Workers + Workers Static Assets.
- Connect the GitHub repository through Workers Builds.
- Configure a production Worker and an isolated preview workflow.
- Create and bind a D1 database for structured cloud project records.
- Create and bind a private R2 bucket for PDF exports and project backups.
- Keep IndexedDB local/offline workflows functional if network services are unavailable.
- Add Worker-side authentication/authorization before enabling cloud project access.
- Add Turnstile only to public endpoints that require bot-abuse protection.
- Verify private data and PDF objects cannot be fetched without authorization.
- Keep all tracked files at repository root; generated build output is ignored and uncommitted.

**Exit:** GitHub pushes deploy successfully to Workers, cloud data and files are private and access-controlled, and offline project editing still works.

## Milestone 6 — Controlled pilot
- User testing with technicians and licensed surveyors.
- Compare outputs with independently drafted reference plans.
- Record defects and usability findings.
- Review regulatory language and template status.

**Exit:** Professional reviewers approve the pilot for controlled drafting use.

## Milestone 7 — Advanced computations
- Traverse input workflow.
- Angular/linear closure reporting.
- Bowditch and Transit adjustments.
- Before/after comparison and immutable raw observations.
- CRS transformation framework with verified parameter registry.

**Exit:** Advanced methods pass independent tests and professional review.

## Milestone 8 — Commercial product
- Authentication and cloud synchronization.
- Firm accounts and roles.
- Collaboration and review workflow.
- Template library and firm branding.
- Billing only after willingness-to-pay validation.
