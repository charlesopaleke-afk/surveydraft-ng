import test from 'node:test';
import assert from 'node:assert/strict';
import { createSurveyPlanModel, createFittedSurveyPlanModel, renderSurveyPlanSvg, buildSurveyPlanPdf, formatBearingDms, formatBearingText, helveticaTextWidth, SURVEY_PLAN_TEMPLATES } from './survey-plan.mjs';

const points = [
  { id: 'SC/LA DF8477YE', easting: 584652.633, northing: 715041.281 },
  { id: 'SC/LA DF8478YE', easting: 584670.873, northing: 715041.281 },
  { id: 'SC/LA DF8479YE', easting: 584670.9, northing: 715004.4 },
  { id: 'SC/LA DF8480YE', easting: 584652.6, northing: 715004.4 }
];
const details = { propertyOwner: 'Sample Owner', locality: 'Being plot 11, block 4, Sample layout', lga: 'Sample', state: 'Lagos', surveyorName: 'Sample Surveyor', surveyorRegistration: 'SURCON 1', planNumber: 'ABC/1', surveyDate: '1/1/2026' };
const build = (extra = {}) => createFittedSurveyPlanModel({ points, unit: 'm', pageSize: 'A4', scale: 500, crs: 'UTM Zone 31N', crsConfirmed: true, templateId: 'cadastral', details, ...extra });
const texts = model => model.commands.filter(c => c.type === 'text').map(c => c.text);

test('cadastral template is registered and fits a normal parcel with every label placed', () => {
  assert.ok(SURVEY_PLAN_TEMPLATES.cadastral);
  const model = build();
  assert.equal(model.fit.fits, true);
  assert.equal(model.annotationLayout.unresolvedLabels, 0);
  assert.equal(model.fit.reservedAreasClear, true);
});

test('bearings are whole-circle degrees and minutes with 60-minute carry', () => {
  assert.deepEqual(formatBearingDms(90), { degrees: 90, minutes: 0 });
  assert.equal(formatBearingText(359.95), "359°57'");
  assert.equal(formatBearingText(359.99999), "0°00'");
  assert.equal(formatBearingText(12.5), "12°30'");
});

test('heading follows the reference wording rules', () => {
  const t = texts(build());
  assert.ok(t.includes('PLAN SHEWING PROPERTY'));
  assert.ok(t.includes('SAID TO BELONG TO'));
  assert.ok(t.includes('SAMPLE OWNER'));
  assert.ok(t.includes('BEING PLOT 11, BLOCK 4, SAMPLE LAYOUT'));
  assert.ok(t.includes('SAMPLE LOCAL GOVT. AREA'));
  assert.ok(t.includes('LAGOS STATE'));
  assert.ok(t.includes('SCALE:- 1:500'));
  assert.ok(t.includes('ORIGIN:- U.T.M. (ZONE 31)'));
  assert.ok(t.some(x => x.startsWith('AREA:- ') && x.endsWith('SQ. MTS.')));
  const already = texts(build({ details: { ...details, lga: 'Ikeja Local Government', state: 'Lagos State' } }));
  assert.ok(already.includes('IKEJA LOCAL GOVERNMENT') && already.includes('LAGOS STATE'));
});

test('ORIGIN is never invented when the CRS is unconfirmed or unparseable', () => {
  assert.ok(texts(build({ crsConfirmed: false })).includes('ORIGIN:- TO BE CONFIRMED'));
  assert.ok(texts(build({ crs: 'Unknown' })).includes('ORIGIN:- TO BE CONFIRMED'));
});

test('beacon ids split on the first space; distances and bearings are drawn', () => {
  const model = build();
  const t = texts(model);
  assert.ok(t.includes('SC/LA') && t.includes('DF8477YE'));
  assert.ok(t.includes('18.24m') && t.includes('36.88m'));
  assert.ok(t.some(x => /°$/.test(x)) && t.some(x => /^\d\d'$/.test(x)));
  assert.equal(model.commands.filter(c => c.type === 'rect' && c.width === 1.7).length, 4);
});

test('grid reference labels use the left-most and lowest beacons', () => {
  const t = texts(build());
  assert.ok(t.includes('715004.400mN') || t.includes('715041.281mN'));
  assert.ok(t.includes('584670.900mE') || t.includes('584652.600mE'));
});

test('certification wording only appears when surveyor name and registration are filled', () => {
  assert.ok(texts(build()).includes('CERTIFIED TRUE COPY OF'));
  const blank = texts(build({ details: { ...details, surveyorRegistration: '' } }));
  assert.ok(!blank.includes('CERTIFIED TRUE COPY OF'));
  assert.ok(blank.includes('BY A REGISTERED SURVEYOR'));
  assert.ok(texts(build()).includes('DRAFT - NOT FOR LODGEMENT OR CERTIFICATION'));
});

test('SVG and PDF are produced with underlines and without errors', () => {
  const model = build();
  const svg = renderSurveyPlanSvg(model);
  assert.match(svg, /text-decoration="underline"/);
  const pdf = buildSurveyPlanPdf(model);
  assert.equal(new TextDecoder().decode(pdf.slice(0, 5)), '%PDF-');
});

test('an oversized parcel never overflows: it is refitted or flagged', () => {
  const big = [{ id: 'A', easting: 0, northing: 0 }, { id: 'B', easting: 900, northing: 0 }, { id: 'C', easting: 900, northing: 900 }, { id: 'D', easting: 0, northing: 900 }];
  const model = createFittedSurveyPlanModel({ points: big, unit: 'm', pageSize: 'A4', scale: 500, templateId: 'cadastral', details });
  assert.ok(model.fit.fits || model.noFit);
  assert.ok(model.fit.fits ? model.fittedScale > 500 : true);
});

test('older templates still build and Helvetica metrics are sane', () => {
  const model = createSurveyPlanModel({ points, unit: 'm', pageSize: 'A4', scale: 500, templateId: 'standard', details });
  assert.equal(model.templateId, 'standard');
  assert.ok(Math.abs(helveticaTextWidth('0', 10) - 5.56) < 1e-9);
});
