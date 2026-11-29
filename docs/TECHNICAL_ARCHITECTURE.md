# SurveyDraft NG — Technical Architecture

## 1. Proposed stack

- React + TypeScript + Vite frontend.
- Installable PWA with service worker and web manifest.
- SVG-based coordinate-space drawing model for the initial editor.
- IndexedDB for local project and drawing persistence.
- Vector PDF renderer using physical page units.
- Optional later backend for authentication, cloud database, object storage and team collaboration.

This is a proposed architecture, not a statement that production services are deployed.

## 2. Proposed source structure

```text
surveydraft-ng/
├── public/
│   ├── manifest.webmanifest
│   └── icons/
├── src/
│   ├── app/
│   │   ├── routes/
│   │   └── shell/
│   ├── features/
│   │   ├── projects/
│   │   ├── coordinates/
│   │   ├── computations/
│   │   ├── plotting/
│   │   ├── annotations/
│   │   ├── layouts/
│   │   └── export/
│   ├── domain/
│   │   ├── models/
│   │   ├── geometry/
│   │   ├── units/
│   │   └── validation/
│   ├── infrastructure/
│   │   ├── importers/
│   │   ├── persistence/
│   │   └── pdf/
│   ├── components/
│   └── styles/
├── tests/
│   ├── unit/
│   ├── integration/
│   └── fixtures/
├── docs/
└── specs/
```

## 3. Architectural boundaries

### Domain layer
Pure TypeScript types/functions. No DOM, React, IndexedDB or PDF-library dependencies. Owns coordinates, segments, polygons, traverse observations, adjustment methods, units and validation rules.

### Application layer
Use cases coordinating import, validation, computation, drawing-object updates, persistence and export preparation.

### Infrastructure layer
CSV/file parsing, IndexedDB, PWA service worker, vector/PDF rendering and optional cloud API adapters.

### Presentation layer
React pages/components for workspace, coordinate grid, plotting canvas, computation reports, layout editor and export review.

## 4. Data flow

```text
CSV / Spreadsheet / Manual Input
              |
              v
       Import and Mapping
              |
              v
      Raw Input Preservation
              |
              v
        Input Validation
              |
       User Confirms Order
              |
              v
      Geometry / Computation
              |
       +------+------+
       |             |
       v             v
  Plot Geometry   Computation Report
       |             |
       +------+------+
              |
              v
      Drawing Object Model
              |
              v
        Layout Renderer
              |
              v
       Vector PDF Export
              |
              v
      Professional Review
```

## 5. Provenance and state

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

## 6. Rendering

Maintain one coordinate-space drawing model. On-screen preview and PDF renderer are separate renderers of the same model.

- Screen: SVG initially, with crisp paths, labels and interactive hit targets.
- PDF: convert coordinate-space geometry into page-space vector commands using millimetres.
- Avoid screenshot/bitmap PDF as the final technical drawing.
- Keep annotations separate from surveyed boundary geometry.
- Support layer visibility and locking.

## 7. PWA and persistence

MVP:
- React + TypeScript + Vite.
- Installable manifest and service worker.
- IndexedDB for projects, coordinates, drawing objects and computation results.
- Offline read/write of local projects.
- Export/import a documented JSON project backup.
- No mandatory account for local-only mode.

Later:
- Backend API, authentication, cloud database and object storage.
- Sync conflict resolution.
- Team roles and audit trail.
- Account and data deletion workflow.

## 8. Quality gates

- Strict TypeScript.
- Unit tests for numeric algorithms and unit handling.
- Golden tests for area, distance and bearing.
- Property/invariant tests where useful.
- Independent benchmark fixtures reviewed by a licensed surveyor.
- PDF tests for page dimensions and physical scale.
- Browser tests for import, plotting, annotation, persistence, restore and export.
- Desktop, tablet and mobile viewport checks.

## 9. Non-functional requirements

- Precision: preserve input values; round only for display/export labels.
- Reliability: errors must be visible; no silent coordinate mutation.
- Performance: plotting and coordinate editing should remain responsive for normal parcel-size datasets; benchmark larger jobs before setting formal limits.
- Accessibility: keyboard-operable forms, clear labels and sufficient contrast.
- Privacy: local-first by default; disclose any future server-side processing.
- Portability: project backup format should be versioned and documented.
