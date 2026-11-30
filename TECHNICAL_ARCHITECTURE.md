# SurveyDraft NG — Technical Architecture

## 1. Proposed stack

- React + JavaScript ES modules + Vite frontend (current implementation; TypeScript migration is not part of the current MVP).
- Installable PWA with service worker and web manifest.
- Cloudflare Workers with Workers Static Assets for frontend hosting and API routes.
- Cloudflare D1 for structured cloud project data when accounts and synchronization are introduced.
- Cloudflare Workers KV for private PDFs, project backup objects and original uploaded files (current implementation; R2 is a future scale-up option).
- IndexedDB for local-first/offline project editing.
- Vector PDF renderer using physical page units.
- Cloudflare Workers Builds connected to GitHub for automated builds and deployment.

Current implementation status (30 November 2026): the `surveydraft-ng` Worker is deployed with Workers Static Assets, D1 (`surveydraft-ng-db`), Workers KV (`surveydraft-ng-files`) and Cloudflare Access bindings. The React/Vite application also has a separate Cloudflare Pages QA preview. The Pages preview is not the production Worker deployment.

## 2. Flat repository structure — mandatory

The Git repository must contain no subfolders. Keep source files, configuration, SQL migration files, tests and documentation directly in the repository root.

Example planned root files:

```text
surveydraft-ng/
├── README.md
├── index.html
├── main.jsx
├── App.jsx
├── index.css
├── geometry.mjs
├── traverse.mjs
├── computation.test.mjs
├── manifest.webmanifest
├── app-icon.svg
├── service-worker.js
├── package.json
├── vite.config.js
├── worker.js (future Cloudflare entrypoint)
├── coordinate-import.js (future extraction)
├── annotation-tools.js (future module)
├── layout-engine.js (future module)
├── pdf-export.js (future module)
├── cloudflare.config.ts (future, subject to current CLI guidance)
├── 0001_initial.sql
├── PRODUCT_BLUEPRINT.md
├── TECHNICAL_ARCHITECTURE.md
├── COMPUTATION_SPEC.md
├── MVP_ACCEPTANCE_CRITERIA.md
├── ROADMAP.md
├── DECISIONS.md
├── CONTRIBUTING.md
└── .gitignore
```

This is the current flat-file direction. Use additional clearly named root-level files when needed. No `src/`, `public/`, `docs/`, `specs/`, `components/`, `assets/` or other tracked directories.

Generated build output (for example `dist/`) is temporary and ignored; it must not be committed. Configure the build so generated application assets are emitted directly within the build output root where practical. Check the Git tree before each major push.

## 3. Cloudflare platform design

### 3.1 Workers + Workers Static Assets

Use a single Cloudflare Worker deployment for:
- Serving the built React/Vite PWA as static assets.
- Handling application API routes such as `/api/projects`, `/api/coordinates`, `/api/computations` and `/api/exports`.
- Applying authentication/authorization checks before returning private project data.
- Accessing D1 and R2 using Worker bindings.

Static assets are suitable for the SPA shell and versioned frontend files. API requests should execute through the Worker. SPA navigation fallback must be configured so direct navigation to supported client-side routes returns the app shell.

Cloudflare documents Workers Static Assets and React/Vite deployment here:
- https://developers.cloudflare.com/workers/static-assets/
- https://developers.cloudflare.com/workers/framework-guides/web-apps/react/

### 3.2 D1 — structured project database

Use D1 for structured relational data when cloud projects are implemented:
- Account and membership references.
- Project metadata.
- Coordinate point rows and beacon identifiers.
- CRS and unit settings.
- Drawing object metadata.
- Template profiles and versions.
- Computation runs and result summaries.
- Revision and audit records.
- Export metadata and R2 object keys.

Keep raw input values and adjusted/derived data distinguishable. Store computation method, input version/hash, software version and warnings with every computation run.

D1 is accessed from a Worker through a database binding. Review current D1 limits and query characteristics before defining tenancy, indexing and scale strategy:
- https://developers.cloudflare.com/d1/get-started/
- https://developers.cloudflare.com/d1/platform/limits/

### 3.3 R2 — file and object storage

Use Workers KV for the current small private binary objects (the current implementation). Use R2 only when file volume, object size or throughput requires it:
- Generated survey-plan PDF files.
- User-requested project backup archives/JSON snapshots.
- Original coordinate import files when the user chooses to retain them.
- Later attachments or supporting documents.

Store metadata and ownership/access references in D1. Keep buckets private by default. Route file access through authenticated Worker logic or carefully scoped temporary access; never make project PDFs public by default.

Workers KV is bound directly to the Worker for current private file storage. R2 can be bound directly to a Worker as a future migration:
- https://developers.cloudflare.com/r2/get-started/workers-api/

### 3.4 Workers Builds — Git deployment

Deploy the Worker from the approved production branch using the configured Worker deployment workflow. The separate Pages QA project builds feature-branch previews; its Wrangler warning is expected because `wrangler.json` describes the Worker, not a Pages project:
- Production deployment from the approved production branch.
- Preview deployment from supported feature branches/PRs.
- Build and deployment feedback visible in the development workflow.
- Keep production and preview resources clearly separated where supported.

Documentation:
- https://developers.cloudflare.com/workers/ci-cd/builds/

### 3.5 Turnstile and secrets

Add Turnstile only to public forms or exposed endpoints where bot abuse is a concern, such as signup, contact or public share-request flows. A widget in the browser is not enough: the Worker must validate tokens server-side with Siteverify before accepting the protected action.

Keep all secret keys and service credentials in Cloudflare Worker secrets/bindings, never in Git or browser bundles.

Documentation:
- https://developers.cloudflare.com/turnstile/get-started/
- https://developers.cloudflare.com/turnstile/get-started/server-side-validation/

### 3.6 Services deliberately not in MVP

Do not add Durable Objects, Queues, KV, Workers AI or other Cloudflare products without a concrete requirement. Durable Objects may become useful for real-time co-editing or per-project coordination; Queues may become useful for heavy asynchronous exports or processing. They are not prerequisites for initial coordinate plotting.

## 4. Data flow and offline strategy

```text
Coordinate CSV / Manual Entry
          |
          v
 Browser Import + Validation
          |
          v
 Local Project (IndexedDB)
          |
          v
 Geometry / Computation Engine
          |
          +------> SVG Plot + Annotation Model
          |
          v
 Vector PDF Renderer
          |
          v
 User Downloads Draft PDF
          |
          +---- optional authenticated sync ----+
                                                 |
                                                 v
                                      Cloudflare Worker API
                                           |        |
                                           v        v
                                          D1        R2
                                      project    PDFs,
                                      records    backups,
                                      metadata  source files
```

Offline/local project editing must not depend on D1 or R2 being reachable. Cloud sync is optional and must show sync status and conflict/error states. D1/R2 do not replace the local offline workspace.

## 5. Application architecture boundaries

### Domain layer
Pure TypeScript types/functions, independent of UI and Cloudflare. Owns coordinates, segments, polygons, traverse observations, adjustment methods, units and validation.

### Application layer
Use cases coordinating import, validation, computations, drawing-object updates, persistence and export preparation.

### Infrastructure layer
CSV/file parsing, IndexedDB, Worker API client, D1/R2 access in the Worker, PWA service worker, PDF rendering and optional sync.

### Presentation layer
React pages/components for workspace, coordinate grid, plotting canvas, computation reports, layout editor and export review.

## 6. Provenance and state

Each derived result should record:
- Source project/version.
- Input coordinate snapshot or stable hash.
- CRS and unit settings.
- Computation method and software version.
- Precision settings.
- Calculation timestamp.
- Warnings.
- Whether the value is raw, derived, adjusted or manually illustrated.

Raw field coordinates must not be mutated by an adjusted traverse.

## 7. Rendering strategy

Maintain one coordinate-space drawing model. On-screen preview and PDF renderer are separate views of the same model.

- Screen renderer: SVG with coordinate-anchored contextual features, per-layer colours, screen-only pan/zoom and direct feature-edit mode. Selected contextual features expose draggable handles; SVG pointer coordinates are inverted through the active view transform to preserve coordinate fidelity.
- PDF renderer: convert coordinate-space objects into page-space vector commands using millimetres.
- Avoid screenshot/bitmap PDF as final technical drawing.
- Keep annotations separate from surveyed boundary geometry. Direct feature editing changes annotation coordinates only; parcel field-coordinate vertices are not exposed as drag handles in this editor. Reject line collapse and adjacent polyline duplicates during pointer edits. Annotations can be reassigned among unlocked layers; built-in layers cannot be deleted, and custom layers with assigned objects cannot be deleted.
- Support layer visibility and lock state. Four built-in layers and up to 20 custom layers per project are supported. Custom names, colours and annotation assignments are persisted; the domain model validates layer count and colour values.

## 8. PWA and persistence

MVP:
- React + TypeScript + Vite.
- Installable manifest and service worker.
- IndexedDB for projects, coordinates, drawing objects and computation results.
- PWA application shell and responsive plotting workspace are implemented.
- Coordinate input, geometry, traverse, drawing annotations and survey-plan layout functions are implemented as root-level modules.
- Automated Node.js tests are defined at the repository root; the production build command runs them before Vite.
- Local IndexedDB project read/write and versioned JSON backup export/restore are implemented in the browser workspace. Browser-level offline and recovery testing remains required.
- No mandatory account for local-only mode.

Cloud phase:
- Worker API with explicit authentication and authorization.
- D1 for relational records.
- Workers KV for current private file objects; R2 is a future scale-up option.
- Optional cloud sync and conflict resolution.
- Data export and account deletion controls.
- Separate preview and production environments.

## 9. CLI and deployment configuration

The repository uses a root-level `wrangler.json` for the production Workers + Static Assets deployment. The separate Pages QA preview currently detects this file and logs a warning because it is not a Pages-specific Wrangler configuration. This warning is isolated to the Pages preview; do not remove or replace the Worker configuration to silence it. Keep deployment configuration at the repository root and do not introduce deployment subfolders.

Before wiring resources, inspect the active Cloudflare account and select/create only the required Worker, D1 database, R2 bucket and Git integration. Never put account tokens in repository files.

## 10. Security, privacy and caching

- Keep projects private by default.
- Authorize every project read/write and every R2 object read.
- Never trust a client-supplied project owner ID.
- Validate file type, size and parsing before retaining uploaded data.
- Do not execute spreadsheet macros.
- Keep private project APIs and PDF responses out of public caching.
- Cache versioned static assets safely.
- Store secrets only in Cloudflare secret bindings.
- Use Turnstile server-side validation where the feature needs it.
- Provide export/delete controls and document the retention policy before cloud launch.

## 11. Quality gates

- Syntax/build validation through the Vite production build.
- Node.js unit tests for numeric algorithms, unit handling, survey-plan layout and app-contract wiring.
- Golden tests for area, distance and bearing.
- Property/invariant tests where useful.
- Independent benchmark fixtures reviewed by a licensed surveyor.
- PDF tests for page dimensions and physical scale.
- Browser tests for import, plotting, annotation, persistence, restore and export (still outstanding; static app-contract tests do not replace browser testing).
- Worker API tests for authentication, authorization, input validation and private file access.
- Desktop, tablet and mobile viewport checks.
- Verify the Git repository contains no nested directories or files before major releases.
