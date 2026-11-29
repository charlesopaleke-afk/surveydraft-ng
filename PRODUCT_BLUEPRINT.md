# SurveyDraft NG — Product Blueprint

**Version:** 0.1  
**Date:** 29 November 2026  
**Status:** Initial product specification  
**Product:** Installable Progressive Web App (PWA)  
**Primary users:** Nigerian licensed surveyors, survey technicians and surveying firms

## 1. Product summary

SurveyDraft NG is a coordinate-to-survey-plan drafting application. A user imports field-obtained Easting/Northing coordinates, checks point order and coordinate-reference information, and the application creates a measured parcel drawing. The user can inspect computations, add drafting illustrations such as roads and adjoining features, choose a paper size and scale, edit plan information and export a vector-based PDF draft.

The product addresses the repetitive workflow of transferring field coordinates into external CAD software and manually arranging common survey-plan elements. It should make drafting faster while preserving technical traceability and professional review.

**Product promise:** Import coordinates. Compute. Plot. Annotate. Lay out. Export a draft plan for professional verification.

### MVP non-goals

- Replacing field surveying equipment or field observations.
- Claiming statutory approval or SURCON certification.
- Automatically issuing or validating land title.
- Generating a licensed surveyor's signature, stamp or seal.
- Guessing datum transformations, grid-to-ground corrections or survey-control parameters.
- Treating one sample plan as the official specification for every state.
- Replacing full CAD/GIS software for every advanced drafting use case.

## 2. Users and jobs to be done

### Survey technician
Needs to enter/import coordinates, check point order, see parcel shape, identify data problems and prepare a first draft for the responsible surveyor.

### Licensed surveyor
Needs to review input provenance, coordinate-reference settings, computations, annotations, scale and layout; correct the draft; and retain control of certification.

### Surveying firm
Needs reusable title-block profiles, saved projects, consistent output and eventually team review and revision history.

### Core jobs

1. Turn field coordinates into a parcel plot without manually redrawing every boundary.
2. Inspect calculated dimensions and area and compare them with field records.
3. Add roads, adjoining boundaries, reference lines and notes.
4. Arrange the drawing and plan information on a page at a known scale.
5. Produce a clear PDF draft for professional checking and completion.

## 3. Findings from the supplied plan references

The two supplied Nigerian survey-plan examples show common information and drawing conventions. They are visual references, not proof of a universal statutory layout.

Observed elements:
- Page border, including a double-line border in one example.
- Centered property-plan heading and ownership/property description.
- Location information such as road, layout/village, LGA and State.
- Drawing scale (1:500 in both examples).
- UTM origin/zone notation (Zone 31 in both examples).
- Plot area in square metres.
- North arrow and graphical scale bar.
- Parcel boundary with vertex markers.
- Segment distances and bearing/angle annotations.
- Existing-road or proposed-road annotation.
- Coordinate-reference labels around the sheet.
- Beacon identifiers and adjoining survey references in one example.
- Survey firm/contact block, plan number and certification area.
- Surveyor signature/seal/date area.
- Scale-factor/vector-correction notes in one example.

### Template principle

Templates must be configurable profiles. Page layout, field visibility, labels, colors, line weights and title-block arrangement must be separate from parcel geometry. Each template must be reviewed by practising licensed surveyors and, where necessary, relevant regulatory/state offices before being described as an approved official template.

## 4. Platform and principles

### Platform
Installable PWA optimized for desktop and tablet drafting, with usable mobile coordinate entry and project review.

### Why PWA
- One web codebase across supported desktop and mobile browsers.
- Installation on supported devices.
- Local-first drafting and offline access to saved work.
- Browser-based file import and PDF download.
- No app-store dependency for the initial release.

### Product principles
1. Coordinate-first: geometry derives from numeric coordinates, never pixels.
2. Deterministic: identical input and settings produce identical computations.
3. Auditable: preserve raw input and show every transformation or adjustment.
4. No silent correction: flag invalid/suspicious data rather than quietly changing it.
5. Vector output: PDF lines and text remain crisp and dimensionally controlled.
6. Professional control: drafting, review and certification are distinct states.
7. Template flexibility: metadata and page layout are configurable independently.
8. Offline-aware: local drafts remain available without a network connection.

## 5. MVP features

### 5.1 Project workspace
- Create, rename, open, duplicate and archive a survey project.
- Show project status and last edited time.
- Autosave locally.
- Export/import a project backup.

### 5.2 Coordinate input
- Manually add, edit, delete and reorder points.
- Import CSV; support comma, semicolon and tab delimiters.
- Provide column mapping when column order differs.
- Fields: point ID, Easting, Northing, optional beacon/monument ID, code and description.
- Preserve imported values and source row order.
- Validate duplicate IDs, missing/non-numeric values and repeated consecutive points.
- Require confirmation of point order and polygon closure behavior.

### 5.3 Coordinate-reference settings
- Explicitly select coordinate type and CRS.
- MVP supports user-declared projected coordinates in metres.
- Offer UTM Zone 31N and 32N as selectable options without guessing the correct zone.
- Record datum/realization and coordinate epoch where known and relevant.
- Never apply an unverified Nigeria-specific datum transformation.
- Warn when CRS, datum or units are missing or ambiguous.

### 5.4 Automatic plotting
- Connect vertices in the specified sequence.
- Option to close from last point to first point.
- Display point IDs, beacon IDs, boundary lines and segment labels.
- Fit parcel into a viewport without changing source coordinates.
- Pan, zoom, fit-to-view and reset.
- Preserve equal coordinate aspect ratio.

### 5.5 Geometry computations
- Segment distance.
- Whole-circle azimuth measured clockwise from north.
- Quadrantal bearing as an alternate display.
- Perimeter and coordinate-based polygon area.
- Signed area/orientation diagnostic.
- Separate computation precision from display precision.
- Show calculation method and source values in a report.

### 5.6 Drafting and annotation
- Add roads as coordinate-anchored lines or polylines.
- Add adjoining boundaries, reference lines and other linework.
- Add text labels, leaders, callouts and symbols.
- Set line style, weight and color.
- Edit, move, hide, lock and delete drawing annotations.
- Distinguish surveyed boundary geometry from illustrative/contextual linework.

### 5.7 Plan layout editor
- A4 and A3 initially; portrait and landscape.
- User-selectable drawing scale.
- Configurable page border and inner border.
- Editable title, owner/property description, location, LGA, State, plan number and firm details.
- North arrow and graphical scale bar.
- Plot area label and optional coordinate-reference annotations.
- Configurable title block and reserved certification area.
- Save/load template profiles.

### 5.8 PDF output
- Generate vector geometry and text, not a screenshot.
- Correct physical page size and orientation.
- Export a visibly marked draft PDF.
- Provide print-at-100% instructions and a scale check.
- Warn when selected scale cannot fit within the printable area.
- Keep signature/seal area blank and under licensed-surveyor control.

## 6. Later releases

- Traverse computations from observed bearings/angles and distances.
- Linear/angular misclosure reporting.
- Bowditch/Compass Rule adjustment.
- Transit adjustment.
- Versioned coordinate transformation support using verified parameters.
- Grid-to-ground and scale-factor workflows.
- Template library and firm branding.
- Cloud sync, team collaboration and role-based access.
- Surveyor-controlled review/sign-off workflow.
- CAD/DXF and GIS export.
- Offline basemaps and field-collection integrations.

## 7. Screen map

| Screen | Primary purpose | Key actions |
|---|---|---|
| Dashboard | Manage projects | New, open, duplicate, archive |
| Project setup | Define survey metadata | Location, CRS, datum, units |
| Coordinate importer | Load field data | Upload, map columns, validate, reorder |
| Computation review | Inspect geometry | Area, perimeter, bearings, distances, closure |
| Plotting studio | Edit drawing | Zoom, pan, labels, roads, linework, symbols |
| Plan layout editor | Arrange sheet | Template, page, scale, title block, border |
| Export and review | Deliver draft | Preview, warnings, PDF export |

## 8. Main user journey

1. Create a project.
2. Enter project metadata and explicitly declare units and coordinate-reference information.
3. Import CSV or enter coordinates manually.
4. Preview rows and confirm coordinate columns and point order.
5. Validate input and report issues.
6. Confirm geometry input.
7. Calculate polygon and segment information.
8. Inspect parcel plot and computation report.
9. Add road lines, adjoining features and annotations as separate drawing objects.
10. Select template, page size, orientation and scale.
11. Run pre-export checks and review unresolved items.
12. Export a clearly marked draft PDF.
13. Licensed surveyor independently checks source observations, reference system, computations, annotations and required professional details, then controls final certification.

### Key states
Empty project; import in progress; column mapping; validation failed; awaiting point-order confirmation; computed; drawing edited; layout warning; draft ready for review; PDF exported; revised draft.

## 9. Data model

### Project
`id`, `name`, `owner_description`, `location_description`, `road_or_layout`, `village_or_district`, `lga`, `state`, `country`, `plan_number`, `template_id`, `status`, `created_at`, `updated_at`.

### CoordinateReference
`coordinate_type`, `crs_identifier`, `datum_name`, `datum_realization`, `utm_zone`, `hemisphere`, `linear_unit`, `coordinate_epoch`, `transformation_id`, `transformation_version`, `user_confirmation_status`.

### SurveyPoint
`id`, `project_id`, `sequence`, `point_name`, `easting`, `northing`, `beacon_id`, `point_code`, `description`, `source_row`, `source_file_name`.

### ComputationRun
`id`, `project_id`, `input_hash`, `method`, `software_version`, `precision_settings`, `result_json`, `warnings`, `created_at`.

### DrawingObject
`id`, `project_id`, `object_type`, `geometry`, `label`, `style`, `layer`, `visibility`, `locked`, `source` (surveyed, calculated, user-illustration or imported).

### LayoutProfile
`id`, `name`, `paper_size`, `orientation`, `scale_denominator`, `margins`, `border_settings`, `title_block_schema`, `style_settings`, `version`.

### ExportRecord
`id`, `project_id`, `format`, `layout_profile_version`, `computation_run_id`, `file_name`, `exported_at`, `draft_watermark_status`.

MVP storage: IndexedDB, with user-triggered project backup/export. Later: authenticated cloud database and object storage with sync/conflict handling and account deletion.

## 10. Geometry and computation approach

### Segment calculations
For P1(E1,N1) and P2(E2,N2):
- ΔE = E2 − E1
- ΔN = N2 − N1
- Distance = √(ΔE² + ΔN²)
- Whole-circle azimuth = atan2(ΔE, ΔN), normalized to [0°, 360°).

Bearing displays must state the convention. Whole-circle azimuth must not be confused with mathematical angle measured from the X axis.

### Polygon area
Use coordinate-based polygon area on ordered vertices. Do not compute authoritative area from screen pixels. Preserve signed area/orientation as a diagnostic. Report square metres only when units and coordinate interpretation justify it.

### Traverse adjustment separation
Coordinates supplied by the user are plotted as supplied. Traverse observations (angles/bearings and distances) form a separate computation workflow. Show raw observations, unadjusted coordinates, misclosure, adjustment method, corrections and adjusted coordinates. Never overwrite raw field observations. Adoption of adjusted coordinates for drafting requires explicit user action.

### CRS and transformation
A transformation must identify source/target CRS, parameter set and source, version, operation, units and accuracy metadata where available. If the required verified transformation is unavailable, stop and tell the user that coordinates remain in their source reference system.

## 11. Scale and drawing behavior

The drawing model is stored in survey coordinate space. The viewport maps coordinate space to screen space; it never changes coordinates.

For scale 1:S and ground distance d metres:

`paper distance (mm) = d × 1000 / S`

Example: 20 m at 1:500 must occupy 40 mm on paper at 100% print.

The layout engine must preserve aspect ratio, account for margins/borders/title block, keep selected scale fixed unless user changes it, warn if the parcel does not fit and include a known-length scale check. North arrow behavior must distinguish grid north from true north; do not derive true north without appropriate reference information.

## 12. Validation and professional controls

### Input validation
Missing/malformed rows; duplicate point names; duplicate consecutive coordinates; repeated first/last point when auto-close is enabled; insufficient vertices; self-intersecting polygons; implausible ranges; mixed/unknown units; unspecified CRS/datum; unconfirmed point order.

### Computation validation
Segment consistency; polygon orientation/closure; area/perimeter units; traverse misclosure and relative precision when applicable; adjustment method preconditions; before/after coordinate comparison.

### Layout validation
Plot clipping; label collisions; scale mismatch; missing plan metadata; missing north/reference information; text outside printable area; illegible text at selected page size.

### Certification boundary
Export must present unresolved warnings. The application must not label output certified, approved or SURCON-compliant without a validated, authorized workflow and evidence supporting that claim.

## 13. Security and reliability

MVP: local-first storage; clear export/backup; no transmission of coordinates unless disclosed and authorized; validate imported files; never execute spreadsheet macros; collect only necessary information; confirm destructive deletion.

Later cloud product: authentication, role-based access, encryption in transit/at rest, project access controls, audit events, account/data deletion, backups and recovery.

## 14. Monetization hypothesis

Potential tiers, subject to customer validation:
- Starter: local projects and basic plotting.
- Professional: advanced computations, templates, CAD/PDF export and project history.
- Firm: shared workspaces, firm title blocks and team review.

Do not set prices before customer interviews and willingness-to-pay validation.

## 15. Success measures

- Time from coordinate import to first valid plot.
- Percentage of imports accepted without manual cleanup.
- Coordinate/CRS issues detected before export.
- Agreement with independently verified benchmark computations.
- PDF physical-scale accuracy at 100% print.
- Manual corrections required after export.
- Draft completion rate and reported time saved.

No accuracy claim should be made until a documented benchmark suite has been independently checked.

## 16. Risks

| Risk | Mitigation |
|---|---|
| Incorrect coordinate interpretation | Explicit CRS/datum/unit declaration; block unknown transformations |
| Incorrect bearing convention | Display convention and test known cases |
| Incorrect area from point ordering | Confirm order; detect self-intersection and orientation |
| PDF scale changes when printed | Physical units, vector PDF and actual-size scale check |
| Template mistaken for official plan | Reference-template status pending professional validation |
| PDF mistaken for certified survey | Draft status and professional-review boundary |
| Adjustment overwrites field data | Immutable raw observations and explicit adjustment operation |

## 17. MVP definition of done

A technician can create a project, specify units/CRS, import and map a coordinate CSV, correct issues and confirm point order, generate a polygon, view area/perimeter/distance/bearing, add a road and annotation, select page size/scale, export a vector PDF draft and reopen the project with original coordinates and edits intact.

Before operational use, computations and templates must be checked against independently prepared survey examples by licensed surveyors.

## 18. Open questions

- Official state-specific plan layouts and required fields.
- Applicable SURCON and state survey office requirements.
- Datum/realization and verified transformations to support.
- Default page size and orientation.
- Required bearing/angle notation conventions.
- Local-only versus cloud-synced first commercial release.
- Whether DXF export belongs in the MVP.
- Final branding, user roles, business model and pricing.
