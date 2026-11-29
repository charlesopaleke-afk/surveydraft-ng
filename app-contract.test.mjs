import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('./App.jsx', import.meta.url), 'utf8');
const drawing = await readFile(new URL('./drawing.mjs', import.meta.url), 'utf8');
const plan = await readFile(new URL('./survey-plan.mjs', import.meta.url), 'utf8');
const projectStore = await readFile(new URL('./project-store.mjs', import.meta.url), 'utf8');

test('React workspace imports the multi-layer and polyline drawing API', () => {
  assert.match(app, /createPolylineAnnotation/);
  assert.match(app, /normalizeDrawingLayers/);
  assert.match(app, /getVisibleDrawingObjects/);
  assert.match(drawing, /export const DEFAULT_DRAWING_LAYERS/);
});

test('drawing editor exposes visibility and lock controls for default layers', () => {
  assert.match(app, /drawing-layer-list/);
  assert.match(app, /toggleDrawingLayer\(layer\.id, 'visible'/);
  assert.match(app, /toggleDrawingLayer\(layer\.id, 'locked'/);
  assert.match(app, /isDrawingObjectLocked/);
});

test('drawing editor accepts and edits ordered polyline vertex coordinates', () => {
  assert.match(app, /polyline-road/);
  assert.match(app, /polyline-boundary/);
  assert.match(app, /polyline-reference/);
  assert.match(app, /parseDrawingVertices\(polylineCoordinates\)/);
  assert.match(app, /updateAnnotation\(annotation\.id, 'vertices'/);
  assert.match(drawing, /export function createPolylineAnnotation/);
});

test('both screen plots filter hidden layers before rendering contextual linework', () => {
  const plotCalls = app.match(/<Plot points=\{points\} result=\{summary\} annotations=\{visibleAnnotations\} \/>/g) ?? [];
  assert.equal(plotCalls.length, 2);
  assert.match(app, /const visibleAnnotations = useMemo\(\(\) => getVisibleDrawingObjects/);
});

test('saved projects and JSON backups retain layer metadata', () => {
  assert.match(app, /planOffsetYmm, layers: drawingLayers/);
  assert.match(app, /setDrawingLayers\(normalizeDrawingLayers\(record\.layers\)\)/);
  assert.match(app, /setDrawingLayers\(normalizeDrawingLayers\(saved\.layers\)\)/);
  assert.match(projectStore, /layers: normalizeDrawingLayers\(input\.layers\)/);
  assert.match(projectStore, /schemaVersion: 4/);
});

test('survey-plan model applies layer visibility and renders polyline annotations', () => {
  assert.match(app, /layers: drawingLayers/);
  assert.match(plan, /getVisibleDrawingObjects\(/);
  assert.match(plan, /annotation\.kind === 'polyline'/);
  assert.match(plan, /type: 'polyline'/);
});

test('vector PDF export remains the plan editor export action', () => {
  assert.match(app, /buildSurveyPlanPdf\(planModel\)/);
  assert.match(app, /Export vector PDF/);
});
