// AutoCAD DXF (R12 / AC1009 ASCII) writer for a SurveyDraft NG parcel and its drawing objects.
// R12 is read by every AutoCAD version and by LibreCAD, BricsCAD, QGIS and similar tools.
// Coordinates are exported 1:1 in the project's grid units. No datum or CRS transformation
// is applied; the declared CRS is recorded only as a comment.

import { calculatePolygon } from './geometry.mjs';
import { getAnnotationLayerId, getVisibleDrawingObjects, normalizeDrawingLayers } from './drawing.mjs';

const ACI_PALETTE = [
  [1, 255, 0, 0], [2, 255, 255, 0], [3, 0, 255, 0], [4, 0, 255, 255], [5, 0, 0, 255],
  [6, 255, 0, 255], [7, 255, 255, 255], [8, 128, 128, 128], [9, 192, 192, 192],
  [30, 255, 127, 0], [94, 0, 127, 63], [140, 0, 127, 127], [200, 127, 0, 127], [250, 51, 51, 51]
];

export function hexToAci(hex, fallback = 7) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!match) return fallback;
  const value = parseInt(match[1], 16);
  const rgb = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  let best = fallback;
  let bestDistance = Infinity;
  for (const [index, r, g, b] of ACI_PALETTE) {
    const distance = (r - rgb[0]) ** 2 + (g - rgb[1]) ** 2 + (b - rgb[2]) ** 2;
    if (distance < bestDistance) { bestDistance = distance; best = index; }
  }
  return best;
}

export function sanitizeDxfLayerName(name, fallback = 'LAYER') {
  const cleaned = String(name ?? '').toUpperCase().replace(/[^A-Z0-9_$-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 31);
  return cleaned || fallback;
}

// DXF R12 text is ASCII: degree becomes %%d, every other non-ASCII character becomes \U+XXXX.
export function dxfText(value) {
  let out = '';
  for (const character of String(value ?? '').replace(/[\r\n]+/g, ' ')) {
    const code = character.codePointAt(0);
    if (character === '°') out += '%%d';
    else if (code < 32 || code === 127) out += ' ';
    else if (code < 127) out += character;
    else out += '\\U+' + code.toString(16).toUpperCase().padStart(4, '0');
  }
  return out;
}

const num = value => {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new RangeError('DXF coordinates must be finite numbers.');
  return String(Math.round(n * 1e6) / 1e6);
};

function unitMetres(unit) {
  return unit === 'ft' ? 0.3048 : unit === 'usft' ? 1200 / 3937 : 1;
}

const LINETYPES = {
  solid: { name: 'CONTINUOUS', description: 'Solid line', dashes: [] },
  dashed: { name: 'SD_DASHED', description: 'Dashed', dashes: [1, -0.6] },
  dotted: { name: 'SD_DOTTED', description: 'Dotted', dashes: [0.15, -0.5] },
  'dash-dot': { name: 'SD_DASHDOT', description: 'Dash dot', dashes: [1, -0.5, 0.15, -0.5] }
};

function linetypeFor(style) {
  return LINETYPES[style] ?? LINETYPES.solid;
}

class DxfWriter {
  constructor() { this.lines = []; }
  add(code, value) { this.lines.push(String(code), String(value)); }
  comment(text) { this.add(999, dxfText(text)); }
  toString() { return this.lines.join('\r\n') + '\r\n'; }
}

/**
 * Builds the DXF text.
 * options: { points, annotations, layers, unit, scale (plan scale denominator), crs, crsConfirmed, projectName }
 */
export function buildDxf(options = {}) {
  const { points = [], annotations = [], unit = 'm', projectName = 'Untitled survey project' } = options;
  const layers = normalizeDrawingLayers(options.layers);
  const result = calculatePolygon(points, { unit });
  const visible = getVisibleDrawingObjects(annotations, layers);
  const denominator = Number(options.scale) > 0 ? Number(options.scale) : 500;
  const toUnit = 1 / unitMetres(unit);
  // Text heights follow the plan: height on paper (mm) x scale denominator / 1000 = ground metres.
  const mmToGround = mm => (mm / 1000) * denominator * toUnit;
  const extent = Math.max(
    result.extent.maxEasting - result.extent.minEasting,
    result.extent.maxNorthing - result.extent.minNorthing, 1
  );
  const labelHeight = mmToGround(2.5);
  const dashUnit = Math.max(extent / 80, mmToGround(3));

  // Layers used.
  const layerTable = new Map();
  const useLayer = (name, color, linetype = 'CONTINUOUS') => {
    if (!layerTable.has(name)) layerTable.set(name, { color, linetype });
    return name;
  };
  const parcelLayer = useLayer('SURVEY_PARCEL', 3);
  const pointLayer = useLayer('SURVEY_POINTS', 1);
  const labelLayer = useLayer('SURVEY_LABELS', 7);
  const dimensionLayer = useLayer('SURVEY_DIMENSIONS', 8);
  const usedLinetypes = new Set(['CONTINUOUS']);
  const layerNameFor = object => {
    const layer = layers.find(item => item.id === getAnnotationLayerId(object, layers));
    return useLayer(sanitizeDxfLayerName('DRAFT_' + (layer?.name ?? layer?.id ?? 'OBJECTS')), hexToAci(layer?.color, 7));
  };

  const body = new DxfWriter();
  const text = (layer, x, y, height, value, rotation = 0) => {
    if (!String(value ?? '').trim()) return;
    body.add(0, 'TEXT'); body.add(8, layer); body.add(10, num(x)); body.add(20, num(y)); body.add(30, 0);
    body.add(40, num(height)); body.add(1, dxfText(value));
    if (rotation) body.add(50, num(rotation));
    body.add(7, 'STANDARD');
  };
  const polyline = (layer, vertices, closed, linetype = 'CONTINUOUS', color = null) => {
    body.add(0, 'POLYLINE'); body.add(8, layer);
    if (linetype !== 'CONTINUOUS') { body.add(6, linetype); usedLinetypes.add(linetype); }
    if (color !== null) body.add(62, color);
    body.add(66, 1); body.add(10, 0); body.add(20, 0); body.add(30, 0); body.add(70, closed ? 1 : 0);
    for (const vertex of vertices) {
      body.add(0, 'VERTEX'); body.add(8, layer); body.add(10, num(vertex.easting)); body.add(20, num(vertex.northing)); body.add(30, 0);
    }
    body.add(0, 'SEQEND'); body.add(8, layer);
  };
  const readableAngle = (dE, dN) => {
    let angle = Math.atan2(dN, dE) * 180 / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle <= -90) angle += 180;
    return Math.round(angle * 1000) / 1000;
  };

  // Parcel boundary, corner points and labels.
  polyline(parcelLayer, result.points, true);
  result.points.forEach(point => {
    body.add(0, 'POINT'); body.add(8, pointLayer); body.add(10, num(point.easting)); body.add(20, num(point.northing)); body.add(30, 0);
    text(labelLayer, point.easting + labelHeight * 0.6, point.northing + labelHeight * 0.6, labelHeight, point.beaconId ? 'P' + point.id + ' (' + point.beaconId + ')' : 'P' + point.id);
  });
  result.segments.forEach((segment, index) => {
    const from = result.points[index];
    const to = result.points[(index + 1) % result.points.length];
    const midE = (from.easting + to.easting) / 2;
    const midN = (from.northing + to.northing) / 2;
        // Text runs along a readable angle; offset it to the left of its own baseline so it sits beside the line.
    const textAngle = readableAngle(segment.deltaE, segment.deltaN);
    const radians = textAngle * Math.PI / 180;
    const nE = -Math.sin(radians), nN = Math.cos(radians);
    const offset = labelHeight * 0.9;
    text(dimensionLayer, midE + nE * offset, midN + nN * offset, labelHeight * 0.8,
      segment.distance.toFixed(3) + ' ' + unit + '  ' + segment.quadrantBearing.replace(/\s+/g, ' '), readableAngle(segment.deltaE, segment.deltaN));
  });

  // Drawing objects.
  for (const object of visible) {
    const layer = layerNameFor(object);
    const layerInfo = layers.find(item => item.id === getAnnotationLayerId(object, layers));
    const color = hexToAci(layerInfo?.color, 7);
    if (object.kind === 'line' || object.kind === 'polyline') {
      const vertices = object.kind === 'line' ? [object.start, object.end] : object.vertices;
      const linetype = linetypeFor(object.lineStyle).name;
      polyline(layer, vertices, false, linetype);
      if (String(object.label ?? '').trim()) {
        const a = vertices[0], b = vertices[vertices.length - 1];
        const mid = vertices[Math.floor(vertices.length / 2)];
        const useMid = vertices.length > 2 ? mid : { easting: (a.easting + b.easting) / 2, northing: (a.northing + b.northing) / 2 };
        const dE = Number(b.easting) - Number(a.easting), dN = Number(b.northing) - Number(a.northing);
        text(layer, useMid.easting, useMid.northing + labelHeight * 0.4, labelHeight * 0.9, object.label, vertices.length > 2 ? 0 : readableAngle(dE, dN));
      }
    } else if (object.kind === 'label') {
      text(layer, object.anchor.easting, object.anchor.northing, mmToGround(Number(object.textSizeMm) || 2.1), object.label, Number(object.rotationDeg) || 0);
    }
  }

  const out = new DxfWriter();
  out.comment('SurveyDraft NG draft export - not a certified survey plan');
  out.comment('Project: ' + projectName);
  out.comment('Linear unit: ' + (unit === 'm' ? 'metres' : unit === 'usft' ? 'US survey feet' : 'international feet') + ' (1:1 model space, grid coordinates)');
  out.comment('Declared CRS label: ' + (options.crs ?? 'not declared') + (options.crsConfirmed ? ' (confirmed by user)' : ' (NOT confirmed)') + '. No datum or projection transformation applied.');
  out.comment('Plan scale used for text heights: 1:' + denominator + '. Area ' + result.area.toFixed(3) + ' ' + result.areaUnit + ', perimeter ' + result.perimeter.toFixed(3) + ' ' + unit);

  out.add(0, 'SECTION'); out.add(2, 'HEADER');
  out.add(9, '$ACADVER'); out.add(1, 'AC1009');
  out.add(9, '$EXTMIN'); out.add(10, num(result.extent.minEasting)); out.add(20, num(result.extent.minNorthing)); out.add(30, 0);
  out.add(9, '$EXTMAX'); out.add(10, num(result.extent.maxEasting)); out.add(20, num(result.extent.maxNorthing)); out.add(30, 0);
  out.add(9, '$PDMODE'); out.add(70, 35);
  out.add(9, '$PDSIZE'); out.add(40, num(labelHeight * 0.6));
  out.add(9, '$LTSCALE'); out.add(40, num(dashUnit));
  out.add(0, 'ENDSEC');

  out.add(0, 'SECTION'); out.add(2, 'TABLES');
  const lineTypes = [...usedLinetypes];
  out.add(0, 'TABLE'); out.add(2, 'LTYPE'); out.add(70, lineTypes.length);
  for (const name of lineTypes) {
    const definition = Object.values(LINETYPES).find(item => item.name === name);
    out.add(0, 'LTYPE'); out.add(2, name); out.add(70, 0); out.add(3, definition.description);
    out.add(72, 65); out.add(73, definition.dashes.length);
    out.add(40, num(definition.dashes.reduce((sum, value) => sum + Math.abs(value), 0)));
    definition.dashes.forEach(value => out.add(49, num(value)));
  }
  out.add(0, 'ENDTAB');
  out.add(0, 'TABLE'); out.add(2, 'LAYER'); out.add(70, layerTable.size);
  for (const [name, info] of layerTable) {
    out.add(0, 'LAYER'); out.add(2, name); out.add(70, 0); out.add(62, info.color); out.add(6, info.linetype);
  }
  out.add(0, 'ENDTAB');
  out.add(0, 'TABLE'); out.add(2, 'STYLE'); out.add(70, 1);
  out.add(0, 'STYLE'); out.add(2, 'STANDARD'); out.add(70, 0); out.add(40, 0); out.add(41, 1); out.add(50, 0); out.add(71, 0); out.add(42, num(labelHeight)); out.add(3, 'txt'); out.add(4, '');
  out.add(0, 'ENDTAB');
  out.add(0, 'ENDSEC');

  out.add(0, 'SECTION'); out.add(2, 'ENTITIES');
  out.lines.push(...body.lines);
  out.add(0, 'ENDSEC');
  out.add(0, 'EOF');
  return out.toString();
}

