export class GeometryValidationError extends Error {
  constructor(errors) {
    super(errors.join('; '));
    this.name = 'GeometryValidationError';
    this.errors = errors;
  }
}

export function normalizePolygonPoints(points, tolerance = 1e-9) {
  const normalized = points.map((point, index) => ({
    id: String(point.id ?? '').trim() || String(index + 1),
    easting: Number(point.easting),
    northing: Number(point.northing),
    beaconId: point.beaconId ? String(point.beaconId) : ''
  }));

  if (normalized.length > 1) {
    const first = normalized[0];
    const last = normalized[normalized.length - 1];
    if (
      Math.abs(first.easting - last.easting) <= tolerance &&
      Math.abs(first.northing - last.northing) <= tolerance
    ) {
      normalized.pop();
    }
  }
  return normalized;
}

export function validateCoordinatePoints(points, tolerance = 1e-9) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(points)) {
    return { valid: false, errors: ['Coordinate data must be an array.'], warnings };
  }

  if (points.length < 3) {
    errors.push('At least three coordinate rows are required.');
  }

  // A closing row that repeats the first beacon (same ID, same coordinates) is
  // a normal way to write a closed ring; it is dropped by normalizePolygonPoints,
  // so it must not be reported as a duplicate identifier.
  const lastIndex = points.length - 1;
  const closingRowIndex = (() => {
    if (points.length < 2) return -1;
    const first = points[0];
    const last = points[lastIndex];
    if (!first?.id || !last?.id || String(first.id) !== String(last.id)) return -1;
    const same = value => Number(value);
    return Math.abs(same(first.easting) - same(last.easting)) <= tolerance &&
      Math.abs(same(first.northing) - same(last.northing)) <= tolerance
      ? lastIndex
      : -1;
  })();

  const ids = new Set();
  points.forEach((point, index) => {
    const label = point?.id ? String(point.id) : String(index + 1);
    const eastingText = point?.easting;
    const northingText = point?.northing;
    if (
      eastingText === null || eastingText === undefined || String(eastingText).trim() === '' ||
      northingText === null || northingText === undefined || String(northingText).trim() === '' ||
      !Number.isFinite(Number(eastingText)) || !Number.isFinite(Number(northingText))
    ) {
      errors.push('Point ' + label + ' has a missing or non-numeric Easting/Northing value.');
    }
    if (index !== closingRowIndex) {
      if (ids.has(label)) errors.push('Duplicate point identifier: ' + label + '.');
      ids.add(label);
    }
  });

  const finite = points.filter(point =>
    Number.isFinite(Number(point?.easting)) && Number.isFinite(Number(point?.northing))
  );
  const ring = normalizePolygonPoints(finite, tolerance);
  if (ring.length < 3) errors.push('At least three distinct vertices are required.');

  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (Math.hypot(b.easting - a.easting, b.northing - a.northing) <= tolerance) {
      errors.push('Zero-length boundary segment at point ' + a.id + '.');
    }
  }

  const seenCoordinates = new Map();
  ring.forEach(point => {
    const key = point.easting.toPrecision(14) + ':' + point.northing.toPrecision(14);
    if (seenCoordinates.has(key)) {
      warnings.push('Coincident coordinate values found at points ' + seenCoordinates.get(key) + ' and ' + point.id + '.');
    } else {
      seenCoordinates.set(key, point.id);
    }
  });

  return { valid: errors.length === 0, errors, warnings, normalizedPoints: ring };
}

export function calculateSegment(from, to) {
  const deltaE = Number(to.easting) - Number(from.easting);
  const deltaN = Number(to.northing) - Number(from.northing);
  if (!Number.isFinite(deltaE) || !Number.isFinite(deltaN)) {
    throw new TypeError('Segment coordinates must be finite numbers.');
  }

  const distance = Math.hypot(deltaE, deltaN);
  if (distance === 0) {
    throw new RangeError('A zero-length segment has no defined bearing.');
  }

  const azimuthDegrees = normalizeDegrees(Math.atan2(deltaE, deltaN) * 180 / Math.PI);
  return {
    fromId: String(from.id ?? ''),
    toId: String(to.id ?? ''),
    deltaE,
    deltaN,
    distance,
    azimuthDegrees,
    quadrantBearing: azimuthToQuadrantBearing(azimuthDegrees)
  };
}

export function normalizeDegrees(degrees) {
  return ((degrees % 360) + 360) % 360;
}

export function formatDms(degrees, secondsDecimals = 1) {
  const normalized = normalizeDegrees(degrees);
  let wholeDegrees = Math.floor(normalized);
  const minuteValue = (normalized - wholeDegrees) * 60;
  let minutes = Math.floor(minuteValue);
  let seconds = (minuteValue - minutes) * 60;
  const scale = 10 ** secondsDecimals;
  seconds = Math.round(seconds * scale) / scale;

  if (seconds >= 60) {
    seconds = 0;
    minutes += 1;
  }
  if (minutes >= 60) {
    minutes = 0;
    wholeDegrees += 1;
  }
  if (wholeDegrees >= 360) wholeDegrees = 0;

  return {
    degrees: wholeDegrees,
    minutes,
    seconds,
    text: wholeDegrees + '° ' + String(minutes).padStart(2, '0') + '′ ' +
      seconds.toFixed(secondsDecimals).padStart(secondsDecimals ? 4 : 2, '0') + '″'
  };
}

export function azimuthToQuadrantBearing(azimuthDegrees) {
  const azimuth = normalizeDegrees(azimuthDegrees);
  const epsilon = 1e-10;
  if (Math.abs(azimuth) <= epsilon || Math.abs(azimuth - 360) <= epsilon) return 'N';
  if (Math.abs(azimuth - 90) <= epsilon) return 'E';
  if (Math.abs(azimuth - 180) <= epsilon) return 'S';
  if (Math.abs(azimuth - 270) <= epsilon) return 'W';

  // Work out the angle from the nearest north/south line and decide whether it
  // rounds to 0 or 90 degrees at the printed precision (0.1 arc-second), so a
  // bearing is never printed as "N 90° 00′ 00.0″ E" or "N 0° 00′ 00.0″ W".
  const TENTHS_PER_DEGREE = 36000;
  const quadrant = (angle, ns, ew) => {
    const tenths = Math.round(angle * TENTHS_PER_DEGREE);
    if (tenths <= 0) return ns;
    if (tenths >= 90 * TENTHS_PER_DEGREE) return ew;
    return ns + ' ' + formatDms(angle).text + ' ' + ew;
  };

  if (azimuth < 90) return quadrant(azimuth, 'N', 'E');
  if (azimuth < 180) return quadrant(180 - azimuth, 'S', 'E');
  if (azimuth < 270) return quadrant(azimuth - 180, 'S', 'W');
  return quadrant(360 - azimuth, 'N', 'W');
}

function cross(a, b, c) {
  return (b.easting - a.easting) * (c.northing - a.northing) -
    (b.northing - a.northing) * (c.easting - a.easting);
}

function onSegment(a, b, p, epsilon) {
  return Math.abs(cross(a, b, p)) <= epsilon &&
    p.easting >= Math.min(a.easting, b.easting) - epsilon &&
    p.easting <= Math.max(a.easting, b.easting) + epsilon &&
    p.northing >= Math.min(a.northing, b.northing) - epsilon &&
    p.northing <= Math.max(a.northing, b.northing) + epsilon;
}

function segmentsIntersect(a, b, c, d, epsilon) {
  const o1 = cross(a, b, c);
  const o2 = cross(a, b, d);
  const o3 = cross(c, d, a);
  const o4 = cross(c, d, b);
  const s1 = Math.abs(o1) <= epsilon ? 0 : Math.sign(o1);
  const s2 = Math.abs(o2) <= epsilon ? 0 : Math.sign(o2);
  const s3 = Math.abs(o3) <= epsilon ? 0 : Math.sign(o3);
  const s4 = Math.abs(o4) <= epsilon ? 0 : Math.sign(o4);

  if (s1 * s2 < 0 && s3 * s4 < 0) return true;
  if (s1 === 0 && onSegment(a, b, c, epsilon)) return true;
  if (s2 === 0 && onSegment(a, b, d, epsilon)) return true;
  if (s3 === 0 && onSegment(c, d, a, epsilon)) return true;
  if (s4 === 0 && onSegment(c, d, b, epsilon)) return true;
  return false;
}

export function findSelfIntersections(points, tolerance = 1e-9) {
  const ring = normalizePolygonPoints(points, tolerance);
  const intersections = [];
  if (ring.length < 4) return intersections;

  const extentE = Math.max(...ring.map(point => point.easting)) - Math.min(...ring.map(point => point.easting));
  const extentN = Math.max(...ring.map(point => point.northing)) - Math.min(...ring.map(point => point.northing));
  const epsilon = tolerance * Math.max(1, extentE, extentN);

  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    for (let j = i + 1; j < ring.length; j += 1) {
      const adjacent = j === i || j === i + 1 || (i === 0 && j === ring.length - 1);
      if (adjacent) continue;
      const c = ring[j];
      const d = ring[(j + 1) % ring.length];
      if (segmentsIntersect(a, b, c, d, epsilon)) {
        intersections.push({ segmentA: i, segmentB: j, pointA: a.id, pointB: c.id });
      }
    }
  }
  return intersections;
}

export function calculatePolygon(points, options = {}) {
  const tolerance = options.tolerance ?? 1e-9;
  const unit = options.unit ?? 'm';
  if (!['m', 'ft', 'usft'].includes(unit)) {
    throw new RangeError('Supported planar coordinate units are metres (m), international feet (ft) and US survey feet (usft).');
  }

  const validation = validateCoordinatePoints(points, tolerance);
  if (!validation.valid) throw new GeometryValidationError(validation.errors);

  const ring = validation.normalizedPoints;
  const intersections = findSelfIntersections(ring, tolerance);
  if (intersections.length) {
    throw new GeometryValidationError(
      intersections.map(item => 'Boundary self-intersection between segments ' +
        (item.segmentA + 1) + ' and ' + (item.segmentB + 1) + '.')
    );
  }

  let twiceSignedArea = 0;
  let perimeter = 0;
  const segments = [];

  for (let i = 0; i < ring.length; i += 1) {
    const from = ring[i];
    const to = ring[(i + 1) % ring.length];
    // Translate to the first vertex before applying shoelace. This reduces
    // cancellation error when coordinates contain large UTM offsets.
    const originE = ring[0].easting;
    const originN = ring[0].northing;
    const fromE = from.easting - originE;
    const fromN = from.northing - originN;
    const toE = to.easting - originE;
    const toN = to.northing - originN;
    twiceSignedArea += fromE * toN - toE * fromN;
    const segment = calculateSegment(from, to);
    perimeter += segment.distance;
    segments.push(segment);
  }

  const signedArea = twiceSignedArea / 2;
  const area = Math.abs(signedArea);
  const extentE = Math.max(...ring.map(point => point.easting)) - Math.min(...ring.map(point => point.easting));
  const extentN = Math.max(...ring.map(point => point.northing)) - Math.min(...ring.map(point => point.northing));
  const areaTolerance = tolerance * Math.max(1, extentE * extentN);
  if (area <= areaTolerance) {
    throw new GeometryValidationError(['Polygon area is zero or below the configured tolerance.']);
  }

  return {
    points: ring,
    segments,
    signedArea,
    area,
    perimeter,
    orientation: signedArea > 0 ? 'counterclockwise' : 'clockwise',
    linearUnit: unit,
    areaUnit: unit === 'm' ? 'm²' : unit === 'usft' ? 'US ft²' : 'ft²',
    extent: {
      minEasting: Math.min(...ring.map(point => point.easting)),
      maxEasting: Math.max(...ring.map(point => point.easting)),
      minNorthing: Math.min(...ring.map(point => point.northing)),
      maxNorthing: Math.max(...ring.map(point => point.northing))
    },
    warnings: validation.warnings
  };
}

function parseCsvLine(line, delimiter) {
  const values = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const character = line[i];
    if (character === '"') {
      if (quoted && line[i + 1] === '"') {
        value += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === delimiter && !quoted) {
      values.push(value.trim());
      value = '';
    } else {
      value += character;
    }
  }
  values.push(value.trim());
  return values;
}

export function parseCoordinateCsv(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim());
  if (!lines.length) return { points: [], errors: ['The selected file is empty.'] };

  const firstLine = lines[0];
  const delimiterCandidates = [',', ';', '\t'];
  const delimiter = delimiterCandidates.sort((a, b) =>
    parseCsvLine(firstLine, b).length - parseCsvLine(firstLine, a).length
  )[0];

  const rows = lines.map(line => parseCsvLine(line, delimiter));
  const normalizedHeader = rows[0].map(value =>
    value.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(?:metres?|meters?|feet|foot|ft|m)$/, '')
  );
  const headerAliases = {
    id: ['point', 'pointid', 'id', 'station', 'name'],
    easting: ['easting', 'east', 'x', 'e'],
    northing: ['northing', 'north', 'y', 'n'],
    beaconId: ['beacon', 'beaconid', 'monument', 'monumentid']
  };
  const hasHeader = normalizedHeader.some(value =>
    Object.values(headerAliases).some(aliases => aliases.includes(value))
  );

  const columns = { id: 0, easting: 1, northing: 2, beaconId: 3 };
  if (hasHeader) {
    // With a header row, a column that is not named is absent (points are then numbered 1, 2, 3...),
    // rather than falling back to its position, which would read Easting values as point names.
    columns.id = -1;
    columns.beaconId = -1;
    columns.easting = -1;
    columns.northing = -1;
    for (const [field, aliases] of Object.entries(headerAliases)) {
      const index = normalizedHeader.findIndex(value => aliases.includes(value));
      if (index >= 0) columns[field] = index;
    }
    if (columns.easting < 0 || columns.northing < 0) {
      // Only one of the two coordinate columns is named: fall back to the usual positions for the other.
      const taken = new Set(Object.values(columns).filter(index => index >= 0));
      const positional = [columns.id >= 0 ? 1 : 0, columns.id >= 0 ? 2 : 1].filter(index => !taken.has(index));
      if (columns.easting < 0) columns.easting = positional.shift() ?? 1;
      if (columns.northing < 0) columns.northing = positional.shift() ?? 2;
    }
  }

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const points = [];
  const errors = [];
  dataRows.forEach((row, index) => {
    const rowNumber = index + (hasHeader ? 2 : 1);
    const eastingText = row[columns.easting] ?? '';
    const northingText = row[columns.northing] ?? '';
    const easting = Number(eastingText);
    const northing = Number(northingText);
    if (!eastingText || !northingText || !Number.isFinite(easting) || !Number.isFinite(northing)) {
      errors.push('Row ' + rowNumber + ' skipped: Easting/Northing is missing or invalid.');
      return;
    }
    points.push({
      id: row[columns.id] || String(points.length + 1),
      easting,
      northing,
      beaconId: row[columns.beaconId] || ''
    });
  });

  // Rows skipped above change the parcel geometry, so callers must be able to
  // tell the person before the remaining rows are plotted.
  const skippedRowCount = errors.length;
  if (points.length < 3) errors.push('At least three valid coordinate rows are required to plot a parcel.');
  return { points, errors, delimiter, skippedRowCount };
}

/**
 * Interior angle (decimal degrees) at each vertex of a calculatePolygon() result.
 * Uses the azimuths to the previous and next vertices and the ring orientation, so
 * the angles of a simple polygon sum to (n - 2) x 180 degrees.
 */
export function interiorAngles(result) {
  const ring = result?.points;
  if (!Array.isArray(ring) || ring.length < 3) return [];
  const azimuth = (from, to) => normalizeDegrees(Math.atan2(to.easting - from.easting, to.northing - from.northing) * 180 / Math.PI);
  return ring.map((current, index) => {
    const previous = ring[(index + ring.length - 1) % ring.length];
    const next = ring[(index + 1) % ring.length];
    const toPrevious = azimuth(current, previous);
    const toNext = azimuth(current, next);
    return result.orientation === 'clockwise'
      ? normalizeDegrees(toPrevious - toNext)
      : normalizeDegrees(toNext - toPrevious);
  });
}

/** Point at a whole-circle azimuth (degrees clockwise from grid north) and distance from a start point. */
export function pointFromAzimuthDistance(from, azimuthDegrees, distance) {
  const azimuth = Number(azimuthDegrees);
  const length = Number(distance);
  if (!Number.isFinite(azimuth) || !Number.isFinite(length) || length <= 0) {
    throw new RangeError('Distance must be greater than zero and the azimuth must be a number.');
  }
  const radians = azimuth * Math.PI / 180;
  return {
    easting: Math.round((Number(from.easting) + length * Math.sin(radians)) * 1e6) / 1e6,
    northing: Math.round((Number(from.northing) + length * Math.cos(radians)) * 1e6) / 1e6
  };
}
