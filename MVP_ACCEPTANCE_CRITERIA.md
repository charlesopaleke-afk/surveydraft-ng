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
- User can select A4/A3, portrait/landscape and scale.
- Drawing frame accounts for margins, borders and title block.
- A plot that does not fit causes a warning; scale is not silently changed.
- Title-block fields are editable.
- North arrow and scale bar are present when enabled.
- Grid north and true north are not conflated.

## F. PDF export
- Export produces a vector-based PDF.
- PDF page dimensions match selected paper size.
- A known-length line matches selected physical scale at 100%.
- Labels are legible and stay within the page.
- Draft status is obvious.
- Signature/seal area is blank; the product does not generate fake professional credentials.
- Original project remains editable after export.

## G. Offline and recovery
- User can reopen a saved local project while offline.
- User can export a project backup.
- User can import a backup into a clean workspace.
- Failed import/export shows an actionable error.
