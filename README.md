# SurveyDraft NG

**Coordinate-to-survey-plan drafting workspace for Nigerian surveying professionals.**

SurveyDraft NG is an installable Progressive Web App (PWA) concept for turning field-obtained coordinates into measured parcel drawings and customizable survey-plan PDF drafts.

The goal is to reduce repetitive drafting work: import coordinates, validate them, calculate geometry, plot the parcel, add roads and other drawing annotations, arrange a page layout, and export a vector PDF for professional review.

## Project status

**Current stage:** Product specification and project foundation.

- Product blueprint: documented in `PRODUCT_BLUEPRINT.md`
- Technical architecture: documented in `TECHNICAL_ARCHITECTURE.md`
- Survey computation rules: documented in `COMPUTATION_SPEC.md`
- MVP acceptance criteria: documented in `MVP_ACCEPTANCE_CRITERIA.md`
- Development roadmap: documented in `ROADMAP.md`
- Product decisions: documented in `DECISIONS.md`
- Precision computation engine: not yet implemented or independently validated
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
- Coordinate validation and point-order confirmation.
- Automatic parcel plotting.
- Coordinate-derived area and perimeter.
- Segment distances and whole-circle azimuths, with the convention clearly stated.
- Editable roads, lines, labels and drafting annotations.
- Configurable survey-plan title block and page layout.
- A4/A3 page options and selectable drawing scales.
- Vector-based PDF export with physical-scale checks.
- Local project saving and backup.

Advanced traverse closure, Bowditch and Transit adjustments, verified coordinate transformations, CAD/DXF export, cloud sync and team collaboration are planned for later milestones. Raw field coordinates must remain preserved; adjustment must be a separate, explicit and auditable operation.

## Technology direction

- **Frontend:** React, TypeScript and Vite.
- **Platform:** Installable PWA.
- **Drawing:** Coordinate-space geometry rendered with SVG or Canvas.
- **Local persistence:** IndexedDB.
- **PDF:** Vector output using physical page units and scale verification.
- **Future services:** Optional authentication, cloud project sync, team workspaces and subscriptions.

This is the proposed architecture. It does not mean that the production application or backend has already been implemented.

## Repository structure — flat layout only

This project intentionally uses **no subfolders**. Keep all tracked files directly in the repository root.

```text
surveydraft-ng/
├── README.md
├── PRODUCT_BLUEPRINT.md
├── TECHNICAL_ARCHITECTURE.md
├── COMPUTATION_SPEC.md
├── MVP_ACCEPTANCE_CRITERIA.md
├── ROADMAP.md
├── DECISIONS.md
├── CONTRIBUTING.md
└── .gitignore
```

When application code is added, keep it flat too. Use descriptive filenames such as `App.tsx`, `geometry.ts`, `coordinate-import.ts`, `plot-canvas.tsx`, `pdf-export.ts` and `styles.css`. Do not introduce `src/`, `docs/`, `specs/`, `components/`, `assets/` or other nested directories.

Before every major push, inspect the complete repository tree and confirm that no directories or nested files have been introduced. Keep imports, build configuration, PWA assets and deployment settings compatible with the flat structure.

## Development priorities

1. Implement and independently test the geometry core: coordinate validation, distance, azimuth, polygon area and perimeter.
2. Build CSV import and point-order review.
3. Connect the geometry engine to the plotting studio.
4. Add coordinate-anchored roads and drawing annotations.
5. Build a true-scale layout and vector PDF export.
6. Validate sample outputs against independent benchmark cases reviewed by licensed surveyors.

## Professional-use notice

SurveyDraft NG is a drafting and computation aid, not a certification authority. The supplied Nigerian survey plans are initial visual references, not proof of a universal approved template. All sample coordinates and plan details are illustrative and must never be used as actual survey observations.

Every generated plan must remain clearly marked as a draft until a licensed surveyor has checked the source observations, coordinate reference system, computations, annotations and final presentation, and has personally completed any required certification. The application must not generate or imitate a professional's signature, stamp or seal.

## Contribution principles

- Keep the repository flat; no subfolders.
- Keep geometry calculations deterministic and separate from interface code.
- Preserve raw observations and record derived/adjusted values separately.
- Never guess coordinate transformations or datum parameters.
- Add tests and independently checked benchmark cases for numeric changes.
- Keep PDF output vector-based and physically scale-aware.
- Update this README and the relevant root-level specification when product behavior changes.
