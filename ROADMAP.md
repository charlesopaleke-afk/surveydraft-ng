# SurveyDraft NG — Development Roadmap

## Milestone 0 — Requirements and benchmark agreement
- Review reference plan layouts with practising licensed surveyors.
- Confirm terminology, expected fields, line styles and certification boundaries.
- Agree independent benchmark coordinates/computations.
- Document supported coordinate systems and units.
- Decide whether DXF export is required in the first release.

**Exit:** Requirements and test fixtures reviewed by domain professionals.

## Milestone 1 — Geometry core
- Coordinate types and validation.
- Distance and azimuth functions.
- Polygon closure, area and perimeter.
- Orientation, duplicate and self-intersection checks.
- Unit tests and independent golden tests.

**Exit:** Geometry agrees with reviewed benchmark cases within defined tolerances.

## Milestone 2 — Coordinate import and projects
- CSV import and column mapping.
- Manual coordinate editor.
- Point sequencing and validation UI.
- Project model and IndexedDB persistence.
- Backup/import format.

**Exit:** User can import, correct, save and reopen project coordinates.

## Milestone 3 — Plotting studio
- Coordinate-space SVG rendering.
- Pan/zoom/fit.
- Point and dimension labels.
- Drawing layers and style controls.
- Coordinate-anchored roads and annotation tools.

**Exit:** User can create and edit a plot and contextual drawing.

## Milestone 4 — Layout and vector PDF
- A4/A3 page model.
- Scale conversion and fit warnings.
- Border and configurable title block.
- North arrow, scale bar, coordinate annotations.
- Vector PDF renderer and physical-scale tests.

**Exit:** PDF passes page-size and physical-scale validation.

## Milestone 5 — Cloudflare hosting and cloud persistence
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
