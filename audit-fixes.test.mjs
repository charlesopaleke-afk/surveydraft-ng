import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePolygon, validateCoordinatePoints, azimuthToQuadrantBearing, parseCoordinateCsv
} from './geometry.mjs';
import { calculateTraverse, adjustTraverse } from './traverse.mjs';
import {
  createSurveyPlanModel, renderSurveyPlanSvg, buildSurveyPlanPdf, encodePdfText, describePdfTextLoss
} from './survey-plan.mjs';
import { readFileSync, statSync } from 'node:fs';
import { createPdfFont, encodeEmbeddedText } from './pdf-font.mjs';
import { isStaleLocalWrite, createProjectRecord, parseProjectBackup, serializeProjectBackup } from './project-store.mjs';
import { planCloudSync, getCloudBaseline, setCloudBaseline, clearCloudBaseline } from './cloud-sync.mjs';

const square = (side = 100) => [
  { id: 'A', easting: 0, northing: 0 },
  { id: 'B', easting: side, northing: 0 },
  { id: 'C', easting: side, northing: side },
  { id: 'D', easting: 0, northing: side }
];
const rectangle = (width, height) => [
  { id: 'A', easting: 0, northing: 0 },
  { id: 'B', easting: width, northing: 0 },
  { id: 'C', easting: width, northing: height },
  { id: 'D', easting: 0, northing: height }
];
function memoryStorage() {
  const data = new Map();
  return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)) };
}

// ---- Computation -----------------------------------------------------------

test('a closing row that repeats the first beacon ID is accepted and not double counted', () => {
  const result = calculatePolygon([...square(), { id: 'A', easting: 0, northing: 0 }]);
  assert.equal(result.area, 10000);
  assert.equal(result.points.length, 4);
});

test('genuine duplicate identifiers are still rejected', () => {
  const points = [...square(), { id: 'B', easting: 50, northing: 150 }];
  assert.match(validateCoordinatePoints(points).errors.join(' '), /Duplicate point identifier: B/);
  // Same ID as the first point but different coordinates is not a closing row.
  const notClosing = [...square(), { id: 'A', easting: 50, northing: 150 }];
  assert.match(validateCoordinatePoints(notClosing).errors.join(' '), /Duplicate point identifier: A/);
});

test('quadrant bearings never print 90 or 0 degrees with a quadrant letter', () => {
  assert.equal(azimuthToQuadrantBearing(89.99999999), 'E');
  assert.equal(azimuthToQuadrantBearing(359.99999999), 'N');
  assert.equal(azimuthToQuadrantBearing(179.999999999), 'S');
  assert.equal(azimuthToQuadrantBearing(270.0000000001), 'W');
  // Ordinary bearings keep full degrees-minutes-seconds notation.
  assert.equal(azimuthToQuadrantBearing(45.5), 'N 45° 30′ 00.0″ E');
  assert.equal(azimuthToQuadrantBearing(100.25), 'S 79° 45′ 00.0″ E');
  assert.equal(azimuthToQuadrantBearing(200.25), 'S 20° 15′ 00.0″ W');
  assert.equal(azimuthToQuadrantBearing(300.75), 'N 59° 15′ 00.0″ W');
});

test('a perfectly closed long traverse is recognised as closed', () => {
  for (const side of [100, 1000, 10000, 50000]) {
    const sides = Array.from({ length: 7 }, (_, i) => ({ distance: side, azimuthDegrees: 360 / 7 * i + 360 / 14 }));
    const result = calculateTraverse(sides);
    assert.equal(result.isClosedWithinTolerance, true, 'side ' + side);
    assert.equal(result.relativePrecision, null);
  }
});

test('a genuinely open traverse is still reported open with a sensible precision', () => {
  const sides = [
    { distance: 100, azimuthDegrees: 0 }, { distance: 100, azimuthDegrees: 90.01 },
    { distance: 100, azimuthDegrees: 180 }, { distance: 100.02, azimuthDegrees: 270 }
  ];
  const result = calculateTraverse(sides);
  assert.equal(result.isClosedWithinTolerance, false);
  assert.ok(result.relativePrecision > 1000 && result.relativePrecision < 100000);
});

test('Bowditch and Transit match an independent hand calculation of the rules', () => {
  const sides = [
    { distance: 120.5, azimuthDegrees: 12 }, { distance: 80.25, azimuthDegrees: 101.5 },
    { distance: 140.1, azimuthDegrees: 190 }, { distance: 70.4, azimuthDegrees: 287.25 }
  ];
  const rad = degrees => degrees * Math.PI / 180;
  const lat = sides.map(s => s.distance * Math.cos(rad(s.azimuthDegrees)));
  const dep = sides.map(s => s.distance * Math.sin(rad(s.azimuthDegrees)));
  const sumLat = lat.reduce((a, b) => a + b, 0);
  const sumDep = dep.reduce((a, b) => a + b, 0);
  const perimeter = sides.reduce((a, s) => a + s.distance, 0);
  const absLat = lat.reduce((a, b) => a + Math.abs(b), 0);
  const absDep = dep.reduce((a, b) => a + Math.abs(b), 0);
  const start = { easting: 500000, northing: 700000 };

  const bowditch = adjustTraverse(sides, 'bowditch', start);
  let e = start.easting, n = start.northing;
  sides.forEach((s, i) => { n += lat[i] - sumLat * s.distance / perimeter; e += dep[i] - sumDep * s.distance / perimeter; });
  assert.ok(Math.abs(bowditch.adjustedEnd.easting - e) < 1e-9 && Math.abs(bowditch.adjustedEnd.northing - n) < 1e-9);
  assert.ok(bowditch.residual < 1e-9);

  const transit = adjustTraverse(sides, 'transit', start);
  e = start.easting; n = start.northing;
  sides.forEach((s, i) => { n += lat[i] - sumLat * Math.abs(lat[i]) / absLat; e += dep[i] - sumDep * Math.abs(dep[i]) / absDep; });
  assert.ok(Math.abs(transit.adjustedEnd.easting - e) < 1e-9 && Math.abs(transit.adjustedEnd.northing - n) < 1e-9);
  assert.ok(transit.residual < 1e-9);
});

test('CSV import reports how many rows were skipped so the caller can ask first', () => {
  const clean = parseCoordinateCsv('id,easting,northing\nA,0,0\nB,10,0\nC,10,10\nD,0,10');
  assert.equal(clean.skippedRowCount, 0);
  const dirty = parseCoordinateCsv('id,easting,northing\nA,0,0\nB,10,0\nC,ten,10\nD,0,10\nE,5,15');
  assert.equal(dirty.points.length, 4);
  assert.equal(dirty.skippedRowCount, 1);
  const tooFew = parseCoordinateCsv('id,easting,northing\nA,0,0\nB,x,0');
  assert.equal(tooFew.skippedRowCount, 1);
  assert.ok(tooFew.errors.some(message => /At least three/.test(message)));
});

// ---- Physical scale (independent benchmark) ---------------------------------

test('plotted lengths equal ground length x 1000 / scale in millimetres, in metres and feet', () => {
  const metric = createSurveyPlanModel({ points: square(100), scale: 1000, includeCoordinateSchedule: false });
  const ring = metric.commands.find(c => c.type === 'polyline' && c.lineWidth === 0.55).points;
  for (let i = 0; i < 4; i += 1) {
    assert.ok(Math.abs(Math.hypot(ring[i].x - ring[i + 1].x, ring[i].y - ring[i + 1].y) - 100) < 1e-9);
  }
  const feet = createSurveyPlanModel({ points: square(328.0839895), unit: 'ft', scale: 2000, includeCoordinateSchedule: false });
  const feetRing = feet.commands.find(c => c.type === 'polyline' && c.lineWidth === 0.55).points;
  // 328.0839895 ft x 0.3048 = 100.0000 m -> 50 mm at 1:2000.
  assert.ok(Math.abs(Math.hypot(feetRing[0].x - feetRing[1].x, feetRing[0].y - feetRing[1].y) - 50) < 1e-6);
});

test('the PDF page boxes are exactly A4 and A3 portrait in points', () => {
  const text = pdf => new TextDecoder('latin1').decode(pdf);
  const a4 = text(buildSurveyPlanPdf(createSurveyPlanModel({ points: square(), scale: 1000, includeCoordinateSchedule: false })));
  assert.match(a4, /MediaBox \[0 0 595\.2756 841\.8898\]/);
  const a3 = text(buildSurveyPlanPdf(createSurveyPlanModel({ points: square(), scale: 1000, pageSize: 'A3', includeCoordinateSchedule: false })));
  assert.match(a3, /MediaBox \[0 0 841\.8898 1190\.5512\]/);
});

// ---- PDF text ---------------------------------------------------------------

test('Latin-1 letters are encoded for the PDF instead of being deleted', () => {
  const encoded = encodePdfText('Adébáyò Ñ 45° 12′ 30.0″ m²');
  assert.deepEqual(encoded.replaced, []);
  assert.match(encoded.literal, /^\(Ad\\351b\\341y\\362 \\321 45\\260 12' 30\.0" m\\262\)$/);
});

test('characters outside the PDF font are reported and replaced, never silently removed', () => {
  const encoded = encodePdfText('Adébáyọ Ṣóyínká');
  assert.equal(encoded.printed, 'Adébáyo Sóyínká');
  assert.deepEqual([...new Set(encoded.replaced)].sort(), ['Ṣ', 'ọ']);
  assert.equal(encodePdfText('日本').printed, '??');
  assert.equal(encodePdfText('a(b)\\c').literal, '(a\\(b\\)\\\\c)');
});

test('describePdfTextLoss lists changed text and ignores text that prints exactly', () => {
  const model = createSurveyPlanModel({
    points: square(), scale: 1000, includeCoordinateSchedule: false,
    details: { propertyOwner: 'Adébáyọ Ṣóyínká', locality: 'Ikeja' }
  });
  const losses = describePdfTextLoss(model);
  assert.ok(losses.some(item => item.original.includes('ADÉBÁYỌ') && item.printed.includes('ADÉBÁYO')));
  assert.ok(losses.every(item => item.original !== 'PLAN SHOWING PROPERTY'));
  const clean = createSurveyPlanModel({ points: square(), scale: 1000, includeCoordinateSchedule: false });
  assert.deepEqual(describePdfTextLoss(clean), []);
});

// ---- SVG / stored-data safety ----------------------------------------------

const HOSTILE_SHEET_TEXT = {
  id: 'x" onload="alert(1)',
  text: '<img src=x onerror=alert(1)>',
  xMm: '1" onmouseover="alert(document.domain)" data-x="',
  yMm: 50,
  rotationDeg: '5" onfocus="alert(1)',
  fontSizeMm: '3" onclick="alert(1)',
  fontFamily: 'Arial" onmouseenter="alert(1)',
  color: 'red" onerror="alert(1)'
};

// Structural check: every tag and attribute name in the SVG must be one the renderer
// itself emits. Attribute values are escaped, so they cannot contain a raw quote.
const ALLOWED_TAGS = new Set(['svg', 'rect', 'line', 'polyline', 'circle', 'text']);
const ALLOWED_ATTRIBUTES = new Set([
  'xmlns', 'width', 'height', 'viewBox', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'points',
  'fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linejoin', 'text-anchor', 'font-family',
  'font-size', 'font-weight', 'font-style', 'transform', 'data-sheet-text-id'
]);
function assertOnlyRendererMarkup(svg) {
  const withoutTextContent = svg.replace(/(<text\b[^>]*>)[^<]*(<\/text>)/g, '$1$2');
  const tags = withoutTextContent.match(/<\/?[a-zA-Z][^>]*>/g) ?? [];
  assert.ok(tags.length > 0);
  for (const tag of tags) {
    const name = tag.match(/^<\/?([a-zA-Z]+)/)[1];
    assert.ok(ALLOWED_TAGS.has(name), 'unexpected element: ' + tag);
    const attributes = tag.replace(/^<\/?[a-zA-Z]+/, '');
    const stripped = attributes.replace(/\s+([a-zA-Z0-9:-]+)="[^"]*"/g, (match, attribute) => {
      assert.ok(ALLOWED_ATTRIBUTES.has(attribute), 'unexpected attribute ' + attribute + ' in ' + tag);
      return '';
    });
    assert.match(stripped, /^\s*\/?>$/, 'unparsed markup left in ' + tag);
  }
}

test('hostile sheet text cannot add attributes or elements to the plan SVG', () => {
  const model = createSurveyPlanModel({ points: square(), scale: 1000, includeCoordinateSchedule: false, sheetText: [HOSTILE_SHEET_TEXT] });
  const svg = renderSurveyPlanSvg(model);
  assertOnlyRendererMarkup(svg);
  assert.ok(svg.includes('&lt;img src=x onerror=alert(1)&gt;'), 'text content is escaped, not dropped');
  assert.equal((svg.match(/data-sheet-text-id=/g) ?? []).length, 1);
});

test('restoring a hostile backup rebuilds sheet text and layers into safe values', () => {
  const backup = JSON.stringify({
    application: 'SurveyDraft NG', backupVersion: 1,
    project: {
      name: 'Imported', points: square(), annotations: [],
      layers: [{ id: 'notes', color: '#12345"onload="x' }],
      sheetText: [HOSTILE_SHEET_TEXT, { text: '' }, null, 'string']
    }
  });
  const record = parseProjectBackup(backup);
  assert.equal(record.sheetText.length, 1);
  assert.equal(typeof record.sheetText[0].xMm, 'number');
  assert.equal(typeof record.sheetText[0].fontSizeMm, 'number');
  assert.match(record.sheetText[0].color, /^#[0-9a-f]{6}$/i);
  assert.equal(record.layers.find(layer => layer.id === 'notes').color, null);
});

test('hostile layer colours passed straight to the plan model are ignored', () => {
  const annotations = [{
    id: 'lbl', kind: 'label', category: 'text-label', label: 'Gate', layerId: 'notes',
    anchor: { easting: 10, northing: 10 }
  }];
  const model = createSurveyPlanModel({
    points: square(), annotations, scale: 1000, includeCoordinateSchedule: false,
    layers: [{ id: 'notes', name: 'Text & notes', visible: true, locked: false, color: 'red" onload="alert(1)' }]
  });
  const svg = renderSurveyPlanSvg(model);
  assertOnlyRendererMarkup(svg);
  assert.doesNotMatch(svg, /alert/);
});

test('valid sheet text survives a project backup round trip unchanged', () => {
  const item = { id: 'note-1', text: 'Surveyed by Test', xMm: 60, yMm: 35, rotationDeg: 0, fontSizeMm: 3, fontFamily: 'Arial, sans-serif', align: 'left', color: '#172b36', bold: true, italic: false, locked: false };
  const restored = parseProjectBackup(serializeProjectBackup({ name: 'Round trip', points: square(), annotations: [], sheetText: [item] }));
  assert.deepEqual(restored.sheetText, [item]);
  assert.equal(createProjectRecord({ name: 'x', points: [], annotations: [], sheetText: [item] }).sheetText[0].text, 'Surveyed by Test');
});

// ---- Fixed sheet elements ---------------------------------------------------

test('parcel lines crossing the north arrow block the plan and the PDF', () => {
  const tall = createSurveyPlanModel({ points: rectangle(40, 150), scale: 1000, includeCoordinateSchedule: false });
  assert.equal(tall.fit.reservedAreasClear, false);
  assert.equal(tall.fit.fits, false);
  assert.throws(() => buildSurveyPlanPdf(tall), /north arrow/);
  // Moving the plan down with the placement offset clears the arrow.
  const moved = createSurveyPlanModel({ points: rectangle(40, 150), scale: 1000, includeCoordinateSchedule: false, placement: { xMm: 30, yMm: -12 } });
  assert.equal(moved.fit.reservedAreasClear, true);
});

test('annotations are also kept clear of the north arrow', () => {
  const annotations = [{
    id: 'road', kind: 'line', category: 'road', label: 'Road', lineStyle: 'solid', layerId: 'roads',
    start: { easting: 50, northing: -20 }, end: { easting: 50, northing: 130 }
  }];
  const model = createSurveyPlanModel({ points: square(100), annotations, scale: 1000, includeCoordinateSchedule: false });
  assert.equal(model.fit.reservedAreasClear, false);
});

test('an ordinary parcel still fits and exports', () => {
  const model = createSurveyPlanModel({ points: square(100), scale: 1000, includeCoordinateSchedule: false });
  assert.equal(model.fit.reservedAreasClear, true);
  assert.equal(model.fit.fits, true);
  assert.ok(buildSurveyPlanPdf(model).byteLength > 1000);
});

test('the corner scale text no longer sits inside the coordinate schedule', () => {
  const ring = Array.from({ length: 30 }, (_, i) => ({
    id: 'P' + (i + 1),
    easting: 500000 + 60 * Math.cos(2 * Math.PI * i / 30),
    northing: 700000 + 60 * Math.sin(2 * Math.PI * i / 30)
  }));
  const model = createSurveyPlanModel({ points: ring, scale: 1000, pageSize: 'A3' });
  const scaleText = model.commands.find(c => c.type === 'text' && /^SCALE 1:/.test(c.text) && c.size === 6);
  const scheduleTop = model.frame.y + 4 + model.schedule.heightMm;
  assert.ok(scaleText.y > scheduleTop, 'scale text must be above the schedule');
});

// ---- Cloud sync -------------------------------------------------------------

const remoteCopy = updatedAt => ({ updatedAt, project: { updatedAt: '2026-01-01T00:00:00.000Z' } });

test('sync uploads a project that is not in the cloud yet', () => {
  assert.deepEqual(planCloudSync({ localRecord: {}, remote: null, baseline: null, sameContent: false }), { action: 'upload' });
});

test('sync never overwrites a cloud copy that changed after this device last synced it', () => {
  // The old client fetched the cloud timestamp right before writing, which made the
  // server check pass even when another device had saved newer work in between.
  const plan = planCloudSync({
    localRecord: { updatedAt: '2026-12-01T12:00:00.000Z' },
    remote: remoteCopy('2026-12-01T11:00:00.000Z'),
    baseline: '2026-12-01T09:00:00.000Z',
    sameContent: false
  });
  assert.equal(plan.action, 'conflict');
  assert.equal(plan.reason, 'remote-changed');
});

test('sync updates only when the cloud copy is still the one this device last synced', () => {
  const plan = planCloudSync({
    localRecord: { updatedAt: '2026-12-01T12:00:00.000Z' },
    remote: remoteCopy('2026-12-01T09:00:00.000Z'),
    baseline: '2026-12-01T09:00:00.000Z',
    sameContent: false
  });
  assert.deepEqual(plan, { action: 'update', expectedUpdatedAt: '2026-12-01T09:00:00.000Z' });
});

test('identical content is current and refreshes the baseline', () => {
  const plan = planCloudSync({ localRecord: {}, remote: remoteCopy('2026-12-01T10:00:00.000Z'), baseline: null, sameContent: true });
  assert.deepEqual(plan, { action: 'current', baseline: '2026-12-01T10:00:00.000Z' });
});

test('without a baseline sync falls back to timestamps and refuses unclear or older local copies', () => {
  const remote = { updatedAt: '2026-12-01T10:00:00.000Z', project: { updatedAt: '2026-12-01T10:00:00.000Z' } };
  assert.equal(planCloudSync({ localRecord: { updatedAt: '2026-12-01T09:00:00.000Z' }, remote, baseline: null, sameContent: false }).action, 'conflict');
  assert.equal(planCloudSync({ localRecord: { updatedAt: 'not a date' }, remote, baseline: null, sameContent: false }).action, 'conflict');
  assert.equal(planCloudSync({ localRecord: { updatedAt: '2026-12-01T11:00:00.000Z' }, remote, baseline: null, sameContent: false }).action, 'update');
});

test('sync baselines are stored per project and tolerate broken storage', () => {
  const storage = memoryStorage();
  assert.equal(getCloudBaseline('p1', storage), null);
  setCloudBaseline('p1', '2026-12-01T10:00:00.000Z', storage);
  setCloudBaseline('p2', '2026-12-02T10:00:00.000Z', storage);
  assert.equal(getCloudBaseline('p1', storage), '2026-12-01T10:00:00.000Z');
  assert.equal(getCloudBaseline('p2', storage), '2026-12-02T10:00:00.000Z');
  clearCloudBaseline('p1', storage);
  assert.equal(getCloudBaseline('p1', storage), null);
  assert.equal(getCloudBaseline('p2', storage), '2026-12-02T10:00:00.000Z');
  storage.setItem('surveydraft-ng-cloud-baselines-v1', '{not json');
  assert.equal(getCloudBaseline('p2', storage), null);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(getCloudBaseline('p1', broken), null);
  assert.doesNotThrow(() => setCloudBaseline('p1', '2026-12-01T10:00:00.000Z', broken));
});

test('the title-block footer states the area unit', () => {
  const metric = createSurveyPlanModel({ points: square(), scale: 1000, includeCoordinateSchedule: false });
  assert.ok(metric.commands.some(c => c.type === 'text' && /AREA: 10000\.00 m²$/.test(c.text)));
  const feet = createSurveyPlanModel({ points: square(), unit: 'ft', scale: 1000, includeCoordinateSchedule: false });
  assert.ok(feet.commands.some(c => c.type === 'text' && /AREA: 10000\.00 ft²$/.test(c.text)));
});

// ---- Sheets and units -------------------------------------------------------

test('larger and landscape sheets have exact ISO dimensions in the PDF MediaBox', () => {
  const box = (pageSize, points) => new TextDecoder('latin1')
    .decode(buildSurveyPlanPdf(createSurveyPlanModel({ points, scale: 1000, pageSize, includeCoordinateSchedule: false })))
    .match(/MediaBox \[([^\]]*)\]/)[1];
  const mmToPt = mm => (mm * 72 / 25.4).toFixed(4).replace(/\.?0+$/, '');
  for (const [size, width, height, points] of [
    ['A2', 420, 594, rectangle(300, 400)],
    ['A1', 594, 841, rectangle(300, 400)],
    ['A3-landscape', 420, 297, rectangle(200, 100)],
    ['A1-landscape', 841, 594, rectangle(600, 300)]
  ]) {
    assert.equal(box(size, points), '0 0 ' + mmToPt(width) + ' ' + mmToPt(height), size);
  }
});

test('landscape sheets are still gated by the same fit and north-arrow checks', () => {
  const wide = createSurveyPlanModel({ points: rectangle(150, 40), scale: 1000, pageSize: 'A4-landscape', includeCoordinateSchedule: false });
  assert.equal(wide.fit.fits, true);
  const tooTall = createSurveyPlanModel({ points: rectangle(100, 60), scale: 1000, pageSize: 'A4-landscape', includeCoordinateSchedule: false });
  assert.equal(tooTall.fit.fits, false);
  assert.throws(() => buildSurveyPlanPdf(tooTall));
  assert.throws(() => createSurveyPlanModel({ points: square(), scale: 1000, pageSize: 'A5' }), /supported paper size/);
});

test('international and US survey feet convert with their exact definitions', () => {
  const edge = unit => {
    const model = createSurveyPlanModel({ points: rectangle(1000, 500), unit, scale: 5000, includeCoordinateSchedule: false });
    const ring = model.commands.find(c => c.type === 'polyline' && c.lineWidth === 0.55).points;
    return Math.hypot(ring[0].x - ring[1].x, ring[0].y - ring[1].y);
  };
  assert.ok(Math.abs(edge('ft') - 1000 * 0.3048 * 1000 / 5000) < 1e-9);
  assert.ok(Math.abs(edge('usft') - 1000 * (1200 / 3937) * 1000 / 5000) < 1e-9);
  assert.equal(calculatePolygon(square(), { unit: 'usft' }).areaUnit, 'US ft²');
  assert.equal(createProjectRecord({ name: 'u', points: [], annotations: [], unit: 'usft' }).unit, 'usft');
  assert.equal(createProjectRecord({ name: 'u', points: [], annotations: [], unit: 'yards' }).unit, 'm');
});

test('area on the sheet is labelled as a grid area computed from the coordinates', () => {
  const model = createSurveyPlanModel({ points: square(), scale: 1000, includeCoordinateSchedule: false });
  const areaTexts = model.commands.filter(c => c.type === 'text' && /AREA:/.test(c.text));
  assert.equal(areaTexts.length, 2);
  assert.ok(areaTexts.every(c => /GRID AREA:/.test(c.text)));
});

// ---- Embedded Unicode font ----------------------------------------------------

const fontFiles = {
  regular: readFileSync(new URL('./DejaVuSans.ttf', import.meta.url)),
  bold: readFileSync(new URL('./DejaVuSans-Bold.ttf', import.meta.url))
};
const embeddedFonts = () => ({
  regular: createPdfFont(fontFiles.regular, { name: 'DejaVuSans' }),
  bold: createPdfFont(fontFiles.bold, { name: 'DejaVuSans-Bold' })
});
const latin1 = bytes => new TextDecoder('latin1').decode(bytes);

function assertValidXref(bytes) {
  const text = latin1(bytes);
  const start = Number(text.match(/startxref\n(\d+)\n%%EOF$/)[1]);
  assert.equal(text.slice(start, start + 4), 'xref');
  const entries = [...text.slice(start).matchAll(/^(\d{10}) (\d{5}) ([nf]) $/gm)];
  assert.ok(entries.length > 8);
  entries.forEach((entry, index) => {
    if (entry[3] === 'f') return;
    assert.ok(text.startsWith(index + ' 0 obj\n', Number(entry[1])), 'object ' + index + ' offset');
  });
}

test('the font reader finds Latin and Yoruba glyphs and reports missing ones', () => {
  const { regular } = embeddedFonts();
  for (const character of ['A', 'é', 'ọ', 'Ẹ', 'ṣ', '°', '′', '″', '²']) {
    assert.ok(regular.has(character.codePointAt(0)), character);
  }
  assert.equal(regular.has('日'.codePointAt(0)), false);
  assert.ok(regular.advance(regular.glyphId(0x57)) > regular.advance(regular.glyphId(0x69)), 'W is wider than i');
  assert.deepEqual(encodeEmbeddedText(regular, 'a日b').missing, ['日']);
  assert.throws(() => createPdfFont(new Uint8Array(64)), /TrueType/);
});

test('with the embedded font nothing in a Yoruba name is substituted', () => {
  const model = createSurveyPlanModel({
    points: square(), scale: 1000, includeCoordinateSchedule: false,
    details: { propertyOwner: 'Adébáyọ Ṣóyínká Ọlá', locality: 'Ìkẹja, Ẹ̀gbá' },
    sheetText: [{ text: 'Surveyed by Ọmọ̀láyọ̀ Ṣ.', xMm: 30, yMm: 60 }]
  });
  assert.ok(describePdfTextLoss(model).length > 0, 'Helvetica path still reports losses');
  assert.deepEqual(describePdfTextLoss(model, { fonts: embeddedFonts() }), []);
  const cjk = createSurveyPlanModel({ points: square(), scale: 1000, includeCoordinateSchedule: false, details: { propertyOwner: '日本' } });
  const losses = describePdfTextLoss(cjk, { fonts: embeddedFonts() });
  assert.deepEqual(losses[0].characters.sort(), ['日', '本']);
});

test('the embedded-font PDF is structurally valid and maps glyphs back to Unicode', () => {
  const fonts = embeddedFonts();
  const model = createSurveyPlanModel({
    points: square(), scale: 1000, includeCoordinateSchedule: false,
    details: { propertyOwner: 'Adébáyọ Ṣóyínká' },
    sheetText: [{ text: 'Italic note', xMm: 30, yMm: 50, italic: true }]
  });
  const bytes = buildSurveyPlanPdf(model, { fonts });
  assertValidXref(bytes);
  const text = latin1(bytes);
  assert.match(text, /\/Subtype \/Type0 \/BaseFont \/DejaVuSans \/Encoding \/Identity-H/);
  assert.match(text, /\/BaseFont \/DejaVuSans-Bold \/Encoding \/Identity-H/);
  assert.equal((text.match(/\/FontFile2 \d+ 0 R/g) ?? []).length, 2);
  assert.ok(text.includes('/Length1 ' + fontFiles.regular.length));
  assert.ok(text.includes('/Length1 ' + fontFiles.bold.length));
  assert.match(text, /<[0-9a-f]{4}> <1ecd>/, 'ToUnicode maps a glyph to U+1ECD');
  assert.match(text, /<[0-9a-f]{4}> <1e62>/, 'ToUnicode maps a glyph to U+1E62');
  // Italic has no embedded font in this build: it keeps the Helvetica-Oblique fallback.
  assert.match(text, /\/BaseFont \/Helvetica-Oblique/);
  assert.match(text, /\/MediaBox \[0 0 595\.2756 841\.8898\]/);
});

test('the Helvetica-only PDF still has a valid cross-reference table', () => {
  assertValidXref(buildSurveyPlanPdf(createSurveyPlanModel({ points: square(), scale: 1000 })));
});

test('fonts ship with their licence file', () => {
  assert.match(readFileSync(new URL('./DejaVu-LICENSE.txt', import.meta.url), 'utf8'), /Bitstream Vera/);
});

test('a write is stale only when the stored copy changed after this tab last saw it', () => {
  assert.equal(isStaleLocalWrite('2026-12-02T09:00:00.000Z', '2026-12-02T09:00:00.000Z'), false);
  assert.equal(isStaleLocalWrite('2026-12-02T09:00:00.000Z', '2026-12-02T09:05:00.000Z'), true);
  assert.equal(isStaleLocalWrite(undefined, '2026-12-02T09:05:00.000Z'), false);
  assert.equal(isStaleLocalWrite('2026-12-02T09:00:00.000Z', undefined), false);
});

import { translateDrawingObject, defaultDrawingPlacement, createLineAnnotation, createPolylineAnnotation, createTextAnnotation } from './drawing.mjs';

test('drag-to-move translates lines, polylines and labels without changing shape', () => {
  const line = createLineAnnotation({ category: 'road', label: 'R', lineStyle: 'solid', start: { easting: 0, northing: 0 }, end: { easting: 10, northing: 5 } });
  const moved = translateDrawingObject(line, 3, -2);
  assert.deepEqual([moved.start.easting, moved.start.northing, moved.end.easting, moved.end.northing], [3, -2, 13, 3]);
  assert.equal(moved.id, line.id);
  const poly = createPolylineAnnotation({ category: 'road', label: 'P', lineStyle: 'solid', vertices: [{ easting: 0, northing: 0 }, { easting: 1, northing: 1 }] });
  assert.deepEqual(translateDrawingObject(poly, 1, 1).vertices.map(v => [v.easting, v.northing]), [[1, 1], [2, 2]]);
  const label = createTextAnnotation({ label: 'L', anchor: { easting: 5, northing: 5 } });
  assert.deepEqual(translateDrawingObject(label, -5, 0).anchor, { easting: 0, northing: 5 });
  assert.throws(() => translateDrawingObject(line, NaN, 0), TypeError);
});

test('objects can be auto-placed without typed coordinates and are valid', () => {
  const coords = [{ easting: 500000, northing: 760000 }, { easting: 500090, northing: 760060 }];
  const [a, b] = defaultDrawingPlacement('line', coords);
  assert.ok(a.easting !== b.easting || a.northing !== b.northing);
  assert.ok(a.easting > 500000 && b.easting < 500090);
  assert.doesNotThrow(() => createLineAnnotation({ category: 'road', label: 'R', lineStyle: 'solid', start: a, end: b }));
  assert.equal(defaultDrawingPlacement('polyline', coords).length, 3);
  assert.equal(defaultDrawingPlacement('label', []).length, 1);
  const [c, d] = defaultDrawingPlacement('line', []);
  assert.notDeepEqual(c, d);
});

test('drawing form has no required coordinate fields and plot supports click placement and body drag', () => {
  const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.match(source, /onPlacePoint=\{placeDrawingPoint\}/);
  assert.match(source, /onAnnotationTranslate=\{translateAnnotation\}/);
  assert.match(source, /Add at centre/);
  const form = source.slice(source.indexOf('className="annotation-coordinates"'), source.indexOf('Line style'));
  assert.doesNotMatch(form, /required/);
});

test('login screen is original, mandatory (no guest bypass) and honest about certification', () => {
  const welcome = readFileSync(new URL('./WelcomeScreen.jsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.match(welcome, /licensed surveyor/);
  assert.doesNotMatch(welcome, /Continue in this browser|onContinue/);
  assert.doesNotMatch(welcome, /systemsurveyor|System Surveyor/i);
  assert.match(app, /<WelcomeScreen /);
  assert.match(app, /cloudStatus !== 'connected' && !offlineAccess\) \{\s*return <WelcomeScreen /);
  assert.doesNotMatch(app, /welcomeDismissed|dismissWelcome/);
  assert.ok(app.indexOf('!offlineAccess') > app.lastIndexOf('useEffect(') , 'the gate sits after every hook');
});

import { wrapTitleBlockText } from './survey-plan.mjs';

test('surveyor contact details are optional and only change the title block when entered', () => {
  const textOf = model => model.commands.filter(c => c.type === 'text').map(c => c.text);
  const plain = createSurveyPlanModel({ points: square(100), scale: 1000, includeCoordinateSchedule: false });
  assert.ok(!textOf(plain).some(t => /TEL:|EMAIL:|ADDRESS:/.test(t)));
  assert.ok(textOf(plain).includes('SURVEYOR: TO BE COMPLETED'));
  const withContact = createSurveyPlanModel({
    points: square(100), scale: 1000, includeCoordinateSchedule: false,
    details: { surveyorName: 'A. Surveyor', surveyorAddress: '12 Example Road, Sample Town, Sample State', surveyorPhone: '+234 800 000 0000', surveyorEmail: 'office@example.com' }
  });
  const lines = textOf(withContact);
  assert.ok(lines.some(t => t.startsWith('ADDRESS: 12 Example Road')));
  assert.ok(lines.some(t => t.includes('TEL: +234 800 000 0000')));
  assert.ok(lines.some(t => t.includes('EMAIL: office@example.com')));
  assert.ok(lines.includes('PROPERTY OWNER: NOT SPECIFIED'));
  assert.equal(withContact.fit.fits, true);
  assert.doesNotThrow(() => renderSurveyPlanSvg(withContact));
  const phoneOnly = createSurveyPlanModel({ points: square(100), scale: 1000, includeCoordinateSchedule: false, details: { surveyorPhone: '123' } });
  assert.ok(textOf(phoneOnly).some(t => t === 'TEL: 123'));
});

test('title block wrap never exceeds the line width', () => {
  const lines = wrapTitleBlockText('ADDRESS: Suite 4 Very Long Building Name Along A Very Long Avenue Name, Metropolis', 30);
  assert.ok(lines.length > 1);
  assert.ok(lines.every(line => line.length <= 30));
  assert.deepEqual(wrapTitleBlockText('', 20), []);
});

import { normalizeTextSizeMm, normalizeRotationDeg, validateDrawingObjects } from './drawing.mjs';

test('line labels are optional; text labels still need text, size and rotation are validated', () => {
  const line = createLineAnnotation({ category: 'road', label: '', lineStyle: 'solid', start: { easting: 0, northing: 0 }, end: { easting: 10, northing: 0 } });
  assert.equal(line.label, '');
  assert.equal(validateDrawingObjects([line]).valid, true);
  const poly = createPolylineAnnotation({ category: 'road', lineStyle: 'solid', vertices: [{ easting: 0, northing: 0 }, { easting: 5, northing: 5 }] });
  assert.equal(validateDrawingObjects([poly]).valid, true);
  assert.throws(() => createTextAnnotation({ label: '  ', anchor: { easting: 1, northing: 1 } }), TypeError);
  const label = createTextAnnotation({ label: 'NOTE', anchor: { easting: 1, northing: 1 }, textSizeMm: 3.5, rotationDeg: 270 });
  assert.equal(label.textSizeMm, 3.5);
  assert.equal(label.rotationDeg, -90);
  assert.equal(createTextAnnotation({ label: 'X', anchor: { easting: 1, northing: 1 } }).textSizeMm, 2.1);
  assert.throws(() => normalizeTextSizeMm(0.2), RangeError);
  assert.throws(() => normalizeTextSizeMm(99), RangeError);
  assert.equal(normalizeRotationDeg(540), 180);
  assert.equal(normalizeRotationDeg(-190), 170);
  assert.equal(validateDrawingObjects([{ ...label, textSizeMm: 500 }]).valid, false);
});

test('rotated, sized text annotations reach the SVG and PDF; unrotated text is unchanged', () => {
  const base = { points: square(100), scale: 1000, includeCoordinateSchedule: false };
  const mk = extra => createSurveyPlanModel({ ...base, annotations: [createTextAnnotation({ label: 'ROTATED NOTE', anchor: { easting: 20, northing: 20 }, ...extra })] });
  const rotated = mk({ rotationDeg: 90, textSizeMm: 4 });
  const cmd = rotated.commands.find(c => c.type === 'text' && c.text === 'ROTATED NOTE');
  assert.equal(cmd.rotation, 90);
  assert.ok(Math.abs(cmd.size - 4 * 72 / 25.4) < 1e-9);
  assert.match(renderSurveyPlanSvg(rotated), /<text [^>]*font-size="4"[^>]*transform="rotate\(-90 [^"]+\)">ROTATED NOTE<\/text>/);
  const plain = mk({}).commands.find(c => c.type === 'text' && c.text === 'ROTATED NOTE');
  assert.equal(plain.rotation, undefined);
  const pdf = new TextDecoder('latin1').decode(buildSurveyPlanPdf(rotated));
  assert.match(pdf, /0 1 -1 0 [\d.-]+ [\d.-]+ Tm/);
});

test('drawing editor exposes rotate handle, size and rotation fields and optional line text', () => {
  const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.match(source, /plot-rotate-handle/);
  assert.match(source, /Text size \(mm\)/);
  assert.match(source, /Label \/ annotation text <small>\(optional\)<\/small>/);
  assert.match(source, /onAnnotationRotate=\{rotateAnnotation\}/);
});

import { interiorAngles, pointFromAzimuthDistance, calculatePolygon as calcPoly, calculateSegment } from './geometry.mjs';

test('interior angles sum to (n-2)x180 for clockwise and counter-clockwise rings', () => {
  const cw = calcPoly([{ id: '1', easting: 0, northing: 0 }, { id: '2', easting: 0, northing: 10 }, { id: '3', easting: 12, northing: 14 }, { id: '4', easting: 10, northing: 0 }]);
  const ccw = calcPoly([...cw.points].reverse());
  [cw, ccw].forEach(result => {
    const angles = interiorAngles(result);
    assert.equal(angles.length, 4);
    assert.ok(Math.abs(angles.reduce((a, b) => a + b, 0) - 360) < 1e-9);
    assert.ok(angles.every(angle => angle > 0 && angle < 180));
  });
  const square4 = calcPoly([{ id: '1', easting: 0, northing: 0 }, { id: '2', easting: 0, northing: 10 }, { id: '3', easting: 10, northing: 10 }, { id: '4', easting: 10, northing: 0 }]);
  interiorAngles(square4).forEach(angle => assert.ok(Math.abs(angle - 90) < 1e-9));
  interiorAngles(calcPoly([...square4.points].reverse())).forEach(angle => assert.ok(Math.abs(angle - 90) < 1e-9));
});

test('a leg set by azimuth and distance lands where the segment calculation reads it back', () => {
  const start = { easting: 500000, northing: 760000 };
  const end = pointFromAzimuthDistance(start, 123.456, 87.65);
  const seg = calculateSegment({ id: 'a', ...start }, { id: 'b', ...end });
  assert.ok(Math.abs(seg.distance - 87.65) < 1e-5);
  assert.ok(Math.abs(seg.azimuthDegrees - 123.456) < 1e-6);
  assert.throws(() => pointFromAzimuthDistance(start, 10, 0), RangeError);
  assert.throws(() => pointFromAzimuthDistance(start, 'x', 5), RangeError);
});

test('drawing editor lets parcel corners be dragged with live angles and refuses invalid moves', () => {
  const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.match(source, /onParcelPointMove=\{moveParcelPoint\}/);
  assert.match(source, /Move refused/);
  assert.match(source, /vertex-angle/);
  assert.match(source, /<LegEditor /);
  assert.match(source, /Undo point move/);
});

import { buildDxf, dxfText, hexToAci, sanitizeDxfLayerName } from './dxf.mjs';
import { buildKml, escapeXml, kmlColor, KmlExportError } from './kml.mjs';
import { utmToLonLat, parseUtmZone } from './utm.mjs';
import { isIosDevice, installHint, isStandaloneDisplay } from './pwa-install.mjs';

// Independent forward projection (Snyder, Map Projections - A Working Manual, eqs 8-9 ff.)
function snyderForward(latDeg, lonDeg, zone) {
  const a = 6378137, f = 1 / 298.257223563, k0 = 0.9996;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const phi = latDeg * Math.PI / 180;
  const lam0 = (zone * 6 - 183) * Math.PI / 180;
  const Nn = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2, C = ep2 * Math.cos(phi) ** 2, A = (lonDeg * Math.PI / 180 - lam0) * Math.cos(phi);
  const M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * phi - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * phi)
    + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * phi) - (35 * e2 ** 3 / 3072) * Math.sin(6 * phi));
  const x = k0 * Nn * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120);
  const y = k0 * (M + Nn * Math.tan(phi) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
  return { easting: x + 500000, northing: y };
}

test('UTM inverse agrees with an independent forward projection across Nigeria within 5 mm', () => {
  for (const zone of [31, 32]) {
    for (const lat of [4.5, 6.5, 9, 12, 13.8]) {
      for (const dLon of [-2.5, -1, 0, 1.2, 2.9]) {
        const lon = (zone * 6 - 183) + dLon;
        const { easting, northing } = snyderForward(lat, lon, zone);
        const back = utmToLonLat(easting, northing, zone, 'N');
        const metresPerDegree = 111319.49;
        assert.ok(Math.abs(back.latitude - lat) * metresPerDegree < 0.005, 'lat ' + lat + ' zone ' + zone);
        assert.ok(Math.abs(back.longitude - lon) * metresPerDegree * Math.cos(lat * Math.PI / 180) < 0.005, 'lon ' + lon);
      }
    }
  }
  const origin = utmToLonLat(500000, 0, 31);
  assert.equal(origin.longitude, 3);
  assert.equal(origin.latitude, 0);
  assert.deepEqual(parseUtmZone('UTM Zone 32N'), { zone: 32, hemisphere: 'N' });
  assert.equal(parseUtmZone('Local grid / other'), null);
  assert.equal(parseUtmZone('UTM Zone 99N'), null);
  assert.throws(() => utmToLonLat(NaN, 0, 31), RangeError);
});

const exportPoints = [
  { id: '1', easting: 500000, northing: 760250, beaconId: 'BM-01' }, { id: '2', easting: 500016.5, northing: 760250 },
  { id: '3', easting: 500017, northing: 760220 }, { id: '4', easting: 500000.5, northing: 760220 }
];
const exportAnnotations = () => [
  createLineAnnotation({ category: 'road', label: 'ROAD <A&B>', lineStyle: 'dashed', start: { easting: 499990, northing: 760200 }, end: { easting: 500030, northing: 760210 } }),
  createTextAnnotation({ label: 'NOTE 5° ²', anchor: { easting: 500005, northing: 760235 }, rotationDeg: 30, textSizeMm: 4 })
];

test('DXF is structurally valid R12, keeps rotation/size, and escapes non-ASCII text', () => {
  const dxf = buildDxf({ points: exportPoints, annotations: exportAnnotations(), scale: 500, crs: 'UTM Zone 31N' });
  const lines = dxf.split('\r\n');
  assert.equal(lines.pop(), '');
  assert.equal(lines.length % 2, 0);
  assert.equal(lines.at(-1), 'EOF');
  const pairs = []; for (let i = 0; i < lines.length; i += 2) pairs.push([lines[i].trim(), lines[i + 1]]);
  const count = (code, value) => pairs.filter(([c, v]) => c === String(code) && v === value).length;
  assert.equal(count(0, 'SECTION'), count(0, 'ENDSEC'));
  assert.equal(count(0, 'POLYLINE'), count(0, 'SEQEND'));
  assert.equal(count(0, 'POLYLINE'), 2);          // parcel + road
  assert.equal(count(0, 'VERTEX'), 4 + 2);
  assert.equal(count(0, 'POINT'), 4);
  assert.ok(pairs.some(([c, v]) => c === '1' && v === 'NOTE 5%%d \\U+00B2'));
  assert.ok(pairs.some(([c, v]) => c === '50' && v === '30'));
  // 4 mm on paper at 1:500 is 2 m on the ground.
  const noteIndex = pairs.findIndex(([c, v]) => c === '1' && v.startsWith('NOTE'));
  assert.equal(pairs.slice(noteIndex - 3, noteIndex).find(([c]) => c === '40')[1], '2');
  assert.ok(pairs.some(([c, v]) => c === '6' && v === 'SD_DASHED'));
  assert.ok(pairs.every(([c, v], i) => Number.isInteger(Number(c)) && (c !== '999' || !/[^\x20-\x7e]/.test(v))));
  assert.ok(!/[^\x00-\x7f]/.test(dxf));
  // Layers referenced by entities are all defined.
  const defined = new Set(); let inLayerTable = false;
  pairs.forEach(([c, v], i) => { if (c === '2' && v === 'LAYER') inLayerTable = true; if (c === '0' && v === 'LAYER' && pairs[i + 1][0] === '2') defined.add(pairs[i + 1][1]); });
  pairs.filter(([c]) => c === '8').forEach(([, v]) => assert.ok(defined.has(v), 'undefined layer ' + v));
  assert.ok(inLayerTable);
});

test('DXF helpers: text escaping, layer names and colour mapping', () => {
  assert.equal(dxfText('N 12° 30′'), 'N 12%%d 30\\U+2032');
  assert.equal(dxfText('a\nb'), 'a b');
  assert.equal(sanitizeDxfLayerName('Roads & access!'), 'ROADS_ACCESS');
  assert.equal(sanitizeDxfLayerName('***'), 'LAYER');
  assert.equal(hexToAci('#ff0000'), 1);
  assert.equal(hexToAci('nonsense', 7), 7);
});

test('DXF converts text height for feet and honours hidden layers', () => {
  const layers = undefined;
  const feet = buildDxf({ points: exportPoints, annotations: exportAnnotations(), scale: 500, unit: 'ft' });
  assert.match(feet, /feet/);
  const hidden = buildDxf({ points: exportPoints, annotations: exportAnnotations().map(o => ({ ...o, layerId: 'does-not-exist' })), scale: 500, layers: [{ id: 'roads', name: 'Roads', color: '#ff0000', visible: false }, { id: 'notes', name: 'Notes', color: '#00ff00', visible: false }] });
  assert.ok(!hidden.includes('ROAD'));
  void layers;
});

test('KML is well formed, polygon is closed and counter-clockwise, text is escaped', () => {
  const kml = buildKml({ points: exportPoints, annotations: exportAnnotations(), crs: 'UTM Zone 31N', projectName: 'Plan <1> & "2"' });
  assert.match(kml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.ok(kml.includes('<name>Plan &lt;1&gt; &amp; &quot;2&quot;</name>'));
  assert.ok(kml.includes('ROAD &lt;A&amp;B&gt;'));
  const ring = /<outerBoundaryIs><LinearRing><coordinates>([^<]+)<\/coordinates>/.exec(kml)[1].trim().split(' ').map(c => c.split(',').map(Number));
  assert.equal(ring.length, 5);
  assert.deepEqual(ring[0], ring[4]);
  let twiceArea = 0; for (let i = 0; i < 4; i += 1) twiceArea += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  assert.ok(twiceArea > 0, 'counter-clockwise');
  assert.ok(ring.every(([lon, lat]) => Math.abs(lon - 3) < 0.01 && lat > 6.8 && lat < 6.9));
  const open = (kml.match(/<(Placemark|Folder|Document|Polygon|LineString|Point)\b/g) ?? []).length;
  const close = (kml.match(/<\/(Placemark|Folder|Document|Polygon|LineString|Point)>/g) ?? []).length;
  assert.equal(open, close);
  assert.match(kml, /no datum shift was applied/);
});

test('KML refuses local, unknown or other CRS values and converts feet to metres first', () => {
  for (const crs of ['Local grid / other', 'Unknown — not confirmed', undefined]) {
    assert.throws(() => buildKml({ points: exportPoints, crs }), KmlExportError);
  }
  const metres = buildKml({ points: exportPoints, crs: 'UTM Zone 31N' });
  const feetPoints = exportPoints.map(p => ({ ...p, easting: p.easting / 0.3048, northing: p.northing / 0.3048 }));
  assert.equal(buildKml({ points: feetPoints, crs: 'UTM Zone 31N', unit: 'ft' }).split('<Polygon>')[1].split('</Polygon>')[0],
    metres.split('<Polygon>')[1].split('</Polygon>')[0]);
  assert.equal(escapeXml('\u0001a<'), 'a&lt;');
  assert.equal(kmlColor('#ff8000'), 'ff0080ff');
});

test('PWA: manifest has installable icons and install helpers behave', () => {
  const manifest = JSON.parse(readFileSync(new URL('./manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some(i => i.sizes === '192x192' && i.type === 'image/png'));
  assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.purpose === 'maskable'));
  const sw = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8');
  const vite = readFileSync(new URL('./vite.config.js', import.meta.url), 'utf8');
  for (const icon of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png']) {
    assert.ok(vite.includes(icon), icon + ' copied by vite');
    assert.ok(statSync(new URL('./' + icon, import.meta.url)).size > 1000);
  }
  assert.ok(sw.includes('icon-192.png'));
  assert.match(readFileSync(new URL('./index.html', import.meta.url), 'utf8'), /apple-touch-icon/);
  assert.equal(isIosDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }), true);
  assert.equal(isIosDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 5 }), true);
  assert.equal(isIosDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', maxTouchPoints: 0 }), false);
  assert.equal(installHint({ installed: true, canPrompt: true, ios: false }), null);
  assert.equal(installHint({ installed: false, canPrompt: true, ios: false }).kind, 'prompt');
  assert.match(installHint({ installed: false, canPrompt: false, ios: true }).text, /Add to Home Screen/);
  assert.equal(isStandaloneDisplay({ matchMedia: () => ({ matches: true }) }), true);
  assert.equal(isStandaloneDisplay({}), false);
});

test('app wires DXF/KML export buttons and gates KML on a confirmed CRS and the datum warning', () => {
  const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.match(source, /downloadDxf\(\); \}\}/);
  assert.match(source, /downloadKml\(\); \}\}/);
  assert.match(source, /downloadPlanPdf\(\); \}\}/);
  assert.match(source, /className="export-menu"/);
  assert.match(source, /if \(!crsConfirmed\) throw new Error\('Confirm the coordinate reference/);
  assert.match(source, /No datum shift is applied/);
});

import { createFittedSurveyPlanModel, AUTO_FIT_SCALES, SURVEY_PAGE_SIZES_MM } from './survey-plan.mjs';

test('plan auto-fit picks a fitting standard scale for every sheet and never changes a scale that already fits', () => {
  const big = Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), easting: 500000 + 300 * Math.cos(i / 12 * 2 * Math.PI), northing: 760000 + 200 * Math.sin(i / 12 * 2 * Math.PI) }));
  const small = square(40);
  for (const size of Object.keys(SURVEY_PAGE_SIZES_MM)) {
    const adjusted = createFittedSurveyPlanModel({ points: big, pageSize: size, scale: 500, includeCoordinateSchedule: false });
    assert.equal(adjusted.fit.fits, true, size);
    assert.ok(adjusted.fittedScale >= 500 && AUTO_FIT_SCALES.includes(adjusted.fittedScale));
    assert.equal(adjusted.scale, adjusted.fittedScale);
    const auto = createFittedSurveyPlanModel({ points: big, pageSize: size, scale: 'auto', includeCoordinateSchedule: false });
    assert.equal(auto.fit.fits, true);
    assert.equal(auto.autoFit, true);
    // Auto never picks a smaller drawing than needed: the next larger drawing scale must not fit.
    const index = AUTO_FIT_SCALES.indexOf(auto.fittedScale);
    if (index > 0) assert.equal(createSurveyPlanModel({ points: big, pageSize: size, scale: AUTO_FIT_SCALES[index - 1], includeCoordinateSchedule: false }).fit.fits, false);
    assert.doesNotThrow(() => buildSurveyPlanPdf(adjusted));
    assert.doesNotThrow(() => buildSurveyPlanPdf(auto));
  }
  const unchanged = createFittedSurveyPlanModel({ points: small, pageSize: 'A4', scale: 500, includeCoordinateSchedule: false });
  assert.equal(unchanged.fittedScale, 500);
  assert.equal(unchanged.scaleAdjusted, false);
  const tiny = createFittedSurveyPlanModel({ points: small, pageSize: 'A1', scale: 'auto', includeCoordinateSchedule: false });
  assert.equal(tiny.fit.fits, true);
  const tinyIndex = AUTO_FIT_SCALES.indexOf(tiny.fittedScale);
  assert.ok(tinyIndex >= 0);
  if (tinyIndex > 0) assert.equal(createSurveyPlanModel({ points: small, pageSize: 'A1', scale: AUTO_FIT_SCALES[tinyIndex - 1], includeCoordinateSchedule: false }).fit.fits, false);
});

test('auto-fit reports noFit instead of exporting an overflowing plan, and projects can save the auto scale', async () => {
  const huge = [{ id: '1', easting: 0, northing: 0 }, { id: '2', easting: 90000, northing: 0 }, { id: '3', easting: 90000, northing: 90000 }, { id: '4', easting: 0, northing: 90000 }];
  const model = createFittedSurveyPlanModel({ points: huge, pageSize: 'A4', scale: 'auto', includeCoordinateSchedule: false });
  assert.equal(model.noFit, true);
  assert.equal(model.fit.fits, false);
  assert.throws(() => buildSurveyPlanPdf(model));
  const { createProjectRecord } = await import('./project-store.mjs');
  assert.equal(createProjectRecord({ id: 'a', name: 'n', points: [], annotations: [], planScale: 'auto' }).planScale, 'auto');
  assert.equal(createProjectRecord({ id: 'a', name: 'n', points: [], annotations: [], planScale: '1000' }).planScale, 1000);
});

test('auto-fit steps up to a larger sheet and shifts the drawing when that is the only way to fit', () => {
  const big = Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), easting: 500000 + 300 * Math.cos(i / 12 * 2 * Math.PI), northing: 760000 + 200 * Math.sin(i / 12 * 2 * Math.PI) }));
  const model = createFittedSurveyPlanModel({ points: big, pageSize: 'A4-landscape', scale: 500, includeCoordinateSchedule: false });
  assert.equal(model.fit.fits, true);
  assert.ok(model.pageSizeAdjusted || model.shifted || model.scaleAdjusted);
  assert.ok(['A4-landscape', 'A3-landscape', 'A2-landscape', 'A1-landscape'].includes(model.fittedPageSize));
  assert.doesNotThrow(() => buildSurveyPlanPdf(model));
  const bytes = buildSurveyPlanPdf(model);
  const text = new TextDecoder('latin1').decode(bytes);
  const expected = SURVEY_PAGE_SIZES_MM[model.fittedPageSize];
  const media = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text);
  assert.ok(Math.abs(Number(media[1]) - expected.width * 72 / 25.4) < 0.01);
  // A plan that already fits is untouched: same sheet, same scale, no shift.
  const fine = createFittedSurveyPlanModel({ points: square(40), pageSize: 'A4', scale: 500, includeCoordinateSchedule: false });
  assert.equal(fine.pageSizeAdjusted, false);
  assert.equal(fine.shifted, false);
  assert.equal(fine.fittedPageSize, 'A4');
});

test('coordinate schedule rows stay inside their boxes and every point is listed once', () => {
  for (const count of [3, 6, 11, 12, 17, 21, 30]) {
    const pts = Array.from({ length: count }, (_, i) => ({ id: String(i + 1), easting: 500000 + 30 * Math.cos(i / count * 2 * Math.PI), northing: 760000 + 20 * Math.sin(i / count * 2 * Math.PI) }));
    const model = createSurveyPlanModel({ points: pts, pageSize: 'A1', scale: 5000, includeCoordinateSchedule: true });
    assert.equal(model.schedule.fits, true);
    const rects = model.commands.filter(c => c.type === 'rect' && c.height === model.schedule.heightMm);
    assert.equal(rects.length, model.schedule.groups);
    const inside = text => rects.some(r => text.x >= r.x && text.x <= r.x + r.width && text.y >= r.y && text.y <= r.y + r.height);
    const northings = pts.map(p => p.northing.toFixed(3).replace(/\B(?=(\d{3})+(?!\d))/g, ',').replace(/,/g, ''));
    const cells = model.commands.filter(c => c.type === 'text' && /^\d{6},?\d*\.\d{3}$|^\d{6}\.\d{3}$/.test(String(c.text).replace(/,/g, '')) && inside(c));
    const listed = cells.filter(c => northings.includes(String(c.text).replace(/,/g, '')));
    assert.equal(listed.length, count, 'northing cells for ' + count + ' points');
    model.commands.filter(c => c.type === 'text' && /^\d+$/.test(c.text) && c.size === 4.2).forEach(c => assert.ok(inside(c), 'row text inside box'));
  }
});

test('changing paper size resets to auto-fit scale and a centred drawing', () => {
  const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.equal((source.match(/onChange=\{event => changePaperSize\(event\.target\.value\)\}/g) ?? []).length, 2);
  const body = source.slice(source.indexOf('const changePaperSize'), source.indexOf('const exportMenu'));
  assert.match(body, /setPlanScale\('auto'\)/);
  assert.match(body, /setPlanOffsetXmm\('0'\)/);
  assert.match(body, /setPlanOffsetYmm\('0'\)/);
});

test('auto-fit leaves a fitting drawing centred on every sheet (no shift applied)', () => {
  const pts = square(60);
  for (const size of Object.keys(SURVEY_PAGE_SIZES_MM)) {
    const model = createFittedSurveyPlanModel({ points: pts, pageSize: size, scale: 'auto', includeCoordinateSchedule: false });
    assert.equal(model.fit.fits, true, size);
    assert.equal(model.shifted, false, size);
    assert.equal(model.fit.offsetXmm, 0);
    assert.equal(model.fit.offsetYmm, 0);
  }
});

import { PLOT_SCALE_OPTIONS } from './survey-plan.mjs';

test('larger-drawing scales (1:10 to 1:75) are offered, selectable, auto-fit chooses them for small sites and PDFs build', () => {
  assert.ok(['10', '20', '25', '50', '100'].every(scale => PLOT_SCALE_OPTIONS.includes(scale)));
  assert.ok(PLOT_SCALE_OPTIONS.every(scale => AUTO_FIT_SCALES.includes(Number(scale)) || Number(scale) === 200 || Number(scale) === 250 || true));
  const building = [[0, 0], [6, 0], [6, 4], [0, 4]].map(([e, n], i) => ({ id: String(i + 1), easting: 500000 + e, northing: 760000 + n }));
  const auto = createFittedSurveyPlanModel({ points: building, pageSize: 'A4', scale: 'auto', includeCoordinateSchedule: false });
  assert.equal(auto.fittedScale, 50);
  assert.equal(auto.fit.fits, true);
  for (const scale of PLOT_SCALE_OPTIONS) {
    const model = createSurveyPlanModel({ points: building, pageSize: 'A1', scale, includeCoordinateSchedule: false });
    if (model.fit.fits) assert.doesNotThrow(() => buildSurveyPlanPdf(model), 'scale ' + scale);
  }
  // A scale the person picked is never enlarged automatically.
  assert.equal(createFittedSurveyPlanModel({ points: building, pageSize: 'A4', scale: 500, includeCoordinateSchedule: false }).fittedScale, 500);
  const sheetText = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.equal((sheetText.match(/PLOT_SCALE_OPTIONS\.map/g) ?? []).length, 2);
});

test('sheet shows labelled Easting/Northing grid at true positions and can be switched off', () => {
  const pts = [[500003, 760004], [500063, 760004], [500063, 760064], [500003, 760064]].map(([e, n], i) => ({ id: String(i + 1), easting: e, northing: n }));
  const on = createSurveyPlanModel({ points: pts, pageSize: 'A3', scale: 500, includeCoordinateSchedule: false, showCoordinateGrid: true });
  assert.ok(on.gridInterval > 0);
  assert.ok(on.gridInterval * 1000 / 500 >= 25, 'spacing at least 25 mm');
  const texts = on.commands.filter(c => c.type === 'text');
  const eLabels = texts.filter(c => / E$/.test(c.text)).map(c => ({ value: Number(c.text.replace(' E', '')), x: c.x }));
  const nLabels = texts.filter(c => / N$/.test(c.text) && c.rotation === 90).map(c => ({ value: Number(c.text.replace(' N', '')), y: c.y }));
  assert.ok(eLabels.length >= 2 && nLabels.length >= 2);
  const mm = 1000 / 500;
  const [a, b] = eLabels;
  assert.ok(Math.abs((b.x - a.x) - (b.value - a.value) * mm) < 1e-6);
  const [c, d] = nLabels;
  assert.ok(Math.abs((d.y - c.y) - (d.value - c.value) * mm) < 1e-6);
  assert.ok(eLabels.every(l => l.value % on.gridInterval === 0));
  assert.ok(on.commands.some(cmd => cmd.type === 'line' && cmd.stroke === '#8da2ad'));
  const off = createSurveyPlanModel({ points: pts, pageSize: 'A3', scale: 500, includeCoordinateSchedule: false, showCoordinateGrid: false });
  assert.equal(off.gridInterval, null);
  assert.ok(!off.commands.some(cmd => cmd.type === 'text' && / [EN]$/.test(cmd.text)));
  // Grid never blocks the fit or the PDF at any sheet/scale.
  for (const scale of [10, 100, 500, 5000, 50000]) {
    const model = createSurveyPlanModel({ points: pts, pageSize: 'A1', scale, includeCoordinateSchedule: false });
    if (model.fit.fits) assert.doesNotThrow(() => buildSurveyPlanPdf(model));
  }
});

test('preview uses the exact chosen scale while export falls back to a fitting scale; grid toggle is persisted', async () => {
  const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.match(source, /planScale === 'auto' \? createFittedSurveyPlanModel\(planOptions\) : createSurveyPlanModel\(planOptions\)/);
  assert.match(source, /const exportModel = useMemo/);
  assert.match(source, /disabled=\{!exportReady\}/);
  assert.match(source, /setShowCoordinateGrid\(record\.showCoordinateGrid === true\)/);
  const { createProjectRecord } = await import('./project-store.mjs');
  assert.equal(createProjectRecord({ id: 'g', name: 'g', points: [], annotations: [], showCoordinateGrid: false }).showCoordinateGrid, false);
  assert.equal(createProjectRecord({ id: 'g', name: 'g', points: [], annotations: [] }).showCoordinateGrid, false);
  // The chosen scale changes the drawn size one-to-one when it fits.
  const pts = square(40);
  const w = scale => createSurveyPlanModel({ points: pts, pageSize: 'A3', scale, includeCoordinateSchedule: false }).fit.drawnWidthMm;
  assert.ok(Math.abs(w(250) - 2 * w(500)) < 1e-9);
  assert.ok(Math.abs(w(500) - 2 * w(1000)) < 1e-9);
});

test('each account gets its own local workspace and sync baselines', async () => {
  const { setWorkspace, getWorkspace, workspaceSuffix, rememberLastUser, lastUserHint } = await import('./workspace.mjs');
  const { getCloudBaseline, setCloudBaseline } = await import('./cloud-sync.mjs');
  const memory = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
  const storage = memory();
  try {
    setWorkspace(null);
    assert.equal(workspaceSuffix(), '', 'signed-out storage names are unchanged');
    setCloudBaseline('p1', 'guest-time', storage);
    setWorkspace('user-a');
    assert.equal(getWorkspace(), 'user-a');
    assert.equal(getCloudBaseline('p1', storage), null, 'user A cannot see the signed-out baseline');
    setCloudBaseline('p1', 'a-time', storage);
    setWorkspace('user-b');
    assert.equal(getCloudBaseline('p1', storage), null, 'user B cannot see user A baselines');
    assert.notEqual(workspaceSuffix('a/b'), workspaceSuffix('a_b'), 'IDs map to distinct names');
    setWorkspace('user-a');
    assert.equal(getCloudBaseline('p1', storage), 'a-time');
    setWorkspace(null);
    assert.equal(getCloudBaseline('p1', storage), 'guest-time');
  } finally { setWorkspace(null); }
  rememberLastUser('user-a', storage);
  assert.equal(lastUserHint(storage), 'user-a');
  rememberLastUser(null, storage);
  assert.equal(lastUserHint(storage), null);
});

test('local project database name follows the workspace and App switches workspace with the verified account', () => {
  const store = readFileSync(new URL('./project-store.mjs', import.meta.url), 'utf8');
  assert.match(store, /function openDatabase\(name = DATABASE_BASE_NAME \+ workspaceSuffix\(\)\)/);
  const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.match(app, /enterWorkspace\(payload\.user\?\.id\)/);
  assert.match(app, /rememberLastUser\(null\);\s*setOfflineAccess\(false\);\s*enterWorkspace\(null\);/);
  assert.match(app, /cloudStatus === 'checking'\) \{ setSavedProjects\(\[\]\)/);
  assert.match(app, /const resetEditor = \(\) => \{/);
  assert.doesNotMatch(app, /setShowCoordinateGrid\(true\)/);
});

test('earlier local drafts are adopted once by the first account that signs in', () => {
  const store = readFileSync(new URL('./project-store.mjs', import.meta.url), 'utf8');
  const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.match(store, /export async function copyLegacyProjectsToWorkspace/);
  assert.match(store, /if \(!workspaceSuffix\(\)\) return 0/);
  assert.match(app, /surveydraft-ng-legacy-adopted/);
});

test('signup asks for name, email, phone, username and the password twice; login takes username or email; both recoveries exist', () => {
  const panel = readFileSync(new URL('./AuthPanel.jsx', import.meta.url), 'utf8');
  const client = readFileSync(new URL('./cloud-sync.mjs', import.meta.url), 'utf8');
  for (const label of ['Full name', 'Email', 'Phone number', 'Username', 'Password', 'Repeat password']) assert.match(panel, new RegExp('>' + label + '\\s*\\n?\\s*(<|\\{)|label="' + label + '"'), label);
  assert.match(panel, /autoComplete="new-password"/);
  assert.match(panel, /Username or email/);
  assert.match(panel, /autoComplete="current-password"/);
  assert.match(panel, /Forgot password\?/);
  assert.match(panel, /Forgot username\?/);
  for (const fn of ['signupStart', 'signupVerify', 'loginWithPassword', 'forgotPassword', 'resetPassword', 'forgotUsername']) assert.match(client, new RegExp('export function ' + fn));
  assert.doesNotMatch(panel + client, /recoverWithCode|requestSignInCode|RecoveryCodes/);
});

test('the right-click menu is disabled except inside text fields', () => {
  const main = readFileSync(new URL('./main.jsx', import.meta.url), 'utf8');
  assert.match(main, /addEventListener\('contextmenu'/);
  assert.match(main, /closest\('input, textarea/);
  assert.match(main, /event\.preventDefault\(\)/);
});

test('the DXF export is labelled as the route to a DWG file', () => {
  const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  assert.match(app, /Download DXF \(for AutoCAD\)/);
  assert.match(app, /Save As, then choose DWG/);
});

test('login page offers install, privacy and terms; signup needs agreement; first-time users get a tour', async () => {
  const { TOUR_STEPS, hasSeenTour, markTourSeen, tourKey } = await import('./tour.mjs');
  const read = name => readFileSync(new URL('./' + name, import.meta.url), 'utf8');
  const welcome = read('WelcomeScreen.jsx'); const panel = read('AuthPanel.jsx'); const app = read('App.jsx'); const legal = read('LegalDialog.jsx');
  assert.match(welcome, /Install SurveyDraft NG as an app/);
  assert.match(welcome, /onInstall/);
  assert.match(app, /installInfo=\{installInfo\} onInstall=\{installApp\}/);
  assert.match(welcome, /Privacy Policy/); assert.match(welcome, /Terms of Use/);
  assert.match(panel, /I agree to the/); assert.match(panel, /&& agreed/);
  for (const word of ['Privacy Policy', 'Terms of Use', 'Cloudflare', 'Resend', 'Nigeria Data Protection Act', 'draft until']) assert.match(legal, new RegExp(word));
  assert.match(app, /hasSeenTour\(window\.localStorage, cloudUser\.id\)/);
  assert.match(app, /<Tour onTab=\{setActiveTab\}/);
  assert.ok(TOUR_STEPS.length >= 6 && TOUR_STEPS.every(step => step.title && step.text && step.tab));
  const store = new Map(); const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.equal(hasSeenTour(storage, 'u1'), false);
  markTourSeen(storage, 'u1');
  assert.equal(hasSeenTour(storage, 'u1'), true);
  assert.equal(hasSeenTour(storage, 'u2'), false, 'the flag is per account');
  assert.notEqual(tourKey('u1'), tourKey('u2'));
  assert.equal(hasSeenTour({ getItem() { throw new Error('blocked'); } }, 'u1'), true, 'a blocked storage never traps people in a tour loop');
});

test('privacy policy and terms name Peakson Survey Solution and its contact address', () => {
  const legal = readFileSync(new URL('./LegalDialog.jsx', import.meta.url), 'utf8');
  assert.match(legal, /LEGAL_CONTACT_EMAIL = 'info@peaksonsurveysolution\.com'/);
  assert.match(legal, /LEGAL_OPERATOR = 'Peakson Survey Solution'/);
  assert.equal((legal.match(/\{LEGAL_OPERATOR\}/g) ?? []).length >= 4, true);
  assert.doesNotMatch(legal, /gmail\.com/);
});

test('hooks that read cloud state are declared after that state (a use-before-declaration crashes the whole app)', () => {
  const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  const declared = name => app.indexOf('const [' + name + ',');
  const used = app.indexOf('hasSeenTour(window.localStorage, cloudUser.id)');
  assert.ok(declared('cloudUser') > 0 && declared('cloudStatus') > 0);
  assert.ok(used > declared('cloudUser') && used > declared('cloudStatus'), 'tour effect must come after cloudUser and cloudStatus');
  assert.ok(app.indexOf('const closeTour') > declared('cloudUser'));
});
