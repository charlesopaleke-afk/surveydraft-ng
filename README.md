# SurveyDraft NG

**Coordinate-to-survey-plan drafting workspace for Nigerian surveying professionals.**

SurveyDraft NG is planned as an installable Progressive Web App (PWA) that helps survey technicians and licensed surveyors turn field-obtained coordinates into measured parcel drawings and customizable survey-plan PDF drafts.

The goal is to reduce repetitive drafting work: import coordinates, validate them, calculate geometry, plot the parcel, add contextual drawing features, arrange a page layout and export a vector PDF for professional review.

## Project status

- Product blueprint: initial specification in `docs/PRODUCT_BLUEPRINT.md`
- Technical architecture: proposed in `docs/TECHNICAL_ARCHITECTURE.md`
- Computation specification: proposed in `specs/COMPUTATION_SPEC.md`
- MVP acceptance criteria: proposed in `specs/MVP_ACCEPTANCE_CRITERIA.md`
- Roadmap and decisions: documented under `docs/`
- Precision computation engine: not yet implemented or independently validated
- Regulatory/template validation: pending review by practising licensed surveyors and relevant authorities

## Core workflow

1. Create a survey project.
2. Enter project information and explicitly declare coordinate reference settings.
3. Import CSV coordinates or enter points manually.
4. Validate rows, point order, units and coordinate reference information.
5. Plot the parcel and calculate area, perimeter, segment distances and bearings.
6. Add roads, adjoining features, labels and other annotations.
7. Select a layout template, page size, orientation and scale.
8. Review warnings and export a draft PDF.
9. A licensed surveyor independently verifies the technical work and controls professional certification.

## Proposed technology direction

- Frontend: React + TypeScript + Vite
- Platform: installable PWA
- Drawing: coordinate-space geometry rendered as SVG/Canvas
- Local persistence: IndexedDB
- PDF: vector-based PDF output with physical page dimensions and scale checks
- Later: authentication, cloud project sync, team workspaces and subscriptions

This is a proposed architecture, not a claim that production infrastructure is already implemented.

## Documentation

- [Product blueprint](docs/PRODUCT_BLUEPRINT.md)
- [Technical architecture](docs/TECHNICAL_ARCHITECTURE.md)
- [Survey computation specification](specs/COMPUTATION_SPEC.md)
- [MVP acceptance criteria](specs/MVP_ACCEPTANCE_CRITERIA.md)
- [Development roadmap](docs/ROADMAP.md)
- [Decision log](docs/DECISIONS.md)

## Professional-use and safety notice

All sample coordinates and plan details are illustrative. Do not use them as actual survey observations. The software is a drafting and computation aid, not a certification authority. A generated plan must remain clearly marked as a draft until a licensed surveyor has checked the source observations, coordinate reference system, computations, annotations and final presentation, and has personally completed any required certification. The application must never generate or imitate a professional's signature, stamp or seal.
