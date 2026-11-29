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
