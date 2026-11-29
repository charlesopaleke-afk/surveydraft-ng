# SurveyDraft NG — MVP Acceptance Criteria

## A. Project and coordinate import
- User can create a project and enter project name, location and coordinate settings.
- CSV importer maps point ID, Easting and Northing and previews rows before import.
- User can confirm or reorder the point sequence before plotting.
- Missing, malformed and non-numeric values are highlighted.
- Raw imported values and source row order are preserved.
- Fewer than three usable vertices cannot create a polygon.
- Import failure is visible and does not silently replace existing project data.

## B. Plot and geometry
- Points connect in sequence and polygon closure is explicit.
- Plot preserves coordinate aspect ratio.
- User can zoom, pan and fit the plot to view.
- Area/perimeter derive from coordinates, never screen pixels.
- Segment length and azimuth are available for every edge.
- Bearing convention and units are visible.
- Duplicate/zero-length segments and self-intersections are warned about.
- Coordinates are not silently adjusted.

## C. Project persistence
- User can save a project locally in IndexedDB.
- User can list, reopen and delete saved projects.
- Project saving preserves project metadata, raw coordinates and drawing annotations.
- User can export a versioned JSON backup and restore it in a browser.
- Storage errors are shown without silently discarding the active project.

## D. Drawing annotations
- User can add a road as a line/polyline in drawing coordinates.
- User can add labels and contextual reference lines.
- Surveyed boundary objects and illustrative objects are distinguishable.
- User can edit, hide, lock and delete annotations.
- Annotations remain anchored when viewport scale changes.

## E. Layout
- [x] Current prototype supports A4 and A3 landscape sheets; portrait orientation is not implemented.
- [x] Drawing frame is defined in physical millimetres inside a double-line border and above a configurable title block.
- [x] A plot that does not fit causes a visible warning; PDF export is blocked and the selected scale is never silently changed.
- [x] Title-block fields include owner, locality, LGA, state, surveyor name, registration number, plan number and survey date.
- [x] Grid-north arrow, graphical scale, beacon labels, boundary distances and quadrantal bearings are included in the draft output.
- [x] Standard, compact and expanded double-border layout profiles are selectable; the profiles are formatting choices, not claims of statutory approval.\n- [x] Plan title and an optional manually entered scale-factor/vector note are editable. The note is printed verbatim and is never computed by the app.\n- [x] Page-space X/Y placement offsets move the drawing in millimetres without changing its scale; fit checks respond to the offsets.\n- [x] An optional coordinate schedule prints original entered point IDs, Eastings and Northings. Current single-sheet schedule limit is 30 points; larger schedules are blocked rather than silently truncated.\n- [ ] Firm-specific and jurisdiction-specific template profiles still require licensed-surveyor review and additional variants.
- [ ] True-north support and convergence handling are not implemented; current north arrow is explicitly grid north.

## F. PDF export
- [x] Export produces a vector-based PDF from drawing commands rather than a screenshot.
- [x] A4/A3 landscape page dimensions are set in the PDF page MediaBox.
- [x] Model-level physical scale conversion is covered by tests for metre and feet projects.\n- [x] Page placement offsets and fixed-scale invariance are covered by tests.\n- [x] Template profiles, coordinate schedules and scale-factor note handling are covered by tests.
- [ ] Independent measurement of a known-length line on a printed/exported PDF at 100% remains required.
- [ ] Label collision, clipping and legibility checks require visual and print review.
- [x] Draft status is printed on the sheet.
- [x] No surveyor signature, SURCON stamp or certification is generated.
- [x] The original project remains editable after export.

## G. Offline and recovery
- User can reopen a saved local project while offline.
- User can export a project backup.
- User can import a backup into a clean workspace.
- Failed import/export shows an actionable error.
