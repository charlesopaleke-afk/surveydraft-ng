import { GeometryValidationError, normalizeDegrees } from './geometry.mjs';

const ANGLE_TOLERANCE = 1e-12;

export function calculateTraverse(sides) {
  if (!Array.isArray(sides) || sides.length < 3) {
    throw new GeometryValidationError(['A closed traverse requires at least three sides.']);
  }

  const computedSides = sides.map((side, index) => {
    const distanceInput = side.distance;
    const azimuthInput = side.azimuthDegrees;
    if (
      distanceInput === null || distanceInput === undefined || String(distanceInput).trim() === '' ||
      azimuthInput === null || azimuthInput === undefined || String(azimuthInput).trim() === ''
    ) {
      throw new GeometryValidationError(['Traverse side ' + (index + 1) + ' has a missing distance or azimuth.']);
    }
    const distance = Number(distanceInput);
    const azimuthDegrees = Number(azimuthInput);
    if (!Number.isFinite(distance) || distance <= 0) {
      throw new GeometryValidationError(['Traverse side ' + (index + 1) + ' must have a positive finite distance.']);
    }
    if (!Number.isFinite(azimuthDegrees)) {
      throw new GeometryValidationError(['Traverse side ' + (index + 1) + ' must have a finite azimuth.']);
    }
    const normalizedAzimuth = normalizeDegrees(azimuthDegrees);
    const radians = normalizedAzimuth * Math.PI / 180;
    const latitude = distance * Math.cos(radians);
    const departure = distance * Math.sin(radians);
    return {
      id: String(side.id ?? index + 1),
      distance,
      azimuthDegrees: normalizedAzimuth,
      latitude,
      departure
    };
  });

  const sumLatitude = computedSides.reduce((sum, side) => sum + side.latitude, 0);
  const sumDeparture = computedSides.reduce((sum, side) => sum + side.departure, 0);
  const perimeter = computedSides.reduce((sum, side) => sum + side.distance, 0);
  const linearMisclosure = Math.hypot(sumLatitude, sumDeparture);
  // Floating-point noise in sin/cos sums grows with side length, so a fixed
  // absolute tolerance wrongly reports a perfectly closed 1 km+ traverse as open.
  // This is a numerical-noise threshold only, not a survey accuracy standard.
  const closureNoiseThreshold = Math.max(ANGLE_TOLERANCE, perimeter * 1e-12);
  const isClosedWithinTolerance = linearMisclosure <= closureNoiseThreshold;
  const relativePrecision = isClosedWithinTolerance
    ? null
    : perimeter / linearMisclosure;

  return {
    sides: computedSides,
    sumLatitude,
    sumDeparture,
    perimeter,
    linearMisclosure,
    relativePrecision,
    isClosedWithinTolerance
  };
}

export function adjustTraverse(sides, method, start = { easting: 0, northing: 0 }) {
  if (!['bowditch', 'transit'].includes(method)) {
    throw new RangeError('Adjustment method must be bowditch or transit.');
  }

  const summary = calculateTraverse(sides);
  const sumAbsLatitude = summary.sides.reduce((sum, side) => sum + Math.abs(side.latitude), 0);
  const sumAbsDeparture = summary.sides.reduce((sum, side) => sum + Math.abs(side.departure), 0);

  if (summary.perimeter <= 0) {
    throw new GeometryValidationError(['Traverse perimeter must be greater than zero.']);
  }
  if (method === 'transit' && sumAbsLatitude <= ANGLE_TOLERANCE) {
    throw new GeometryValidationError(['Transit adjustment cannot run: sum of absolute latitudes is zero.']);
  }
  if (method === 'transit' && sumAbsDeparture <= ANGLE_TOLERANCE) {
    throw new GeometryValidationError(['Transit adjustment cannot run: sum of absolute departures is zero.']);
  }

  let easting = Number(start.easting);
  let northing = Number(start.northing);
  if (!Number.isFinite(easting) || !Number.isFinite(northing)) {
    throw new TypeError('Starting Easting and Northing must be finite numbers.');
  }

  const adjustedSides = summary.sides.map(side => {
    const correctionLatitude = method === 'bowditch'
      ? -summary.sumLatitude * side.distance / summary.perimeter
      : -summary.sumLatitude * Math.abs(side.latitude) / sumAbsLatitude;
    const correctionDeparture = method === 'bowditch'
      ? -summary.sumDeparture * side.distance / summary.perimeter
      : -summary.sumDeparture * Math.abs(side.departure) / sumAbsDeparture;
    const adjustedLatitude = side.latitude + correctionLatitude;
    const adjustedDeparture = side.departure + correctionDeparture;
    return {
      ...side,
      correctionLatitude,
      correctionDeparture,
      adjustedLatitude,
      adjustedDeparture
    };
  });

  const adjustedCoordinates = [{ easting, northing, point: 'Start' }];
  adjustedSides.forEach((side, index) => {
    northing += side.adjustedLatitude;
    easting += side.adjustedDeparture;
    adjustedCoordinates.push({
      easting,
      northing,
      point: 'P' + (index + 1)
    });
  });

  return {
    method,
    summary,
    adjustedSides,
    adjustedCoordinates,
    adjustedEnd: { easting, northing },
    residual: Math.hypot(
      adjustedSides.reduce((sum, side) => sum + side.adjustedLatitude, 0),
      adjustedSides.reduce((sum, side) => sum + side.adjustedDeparture, 0)
    )
  };
}
