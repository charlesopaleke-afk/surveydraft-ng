import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = await readFile(new URL('./App.jsx', import.meta.url), 'utf8');
const drawing = await readFile(new URL('./drawing.mjs', import.meta.url), 'utf8');
const plan = await readFile(new URL('./survey-plan.mjs', import.meta.url), 'utf8');
const projectStore = await readFile(new URL('./project-store.mjs', import.meta.url), 'utf8');
const viteConfig = await readFile(new URL('./vite.config.js', import.meta.url), 'utf8');
const mainEntry = await readFile(new URL('./main.jsx', import.meta.url), 'utf8');
const cloudSync = await readFile(new URL('./cloud-sync.mjs', import.meta.url), 'utf8');
const sheetText = await readFile(new URL('./sheet-text.mjs', import.meta.url), 'utf8');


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
  const plotCalls = app.match(/<Plot points=\{points\} result=\{summary\} annotations=\{visibleAnnotations\} layers=\{drawingLayers\}[^>]*\/>/g) ?? [];
  assert.equal(plotCalls.length, 2);
  assert.match(app, /const visibleAnnotations = useMemo\(\(\) => getVisibleDrawingObjects/);
});

test('saved projects and JSON backups retain layer metadata', () => {
  assert.match(app, /planOffsetYmm, layers: drawingLayers/);
  assert.match(app, /setDrawingLayers\(normalizeDrawingLayers\(record\.layers\)\)/);
  assert.match(app, /setDrawingLayers\(normalizeDrawingLayers\(saved\.layers\)\)/);
  assert.match(projectStore, /layers: normalizeDrawingLayers\(input\.layers\)/);
  assert.match(projectStore, /schemaVersion: 6/);
});

test('survey-plan model applies layer visibility and renders polyline annotations', () => {
  assert.match(app, /layers: drawingLayers/);
  assert.match(plan, /getVisibleDrawingObjects\(/);
  assert.match(plan, /annotation\.kind === 'polyline'/);
  assert.match(plan, /type: 'polyline'/);
});

test('vector PDF export remains the plan editor export action', () => {
  assert.match(app, /buildSurveyPlanPdf\(planModel, \{ fonts/);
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
  assert.match(app, /onPointerUp=\{endPointer\}/);
  assert.match(app, /getBoundingClientRect\(\)/);
  assert.match(app, /setPan\(\{\s*x: drag\.panX/);
  assert.match(app, /style=\{\{ touchAction: 'none'/);
});

test('viewport state is local to the plot and is not included in project storage or PDF scale', () => {
  assert.match(app, /const \[zoom, setZoom\] = useState\(1\)/);
  assert.match(app, /const \[pan, setPan\] = useState\(\{ x: 0, y: 0 \}\)/);
  const saveRegion = app.slice(app.indexOf('saveProject({'), app.indexOf('saveProject({') + 1000);
  assert.doesNotMatch(saveRegion, /zoom|pan/);
  assert.match(app, /buildSurveyPlanPdf\(planModel, \{ fonts/);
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
  assert.match(projectStore, /schemaVersion: 6/);
  assert.match(drawing, /const MAX_CUSTOM_LAYERS = 20/);
  assert.match(drawing, /color: validLayerColor\(layer\.color, '#526d7a'\)/);
});


test('feature editing can only be enabled in the contextual drawing workspace', () => {
  assert.match(app, /const \[directEditEnabled, setDirectEditEnabled\] = useState\(false\)/);
  assert.match(app, /Enable feature editing/);
  assert.match(app, /Finish feature editing/);
  assert.equal((app.match(/editable=\{directEditEnabled\}/g) ?? []).length, 1);
  assert.match(app, /onAnnotationMove=\{moveAnnotationVertex\}/);
});

test('selected line and polyline annotations expose draggable vertex handles', () => {
  assert.match(app, /className="plot-vertex-handle"/);
  assert.match(app, /renderHandles\(annotation, vertices\)/);
  assert.match(app, /startVertexDrag\(event, annotation, index\)/);
  assert.match(app, /setPointerCapture\?\.\(event\.pointerId\)/);
  assert.match(app, /aria-label=\{label\}/);
  assert.match(app, /ArrowLeft: \[-1, 0\]/);
  assert.match(app, /ArrowRight: \[1, 0\]/);
  assert.match(app, /unitStep = 1 \/ \(view\.scale \* view\.zoom\)/);
});

test('pointer movement converts SVG viewBox positions back into project coordinates', () => {
  assert.match(app, /screenPointToDrawingCoordinate\(viewBoxPoint/);
  assert.match(app, /const pointerToCoordinate = \(event, v\)/);
  assert.match(app, /getScreenCTM\?\.\(\)/);
  assert.match(app, /createSVGPoint\(\)/);
  assert.match(app, /const rect = svg\?\.getBoundingClientRect\(\)/);
  assert.match(app, /pointerToCoordinate\(event, drag\.view\)/);
  assert.match(app, /scale: v\.scale, zoom: v\.zoom, pan: v\.pan/);
  assert.match(drawing, /export function screenPointToDrawingCoordinate/);
});

test('vertex movement edits annotation geometry without mutating parcel field points', () => {
  const movement = app.slice(app.indexOf('const moveAnnotationVertex ='), app.indexOf('const toggleDrawingLayer ='));
  assert.match(movement, /isDrawingObjectLocked\(existing, drawingLayers\)/);
  assert.match(movement, /item\.kind === 'label'/);
  assert.match(movement, /item\.kind === 'line'/);
  assert.match(movement, /item\.kind === 'polyline'/);
  assert.match(movement, /setAnnotationsWithHistory\(current => current\.map/);
  assert.match(movement, /duplicatesAdjacent/);
  assert.match(movement, /easting === Number\(other\.easting\)/);
  assert.doesNotMatch(movement, /setPoints/);
  assert.match(app, /const coords = result\?\.points\.map\(toScreen\)/);
});

test('parcel preview never receives the contextual feature edit handler', () => {
  const calls = app.match(/<Plot points=\{points\} result=\{summary\} annotations=\{visibleAnnotations\} layers=\{drawingLayers\}[^>]*\/>/g) ?? [];
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[0], /editable=|onAnnotationMove=/);
  assert.match(calls[1], /editable=\{directEditEnabled\}/);
});

test('drawing history is capped at fifty states and reset when a project loads', () => {
  assert.ok(app.includes('annotationHistoryRef = useRef'));
  assert.ok(app.includes('.slice(-50)'));
  assert.ok(app.includes('replaceAnnotationState(record.annotations ?? [])'));
  assert.ok(app.includes('replaceAnnotationState(saved.annotations)'));
  assert.ok(app.includes('annotationsRef.current = previous'));
  assert.ok(app.includes('annotationsRef.current = next'));
});

test('pointer drags are grouped into one undo action', () => {
  assert.ok(app.includes('onAnnotationEditStart?.()'));
  assert.ok(app.includes("if (drag.type === 'vertex' || drag.type === 'move') onAnnotationEditEnd?.()"));
  assert.ok(app.includes('onAnnotationEditStart={beginAnnotationEdit}'));
  assert.ok(app.includes('onAnnotationEditEnd={endAnnotationEdit}'));
  assert.ok(app.includes('recordHistory: false'));
});

test('annotation field edits are grouped by focus and blur', () => {
  assert.ok(app.includes('onFocus={beginAnnotationEdit} onBlur={endAnnotationEdit}'));
  assert.ok(app.includes('updateAnnotation(annotation.id, \'vertices\', event.target.value); endAnnotationEdit();'));
});

test('keyboard undo and redo only run in drawing workspace and skip text controls', () => {
  assert.ok(app.includes("activeTab !== 'drawing'"));
  assert.ok(app.includes('event.metaKey || event.ctrlKey'));
  assert.ok(app.includes("['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)"));
  assert.ok(app.includes("if (event.shiftKey) redoAnnotationEdit()"));
  assert.ok(app.includes("key === 'y'"));
});

test('drawing editor exposes accessible undo and redo buttons', () => {
  assert.ok(app.includes('aria-label="Undo drawing edit"'));
  assert.ok(app.includes('aria-label="Redo drawing edit"'));
  assert.ok(app.includes('disabled={!annotationHistory.canUndo}'));
  assert.ok(app.includes('disabled={!annotationHistory.canRedo}'));
});

test('arrow-key vertex nudges are recorded as individual undoable drawing edits', () => {
  assert.ok(app.includes('onAnnotationEditStart?.();'));
  assert.ok(app.includes('onAnnotationMove?.(annotation.id, index, {'));
  assert.ok(app.includes('onAnnotationEditEnd?.();'));
  assert.ok(app.includes('ArrowLeft: [-1, 0]'));
});

test('opening a project from the saved-project list also resets annotation history', () => {
  assert.ok(app.includes('setPoints(record.points); replaceAnnotationState(record.annotations ?? []);'));
  assert.equal((app.match(/setAnnotations\(record\.annotations \?\? \[\]\)/g) ?? []).length, 0);
  assert.ok(app.includes('annotationHistoryRef.current = { past: [], future: [] }'));
});

test('existing saved projects auto-save edits after a short debounce and cancel stale timers', () => {
  assert.ok(app.includes("const [autoSaveStatus, setAutoSaveStatus] = useState('not-saved')"));
  assert.ok(app.includes("}, 800);"));
  assert.ok(app.includes('return () => window.clearTimeout(timeoutId)'));
  assert.ok(app.includes('id: activeProjectId'));
  assert.ok(app.includes('layers: drawingLayers'));
  assert.ok(app.includes('activeProjectId, projectName, unit, crs, crsConfirmed, points, annotations'));
});

test('new unsaved drafts do not auto-save before the user creates a local project', () => {
  assert.ok(app.includes('if (!activeProjectId) {'));
  assert.ok(app.includes("setAutoSaveStatus('not-saved')"));
  assert.ok(app.includes('Save this project once to enable automatic saving.'));
  assert.ok(app.includes('All changes saved on this device.'));
  assert.ok(app.includes('Auto-save failed'));
});


test('Vite copies stable PWA shell files and versions the offline cache per build', () => {
  assert.match(viteConfig, /flatPwaAssets = \['service-worker\.js', 'manifest\.webmanifest', 'app-icon\.svg'\]/);
  assert.match(viteConfig, /copyFileSync\(resolve\(projectRoot, file\), destination\)/);
  assert.match(viteConfig, /createHash\('sha256'\)/);
  assert.match(viteConfig, /createHash\('sha256'\)\.update\(builtHtml\)\.digest\('hex'\)\.slice\(0, 12\)/);
  assert.match(viteConfig, /surveydraft-ng-.*cacheVersion/);
  assert.match(viteConfig, /writeFileSync\(destination, versionedWorker\)/);
  assert.match(mainEntry, /serviceWorker\.register\('\.\/service-worker\.js'\)/);
  assert.match(viteConfig, /apply: 'build'/);
});


test('saved project list hydrates from IndexedDB when the app starts', () => {
  const startupLoad = app.slice(app.indexOf('const refreshSavedProjects'), app.indexOf('const saveCurrentProject'));
  assert.match(startupLoad, /useEffect\(\(\) => \{\s*let cancelled = false;\s*listProjects\(\)/);
  assert.match(startupLoad, /setSavedProjects\(projects\)/);
  assert.match(startupLoad, /setStorageAvailable\(true\)/);
  assert.match(startupLoad, /return \(\) => \{ cancelled = true; \}/);
  assert.match(startupLoad, /Could not load saved projects:/);
});


test('Cloudflare sync workspace exposes authenticated login, local-to-cloud sync and remote restore', () => {
  assert.match(app, /activeTab === 'cloud'/);
  assert.match(app, /Cloudflare Access login/);
  assert.match(app, /syncCurrentProjectToCloud/);
  assert.match(app, /syncAllLocalProjectsToCloud/);
  assert.match(app, /pullSelectedCloudProject/);
  assert.match(app, /cloudLoginUrl\(\)/);
  assert.match(app, /cloudLogoutUrl\(\)/);
});

test('Cloud project updates only overwrite the cloud copy this device last synchronised', () => {
  // The expected timestamp must come from the stored baseline via planCloudSync, never
  // from a cloud timestamp fetched just before the write (that defeats stale-update protection).
  assert.match(app, /planCloudSync\(/);
  assert.match(app, /baseline: getCloudBaseline\(localRecord\.id\)/);
  assert.match(app, /updateCloudProject\(localRecord, plan\.expectedUpdatedAt\)/);
  assert.doesNotMatch(app, /updateCloudProject\(localRecord, remote\.updatedAt\)/);
  assert.match(app, /setCloudBaseline\(localRecord\.id, updated\.updatedAt\)/);
  assert.match(app, /setCloudBaseline\(record\.id, full\.updatedAt\)/);
  assert.match(app, /SYNC_CONFLICT/);
  assert.match(app, /sameCloudProjectContent/);
  assert.match(cloudSync, /export function planCloudSync/);
  assert.match(cloudSync, /Pull the cloud version or compare backups/);
});

test('sync fetches the single project instead of listing every cloud project', () => {
  assert.match(app, /await getCloudProject\(localRecord\.id\)/);
  assert.match(cloudSync, /export async function getCloudProject/);
});

test('destructive imports and restores ask before replacing local data', () => {
  assert.match(app, /Restoring this backup will replace it/);
  assert.match(app, /could not be read and were skipped/);
  assert.match(app, /Replace the ' \+ points\.length/);
});

test('PDF export tells the person before characters are substituted', () => {
  assert.match(app, /describePdfTextLoss\(model, \{ fonts/);
  assert.equal((app.match(/confirmPdfTextLoss\(planModel, fonts\)/g) ?? []).length, 2);
  assert.equal((app.match(/buildSurveyPlanPdf\(planModel, \{ fonts: fonts \?\? undefined \}\)/g) ?? []).length, 2);
  assert.match(app, /DejaVuSans\.ttf\?url/);
});

test('Cloud sync client sends same-origin authenticated requests without caching private API responses', () => {
  assert.match(cloudSync, /credentials: 'same-origin'/);
  assert.match(cloudSync, /cache: 'no-store'/);
  assert.ok(cloudSync.includes('/cdn-cgi/access/login'));
  assert.ok(cloudSync.includes('/cdn-cgi/access/logout'));
  assert.match(cloudSync, /export function getCurrentUser/);
  assert.match(cloudSync, /export async function listCloudProjects/);
  assert.match(cloudSync, /export function updateCloudProject/);
});

test('Private project file UI can back up JSON and draft PDFs and download stored files', () => {
  assert.match(app, /uploadCurrentBackupToCloud/);
  assert.match(app, /uploadCurrentPdfToCloud/);
  assert.match(app, /downloadSelectedCloudFile/);
  assert.match(cloudSync, /export function uploadCloudFile/);
  assert.match(cloudSync, /export async function downloadCloudFile/);
});


test('paper-space sheet text is stored, editable and passed into plan rendering', () => {
  assert.match(app, /import \{ createSheetText, detectSheetTextCollisions \}/);
  assert.match(app, /const \[sheetText, setSheetText\] = useState\(\[\]\)/);
  assert.match(app, /Pend \/ Save draft/);
  assert.match(app, /onClick=\{startNewProject\}/);
  assert.match(app, /sheetText\n\s*\}\);/);
  assert.match(plan, /type: 'sheetText'/);
  assert.match(plan, /data-sheet-text-id=/);
  assert.match(plan, /item\.type === 'sheetText'/);
});


test('sheet text can be dragged directly on the plan preview in paper-space coordinates', () => {
  assert.match(app, /data-sheet-text-id/);
  assert.match(app, /startSheetTextDrag/);
  assert.match(app, /moveSheetTextDrag/);
  assert.match(app, /getScreenCTM\?\.\(\)/);
  assert.match(app, /matrix\.inverse\(\)/);
  assert.match(app, /setSheetText\(current => current\.map/);
});

test('custom sheet text collision warnings include generated sheet labels and schedule text', () => {
  assert.match(plan, /textObstacles: \[/);
  assert.match(plan, /commands\.filter\(command => command\.type === 'text'/);
  assert.match(plan, /label: String\(command\.text\)\.slice\(0, 80\)/);
});

test('vector PDF exports custom text in all four bold and italic font combinations', () => {
  assert.match(plan, /bold \? \(italic \? 'F4' : 'F2'\) : \(italic \? 'F3' : 'F1'\)/);
  assert.match(plan, /Helvetica-Oblique/);
  assert.match(plan, /Helvetica-BoldOblique/);
  assert.match(plan, /\/F4 7 0 R >> >> \/Contents 8 0 R/);
});

test('closing the tab warns about an unsaved, edited new project', () => {
  assert.match(app, /addEventListener\('beforeunload', warn\)/);
  assert.match(app, /removeEventListener\('beforeunload', warn\)/);
});

test('saving never overwrites a project that another tab saved after it was opened here', () => {
  assert.match(app, /isStaleLocalWrite\(knownStoredStamps\.get\(input\.id\), stored\.updatedAt\)/);
  assert.match(app, /STALE_LOCAL_PROJECT/);
  assert.match(app, /\}, \{ interactive: false \}\);\n\s+setAutoSaveStatus\('saved'\)/);
  assert.match(app, /knownStoredStamps\.set\(record\.id, record\.updatedAt\)/);
});

test('the cloud list uses summaries and a pull fetches the single full project', () => {
  assert.match(cloudSync, /request\('\/api\/projects\?summary=1'\)/);
  assert.match(app, /const full = await getCloudProject\(remote\.id\)/);
  assert.match(app, /saveProject\(full\.project\)/);
});
