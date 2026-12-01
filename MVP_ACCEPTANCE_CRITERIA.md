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
- [x] User can add roads, proposed roads, adjoining boundaries and reference lines as coordinate-based lines or multi-vertex polylines.
- [x] User can add text labels and notes at coordinate anchors.
- [x] Parcel boundary coordinates remain separate from contextual drawing linework.
- [x] Four default layers group roads/access, adjoining context, references and text/notes.
- [x] Each default layer can be hidden or locked; objects in locked layers cannot be edited or deleted until unlocked.
- [x] Polyline vertex lists can be edited by replacing ordered Easting,Northing coordinate pairs.
- [x] Layer visibility and lock states are preserved in local projects and JSON backups.
- [x] Static app-contract checks confirm the React controls are wired to layer, polyline, project persistence and PDF export functions.
- [x] Up to 20 custom layers can be created, renamed and assigned a six-digit hexadecimal colour. Their colours are applied to screen drawings and vector survey-plan exports; the domain model enforces the layer limit.\n- [x] Annotation objects can be reassigned to any existing unlocked layer. Built-in layers are protected from deletion; custom layers cannot be deleted while they contain assigned annotations.\n- [x] Direct feature-edit mode selects contextual lines, exposes draggable line endpoints and polyline vertices, and repositions text anchors.\n- [x] Arrow-key nudges move a selected handle by one screen pixel at the current zoom.\n- [x] Pointer movement is converted back into project coordinates using the SVG view transform; the drawing transform is frozen during a drag to prevent view jumps.\n- [x] Zero-length lines and adjacent duplicate polyline vertices are rejected during direct editing.\n- [x] Parcel field-coordinate vertices are not draggable through the contextual annotation editor.\n- [ ] Real browser tests for mouse, touch and keyboard interaction remain outstanding.
- [x] Screen-only zoom in/out, fit-to-view and pointer-drag panning are implemented; survey coordinates and PDF page scale remain unchanged.

## E. Layout
- [x] Current prototype supports A4 and A3 portrait sheets; landscape orientation and continuation sheets are not implemented.
- [x] Drawing frame is defined in physical millimetres inside a double-line border and above a configurable title block.
- [x] A plot that does not fit causes a visible warning; PDF export is blocked and the selected scale is never silently changed.
- [x] Title-block fields include owner, locality, LGA, state, surveyor name, registration number, plan number and survey date.
- [x] Grid-north arrow, graphical scale, beacon labels, boundary distances and quadrantal bearings are included in the draft output.
- [x] Standard, compact and expanded double-border layout profiles are selectable; the profiles are formatting choices, not claims of statutory approval.
- [x] Plan title and an optional manually entered scale-factor/vector note are editable. The note is printed verbatim and is never computed by the app.
- [x] Page-space X/Y placement offsets move the drawing in millimetres without changing its scale; fit checks respond to the offsets.
- [x] An optional coordinate schedule prints original entered point IDs, Eastings and Northings. Current single-sheet schedule limit is 30 points; larger schedules are blocked rather than silently truncated.
- [ ] Firm-specific and jurisdiction-specific template profiles still require licensed-surveyor review and additional variants.
- [ ] True-north support and convergence handling are not implemented; current north arrow is explicitly grid north.

## F. PDF export
- [x] Export produces a vector-based PDF from drawing commands rather than a screenshot.
- [x] A4/A3 portrait page dimensions (210 × 297 mm and 297 × 420 mm) are set in the PDF page MediaBox; verified by an automated test.
- [x] Model-level physical scale conversion is covered by tests for metre and feet projects.
- [x] Page placement offsets and fixed-scale invariance are covered by tests.
- [x] Template profiles, coordinate schedules and scale-factor note handling are covered by tests.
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
