# SurveyDraft NG

**Coordinate-to-survey-plan drafting workspace for Nigerian surveying professionals.**

SurveyDraft NG is an installable Progressive Web App (PWA) concept for turning field-obtained coordinates into measured parcel drawings and customizable survey-plan PDF drafts.

The goal is to reduce repetitive drafting work: import coordinates, validate them, calculate geometry, plot the parcel, add contextual linework and multi-vertex paths, control drawing layers, arrange a page layout, and export a vector PDF for professional review.

## Project status

**Current stage:** Functional surveying-draft PWA with coordinate computation, local IndexedDB projects, drawing annotations, survey-plan layout/PDF export, and an owner-only Cloudflare sync API. Professional surveyor benchmark and browser QA remain outstanding.

- Product blueprint: `PRODUCT_BLUEPRINT.md`
- Technical architecture: `TECHNICAL_ARCHITECTURE.md`
- Survey computation specification: `COMPUTATION_SPEC.md`
- MVP acceptance criteria: `MVP_ACCEPTANCE_CRITERIA.md`
- Development roadmap: `ROADMAP.md`
- Product decisions: `DECISIONS.md`
- Geometry and traverse computation modules: implemented in `geometry.mjs` and `traverse.mjs`
- Automated checks: 149 tests across computation, audit regression/benchmark, app-contract, Worker authentication and sheet-text modules. Run `npm test` (the Worker authentication tests need the `jose` dependency installed). Many app-contract tests only check source text; they are not browser tests. Independent survey benchmark review and full browser QA remain outstanding. See `AUDIT_REPORT.md` for the December 2026 audit findings and open items.
- PWA user interface: initial coordinate-entry and plotting workspace implemented; Vite copies the root service worker, manifest and app icon to stable URLs in production output and versions its offline cache from the built HTML fingerprint. Saved projects reload into the list at startup; saved project edits auto-save after an 800 ms idle debounce.
- A4/A3/A2/A1 portrait and landscape sheet preview and vector PDF renderer implemented (continuation sheets are not implemented); independent physical-scale validation and licensed-surveyor template review remain outstanding
- Cloudflare deployment: the Pages QA preview is a separate preview-only project; it builds feature-branch commits and does not define the production Worker. The Workers + Static Assets application is deployed at https://surveydraft-ng.charlesopaleke.workers.dev. Cloudflare currently reports an active Worker deployment with 100% traffic on version 17, bound to D1 (`surveydraft-ng-db`), Workers KV (`surveydraft-ng-files`) and the configured Access variables. The Pages preview emits a non-blocking warning because it sees the root `wrangler.json` Worker config; this does not invalidate the Worker deployment. Do not remove the Worker config to silence the separate Pages warning. `worker.js` verifies Access JWT signatures and claims, scopes projects/files by user, rejects stale updates, and stores private files in KV. The Cloud Sync workspace connects the local IndexedDB project store to the cloud API and supports project upload/restore plus private PDF/JSON backups. Full browser workflow QA and licensed-surveyor benchmark review remain release gates.
- Regulatory and template validation: requires review by practising licensed surveyors and relevant authorities

The earlier UI prototype is a proof of concept, not the production computation or PDF engine. Do not treat its sample coordinates or outputs as actual survey work.

## Core workflow

1. Create a survey project.
2. Enter project details and explicitly declare the coordinate reference system, datum and units.
3. Import CSV coordinates or enter points manually.
4. Validate coordinate values, column mapping and point order.
5. Generate the parcel plot from the confirmed coordinate sequence.
6. Calculate polygon area, perimeter, segment distances and bearings.
7. Add roads, adjoining features, labels, reference lines and other annotations.
8. Select a plan template, paper size, orientation and drawing scale.
9. Review computation and layout warnings.
10. Export a draft PDF for independent professional verification.

## MVP features

- Manual coordinate entry and CSV import.
- Basic coordinate validation and point-order preservation.
- Automatic parcel plotting.
- Coordinate-derived planar area and perimeter.
- Segment distances, whole-circle azimuths and quadrantal bearing display.
- Initial traverse misclosure reporting and Bowditch/Transit adjustment functions.
- Editable coordinate rows and segment report.
- PWA shell and responsive plotting workspace.
- A4/A3/A2/A1 portrait and landscape plan-sheet model, three title-block profiles, optional coordinate schedules, millimetre page placement controls, configurable title details, SVG preview and vector PDF export.
- Four built-in layers group Roads & Access, Adjoining Context, References and Text & Notes. Up to 20 custom layers can be created, renamed and coloured; annotations can be reassigned between unlocked layers.
- Road, adjoining-boundary and reference polylines can be entered and edited as ordered coordinate pairs.\n- Direct feature-edit mode lets users select contextual lines, drag endpoints/polyline vertices and reposition text anchors; arrow keys provide one-screen-pixel nudges. Drawing-object edits support 50-step undo/redo, grouped per drag or focused field, with Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z shortcuts. Parcel field coordinates are not editable through these handles.\n- The plotting view supports zoom in/out, fit-to-view and pointer-drag panning without changing survey coordinates or PDF page scale.

Basic A4/A3 sheet profiles, optional coordinate schedules, millimetre page placement offsets, four built-in plus up to 20 custom styled drawing layers, multi-vertex contextual polylines, screen pan/zoom and vector PDF export are implemented. Independent PDF print-measurement validation remains outstanding; the Cloud Sync workspace now provides authenticated project synchronization and private file backup.

Advanced traverse closure, verified coordinate transformations, CAD/DXF export and team collaboration are planned for later milestones. Cloud project synchronization is implemented as an owner-only initial milestone. Raw field coordinates must remain preserved; adjustment must be a separate, explicit and auditable operation.

## Cloudflare deployment architecture

Cloudflare Workers + Static Assets is the deployed hosting/API platform; D1, Workers KV and Cloudflare Access are provisioned for owner-only cloud sync.

| Cloudflare service | Planned responsibility |
|---|---|
| **Workers + Workers Static Assets** | Host the PWA frontend and serve the application API from the Worker. |
| **D1** | Store structured records such as accounts, projects, coordinate rows, template metadata, computation runs and audit events when cloud accounts/sync are introduced. |
| **Workers KV** | Free-tier private object storage for small PDF exports, JSON backups and imported files. Cloud API handlers enforce a 24 MiB per-file ceiling; Cloudflare's published KV maximum value size is 25 MiB. |
| **Workers Builds** | Connect the GitHub repository to automated build and deployment on approved pushes; use branch/PR previews where configured. |
| **Cloudflare Access** | Authenticate users with signed Access JWTs. The Worker verifies issuer, audience, signature and token lifetime before any project/file operation. |\n| **Turnstile** | Optional bot protection for public forms, sign-up or exposed endpoints. Server-side token verification is required. |
| **DNS and Custom Domains** | Map the chosen project domain to the deployed Worker when the domain is selected. |

### Cloudflare implementation approach

- The existing Pages QA site remains unchanged. The Workers Static Assets frontend and Worker API are deployed at https://surveydraft-ng.charlesopaleke.workers.dev with D1 bound as `DB` and Workers KV bound as `FILES`. The KV namespace `surveydraft-ng-files` is private (no public bucket/domain is attached).
- Keep the API under the same application origin, using routes such as `/api/projects` and `/api/exports`.
- Keep IndexedDB as the offline/local workspace. D1 stores structured project metadata; KV stores private file bytes. Cloudflare Access is enabled for this Worker and configured for the single Cloudflare account-owner email using one-time PIN. `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are deployed as Worker variables. The API supports `/api/me`, project list/create/read/update/delete routes, and project file list/upload/download/delete routes. Project updates require `expectedUpdatedAt` to avoid silently overwriting a newer cloud copy. The Cloud Sync workspace exposes login/logout, local-to-cloud sync, cloud restore, private PDF/JSON uploads and file downloads. Keep IndexedDB as the offline workspace.
- Do not store binary PDFs or uploaded files in D1. The API currently caps each upload at 24 MiB and each project metadata document at 1 MiB. KV has a 1 GB free storage allowance, 1,000 writes/day and 100,000 reads/day. If files grow beyond the KV free limits or require large-file streaming/multipart upload, migrate the file-object layer to R2.
- Never expose API credentials or Turnstile secret keys in browser code or Git.
- Do not add Durable Objects or Queues until a concrete feature requires them.
- Configure and test caching carefully: public static assets can be cached; private project data and private PDFs must not be publicly cached.
- Check current Cloudflare limits, pricing and feature availability before provisioning production resources.

## Technology direction

- **Current frontend:** React, JavaScript ES modules and Vite.
- **Platform:** Installable PWA.
- **Hosting/API:** Cloudflare Workers + Workers Static Assets.
- **Structured cloud data:** Cloudflare D1.
- **File/object storage:** Cloudflare Workers KV (free-tier small-file storage; R2 is a future scale-up option).\n- **Authentication:** Cloudflare Access signed JWTs (email one-time PIN; owner-only allow policy).
- **Local persistence:** IndexedDB.
- **PDF:** Vector output using physical page units and scale verification.
- **CI/CD:** Cloudflare Workers Builds connected to this GitHub repository.

The Cloudflare Worker, D1 database, KV namespace, Zero Trust organization, OTP identity provider and owner-only Access application are provisioned. The protected API and Cloud Sync UI are deployed. The browser app continues to use IndexedDB as its offline working store.

## Repository structure — flat layout only

This project intentionally uses **no subfolders**. Keep all tracked files directly in the repository root.

```text
surveydraft-ng/
├── README.md
├── index.html
├── main.jsx
├── App.jsx
├── index.css
├── geometry.mjs
├── traverse.mjs
├── drawing.mjs
├── survey-plan.mjs
├── project-store.mjs
├── computation.test.mjs
├── audit-fixes.test.mjs
├── AUDIT_REPORT.md
├── app-contract.test.mjs
├── manifest.webmanifest
├── service-worker.js
├── app-icon.svg
├── package.json
├── vite.config.js
├── PRODUCT_BLUEPRINT.md
├── TECHNICAL_ARCHITECTURE.md
├── COMPUTATION_SPEC.md
├── MVP_ACCEPTANCE_CRITERIA.md
├── ROADMAP.md
├── DECISIONS.md
├── CONTRIBUTING.md
└── .gitignore
```

Application source is now kept at the root: React JSX entry points, ES module geometry/traverse engines, the PWA shell and Node.js tests. Continue using descriptive root-level filenames.

Do not introduce `src/`, `docs/`, `specs/`, `components/`, `assets/`, `public/` or other nested directories. Generated build output such as `dist/` is temporary, ignored and must not be committed to Git; the tracked source tree remains flat. Before every major push, inspect the complete repository tree and confirm there are no committed directories or nested files.

## Development priorities

1. Implement and independently test the geometry core: coordinate validation, distance, azimuth, polygon area and perimeter.
2. Build CSV import and point-order review.
3. Connect the geometry engine to the plotting studio.
4. Add coordinate-anchored roads and drawing annotations.
5. Add drawing annotations and configurable layout templates.
6. Build a true-scale vector PDF export.
7. Implement authenticated cloud project sync endpoints with D1 ownership checks and R2 private-file storage after R2 activation.
8. Add conflict-safe local-to-cloud synchronization while keeping IndexedDB available offline.
9. Validate all computation and PDF outputs against independent benchmark cases reviewed by licensed surveyors.

## Professional-use notice

SurveyDraft NG is a drafting and computation aid, not a certification authority. The supplied Nigerian survey plans are initial visual references, not proof of a universal approved template. All sample coordinates and plan details are illustrative and must never be used as actual survey observations.

Every generated plan must remain clearly marked as a draft until a licensed surveyor has checked the source observations, coordinate reference system, computations, annotations and final presentation, and has personally completed any required certification. The application must not generate or imitate a professional's signature, stamp or seal.

## Local development

Requirements: Node.js 20.19 or later.

```bash
npm install
npm run dev
```

Run numeric tests:

```bash
npm test
```

Create a production build:

```bash
npm run build
```

Vite writes the generated site to the ignored `dist/` build directory. The Vite configuration places generated asset files at the root of that build output; do not commit build output.

## Contribution principles

- Keep the repository flat; no subfolders.
- Keep geometry calculations deterministic and separate from interface code.
- Preserve raw observations and record derived/adjusted values separately.
- Never guess coordinate transformations or datum parameters.
- Add tests and independently checked benchmark cases for numeric changes.
- Keep PDF output vector-based and physically scale-aware.
- Keep private project data and generated files access-controlled.
- Update this README and the relevant root-level specification when product behavior changes.

## Cloudflare references

- Workers Static Assets: https://developers.cloudflare.com/workers/static-assets/
- React + Vite on Workers: https://developers.cloudflare.com/workers/framework-guides/web-apps/react/
- Workers and databases: https://developers.cloudflare.com/workers/databases/connecting-to-databases/
- Workers KV limits and pricing: https://developers.cloudflare.com/kv/platform/limits/ and https://developers.cloudflare.com/kv/platform/pricing/
- R2 Workers API (future scale-up): https://developers.cloudflare.com/r2/get-started/workers-api/
- Workers Builds: https://developers.cloudflare.com/workers/ci-cd/builds/
- Turnstile: https://developers.cloudflare.com/turnstile/get-started/


## Survey-plan sheet and scale behaviour

The initial layout milestone currently supports A4, A3, A2 and A1 sheets in portrait and landscape (continuation sheets are not implemented; parcels or schedules that do not fit are blocked from export rather than shrunk). The selected scale denominator is converted from the project coordinate unit to physical millimetres on the page. The sheet preview and vector PDF share the same layout model. If the parcel plus coordinate-anchored drawing objects exceed the available drawing frame, PDF export is blocked; the geometry is not silently resized.

The current title block captures property owner, locality, LGA, state, surveyor name, registration number, plan number and survey date. Boundary-side labels display both computed segment distance and quadrantal bearing from the entered coordinate sequence. These are computational outputs for checking, not independent proof that the field observations or boundary description are correct. Blank fields are shown as not specified or to be completed rather than invented. North is explicitly labelled as grid north. No surveyor signature, SURCON stamp or certification is generated. The PDF is a draft for professional review, not a certified or lodgement-ready survey plan.

Before using a PDF in a job, print or measure a known test line at 100% / Actual size and compare the resulting dimensions with the selected scale. PDF viewer and printer settings can rescale a page, so do not use Fit to page. Independent surveyor-approved benchmark tests and jurisdiction-specific template review remain required.


## Verification and build gate

Run:

```sh
npm test
npm run build
```

The production build command runs the Node.js test suite first and only invokes Vite when the tests pass. `npm run verify` is an alias for the same combined check. The GitHub-linked Cloudflare Workers Build is configured to run `npm run build` and `npx wrangler deploy` on pushes to `main`; the deployed Worker is available on its `workers.dev` subdomain. The older Cloudflare Pages QA preview remains separate and unchanged. The Workers Build API currently reports branch/PR previews disabled. This repository intentionally stays flat, so no nested GitHub Actions workflow directory has been added.

## Exports and installing

- **Vector PDF**: scaled survey-plan draft (see sheet sizes above). Plot scale can be set to **Auto fit**; a numeric scale that does not fit is automatically moved to the next smaller drawing scale that does (standard steps up to 1:50000), the drawing may be shifted inside its frame to keep labels and the north arrow clear, and as a last resort the next larger ISO sheet is used. Every adjustment is reported in the Export menu, the sheet preview and the export message, and the file name carries the sheet and scale actually used.
- **DXF (AutoCAD)**: `dxf.mjs` writes ASCII R12 (AC1009), 1:1 model space in the project's grid units, with layers for the parcel, corner points, labels, leg dimensions and each drawing layer. No CRS or datum transformation is applied; the declared CRS is recorded as a comment only.
- **KML (Google Earth)**: `kml.mjs` + `utm.mjs` convert Eastings/Northings to longitude/latitude with an inverse UTM projection on WGS 84. This is only offered for `UTM Zone nnN/S` CRS choices and **assumes the coordinates are WGS 84**; no datum shift is applied, so data on another datum (for example Minna) will be misplaced. Local/unknown CRS values are refused and the CRS must be confirmed first.
- **Install as an app**: the site is a PWA (manifest, PNG and maskable icons, service worker). Chrome/Edge show an in-app Install button when the browser offers it; on iPhone/iPad use Share > Add to Home Screen.

## User accounts (sign-up and separate profiles)

Anyone can create an account: full name, email, phone number, username and a password entered twice. A 6-digit code emailed to the address (valid 10 minutes, five tries, rate limited) confirms it before the account is created. Log in with username or email plus password. "Forgot password" emails a reset code, and "Forgot username" emails the username to the address on the account. Each account has its own cloud projects, files and surveyor profile (name, registration, address, phone, email), which fills Sheet setup when the user signs in.

Set up once:

1. Apply `surveydraft-schema.sql` to the D1 database (adds `users`, `sessions` and `login_codes`; it is safe to re-run).
2. Choose an email sender and add its settings to the Worker (without them, code requests return `EMAIL_NOT_CONFIGURED`). Zoho ZeptoMail: verify your sending domain, create a Mail Agent, copy its Send Mail Token into the secret `ZEPTOMAIL_TOKEN`, and set `MAIL_FROM` (for example `SurveyDraft NG <noreply@yourdomain.com>`). If your Zoho account is not on the .com data centre, also set `ZEPTOMAIL_API_URL` (for example `https://api.zeptomail.eu`). Alternatively, use Resend with the secret `RESEND_API_KEY` and `MAIL_FROM`.
3. Cloudflare Access must not cover `/api/*`, or visitors are stopped before they can sign up. Remove or narrow that Access application. A valid Access login is still accepted as a fallback.
4. To keep earlier projects, set `LEGACY_OWNER_EMAIL` (the owner's email) and `LEGACY_OWNER_ID` (the owner ID on existing `projects` rows). When that email signs up, the account takes over that ID.

Local drafts live in each browser and are not tied to an account; only cloud sync is per account.

### Separate workspaces

Each signed-in account has its own local workspace on a device: its own browser database for drafts and its own cloud-sync baselines. Signing in or out clears the editor, so one account's data never stays on screen or autosaves into another. Signed-out use keeps its own workspace. If the device is offline at start-up, the last account verified on it stays active so field work continues. Signing out clears that remembered account but keeps the drafts for that account's next sign-in.

## Security

- **Sign-in:** username or email + password. Passwords are PBKDF2-SHA-256 with a random salt per password (Workers cap PBKDF2 at 100,000 iterations; stored in each hash and lowerable with `PASSWORD_ITERATIONS`). Minimum 10 characters, common passwords refused. Five wrong passwords pause the account 15 minutes; per-account and per-IP rate limits; the same error for unknown user and wrong password. A password reset ends every session. Sessions are random 256-bit tokens stored hashed in D1, 30-day expiry, `__Host-` HttpOnly Secure SameSite=Strict cookie. Phone numbers are collected but not verified.
- **Transport and headers:** HTTP is redirected to HTTPS; HSTS, an enforced Content-Security-Policy (no inline or eval scripts), frame/opener/resource isolation and `nosniff` are sent on every response. No CORS headers are sent, so other sites cannot call the API from a browser.
- **CSRF:** every write must carry a same-origin `Origin` header (or `Sec-Fetch-Site: same-origin`).
- **Data access:** the database and file store are reachable only through the Worker bindings. Every query is a fixed string with bound parameters and is scoped to the signed-in account; other accounts' projects and files return 404.
- **Limits:** per-IP limits on sign-in and unauthenticated calls, per-account limits on reads, writes and uploads; 24 MiB per file, 50 files per project, 200 MiB per account; project JSON is size-, depth- and key-checked.
- **Logging:** failed sign-ins, lock-outs, CSRF blocks, rate-limit trips and upload abuse go to `security_events` (IPs and emails stored as hashes, 90-day retention) and the Worker log. Query with `SELECT * FROM security_events ORDER BY created_at DESC LIMIT 50;`.
- **Secrets:** only in Cloudflare secrets (see `.env.example`); nothing secret is in the repo or the browser bundle. **Account recovery:** by email only (reset code or emailed username). Run `npm i --package-lock-only` and commit `package-lock.json`, then `npm audit`, to pin and check dependencies.

## Importing coordinates

The Import button reads `.csv`/`.txt` files and Excel `.xls` (97-2003) and `.xlsx` workbooks. For `.xls`, the first worksheet with data is read (columns Point, Easting, Northing, Beacon). A dependency-free reader (`xls.mjs`) handles numbers, text and formula results; cell formatting is not applied, passwords are not supported, and Excel 5/95 files are refused. `.xlsx` workbooks are read by `xlsx.mjs` (built-in decompression, no dependency; hidden sheets skipped).

## Dividing a parcel into plots

The **Divide parcel into plots** panel splits the current parcel into equal-area plots, or into plots of a set size with the remainder shown, with an optional access road (along one side or through the middle). Cut lines are straight and parallel (frontage direction defaults to the longest boundary), and each is solved numerically so plot areas are exact. The layout can be added to the plan sheet as drawing objects (plot numbers, areas, road) and the new beacon coordinates, plot schedule and boundary bearings/distances downloaded as CSV. Concave parcels are refused when a dividing line would split a plot in two. This is a draft computation: new beacons are calculated, not surveyed, and a licensed surveyor must check and approve the layout.
