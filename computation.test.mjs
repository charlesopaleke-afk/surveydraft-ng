import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateSegment,
  calculatePolygon,
  azimuthToQuadrantBearing,
  validateCoordinatePoints,
  parseCoordinateCsv,
  GeometryValidationError
} from './geometry.mjs';
import { calculateTraverse, adjustTraverse } from './traverse.mjs';

const square = [
  { id: 'A', easting: 0, northing: 0 },
  { id: 'B', easting: 10, northing: 0 },
  { id: 'C', easting: 10, northing: 10 },
  { id: 'D', easting: 0, northing: 10 }
];
const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' differs from ' + expected);

test('segment calculations use azimuth clockwise from north', () => {
  close(calculateSegment(square[0], square[1]).distance, 10);
  close(calculateSegment(square[0], square[1]).azimuthDegrees, 90);
  close(calculateSegment(square[0], { easting: 0, northing: 5 }).azimuthDegrees, 0);
  close(calculateSegment(square[0], { easting: -5, northing: 0 }).azimuthDegrees, 270);
  close(calculateSegment(square[0], { easting: 0, northing: -5 }).azimuthDegrees, 180);
});

test('zero-length segments are rejected because their bearing is undefined', () => {
  assert.throws(() => calculateSegment(
    { id: 'A', easting: 5, northing: 5 },
    { id: 'B', easting: 5, northing: 5 }
  ), /zero-length segment/);
});

test('quadrant bearing formatter uses cardinal and quadrant labels', () => {
  assert.equal(azimuthToQuadrantBearing(0), 'N');
  assert.equal(azimuthToQuadrantBearing(90), 'E');
  assert.equal(azimuthToQuadrantBearing(180), 'S');
  assert.equal(azimuthToQuadrantBearing(270), 'W');
  assert.match(azimuthToQuadrantBearing(45), /^N 45° 00′ 00\.0″ E$/);
  assert.match(azimuthToQuadrantBearing(135), /^S 45° 00′ 00\.0″ E$/);
  assert.match(azimuthToQuadrantBearing(225), /^S 45° 00′ 00\.0″ W$/);
  assert.match(azimuthToQuadrantBearing(315), /^N 45° 00′ 00\.0″ W$/);
});

test('square polygon has area 100, perimeter 40 and counterclockwise orientation', () => {
  const result = calculatePolygon(square);
  close(result.area, 100);
  close(result.perimeter, 40);
  close(result.signedArea, 100);
  assert.equal(result.orientation, 'counterclockwise');
  assert.equal(result.areaUnit, 'm²');
  assert.equal(result.segments.length, 4);
});

test('translated UTM-scale coordinates retain small parcel area', () => {
  const translated = [
    { id: '1', easting: 500000, northing: 760000 },
    { id: '2', easting: 500010, northing: 760000 },
    { id: '3', easting: 500010, northing: 760010 },
    { id: '4', easting: 500000, northing: 760010 }
  ];
  close(calculatePolygon(translated).area, 100);
});

test('blank coordinate fields are rejected instead of being interpreted as zero', () => {
  const result = validateCoordinatePoints([
    { id: '1', easting: 10, northing: 10 },
    { id: '2', easting: '', northing: 10 },
    { id: '3', easting: 10, northing: 20 }
  ]);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => error.includes('non-numeric')));
});

test('rectangle area is computed from coordinates, not screen dimensions', () => {
  const rectangle = [
    { id: '1', easting: 2, northing: 3 },
    { id: '2', easting: 12, northing: 3 },
    { id: '3', easting: 12, northing: 8 },
    { id: '4', easting: 2, northing: 8 }
  ];
  const result = calculatePolygon(rectangle);
  close(result.area, 50);
  close(result.perimeter, 30);
});

test('clockwise ordering preserves negative signed area', () => {
  const result = calculatePolygon([...square].reverse());
  close(result.signedArea, -100);
  assert.equal(result.orientation, 'clockwise');
});

test('repeated closing coordinate is normalized and does not create a zero-length side', () => {
  const result = calculatePolygon([...square, { ...square[0], id: 'A-close' }]);
  assert.equal(result.points.length, 4);
  assert.equal(result.segments.length, 4);
  close(result.perimeter, 40);
});

test('self-intersecting bow-tie boundary is rejected', () => {
  const bowTie = [
    { id: '1', easting: 0, northing: 0 },
    { id: '2', easting: 10, northing: 10 },
    { id: '3', easting: 0, northing: 10 },
    { id: '4', easting: 10, northing: 0 }
  ];
  assert.throws(() => calculatePolygon(bowTie), GeometryValidationError);
});

test('invalid coordinate values and zero-length sides are flagged', () => {
  const result = validateCoordinatePoints([
    { id: 'A', easting: 0, northing: 0 },
    { id: 'B', easting: 0, northing: 0 },
    { id: 'C', easting: 'bad', northing: 2 }
  ]);
  assert.equal(result.valid, false);
  assert.ok(result.errors.length >= 2);
});

test('feet input is labelled as square feet without conversion', () => {
  const result = calculatePolygon(square, { unit: 'ft' });
  close(result.area, 100);
  assert.equal(result.areaUnit, 'ft²');
});

test('CSV importer recognises Easting and Northing headers with units', () => {
  const csv = 'Easting (m),Northing (m)\n529626,782884\n529606,782873\n529589,782869\n529577,782895';
  const result = parseCoordinateCsv(csv);
  assert.equal(result.points.length, 4);
  assert.equal(result.points[0].easting, 529626);
  assert.equal(result.points[0].northing, 782884);
  assert.equal(result.errors.length, 0);
});

test('CSV importer maps headers and quoted beacon fields', () => {
  const csv = 'Point,Easting,Northing,Beacon\nA,500000,760000,"BM, 01"\nB,500010,760000,B2\nC,500010,760010,B3';
  const result = parseCoordinateCsv(csv);
  assert.equal(result.points.length, 3);
  assert.equal(result.points[0].beaconId, 'BM, 01');
  close(result.points[1].easting, 500010);
  assert.equal(result.errors.length, 0);
});

test('closed square traverse reports zero misclosure', () => {
  const sides = [
    { id: '1', distance: 10, azimuthDegrees: 90 },
    { id: '2', distance: 10, azimuthDegrees: 0 },
    { id: '3', distance: 10, azimuthDegrees: 270 },
    { id: '4', distance: 10, azimuthDegrees: 180 }
  ];
  const result = calculateTraverse(sides);
  close(result.linearMisclosure, 0);
  assert.equal(result.relativePrecision, null);
  assert.equal(result.isClosedWithinTolerance, true);
});

test('Bowditch correction distributes departure misclosure by side length', () => {
  const sides = [
    { id: '1', distance: 10, azimuthDegrees: 0 },
    { id: '2', distance: 10, azimuthDegrees: 90 },
    { id: '3', distance: 10, azimuthDegrees: 180 }
  ];
  const result = calculateTraverse(sides);
  close(result.sumLatitude, 0);
  close(result.sumDeparture, 10);
  close(result.linearMisclosure, 10);
  close(result.relativePrecision, 3);
  const adjusted = adjustTraverse(sides, 'bowditch');
  close(adjusted.adjustedSides[0].correctionDeparture, -10 / 3);
  close(adjusted.adjustedSides[1].adjustedDeparture, 20 / 3);
  close(adjusted.residual, 0);
});

test('Transit adjustment distributes corrections by absolute latitude and departure', () => {
  const sides = [
    { id: '1', distance: 10, azimuthDegrees: 0 },
    { id: '2', distance: 10, azimuthDegrees: 90 },
    { id: '3', distance: 10, azimuthDegrees: 180 }
  ];
  const adjusted = adjustTraverse(sides, 'transit');
  close(adjusted.adjustedSides[1].correctionDeparture, -10);
  close(adjusted.residual, 0);
});

test('Transit adjustment blocks a zero departure denominator', () => {
  const sides = [
    { id: '1', distance: 10, azimuthDegrees: 0 },
    { id: '2', distance: 10, azimuthDegrees: 0 },
    { id: '3', distance: 10, azimuthDegrees: 180 }
  ];
  assert.throws(() => adjustTraverse(sides, 'transit'), /sum of absolute departures is zero/);
});

test('blank traverse distance or azimuth is rejected instead of becoming zero', () => {
  assert.throws(() => calculateTraverse([
    { id: '1', distance: 10, azimuthDegrees: 0 },
    { id: '2', distance: '', azimuthDegrees: 90 },
    { id: '3', distance: 10, azimuthDegrees: 180 }
  ]), /missing distance or azimuth/);
  assert.throws(() => calculateTraverse([
    { id: '1', distance: 10, azimuthDegrees: 0 },
    { id: '2', distance: 10, azimuthDegrees: '' },
    { id: '3', distance: 10, azimuthDegrees: 180 }
  ]), /missing distance or azimuth/);
});

import {
  createLineAnnotation,
  createCustomDrawingLayer,
  drawingLineAppearance,
  createPolylineAnnotation,
  createTextAnnotation,
  validateDrawingObjects,
  getDrawingCoordinates,
  DEFAULT_DRAWING_LAYERS,
  normalizeDrawingLayers,
  getAnnotationLayerId,
  getVisibleDrawingObjects,
  isDrawingObjectLocked,
  parseDrawingVertices,
  screenPointToDrawingCoordinate
} from './drawing.mjs';
import {
  createProjectRecord,
  serializeProjectBackup,
  parseProjectBackup
} from './project-store.mjs';

test('road and adjoining-boundary annotations preserve coordinate endpoints', () => {
  const road = createLineAnnotation({
    id: 'road-1',
    category: 'road',
    label: 'EXISTING ROAD',
    start: { easting: 500000, northing: 760000 },
    end: { easting: 500050, northing: 760000 },
    lineStyle: 'dashed'
  });
  const boundary = createLineAnnotation({
    id: 'boundary-1',
    category: 'adjoining-boundary',
    label: 'ADJOINING PROPERTY',
    start: { easting: 500050, northing: 760000 },
    end: { easting: 500050, northing: 760040 }
  });
  assert.equal(road.kind, 'line');
  assert.equal(road.start.easting, 500000);
  assert.equal(boundary.category, 'adjoining-boundary');
  assert.equal(validateDrawingObjects([road, boundary]).valid, true);
});

test('text annotation requires a non-empty label and finite anchor coordinates', () => {
  const label = createTextAnnotation({
    id: 'label-1',
    label: 'ACCESS ROAD',
    anchor: { easting: 500012, northing: 760006 }
  });
  assert.equal(label.kind, 'label');
  assert.equal(validateDrawingObjects([label]).valid, true);
  assert.throws(() => createTextAnnotation({
    label: ' ',
    anchor: { easting: 1, northing: 1 }
  }), /label is required/);
});

test('zero-length and malformed drawing lines are rejected', () => {
  assert.throws(() => createLineAnnotation({
    category: 'road',
    label: 'ROAD',
    start: { easting: 10, northing: 20 },
    end: { easting: 10, northing: 20 }
  }), /distinct endpoints/);
  assert.throws(() => createLineAnnotation({
    category: 'road',
    label: 'ROAD',
    start: { easting: '', northing: 20 },
    end: { easting: 30, northing: 20 }
  }), /Start Easting is required/);
});

test('drawing coordinate collection returns endpoints and text anchors', () => {
  const line = createLineAnnotation({
    id: 'l1', category: 'road', label: 'Road',
    start: { easting: 1, northing: 2 },
    end: { easting: 3, northing: 4 }
  });
  const label = createTextAnnotation({
    id: 't1', label: 'Gate',
    anchor: { easting: 5, northing: 6 }
  });
  assert.equal(getDrawingCoordinates([line, label]).length, 3);
});

test('project snapshot preserves raw points and drawing annotations', () => {
  const sourcePoints = [{ id: 'P1', easting: 100, northing: 200 }];
  const annotations = [createLineAnnotation({
    id: 'road-1', category: 'road', label: 'Existing Road',
    start: { easting: 90, northing: 190 },
    end: { easting: 120, northing: 190 }
  })];
  const record = createProjectRecord({
    name: 'Test survey',
    unit: 'm',
    crs: 'UTM Zone 31N',
    crsConfirmed: true,
    points: sourcePoints,
    annotations
  });
  assert.equal(record.points[0].easting, 100);
  assert.equal(record.annotations[0].start.easting, 90);
  assert.equal(record.schemaVersion, 6);
});

test('project backup exports and imports a versioned JSON record', () => {
  const backup = serializeProjectBackup({
    id: 'test-project-1',
    name: 'Backup survey',
    unit: 'm',
    crs: 'UTM Zone 31N',
    crsConfirmed: true,
    points: [{ id: '1', easting: 10, northing: 20 }],
    annotations: [],
    planDetails: { propertyOwner: 'Sample owner', locality: 'Sample town', state: 'Ogun' },
    pageSize: 'A3',
    planScale: 1000
  });
  const restored = parseProjectBackup(backup);
  assert.equal(restored.id, 'test-project-1');
  assert.equal(restored.name, 'Backup survey');
  assert.equal(restored.points[0].northing, 20);
  assert.equal(restored.planDetails.propertyOwner, 'Sample owner');
  assert.equal(restored.pageSize, 'A3');
  assert.equal(restored.planScale, 1000);
  assert.throws(() => parseProjectBackup('{"name":"wrong"}'), /not a supported/);
});

test('invalid annotation coordinates are excluded from drawing bounds', async () => {
  const { getDrawingCoordinates, validateDrawingObjects } = await import('./drawing.mjs');
  const broken = {
    id: 'bad-1', kind: 'line', category: 'road', label: 'Broken road',
    start: { easting: '', northing: 2 },
    end: { easting: 3, northing: 2 },
    lineStyle: 'dashed'
  };
  assert.equal(validateDrawingObjects([broken]).valid, false);
  assert.equal(getDrawingCoordinates([broken]).length, 1);
});

test('project record rejects unnamed projects and missing coordinate arrays', async () => {
  const { createProjectRecord } = await import('./project-store.mjs');
  assert.throws(() => createProjectRecord({ name: '', points: [], annotations: [] }), /project name is required/);
  assert.throws(() => createProjectRecord({ name: 'Missing points', annotations: [] }), /coordinates must be an array/);
});


test('survey sheet uses physical millimetres at the selected scale', async () => {
  const { createSurveyPlanModel, renderSurveyPlanSvg, buildSurveyPlanPdf } = await import('./survey-plan.mjs');
  const model = createSurveyPlanModel({
    points: [
      { id: 'A', easting: 500000, northing: 760000 },
      { id: 'B', easting: 500020, northing: 760000 },
      { id: 'C', easting: 500020, northing: 759980 },
      { id: 'D', easting: 500000, northing: 759980 }
    ],
    unit: 'm', pageSize: 'A4', scale: 500,
    crs: 'UTM Zone 31N', crsConfirmed: true
  });
  assert.equal(model.fit.fits, true);
  assert.equal(model.page.width, 210);
  assert.equal(model.page.height, 297);
  assert.ok(Math.abs((model.parcelPagePoints[1].x - model.parcelPagePoints[0].x) - 40) < 1e-8);
  const svg = renderSurveyPlanSvg(model);
  assert.ok(svg.includes(model.result.segments[0].quadrantBearing));
  const pdf = buildSurveyPlanPdf(model);
  assert.equal(new TextDecoder().decode(pdf.slice(0, 8)), '%PDF-1.4');
  const pdfText = new TextDecoder().decode(pdf);
  assert.match(pdfText, /\/MediaBox \[0 0 595\.2756 841\.8898\]/);
  assert.match(pdfText, /DRAFT - NOT FOR LODGEMENT OR CERTIFICATION/);
});

test('survey sheet blocks export rather than auto-shrinking at an unfit scale', async () => {
  const { createSurveyPlanModel, buildSurveyPlanPdf } = await import('./survey-plan.mjs');
  const model = createSurveyPlanModel({
    points: [
      { id: 'A', easting: 0, northing: 0 },
      { id: 'B', easting: 500, northing: 0 },
      { id: 'C', easting: 500, northing: 100 },
      { id: 'D', easting: 0, northing: 100 }
    ],
    unit: 'm', pageSize: 'A4', scale: 500
  });
  assert.equal(model.fit.fits, false);
  assert.throws(() => buildSurveyPlanPdf(model), /do not fit this sheet/);
});

test('survey sheet converts feet to metres before applying the plotted scale', async () => {
  const { createSurveyPlanModel } = await import('./survey-plan.mjs');
  const model = createSurveyPlanModel({
    points: [
      { id: 'A', easting: 0, northing: 0 },
      { id: 'B', easting: 100, northing: 0 },
      { id: 'C', easting: 100, northing: 100 },
      { id: 'D', easting: 0, northing: 100 }
    ],
    unit: 'ft', pageSize: 'A3', scale: 500
  });
  const paperEdge = model.parcelPagePoints[1].x - model.parcelPagePoints[0].x;
  assert.ok(Math.abs(paperEdge - 60.96) < 1e-8);
});


test('survey plan templates configure title block profiles and editable headings', async () => {
  const { createSurveyPlanModel } = await import('./survey-plan.mjs');
  const compact = createSurveyPlanModel({ points: square, unit: 'm', templateId: 'compact', planTitle: 'BOUNDARY SURVEY' });
  const expanded = createSurveyPlanModel({ points: square, unit: 'm', templateId: 'expanded' });
  assert.equal(compact.templateId, 'compact');
  assert.equal(compact.template.titleBlockHeight, 32);
  assert.equal(expanded.template.titleBlockHeight, 42);
  assert.ok(compact.commands.some(command => command.type === 'text' && command.text === 'BOUNDARY SURVEY'));
  assert.throws(() => createSurveyPlanModel({ points: square, templateId: 'unregistered' }), /supported survey-plan template/);
});

test('page-space placement offsets move the drawing without changing the plotted scale', async () => {
  const { createSurveyPlanModel } = await import('./survey-plan.mjs');
  const centered = createSurveyPlanModel({ points: square, unit: 'm', pageSize: 'A4', scale: 500, includeCoordinateSchedule: false });
  const shifted = createSurveyPlanModel({
    points: square, unit: 'm', pageSize: 'A4', scale: 500,
    includeCoordinateSchedule: false, placement: { xMm: 5, yMm: -3 }
  });
  close(shifted.parcelPagePoints[0].x - centered.parcelPagePoints[0].x, 5);
  close(shifted.parcelPagePoints[0].y - centered.parcelPagePoints[0].y, -3);
  close(
    shifted.parcelPagePoints[1].x - shifted.parcelPagePoints[0].x,
    centered.parcelPagePoints[1].x - centered.parcelPagePoints[0].x
  );
  const pushedOut = createSurveyPlanModel({
    points: square, unit: 'm', pageSize: 'A4', scale: 500,
    includeCoordinateSchedule: false, placement: { xMm: 150, yMm: 0 }
  });
  assert.equal(pushedOut.fit.xFits, false);
  assert.equal(pushedOut.fit.fits, false);
});

test('coordinate schedule prints the entered point IDs and coordinate headings', async () => {
  const { createSurveyPlanModel } = await import('./survey-plan.mjs');
  const points = square.map((point, index) => ({ ...point, beaconId: 'BM-0' + (index + 1) }));
  const model = createSurveyPlanModel({ points, unit: 'm', includeCoordinateSchedule: true });
  const labels = model.commands.filter(command => command.type === 'text').map(command => command.text);
  assert.equal(model.schedule.enabled, true);
  assert.equal(model.schedule.fits, true);
  assert.ok(labels.includes('BEACON'));
  assert.ok(labels.includes('EASTING (m)'));
  assert.ok(labels.includes('NORTHING (m)'));
  assert.ok(labels.includes('BM-01'));
  assert.ok(labels.includes('BM-04'));
});

test('collision-aware parcel labels stay separated for 4, 8, 15 and 30 point plans', async () => {
  const { createSurveyPlanModel } = await import('./survey-plan.mjs');
  for (const count of [4, 8, 15, 30]) {
    const points = Array.from({ length: count }, (_, index) => {
      const angle = (Math.PI * 2 * index) / count;
      return { id: 'P' + (index + 1), beaconId: 'BM-' + String(index + 1).padStart(2, '0'), easting: Math.cos(angle) * 18, northing: Math.sin(angle) * 18 };
    });
    const model = createSurveyPlanModel({ points, unit: 'm', pageSize: 'A3', scale: 1000, includeCoordinateSchedule: true });
    assert.equal(model.annotationLayout.collisionAware, true);
    const boxes = model.annotationLayout.occupiedLabelBoxes;
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i], b = boxes[j];
        const overlaps = a.left < b.right + 0.65 && a.right + 0.65 > b.left && a.bottom < b.top + 0.65 && a.top + 0.65 > b.bottom;
        assert.equal(overlaps, false, count + ' point plan has overlapping annotation boxes');
      }
    }
    assert.equal(model.fit.labelsFit, model.annotationLayout.unresolvedLabels === 0);
    if (model.annotationLayout.unresolvedLabels > 0) assert.equal(model.fit.fits, false);
  }
});

test('coordinate schedule refuses over 30 vertices instead of silently omitting points', async () => {
  const { createSurveyPlanModel, buildSurveyPlanPdf } = await import('./survey-plan.mjs');
  const points = Array.from({ length: 31 }, (_, index) => {
    const angle = (Math.PI * 2 * index) / 31;
    return { id: 'P' + (index + 1), easting: Math.cos(angle) * 5, northing: Math.sin(angle) * 5 };
  });
  const withSchedule = createSurveyPlanModel({ points, unit: 'm', scale: 2500, includeCoordinateSchedule: true });
  assert.equal(withSchedule.schedule.fits, false);
  assert.equal(withSchedule.fit.fits, false);
  assert.throws(() => buildSurveyPlanPdf(withSchedule), /do not fit this sheet/);
  const withoutSchedule = createSurveyPlanModel({ points, unit: 'm', scale: 2500, includeCoordinateSchedule: false });
  assert.equal(withoutSchedule.schedule.enabled, false);
  assert.equal(withoutSchedule.fit.scheduleFits, true);
});

test('scale-factor notes are printed as entered and are not derived by the plan engine', async () => {
  const { createSurveyPlanModel, renderSurveyPlanSvg } = await import('./survey-plan.mjs');
  const model = createSurveyPlanModel({
    points: square, unit: 'm', includeCoordinateSchedule: false,
    scaleFactorNote: 'JOB NOTE: 0.9998 — verified externally'
  });
  const svg = renderSurveyPlanSvg(model);
  assert.ok(svg.includes('SCALE FACTOR / VECTOR NOTE: JOB NOTE: 0.9998'));
  assert.equal(model.scaleFactorNote, 'JOB NOTE: 0.9998 — verified externally');
});

test('saved project records retain template and page-placement settings', async () => {
  const { createProjectRecord } = await import('./project-store.mjs');
  const record = createProjectRecord({
    name: 'Template project',
    points: square,
    annotations: [],
    templateId: 'expanded',
    planTitle: 'AS-BUILT SURVEY',
    scaleFactorNote: 'verified by surveyor',
    includeCoordinateSchedule: false,
    planOffsetXmm: 4.5,
    planOffsetYmm: -2
  });
  assert.equal(record.schemaVersion, 6);
  assert.equal(record.templateId, 'expanded');
  assert.equal(record.planTitle, 'AS-BUILT SURVEY');
  assert.equal(record.includeCoordinateSchedule, false);
  assert.equal(record.planOffsetXmm, 4.5);
  assert.equal(record.planOffsetYmm, -2);
});


test('polyline creation validates and preserves ordered project-coordinate vertices', () => {
  const polyline = createPolylineAnnotation({
    id: 'road-path-1', category: 'road', label: 'ACCESS ROAD',
    layerId: 'roads', lineStyle: 'dashed',
    vertices: [
      { easting: 0, northing: 0 },
      { easting: 10, northing: 5 },
      { easting: 20, northing: 5 }
    ]
  });
  assert.equal(polyline.kind, 'polyline');
  assert.equal(polyline.vertices.length, 3);
  assert.equal(polyline.vertices[1].easting, 10);
  assert.equal(polyline.layerId, 'roads');
  assert.equal(validateDrawingObjects([polyline]).valid, true);
  assert.throws(() => createPolylineAnnotation({
    category: 'road', label: 'Bad path',
    vertices: [{ easting: 1, northing: 1 }, { easting: 1, northing: 1 }]
  }), /consecutive duplicate vertices/);
});

test('polyline coordinate parser reads newline and semicolon separated pairs', () => {
  const points = parseDrawingVertices('100,200\n110,210\n120,220');
  assert.equal(points.length, 3);
  assert.equal(points[2].northing, 220);
  const semicolon = parseDrawingVertices('100,200;110,210');
  assert.equal(semicolon.length, 2);
  assert.throws(() => parseDrawingVertices('100,200'), /at least two coordinate rows/);
  assert.throws(() => parseDrawingVertices('100,200\n110'), /must contain Easting,Northing/);
});

test('drawing layers hide and lock objects without deleting them', () => {
  const roads = createLineAnnotation({
    id: 'roads-hidden', category: 'road', label: 'ROAD',
    start: { easting: 0, northing: 0 }, end: { easting: 10, northing: 0 },
    layerId: 'roads'
  });
  const reference = createTextAnnotation({
    id: 'reference-locked', label: 'REFERENCE',
    anchor: { easting: 5, northing: 5 }, layerId: 'references'
  });
  const layers = normalizeDrawingLayers([
    { id: 'roads', name: 'Road network', visible: false, locked: false },
    { id: 'references', name: 'Reference layer', visible: true, locked: true }
  ]);
  assert.equal(layers.length, DEFAULT_DRAWING_LAYERS.length);
  assert.equal(getVisibleDrawingObjects([roads, reference], layers).length, 1);
  assert.equal(getVisibleDrawingObjects([roads, reference], layers)[0].id, 'reference-locked');
  assert.equal(isDrawingObjectLocked(reference, layers), true);
  assert.equal(isDrawingObjectLocked(roads, layers), false);
});

test('drawing coordinate collector includes every polyline vertex', () => {
  const polyline = createPolylineAnnotation({
    id: 'boundary-path', category: 'adjoining-boundary', label: 'ADJOINING BOUNDARY',
    vertices: [{ easting: 1, northing: 2 }, { easting: 3, northing: 4 }, { easting: 5, northing: 6 }]
  });
  const coordinates = getDrawingCoordinates([polyline]);
  assert.equal(coordinates.length, 3);
  assert.equal(coordinates[2].easting, 5);
});

test('survey-plan renderer draws visible polylines and ignores hidden layer extents', async () => {
  const { createSurveyPlanModel, renderSurveyPlanSvg } = await import('./survey-plan.mjs');
  const path = createPolylineAnnotation({
    id: 'path-visible', category: 'road', label: 'VISIBLE ACCESS ROAD',
    layerId: 'roads',
    vertices: [
      { easting: 2, northing: 2 },
      { easting: 5, northing: 7 },
      { easting: 8, northing: 2 }
    ]
  });
  const hidden = createLineAnnotation({
    id: 'hidden-reference', category: 'reference-line', label: 'HIDDEN EXTENT',
    layerId: 'references',
    start: { easting: 10000, northing: 10000 },
    end: { easting: 10100, northing: 10000 }
  });
  const layers = normalizeDrawingLayers([{ id: 'references', visible: false, locked: false }]);
  const model = createSurveyPlanModel({
    points: square, annotations: [path, hidden], layers,
    unit: 'm', pageSize: 'A4', scale: 500, includeCoordinateSchedule: false
  });
  assert.equal(model.fit.fits, true);
  assert.ok(model.commands.some(command => command.type === 'polyline' && command.points.length === 3));
  assert.ok(model.commands.some(command => command.type === 'text' && command.text === 'VISIBLE ACCESS ROAD'));
  assert.equal(model.commands.some(command => command.type === 'text' && command.text === 'HIDDEN EXTENT'), false);
  const svg = renderSurveyPlanSvg(model);
  assert.ok(svg.includes('<polyline'));
  assert.equal(svg.includes('HIDDEN EXTENT'), false);
});

test('project backup retains drawing-layer visibility and lock state', () => {
  const backup = serializeProjectBackup({
    name: 'Layer test project',
    points: square,
    annotations: [],
    layers: [
      { id: 'roads', name: 'Roads off', visible: false, locked: true },
      { id: 'references', name: 'References locked', visible: true, locked: true }
    ]
  });
  const restored = parseProjectBackup(backup);
  const restoredLayers = normalizeDrawingLayers(restored.layers);
  assert.equal(restored.schemaVersion, 6);
  assert.equal(restoredLayers.find(layer => layer.id === 'roads').visible, false);
  assert.equal(restoredLayers.find(layer => layer.id === 'roads').locked, true);
  assert.equal(restoredLayers.find(layer => layer.id === 'references').locked, true);
});


test('custom drawing layers are retained and normalized with their visibility, lock and colour', () => {
  const custom = createCustomDrawingLayer('Drainage', '#2288AA', DEFAULT_DRAWING_LAYERS);
  const layers = normalizeDrawingLayers([
    ...DEFAULT_DRAWING_LAYERS,
    { ...custom, visible: false, locked: true }
  ]);
  const restored = layers.find(layer => layer.id === custom.id);
  assert.equal(restored.name, 'Drainage');
  assert.equal(restored.color, '#2288aa');
  assert.equal(restored.visible, false);
  assert.equal(restored.locked, true);
  assert.equal(layers.length, DEFAULT_DRAWING_LAYERS.length + 1);
});

test('custom layer creation rejects blank names, duplicate names and invalid colours', () => {
  assert.throws(() => createCustomDrawingLayer('   '), /name for the custom drawing layer/);
  const custom = createCustomDrawingLayer('Utilities', '#336699');
  assert.throws(() => createCustomDrawingLayer('utilities', '#663399', [...DEFAULT_DRAWING_LAYERS, custom]), /already exists/);
  assert.throws(() => createCustomDrawingLayer('Utilities', 'blue'), /six-digit hexadecimal/);
});

test('custom drawing layers can be used for visibility, locking and layer assignment', () => {
  const custom = createCustomDrawingLayer('Drainage', '#2588aa');
  const object = createLineAnnotation({
    id: 'custom-drainage-line', category: 'custom-line', label: 'DRAIN',
    layerId: custom.id,
    start: { easting: 0, northing: 0 }, end: { easting: 5, northing: 0 }
  });
  const layers = normalizeDrawingLayers([...DEFAULT_DRAWING_LAYERS, { ...custom, visible: false, locked: true }]);
  assert.equal(validateDrawingObjects([object]).valid, true);
  assert.equal(getAnnotationLayerId(object, layers), custom.id);
  assert.equal(getVisibleDrawingObjects([object], layers).length, 0);
  assert.equal(isDrawingObjectLocked(object, layers), true);
});

test('custom layer colours override category colours in drawing line appearance', () => {
  const custom = createCustomDrawingLayer('Utilities', '#aabbcc');
  const appearance = drawingLineAppearance('road', custom);
  assert.equal(appearance.color, '#aabbcc');
  assert.equal(appearance.width, 2.4);
  assert.equal(drawingLineAppearance('road').color, '#647785');
});

test('custom layer configuration is retained in project records and JSON backup round trips', () => {
  const custom = createCustomDrawingLayer('Hydrology', '#2266aa');
  const record = createProjectRecord({
    name: 'Custom layer project',
    points: square,
    annotations: [],
    layers: [...DEFAULT_DRAWING_LAYERS, { ...custom, visible: false, locked: true }]
  });
  assert.equal(record.schemaVersion, 6);
  const saved = record.layers.find(layer => layer.id === custom.id);
  assert.equal(saved.name, 'Hydrology');
  assert.equal(saved.color, '#2266aa');
  assert.equal(saved.visible, false);
  assert.equal(saved.locked, true);
  const backup = serializeProjectBackup({
    name: 'Custom layer backup',
    points: square,
    annotations: [],
    layers: [...DEFAULT_DRAWING_LAYERS, custom]
  });
  const restored = parseProjectBackup(backup);
  assert.equal(restored.schemaVersion, 6);
  assert.equal(restored.layers.find(layer => layer.id === custom.id).color, '#2266aa');
});


test('a project enforces the configured maximum of twenty custom drawing layers', () => {
  let layers = [...DEFAULT_DRAWING_LAYERS];
  for (let index = 1; index <= 20; index += 1) {
    layers = [...layers, createCustomDrawingLayer('Extra ' + index, '#556677', layers)];
  }
  assert.equal(normalizeDrawingLayers(layers).filter(layer => layer.id.startsWith('custom-layer-')).length, 20);
  assert.throws(() => createCustomDrawingLayer('Extra 21', '#556677', layers), /at most 20 custom drawing layers/);
});


test('screen-to-coordinate conversion inverts the plot transform with zoom and pan', () => {
  const point = screenPointToDrawingCoordinate(
    { x: 434, y: 183 },
    {
      width: 760,
      height: 510,
      centerE: 500000,
      centerN: 760000,
      scale: 2,
      zoom: 1.5,
      pan: { x: 24, y: -12 }
    }
  );
  close(point.easting, 500010);
  close(point.northing, 760020);
});

test('screen-to-coordinate conversion rejects invalid or zero-size drawing views', () => {
  assert.throws(() => screenPointToDrawingCoordinate({ x: 1, y: 1 }, {
    width: 0, height: 510, centerE: 0, centerN: 0, scale: 1
  }), /must be greater than zero/);
  assert.throws(() => screenPointToDrawingCoordinate({ x: NaN, y: 1 }, {
    width: 760, height: 510, centerE: 0, centerN: 0, scale: 1
  }), /finite numbers/);
  assert.throws(() => screenPointToDrawingCoordinate({ x: 1, y: 1 }, {
    width: 760, height: 510, centerE: 0, centerN: 0, scale: -1
  }), /must be greater than zero/);
});

test('auto-saving an existing project preserves its original creation timestamp', async () => {
  const { saveProject } = await import('./project-store.mjs');
  const originalIndexedDB = globalThis.indexedDB;
  const records = new Map();
  const database = {
    objectStoreNames: { contains: () => true },
    close() {},
    transaction() {
      const transaction = { oncomplete: null, onerror: null, onabort: null };
      const store = {
        get(id) {
          const request = { result: structuredClone(records.get(id)) };
          queueMicrotask(() => transaction.oncomplete?.());
          return request;
        },
        put(record) {
          const request = { result: record.id };
          queueMicrotask(() => {
            records.set(record.id, structuredClone(record));
            transaction.oncomplete?.();
          });
          return request;
        }
      };
      transaction.objectStore = () => store;
      return transaction;
    }
  };
  globalThis.indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = database;
        request.onsuccess?.();
      });
      return request;
    }
  };
  try {
    const first = await saveProject({
      id: 'autosave-created-at-test',
      name: 'Auto-save timestamp test',
      points: [],
      annotations: []
    });
    const second = await saveProject({
      id: 'autosave-created-at-test',
      name: 'Auto-save timestamp test updated',
      points: [],
      annotations: []
    });
    assert.equal(second.createdAt, first.createdAt);
    assert.equal(second.name, 'Auto-save timestamp test updated');
  } finally {
    if (originalIndexedDB === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = originalIndexedDB;
  }
});
