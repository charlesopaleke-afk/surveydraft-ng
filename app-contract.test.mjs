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


test('drawing viewport exposes bounded zoom controls and fit-to-view reset', () => {
  assert.match(app, /aria-label="Zoom in"/);
  assert.match(app, /aria-label="Zoom out"/);
  assert.match(app, />Fit drawing</);
  assert.match(app, /Math\.min\(8, current \* 1\.25\)/);
  assert.match(app, /Math\.max\(0\.5, current \/ 1\.25\)/);
  assert.match(app, /setZoom\(1\);\s*setPan\(\{ x: 0, y: 0 \}\)/);
});

test('drawing viewport supports pointer-drag panning in screen-space units', () => {
  assert.match(app, /onPointerDown=\{startPan\}/);
  assert.match(app, /onPointerMove=\{movePan\}/);
  assert.match(app, /onPointerUp=\{endPan\}/);
  assert.match(app, /getBoundingClientRect\(\)/);
  assert.match(app, /setPan\(\{\s*x: drag\.panX/);
  assert.match(app, /style=\{\{ touchAction: 'none'/);
});

test('viewport state is local to the plot and is not included in project storage or PDF scale', () => {
  assert.match(app, /const \[zoom, setZoom\] = useState\(1\)/);
  assert.match(app, /const \[pan, setPan\] = useState\(\{ x: 0, y: 0 \}\)/);
  const saveRegion = app.slice(app.indexOf('saveProject({'), app.indexOf('saveProject({') + 1000);
  assert.doesNotMatch(saveRegion, /zoom|pan/);
  assert.match(app, /buildSurveyPlanPdf\(planModel\)/);
  assert.match(app, /Drag to pan · view only/);
});


test('custom drawing layers can be created, renamed, recoloured and deleted safely', () => {
  assert.match(app, /createCustomDrawingLayer\(newLayerName, newLayerColor, drawingLayers\)/);
  assert.match(app, /updateCustomDrawingLayer\(layer\.id, 'name'/);
  assert.match(app, /updateCustomDrawingLayer\(layer\.id, 'color'/);
  assert.match(app, /removeCustomDrawingLayer\(layer\.id\)/);
  assert.match(app, /Built-in drawing layers cannot be deleted/);
  assert.match(app, /Move or remove the objects in this layer before deleting it/);
});

test('annotations can be reassigned to any existing unlocked drawing layer', () => {
  assert.match(app, /Assign annotation layer/);
  assert.match(app, /updateAnnotation\(annotation\.id, 'layerId'/);
  assert.match(app, /const targetLayer = drawingLayers\.find\(layer => layer\.id === value\)/);
  assert.match(app, /targetLayer\.locked/);
  assert.match(drawing, /export function createCustomDrawingLayer/);
  assert.match(drawing, /getAnnotationLayerId\(object, layers/);
});

test('custom layer colours are used in screen plots and vector survey plan exports', () => {
  assert.match(app, /drawingLineAppearance\(annotation\.category, layer\)/);
  assert.match(app, /fill=\{layers\.find\(layer => layer\.id === getAnnotationLayerId/);
  assert.match(plan, /drawingLineAppearance\(annotation\.category, layer\)/);
  assert.match(plan, /layer\?\.color \?\? COLORS\.ink/);
});

test('custom layer definitions are retained by IndexedDB project records and JSON backups', () => {
  assert.match(app, /layers: drawingLayers/);
  assert.match(projectStore, /layers: normalizeDrawingLayers\(input\.layers\)/);
  assert.match(projectStore, /schemaVersion: 5/);
  assert.match(drawing, /const MAX_CUSTOM_LAYERS = 20/);
  assert.match(drawing, /color: validLayerColor\(layer\.color, '#526d7a'\)/);
});
