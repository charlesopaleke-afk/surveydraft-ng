import { createPolylineAnnotation, createTextAnnotation } from "./drawing.mjs";
// Parcel subdivision: equal-area plots, plots of a target size, optional access road.
// Pure planar geometry in the parcel's own coordinate unit (easting/northing). Cut lines are
// straight and parallel; every cut is solved numerically so areas are exact (not approximated
// by plot width). Concave parcels are supported only where a cut crosses the boundary twice.

const EPS = 1e-9;

export class SubdivisionError extends Error {}

const dot = (p, n) => p.x * n.x + p.y * n.y;

function signedArea(poly) {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    sum += p.x * q.y - q.x * p.y;
  }
  return sum / 2;
}
const area = poly => (poly.length < 3 ? 0 : Math.abs(signedArea(poly)));

function clip(poly, n, c) {
  // Keep the part where dot(p, n) <= c (Sutherland-Hodgman against one half-plane).
  const out = [];
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = dot(a, n) - c, db = dot(b, n) - c;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}
const neg = n => ({ x: -n.x, y: -n.y });
const clipAbove = (poly, n, c) => clip(poly, neg(n), -c);

function crossings(poly, n, c) {
  let count = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const da = dot(poly[i], n) - c, db = dot(poly[(i + 1) % poly.length], n) - c;
    if ((da < -EPS && db > EPS) || (da > EPS && db < -EPS)) count += 1;
  }
  return count;
}

function range(poly, n) {
  const values = poly.map(p => dot(p, n));
  return [Math.min(...values), Math.max(...values)];
}

// Position c (along n) where the part below the line has the wanted area.
function solveCut(poly, n, wanted) {
  const [lo0, hi0] = range(poly, n);
  let lo = lo0, hi = hi0;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    if (area(clip(poly, n, mid)) < wanted) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

function checkSimpleCut(poly, n, c) {
  if (crossings(poly, n, c) > 2) {
    throw new SubdivisionError('The parcel is concave across a dividing line, which would split a plot in two. Change the frontage direction or the number of plots.');
  }
}

function cleanPolygon(poly, tolerance) {
  let pts = poly.filter((p, i) => {
    const q = poly[(i + poly.length - 1) % poly.length];
    return Math.hypot(p.x - q.x, p.y - q.y) > tolerance;
  });
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      const scale = Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y) || 1;
      if (Math.abs(cross) / scale < 1e-9) { pts = pts.filter((_, k) => k !== i); changed = true; break; }
    }
  }
  return pts;
}

// Sequential strips along n from the low side. `areas` lists the strips' areas; the last strip takes the rest.
function cutStrips(poly, n, areas) {
  const pieces = [];
  let rest = poly;
  for (let i = 0; i < areas.length - 1; i += 1) {
    const c = solveCut(rest, n, areas[i]);
    checkSimpleCut(rest, n, c);
    pieces.push(clip(rest, n, c));
    rest = clipAbove(rest, n, c);
  }
  pieces.push(rest);
  return pieces;
}

function unitFromAzimuth(azimuthDegrees) {
  const a = azimuthDegrees * Math.PI / 180;
  return { x: Math.sin(a), y: Math.cos(a) }; // x = easting, y = northing
}

function longestEdgeAzimuth(poly) {
  let best = 0, azimuth = 0;
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length > best) { best = length; azimuth = Math.atan2(q.x - p.x, q.y - p.y) * 180 / Math.PI; }
  });
  return ((azimuth % 360) + 360) % 360;
}

/**
 * options:
 *  mode: 'equal' (plots = count) | 'size' (plotArea each, as many as fit)
 *  count, plotArea (same unit² as the coordinates)
 *  roadWidth (0 = none), roadPosition: 'side' | 'central'
 *  frontageAzimuth: direction the road / plot frontages run (degrees; default = longest edge)
 *  beaconPrefix
 */
export function subdivideParcel(parcelPoints, options = {}) {
  const source = (Array.isArray(parcelPoints) ? parcelPoints : []).map(p => ({
    x: Number(p.easting), y: Number(p.northing), id: String(p.beaconId || p.id || '')
  }));
  if (source.length < 3 || source.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
    throw new SubdivisionError('A parcel with at least three valid coordinates is needed.');
  }
  // Drop a repeated closing point.
  if (source.length > 3 && source[0].x === source.at(-1).x && source[0].y === source.at(-1).y) source.pop();
  const ring = signedArea(source) < 0 ? [...source].reverse() : source;
  const total = area(ring);
  if (!(total > 0)) throw new SubdivisionError('The parcel has no area.');
  const extent = Math.max(...ring.map(p => Math.hypot(p.x - ring[0].x, p.y - ring[0].y)));
  const tol = Math.max(1e-7, extent * 1e-10);

  const mode = options.mode === 'size' ? 'size' : 'equal';
  const roadWidth = Math.max(0, Number(options.roadWidth) || 0);
  const roadPosition = options.roadPosition === 'central' ? 'central' : 'side';
  const azimuth = Number.isFinite(Number(options.frontageAzimuth)) && String(options.frontageAzimuth).trim() !== ''
    ? Number(options.frontageAzimuth) : longestEdgeAzimuth(ring);
  const f = unitFromAzimuth(azimuth);          // direction of road / frontage
  const g = { x: -f.y, y: f.x };               // across the road
  const cutNormal = f;                         // plot dividing lines are perpendicular to f
  const notes = [];

  const buildWithRoad = n => {
    // n plots, equal area; returns { plots:[polys], road }
    const [gMin, gMax] = range(ring, g);
    if (roadWidth >= gMax - gMin) throw new SubdivisionError('The road is wider than the parcel.');
    if (roadPosition === 'side') {
      const roadPoly = clip(ring, g, gMin + roadWidth);
      const rest = clipAbove(ring, g, gMin + roadWidth);
      checkSimpleCut(ring, g, gMin + roadWidth);
      const each = area(rest) / n;
      return { plots: cutStrips(rest, cutNormal, Array(n).fill(each)), road: roadPoly };
    }
    const nLeft = Math.ceil(n / 2), nRight = n - nLeft;
    if (nRight === 0) throw new SubdivisionError('A central road needs at least two plots.');
    const leftArea = s => area(clip(ring, g, s));
    const rightArea = s => area(clipAbove(ring, g, s + roadWidth));
    let lo = gMin, hi = gMax - roadWidth;
    for (let i = 0; i < 200; i += 1) {
      const s = (lo + hi) / 2;
      if (leftArea(s) * nRight - rightArea(s) * nLeft < 0) lo = s; else hi = s;
    }
    const s = (lo + hi) / 2;
    checkSimpleCut(ring, g, s); checkSimpleCut(ring, g, s + roadWidth);
    const leftBlock = clip(ring, g, s);
    const rightBlock = clipAbove(ring, g, s + roadWidth);
    const road = clipAbove(clip(ring, g, s + roadWidth), g, s);
    const a = area(leftBlock) / nLeft;
    return {
      plots: [...cutStrips(leftBlock, cutNormal, Array(nLeft).fill(a)), ...cutStrips(rightBlock, cutNormal, Array(nRight).fill(a))],
      road
    };
  };

  let plots = [], road = null, remainder = null;
  if (mode === 'equal') {
    const count = Math.floor(Number(options.count));
    if (!(count >= 2 && count <= 200)) throw new SubdivisionError('Choose between 2 and 200 plots.');
    if (roadWidth > 0) ({ plots, road } = buildWithRoad(count));
    else plots = cutStrips(ring, cutNormal, Array(count).fill(total / count));
  } else {
    const wanted = Number(options.plotArea);
    if (!(wanted > 0)) throw new SubdivisionError('Enter the plot size.');
    if (wanted > total) throw new SubdivisionError('The plot size is larger than the parcel.');
    if (roadWidth > 0) {
      let found = false;
      for (let n = Math.floor(total / wanted); n >= 2; n -= 1) {
        let result;
        try { result = buildWithRoad(n); } catch (error) { if (n === 2) throw error; continue; }
        if (area(result.plots[0]) >= wanted - 1e-9 * wanted) { ({ plots, road } = result); found = true; break; }
      }
      if (!found) throw new SubdivisionError('Fewer than two plots of that size fit once the road is taken out.');
      notes.push('With a road, plots are made equal in area and are at least the size you asked for.');
    } else {
      const n = Math.floor(total / wanted + 1e-9);
      if (n < 1) throw new SubdivisionError('The plot size is larger than the parcel.');
      const pieces = cutStrips(ring, cutNormal, [...Array(n).fill(wanted), Math.max(0, total - n * wanted)]);
      const last = pieces.pop();
      plots = pieces;
      if (area(last) > Math.max(0.005, total * 1e-9)) remainder = last;
    }
  }
  if (plots.length < 1) throw new SubdivisionError('No plots could be made.');

  // Check areas add up, then clean and share vertices.
  const sum = plots.reduce((s, p) => s + area(p), 0) + (road ? area(road) : 0) + (remainder ? area(remainder) : 0);
  if (Math.abs(sum - total) > total * 1e-7) throw new SubdivisionError('Subdivision areas do not add up to the parcel; adjust the layout.');

  const cleaned = [...plots, ...(road ? [road] : []), ...(remainder ? [remainder] : [])].map(p => cleanPolygon(p, tol));
  // Vertex registry: original parcel corners first so they keep their identifiers.
  const registry = [];
  const find = p => registry.findIndex(r => Math.hypot(r.x - p.x, r.y - p.y) <= tol * 10);
  const usedIds = new Set(ring.map(p => p.id).filter(Boolean));
  let counter = 0;
  const prefix = String(options.beaconPrefix || 'NB');
  const register = (p, original) => {
    let index = find(p);
    if (index >= 0) return index;
    let id = original?.id;
    if (!id) { do { counter += 1; id = prefix + counter; } while (usedIds.has(id)); usedIds.add(id); }
    registry.push({ x: p.x, y: p.y, id, original: Boolean(original) });
    return registry.length - 1;
  };
  ring.forEach(p => register(p, p));
  cleaned.forEach(poly => poly.forEach(p => register(p, null)));
  // Insert any registered vertex lying on a polygon edge (T-junctions) so neighbours share beacons.
  const withJunctions = poly => {
    const out = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length];
      out.push(a);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const hits = registry.filter(r => {
        const t = ((r.x - a.x) * (b.x - a.x) + (r.y - a.y) * (b.y - a.y)) / (length * length || 1);
        if (t <= 1e-9 || t >= 1 - 1e-9) return false;
        const d = Math.abs((r.x - a.x) * (b.y - a.y) - (r.y - a.y) * (b.x - a.x)) / (length || 1);
        return d <= tol * 10;
      }).map(r => ({ r, t: ((r.x - a.x) * (b.x - a.x) + (r.y - a.y) * (b.y - a.y)) / (length * length || 1) }))
        .sort((p, q) => p.t - q.t);
      hits.forEach(h => out.push(h.r));
    });
    return out;
  };
  const toRecord = (poly, number) => {
    const full = withJunctions(poly.map(p => registry[find(p)]));
    const edges = full.map((p, i) => {
      const q = full[(i + 1) % full.length];
      const de = q.x - p.x, dn = q.y - p.y;
      return { from: p.id, to: q.id, distance: Math.hypot(de, dn), azimuthDegrees: ((Math.atan2(de, dn) * 180 / Math.PI) % 360 + 360) % 360 };
    });
    const cx = full.reduce((s, p) => s + p.x, 0) / full.length, cy = full.reduce((s, p) => s + p.y, 0) / full.length;
    return {
      number, area: area(full), beacons: full.map(p => p.id), edges,
      points: full.map(p => ({ easting: p.x, northing: p.y })),
      label: labelPoint(full) ?? { easting: cx, northing: cy }
    };
  };
  const records = cleaned.map((poly, i) => toRecord(poly, i < plots.length ? i + 1 : null));
  const plotRecords = records.slice(0, plots.length);
  let cursor = plots.length;
  const roadRecord = road ? records[cursor++] : null;
  const remainderRecord = remainder ? records[cursor] : null;
  const usedBeacons = new Set(records.flatMap(r => r.beacons));
  return {
    mode, azimuth, parcelArea: total,
    plots: plotRecords, road: roadRecord, remainder: remainderRecord,
    beacons: registry.filter(r => usedBeacons.has(r.id)).map(r => ({ id: r.id, easting: r.x, northing: r.y, original: r.original })),
    notes
  };
}

// A point well inside the polygon for the plot label (centroid when it is inside; otherwise a scan-line midpoint).
function labelPoint(poly) {
  const A = signedArea(poly);
  let cx = 0, cy = 0;
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    const k = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * k; cy += (p.y + q.y) * k;
  });
  if (Math.abs(A) < 1e-12) return null;
  const c = { x: cx / (6 * A), y: cy / (6 * A) };
  let inside = false;
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    if ((p.y > c.y) !== (q.y > c.y) && c.x < (q.x - p.x) * (c.y - p.y) / (q.y - p.y) + p.x) inside = !inside;
  });
  return inside ? { easting: c.x, northing: c.y } : null;
}

export function subdivisionToCsv(result, unit = 'm') {
  const q = value => '"' + String(value).replace(/"/g, '""') + '"';
  const lines = ['BEACON SCHEDULE', 'Beacon,Easting (' + unit + '),Northing (' + unit + '),Origin'];
  result.beacons.forEach(b => lines.push([q(b.id), b.easting.toFixed(3), b.northing.toFixed(3), b.original ? 'Original parcel beacon' : 'New beacon'].join(',')));
  lines.push('', 'PLOT SCHEDULE', 'Plot,Area (' + unit + '²),Beacons');
  result.plots.forEach(p => lines.push([p.number, p.area.toFixed(3), q(p.beacons.join(' - '))].join(',')));
  if (result.road) lines.push(['ROAD', result.road.area.toFixed(3), q(result.road.beacons.join(' - '))].join(','));
  if (result.remainder) lines.push(['REMAINDER', result.remainder.area.toFixed(3), q(result.remainder.beacons.join(' - '))].join(','));
  lines.push('', 'PLOT BOUNDARIES', 'Plot,From,To,Distance (' + unit + '),Azimuth (deg)');
  result.plots.forEach(p => p.edges.forEach(e => lines.push([p.number, q(e.from), q(e.to), e.distance.toFixed(3), e.azimuthDegrees.toFixed(4)].join(','))));
  return lines.join('\r\n') + '\r\n';
}

export const SUBDIVISION_ID_PREFIX = 'subdiv-';

/** Drawing objects for the layout: one closed outline per plot, the road, the remainder, and plot/area labels. */
export function subdivisionToAnnotations(result, { layerId, scale = 500, unit = 'm' } = {}) {
  const unitToMetres = unit === 'ft' ? 0.3048 : unit === 'usft' ? 1200 / 3937 : 1;
  const groundPerMm = scale / 1000 / unitToMetres;
  const areaUnit = unit === 'm' ? 'm²' : 'ft²';
  const outline = (record, id, category, label) => createPolylineAnnotation({
    id, category, label, lineStyle: category === 'proposed-road' ? 'dashed' : 'solid', layerId,
    vertices: [...record.points, record.points[0]]
  });
  const text = (record, id, content, dyMm) => createTextAnnotation({
    id, label: content, textSizeMm: 2.2, layerId: 'notes',
    anchor: { easting: record.label.easting - content.length * 2.2 * 0.28 * groundPerMm, northing: record.label.northing + dyMm * groundPerMm }
  });
  const objects = [];
  result.plots.forEach(plot => {
    objects.push(outline(plot, SUBDIVISION_ID_PREFIX + 'plot-' + plot.number, 'custom-line', ''));
    objects.push(text(plot, SUBDIVISION_ID_PREFIX + 'name-' + plot.number, 'PLOT ' + plot.number, 0.9));
    objects.push(text(plot, SUBDIVISION_ID_PREFIX + 'area-' + plot.number, plot.area.toFixed(3) + areaUnit, -2.2));
  });
  if (result.road) {
    objects.push(outline(result.road, SUBDIVISION_ID_PREFIX + 'road', 'proposed-road', ''));
    objects.push(text(result.road, SUBDIVISION_ID_PREFIX + 'road-name', 'ACCESS ROAD', 0.9));
  }
  if (result.remainder) {
    objects.push(outline(result.remainder, SUBDIVISION_ID_PREFIX + 'remainder', 'custom-line', ''));
    objects.push(text(result.remainder, SUBDIVISION_ID_PREFIX + 'remainder-name', 'REMAINDER', 0.9));
    objects.push(text(result.remainder, SUBDIVISION_ID_PREFIX + 'remainder-area', result.remainder.area.toFixed(3) + areaUnit, -2.2));
  }
  return objects;
}
