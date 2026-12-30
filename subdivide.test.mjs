import test from 'node:test';
import assert from 'node:assert/strict';
import { subdivideParcel, subdivisionToAnnotations, subdivisionToCsv, SubdivisionError } from './subdivide.mjs';
import { validateDrawingObjects, createCustomDrawingLayer } from './drawing.mjs';
import { createFittedSurveyPlanModel, buildSurveyPlanPdf } from './survey-plan.mjs';

const rect = [{ id: 'A', easting: 0, northing: 0 }, { id: 'B', easting: 60, northing: 0 }, { id: 'C', easting: 60, northing: 40 }, { id: 'D', easting: 0, northing: 40 }];
const irregular = [{ id: 'A', easting: 1000, northing: 2000 }, { id: 'B', easting: 1030, northing: 2012 }, { id: 'C', easting: 1052, northing: 2040 }, { id: 'D', easting: 1020, northing: 2055 }, { id: 'E', easting: 995, northing: 2030 }];
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, a + ' vs ' + b);
const sumAreas = r => r.plots.reduce((s, p) => s + p.area, 0) + (r.road?.area ?? 0) + (r.remainder?.area ?? 0);

test('equal plots have exactly equal areas that add up to the parcel', () => {
  for (const parcel of [rect, irregular]) {
    const r = subdivideParcel(parcel, { mode: 'equal', count: 7 });
    assert.equal(r.plots.length, 7);
    r.plots.forEach(p => near(p.area, r.parcelArea / 7, 1e-6));
    near(sumAreas(r), r.parcelArea, 1e-6);
  }
});

test('road: plots equal, road takes its strip, areas add up (side and central, odd and even counts)', () => {
  for (const roadPosition of ['side', 'central']) for (const count of [4, 5]) {
    const r = subdivideParcel(irregular, { mode: 'equal', count, roadWidth: 5, roadPosition });
    r.plots.forEach(p => near(p.area, r.plots[0].area, 1e-6));
    near(sumAreas(r), r.parcelArea, 1e-6);
    assert.ok(r.road.area > 0);
  }
  const rectRoad = subdivideParcel(rect, { mode: 'equal', count: 6, roadWidth: 6, roadPosition: 'central', frontageAzimuth: 90 });
  near(rectRoad.road.area, 6 * 60, 1e-6);
  near(rectRoad.plots[0].area, (2400 - 360) / 6, 1e-6);
});

test('size mode gives exact plots and a remainder', () => {
  const r = subdivideParcel(irregular, { mode: 'size', plotArea: 300 });
  assert.equal(r.plots.length, 5);
  r.plots.forEach(p => near(p.area, 300, 1e-6));
  near(r.remainder.area, r.parcelArea - 1500, 1e-6);
  const exact = subdivideParcel(rect, { mode: 'size', plotArea: 400 });
  assert.equal(exact.plots.length, 6);
  assert.equal(exact.remainder, null);
  const roaded = subdivideParcel(rect, { mode: 'size', plotArea: 250, roadWidth: 6, roadPosition: 'central' });
  assert.ok(roaded.plots[0].area >= 250 - 1e-6);
  near(sumAreas(roaded), roaded.parcelArea, 1e-6);
});

test('beacons: original ids kept, shared corners reused, plots share edges', () => {
  const r = subdivideParcel(rect, { mode: 'equal', count: 3, frontageAzimuth: 90 });
  const ids = r.beacons.map(b => b.id);
  assert.equal(new Set(ids).size, ids.length);
  ['A', 'B', 'C', 'D'].forEach(id => assert.ok(ids.includes(id)));
  assert.equal(r.beacons.length, 8);
  // each plot is a quadrilateral and neighbours share two beacons
  r.plots.forEach(p => assert.equal(p.beacons.length, 4));
  assert.equal(r.plots[0].beacons.filter(b => r.plots[1].beacons.includes(b)).length, 2);
});

test('bad input is refused with clear messages', () => {
  assert.throws(() => subdivideParcel(rect, { mode: 'equal', count: 1 }), SubdivisionError);
  assert.throws(() => subdivideParcel(rect, { mode: 'size', plotArea: 99999 }), SubdivisionError);
  assert.throws(() => subdivideParcel(rect, { mode: 'equal', count: 4, roadWidth: 50, frontageAzimuth: 90 }), SubdivisionError);
  assert.throws(() => subdivideParcel(rect.slice(0, 2), { mode: 'equal', count: 2 }), SubdivisionError);
  const concave = [{ easting: 0, northing: 0 }, { easting: 30, northing: 0 }, { easting: 30, northing: 30 }, { easting: 20, northing: 30 }, { easting: 20, northing: 10 }, { easting: 10, northing: 10 }, { easting: 10, northing: 30 }, { easting: 0, northing: 30 }];
  assert.throws(() => subdivideParcel(concave, { mode: 'equal', count: 3, frontageAzimuth: 0 }), SubdivisionError);
});

test('annotations validate, CSV is produced, and the plan sheet still builds', () => {
  const r = subdivideParcel(irregular, { mode: 'equal', count: 4, roadWidth: 4 });
  const layer = createCustomDrawingLayer('Subdivision', '#000000');
  const objects = subdivisionToAnnotations(r, { layerId: layer.id, scale: 500 });
  assert.equal(validateDrawingObjects(objects).valid, true);
  const csv = subdivisionToCsv(r);
  assert.match(csv, /BEACON SCHEDULE/); assert.match(csv, /PLOT SCHEDULE/); assert.match(csv, /ROAD/);
  const model = createFittedSurveyPlanModel({ points: irregular, annotations: objects, layers: [layer], unit: 'm', pageSize: 'A4', scale: 500, templateId: 'cadastral', details: {} });
  assert.equal(model.fit.fits, true);
  assert.equal(new TextDecoder().decode(buildSurveyPlanPdf(model).slice(0, 5)), '%PDF-');
});
