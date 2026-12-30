import { calculatePolygon } from './geometry.mjs';
import { parseUtmZone } from './utm.mjs';
import { createSheetText } from './sheet-text.mjs';
import { encodeEmbeddedText, buildEmbeddedFontObjects } from './pdf-font.mjs';
import { getDrawingCoordinates, validateDrawingObjects, drawingLineAppearance, getVisibleDrawingObjects, DEFAULT_DRAWING_LAYERS, normalizeDrawingLayers, getAnnotationLayerId } from './drawing.mjs';

// ISO 216 sheet sizes in millimetres. Portrait keys are "A4"; landscape keys are
// "A4-landscape" so older saved projects (which stored only "A4"/"A3") keep working.
const ISO_PORTRAIT_MM = { A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841] };
export const SURVEY_PAGE_SIZES_MM = Object.freeze(Object.fromEntries(
  Object.entries(ISO_PORTRAIT_MM).flatMap(([name, [width, height]]) => [
    [name, Object.freeze({ width, height })],
    [name + '-landscape', Object.freeze({ width: height, height: width })]
  ])
));

export const SURVEY_PLAN_TEMPLATES = Object.freeze({
  cadastral: Object.freeze({
    id: 'cadastral', label: 'Nigerian cadastral plan · reference layout',
    borderColor: '#000000', outerBorderWidth: 0.5, innerBorderWidth: 0.25,
    frameBorderWidth: 0.25, titleBlockHeight: 36, titleFontSize: 9
  }),
  standard: Object.freeze({
    id: 'standard', label: 'Nigerian double-border · standard',
    borderColor: '#174e73', outerBorderWidth: 0.45, innerBorderWidth: 0.22,
    frameBorderWidth: 0.22, titleBlockHeight: 36, titleFontSize: 12
  }),
  compact: Object.freeze({
    id: 'compact', label: 'Nigerian double-border · compact',
    borderColor: '#174e73', outerBorderWidth: 0.38, innerBorderWidth: 0.2,
    frameBorderWidth: 0.2, titleBlockHeight: 32, titleFontSize: 10
  }),
  expanded: Object.freeze({
    id: 'expanded', label: 'Nigerian double-border · expanded details',
    borderColor: '#174e73', outerBorderWidth: 0.5, innerBorderWidth: 0.24,
    frameBorderWidth: 0.25, titleBlockHeight: 42, titleFontSize: 13
  })
});

const COLORS = Object.freeze({
  ink: '#172b36',
  blue: '#174e73',
  pale: '#dce8ee',
  white: '#ffffff',
  muted: '#50636d',
  road: '#666666',
  proposed: '#9a6a28',
  boundary: '#65737b'
});

const DEFAULT_DETAILS = Object.freeze({
  propertyOwner: '',
  locality: '',
  lga: '',
  state: '',
  surveyorName: '',
  surveyorRegistration: '',
  surveyorAddress: '',
  surveyorPhone: '',
  surveyorEmail: '',
  planNumber: '',
  surveyDate: ''
});

// Standard Helvetica advance widths (1/1000 em) for printable ASCII 32-126, regular and bold,
// so centring, underlines and label boxes use real metrics rather than a flat estimate.
const HELV_REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const HELV_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
export function helveticaTextWidth(text, sizePt, bold = false) {
  const table = bold ? HELV_BOLD : HELV_REGULAR;
  let total = 0;
  for (const ch of String(text ?? '')) {
    const code = ch.codePointAt(0);
    total += code >= 32 && code <= 126 ? table[code - 32] : code === 0xB0 ? 400 : 556;
  }
  return total * sizePt / 1000;
}

function finite(value) {
  return Number.isFinite(Number(value));
}

function fmt(value, digits = 2) {
  return Number(value).toFixed(digits);
}

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  })[character]);
}

// Every value written into SVG markup goes through one of these two helpers so
// project data (restored backups, cloud projects) can never add attributes or elements.
function svgNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? String(parsed) : '0';
}

function svgAttribute(value) {
  return escapeXml(value ?? '');
}

function segmentIntersectsBox(start, end, box) {
  // Liang-Barsky clipping test; also true when a segment lies wholly inside the box.
  let t0 = 0;
  let t1 = 1;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const checks = [
    [-dx, start.x - box.left], [dx, box.right - start.x],
    [-dy, start.y - box.bottom], [dy, box.top - start.y]
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return true;
}

function normalizeDetails(details = {}) {
  return Object.fromEntries(Object.keys(DEFAULT_DETAILS).map(key => [
    key, String(details[key] ?? '').trim()
  ]));
}

// Greedy word wrap by estimated character count (font sizes are in points; ~0.62 em per glyph covers Helvetica and DejaVu).
export function wrapTitleBlockText(text, maxChars) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    let piece = word;
    while (piece.length > maxChars) {
      if (current) { lines.push(current); current = ''; }
      lines.push(piece.slice(0, maxChars));
      piece = piece.slice(maxChars);
    }
    if (!current) current = piece;
    else if ((current + ' ' + piece).length <= maxChars) current += ' ' + piece;
    else { lines.push(current); current = piece; }
  }
  if (current) lines.push(current);
  return lines;
}

function niceScaleBarDistance(maxGroundMetres) {
  if (!(maxGroundMetres > 0)) return 1;
  const exponent = Math.floor(Math.log10(maxGroundMetres));
  const magnitude = 10 ** exponent;
  const fraction = maxGroundMetres / magnitude;
  const nice = fraction >= 5 ? 5 : fraction >= 2 ? 2 : 1;
  return nice * magnitude;
}

function addText(commands, x, y, text, size = 6, options = {}) {
  if (String(text ?? '').trim()) {
    commands.push({
      type: 'text', x, y, text: String(text), size,
      bold: options.bold === true,
      align: options.align ?? 'left',
      color: options.color ?? COLORS.ink,
      ...(options.underline === true ? { underline: true } : {}),
      ...(Number(options.rotation) ? { rotation: Number(options.rotation) } : {})
    });
  }
}

const MM_TO_PT = 72 / 25.4;
function annotationTextSizePt(annotation) {
  const mm = Number(annotation.textSizeMm);
  return (Number.isFinite(mm) && mm >= 1 && mm <= 20 ? mm : 2.1) * MM_TO_PT;
}

// Four page-space corners of a left-aligned text run rotated counter-clockwise about its anchor.
function rotatedTextBox(anchor, text, sizePt, rotationDeg = 0) {
  const value = String(text ?? '');
  if (!value.trim()) return null;
  const sizeMm = sizePt / MM_TO_PT;
  const width = Math.max(sizeMm * 0.6, value.length * sizeMm * 0.6);
  const height = sizeMm;
  const angle = Number(rotationDeg || 0) * Math.PI / 180;
  const c = Math.cos(angle), s = Math.sin(angle);
  const corner = (dx, dy) => ({ x: anchor.x + dx * c - dy * s, y: anchor.y + dx * s + dy * c });
  return { corners: [corner(0, -height * 0.25), corner(width, -height * 0.25), corner(width, height), corner(0, height)] };
}

function textBounds(x, y, text, size, align = 'center') {
  const height = size * 25.4 / 72 * 1.35;
  const width = Math.max(height * 0.7, String(text).length * size * 25.4 / 72 * 0.58);
  const left = align === 'left' ? x : align === 'right' ? x - width : x - width / 2;
  return { left, right: left + width, bottom: y - height, top: y + height * 0.2 };
}
function overlaps(a, b, gap = 0.65) {
  return a.left < b.right + gap && a.right + gap > b.left && a.bottom < b.top + gap && a.top + gap > b.bottom;
}
function distanceToSegment(point, start, end) {
  const dx = end.x - start.x, dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}
function addPlacedLabel(commands, occupied, frame, candidates, text, size, options = {}, segments = []) {
  if (!String(text ?? '').trim()) return false;
  for (const candidate of candidates) {
    const bounds = textBounds(candidate.x, candidate.y, text, size, candidate.align ?? 'center');
    const inside = bounds.left >= frame.x + 1 && bounds.right <= frame.x + frame.width - 1 && bounds.bottom >= frame.y + 1 && bounds.top <= frame.y + frame.height - 1;
    const center = { x: (bounds.left + bounds.right) / 2, y: (bounds.bottom + bounds.top) / 2 };
    const clearance = Math.hypot(bounds.right - bounds.left, bounds.top - bounds.bottom) / 2 + 0.35;
    const clearsLines = segments.every(segment => distanceToSegment(center, segment.start, segment.end) >= clearance);
    if (inside && clearsLines && !occupied.some(box => overlaps(bounds, box))) {
      addText(commands, candidate.x, candidate.y, text, size, { ...options, align: candidate.align ?? 'center' });
      occupied.push(bounds);
      return true;
    }
  }
  return false;
}

function addAnnotationCommands(commands, validAnnotations, layers, projectToPage) {
  validAnnotations.forEach(annotation => {
    const layer = layers.find(item => item.id === getAnnotationLayerId(annotation, layers));
    const appearance = drawingLineAppearance(annotation.category, layer);
    const color = appearance.color;
    if (annotation.kind === 'line') {
      const start = projectToPage(annotation.start);
      const end = projectToPage(annotation.end);
      commands.push({
        type: 'line', x1: start.x, y1: start.y, x2: end.x, y2: end.y,
        stroke: color, lineWidth: Math.max(0.22, appearance.width * 0.13),
        dash: annotation.lineStyle === 'dotted' ? 'dotted' : annotation.lineStyle === 'dashed' ? 'dashed' : ''
      });
      addText(commands, (start.x + end.x) / 2, (start.y + end.y) / 2 + 2, annotation.label, 5.5, { align: 'center', color });
    } else if (annotation.kind === 'polyline') {
      const polylinePoints = annotation.vertices.map(projectToPage);
      commands.push({
        type: 'polyline', points: polylinePoints, stroke: color,
        lineWidth: Math.max(0.22, appearance.width * 0.13),
        dash: annotation.lineStyle === 'dotted' ? 'dotted' : annotation.lineStyle === 'dashed' ? 'dashed' : ''
      });
      const middle = polylinePoints[Math.floor(polylinePoints.length / 2)];
      addText(commands, middle.x, middle.y + 2, annotation.label, 5.5, { align: 'center', color });
    } else if (annotation.kind === 'label') {
      const anchor = projectToPage(annotation.anchor);
      const layer = layers.find(item => item.id === getAnnotationLayerId(annotation, layers));
      addText(commands, anchor.x, anchor.y, annotation.label, annotationTextSizePt(annotation), { bold: true, color: layer?.color ?? COLORS.ink, rotation: annotation.rotationDeg });
    }
  });
}

function textObstaclesFromCommands(commands) {
  return commands.filter(command => command.type === 'text' && String(command.text ?? '').trim()).map((command, index) => {
        const sizeMm = Number(command.size) * 25.4 / 72;
        const width = Math.max(sizeMm * 0.6, String(command.text).length * sizeMm * 0.58);
        const left = command.align === 'center' ? command.x - width / 2 : command.align === 'right' ? command.x - width : command.x;
        let bounds = { left, right: left + width, bottom: command.y - sizeMm * 1.25, top: command.y };
        if (Number(command.rotation)) {
          const box = rotatedTextBox({ x: command.x, y: command.y }, command.text, Number(command.size), command.rotation);
          const xs = box.corners.map(point => point.x), ys = box.corners.map(point => point.y);
          bounds = { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) };
        }
        return {
          id: 'layout-text-' + index,
          label: String(command.text).slice(0, 80),
          bounds
        };
      });
}

// ---------------------------------------------------------------------------------------------
// Nigerian cadastral plan layout ("cadastral" template), modelled on registered survey plans:
// centred underlined heading block, scale bar, ORIGIN and AREA lines, whole-circle bearings
// outside the parcel and distances inside it, grid reference labels and a three-cell footer.
// ---------------------------------------------------------------------------------------------
const CADASTRAL_INK = '#000000';
const CADASTRAL_RED = '#c00000';

/** Whole-circle bearing as degrees and minutes. Minutes are rounded and 60 carries into the degree. */
export function formatBearingDms(azimuthDegrees) {
  const normalized = ((Number(azimuthDegrees) % 360) + 360) % 360;
  const totalMinutes = Math.round(normalized * 60) % (360 * 60);
  return { degrees: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
}
export function formatBearingText(azimuthDegrees) {
  const { degrees, minutes } = formatBearingDms(azimuthDegrees);
  return degrees + '°' + String(minutes).padStart(2, '0') + "'";
}

function cadastralLocalityLines(details) {
  const lines = [];
  const upper = value => String(value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
  const locality = upper(details.locality);
  const lga = upper(details.lga);
  const state = upper(details.state);
  lines.push(locality || '[LOCATION TO BE ENTERED]');
  if (lga) lines.push(/\b(LOCAL|LGA|L\.G\.A\.?)\b/.test(lga) ? lga : lga + ' LOCAL GOVT. AREA');
  if (state) lines.push(/(\bSTATE|\bFCT|ABUJA|FEDERAL CAPITAL)/.test(state) ? state : state + ' STATE');
  return lines;
}

function scaleBarDivision(denominator) {
  // One division in ground metres such that it is 10-20 mm on paper (closest to 14 mm).
  const steps = [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000];
  let best = steps[0], bestScore = Infinity;
  for (const step of steps) {
    const mm = step * 1000 / denominator;
    const score = Math.abs(mm - 14) + (mm < 8 || mm > 22 ? 100 : 0);
    if (score < bestScore) { best = step; bestScore = score; }
  }
  return best;
}
const plainNumber = value => String(Number(value.toFixed(3)));

const quadOf = (origin, u, n, from, to, below, above) => [
  { x: origin.x + u.x * from + n.x * -below, y: origin.y + u.y * from + n.y * -below },
  { x: origin.x + u.x * to + n.x * -below, y: origin.y + u.y * to + n.y * -below },
  { x: origin.x + u.x * to + n.x * above, y: origin.y + u.y * to + n.y * above },
  { x: origin.x + u.x * from + n.x * above, y: origin.y + u.y * from + n.y * above }
];
function satOverlap(a, b, gap = 0.2) {
  for (const polygon of [a, b]) {
    for (let i = 0; i < polygon.length; i += 1) {
      const p = polygon[i], q = polygon[(i + 1) % polygon.length];
      const ax = -(q.y - p.y), ay = q.x - p.x;
      const length = Math.hypot(ax, ay);
      if (length < 1e-9) continue;
      const nx = ax / length, ny = ay / length;
      const project = points => points.reduce((r, pt) => { const v = pt.x * nx + pt.y * ny; return [Math.min(r[0], v), Math.max(r[1], v)]; }, [Infinity, -Infinity]);
      const ra = project(a), rb = project(b);
      if (ra[1] + gap < rb[0] || rb[1] + gap < ra[0]) return false;
    }
  }
  return true;
}
const quadBounds = quad => ({ left: Math.min(...quad.map(p => p.x)), right: Math.max(...quad.map(p => p.x)), bottom: Math.min(...quad.map(p => p.y)), top: Math.max(...quad.map(p => p.y)) });

function createCadastralPlanModel(input) {
  const { points, validAnnotations, layers, safeSheetText, unit, pageSize, denominator, crs, crsConfirmed, details, planTitle, scaleFactorNote, placement, result, template, templateId } = input;
  const page = SURVEY_PAGE_SIZES_MM[pageSize];
  const unitToMetres = unit === 'ft' ? 0.3048 : unit === 'usft' ? 1200 / 3937 : 1;
  const mmPerUnit = unitToMetres * 1000 / denominator;
  const d = normalizeDetails(details);
  const commands = [];
  const center = page.width / 2;
  const footer = { x: 8, y: 8, width: page.width - 16, height: template.titleBlockHeight };
  const footerTop = footer.y + footer.height;

  commands.push({ type: 'rect', x: 5, y: 5, width: page.width - 10, height: page.height - 10, stroke: template.borderColor, lineWidth: template.outerBorderWidth });
  commands.push({ type: 'rect', x: 8, y: 8, width: page.width - 16, height: page.height - 16, stroke: template.borderColor, lineWidth: template.innerBorderWidth });

  // North arrow, top centre.
  const arrowTop = page.height - 14;
  const arrowBottom = page.height - 24;
  commands.push({ type: 'line', x1: center, y1: arrowBottom, x2: center, y2: arrowTop, stroke: CADASTRAL_INK, lineWidth: 0.4 });
  commands.push({ type: 'line', x1: center, y1: arrowTop, x2: center - 1.6, y2: arrowTop - 3.2, stroke: CADASTRAL_INK, lineWidth: 0.4 });
  commands.push({ type: 'line', x1: center, y1: arrowTop, x2: center + 1.6, y2: arrowTop - 3.2, stroke: CADASTRAL_INK, lineWidth: 0.4 });
  addText(commands, center, arrowTop + 1.5, 'N', 7, { bold: true, align: 'center', color: CADASTRAL_INK });

  // Heading block.
  const lineMm = size => size * 25.4 / 72;
  let cursor = page.height - 30;
  const headingLine = (text, size, options = {}) => {
    addText(commands, center, cursor, text, size, { align: 'center', color: CADASTRAL_INK, ...options });
    cursor -= lineMm(size) * 1.45 + 1.4;
  };
  const customTitle = String(planTitle ?? '').trim().toUpperCase();
  headingLine(!customTitle || customTitle === 'SURVEY PLAN' ? 'PLAN SHEWING PROPERTY' : customTitle, 9, { bold: true, underline: true });
  headingLine('SAID TO BELONG TO', 7, { underline: true });
  headingLine(d.propertyOwner ? d.propertyOwner.toUpperCase() : '[PROPERTY OWNER TO BE ENTERED]', 10, { bold: true, underline: true });
  const maxChars = Math.max(20, Math.floor((page.width - 34) / (lineMm(7) * 0.68)));
  for (const line of cadastralLocalityLines(d)) {
    for (const piece of wrapTitleBlockText(line, maxChars).slice(0, 3)) headingLine(piece, 7, { underline: true });
  }
  headingLine('SCALE:- 1:' + denominator, 8, { bold: true });

  // Scale bar: one division is split in two to the left of zero.
  const division = scaleBarDivision(denominator);
  const divisionMm = division * 1000 / denominator;
  const barZeroX = center - divisionMm * 1.5;
  const barHeight = 1.8;
  const barY = cursor - 1.5;
  const tickLabel = value => plainNumber(value);
  commands.push({ type: 'rect', x: barZeroX - divisionMm, y: barY, width: divisionMm / 2, height: barHeight, fill: CADASTRAL_INK, stroke: CADASTRAL_INK, lineWidth: 0.2 });
  commands.push({ type: 'rect', x: barZeroX - divisionMm / 2, y: barY, width: divisionMm / 2, height: barHeight, fill: COLORS.white, stroke: CADASTRAL_INK, lineWidth: 0.2 });
  for (let i = 0; i < 4; i += 1) {
    commands.push({ type: 'rect', x: barZeroX + i * divisionMm, y: barY, width: divisionMm, height: barHeight, fill: i % 2 === 0 ? CADASTRAL_INK : COLORS.white, stroke: CADASTRAL_INK, lineWidth: 0.2 });
  }
  addText(commands, barZeroX - divisionMm, barY - 3.3, tickLabel(division), 5, { align: 'center' });
  addText(commands, barZeroX - divisionMm / 2, barY - 3.3, tickLabel(division / 2), 5, { align: 'center' });
  addText(commands, barZeroX, barY - 3.3, '0', 5, { align: 'center' });
  for (let i = 1; i <= 4; i += 1) addText(commands, barZeroX + i * divisionMm, barY - 3.3, tickLabel(division * i) + (i === 4 ? 'm' : ''), 5, { align: 'center' });
  cursor = barY - 3.3 - 4.4;

  const zone = parseUtmZone(crs);
  headingLine(crsConfirmed && zone ? 'ORIGIN:- U.T.M. (ZONE ' + zone.zone + ')' : 'ORIGIN:- TO BE CONFIRMED', 7.5, { bold: true });
  headingLine('AREA:- ' + fmt(result.area, 3) + ' ' + (unit === 'm' ? 'SQ. MTS.' : 'SQ. FT.'), 8, { bold: true, color: CADASTRAL_RED });
  const headerBottom = cursor + lineMm(8) * 1.45 + 1.4 - 1;

  // Map region.
  const easting = { reserveBottom: 26 };
  const region = { left: 36, right: page.width - 12, bottom: footerTop + easting.reserveBottom, top: headerBottom - 3 };
  const frame = { x: 8, y: footerTop, width: page.width - 16, height: Math.max(0, headerBottom - footerTop) };
  const offsetXmm = Number.isFinite(Number(placement.xMm)) ? Number(placement.xMm) : 0;
  const offsetYmm = Number.isFinite(Number(placement.yMm)) ? Number(placement.yMm) : 0;
  const allCoordinates = [...result.points, ...getDrawingCoordinates(validAnnotations)];
  const minE = Math.min(...allCoordinates.map(p => Number(p.easting))), maxE = Math.max(...allCoordinates.map(p => Number(p.easting)));
  const minN = Math.min(...allCoordinates.map(p => Number(p.northing))), maxN = Math.max(...allCoordinates.map(p => Number(p.northing)));
  const drawnWidthMm = (maxE - minE) * mmPerUnit, drawnHeightMm = (maxN - minN) * mmPerUnit;
  const mapCenter = { x: (region.left + region.right) / 2 + offsetXmm, y: (region.bottom + region.top) / 2 + offsetYmm };
  const drawingBounds = { left: mapCenter.x - drawnWidthMm / 2, right: mapCenter.x + drawnWidthMm / 2, bottom: mapCenter.y - drawnHeightMm / 2, top: mapCenter.y + drawnHeightMm / 2 };
  const xFits = drawingBounds.left >= region.left - 1e-8 && drawingBounds.right <= region.right + 1e-8;
  const yFits = drawingBounds.bottom >= region.bottom - 1e-8 && drawingBounds.top <= region.top + 1e-8;
  const centerE = (minE + maxE) / 2, centerN = (minN + maxN) / 2;
  const projectToPage = point => ({ x: mapCenter.x + (Number(point.easting) - centerE) * mmPerUnit, y: mapCenter.y + (Number(point.northing) - centerN) * mmPerUnit });
  const pts = result.points.map(projectToPage);
  const count = pts.length;

  // Parcel boundary and beacons.
  commands.push({ type: 'polyline', points: [...pts, pts[0]], stroke: CADASTRAL_INK, lineWidth: 0.35, fill: null });
  const parcelSegments = pts.map((point, i) => ({ start: point, end: pts[(i + 1) % count] }));
  const signedArea = pts.reduce((sum, point, i) => { const q = pts[(i + 1) % count]; return sum + point.x * q.y - q.x * point.y; }, 0);
  const counterClockwise = signedArea > 0;
  const centroid = { x: pts.reduce((s, p) => s + p.x, 0) / count, y: pts.reduce((s, p) => s + p.y, 0) / count };
  const BEACON = 1.7;
  pts.forEach(point => commands.push({ type: 'rect', x: point.x - BEACON / 2, y: point.y - BEACON / 2, width: BEACON, height: BEACON, fill: COLORS.white, stroke: CADASTRAL_INK, lineWidth: 0.25 }));

  const annotationSegments = [];
  validAnnotations.forEach(annotation => {
    if (annotation.kind === 'line') annotationSegments.push({ start: projectToPage(annotation.start), end: projectToPage(annotation.end) });
    else if (annotation.kind === 'polyline') {
      const pagePoints = annotation.vertices.map(projectToPage);
      pagePoints.slice(1).forEach((point, k) => annotationSegments.push({ start: pagePoints[k], end: point }));
    } else if (annotation.kind === 'label') {
      const anchor = projectToPage(annotation.anchor);
      const box = rotatedTextBox(anchor, annotation.label, annotationTextSizePt(annotation), annotation.rotationDeg);
      if (box) box.corners.forEach((corner, k) => annotationSegments.push({ start: corner, end: box.corners[(k + 1) % 4] }));
      else annotationSegments.push({ start: anchor, end: anchor });
    }
  });
  const occupied = [];
  let unresolved = 0, expected = 0;
  const insideRegion = quad => quad.every(p => p.x >= 9 && p.x <= page.width - 9 && p.y >= footerTop + 1 && p.y <= headerBottom);
  const crossesParcel = quad => parcelSegments.some(segment => satOverlap(quad, [segment.start, segment.end], 0)) ||
    annotationSegments.some(segment => satOverlap(quad, [segment.start, segment.end], 0.3));
  const textSizeMm = pt => pt * 25.4 / 72;
  const widthOf = (text, pt, bold) => helveticaTextWidth(text, pt, bold) * 25.4 / 72 * 1.04;
  const U_FLAT = { x: 1, y: 0 }, N_FLAT = { x: 0, y: 1 };

  // Grid references: northing at the left-most beacon, easting at the lowest beacon.
  const reserved = [];
  const refDecimals = 3;
  const unitSuffix = unit === 'm' ? 'm' : unit === 'usft' ? 'usft' : 'ft';
  const leftIndex = pts.reduce((best, p, i) => (p.x < pts[best].x ? i : best), 0);
  const bottomIndex = pts.reduce((best, p, i) => (p.y < pts[best].y ? i : best), 0);
  const northingText = Number(result.points[leftIndex].northing).toFixed(refDecimals) + unitSuffix + 'N';
  const eastingText = Number(result.points[bottomIndex].easting).toFixed(refDecimals) + unitSuffix + 'E';
  const refSize = 6;
  {
    const p = pts[leftIndex];
    const from = 10, to = p.x - BEACON / 2;
    if (to > from + 4) {
      commands.push({ type: 'line', x1: from, y1: p.y, x2: to, y2: p.y, stroke: CADASTRAL_INK, lineWidth: 0.25 });
      addText(commands, from + 1, p.y + 0.8, northingText, refSize, { color: CADASTRAL_INK });
      const quad = quadOf({ x: from + 1, y: p.y + 0.8 }, U_FLAT, N_FLAT, 0, widthOf(northingText, refSize), 0.22 * textSizeMm(refSize), 0.74 * textSizeMm(refSize));
      occupied.push(quad);
      occupied.push([{ x: from, y: p.y - 0.3 }, { x: to, y: p.y - 0.3 }, { x: to, y: p.y + 0.3 }, { x: from, y: p.y + 0.3 }]);
      const rightMost = Math.max(...pts.map(q => q.x));
      if (rightMost < page.width - 8 - 10) {
        commands.push({ type: 'line', x1: page.width - 8 - 6, y1: p.y, x2: page.width - 8, y2: p.y, stroke: CADASTRAL_INK, lineWidth: 0.25 });
      }
    } else {
      unresolved += 1; // no room for the reference label between the border and the beacon
    }
  }
  const eastingLabelLength = widthOf(eastingText, refSize);
  let eastingBox = null;
  {
    const p = pts[bottomIndex];
    const labelBottom = footerTop + 3;
    const lineEnd = labelBottom + eastingLabelLength + 1.5;
    if (p.y - BEACON / 2 > lineEnd + 1) {
      commands.push({ type: 'line', x1: p.x, y1: p.y - BEACON / 2, x2: p.x, y2: lineEnd, stroke: CADASTRAL_INK, lineWidth: 0.25 });
      addText(commands, p.x - 0.9, labelBottom, eastingText, refSize, { color: CADASTRAL_INK, rotation: 90 });
      const quad = quadOf({ x: p.x - 0.9, y: labelBottom }, { x: 0, y: 1 }, { x: -1, y: 0 }, 0, eastingLabelLength, 0.22 * textSizeMm(refSize), 0.74 * textSizeMm(refSize));
      occupied.push(quad);
      eastingBox = quadBounds(quad);
      occupied.push([{ x: p.x - 0.3, y: lineEnd }, { x: p.x + 0.3, y: lineEnd }, { x: p.x + 0.3, y: p.y }, { x: p.x - 0.3, y: p.y }]);
    } else {
      unresolved += 1;
    }
  }

  // Beacon identifiers: split at the first space, placed outward of the corner.
  const beaconSize = 5.5;
  pts.forEach((point, i) => {
    const source = result.points[i];
    const id = String(source.beaconId || source.id || ('P' + (i + 1))).trim();
    const space = id.indexOf(' ');
    const lines = space > 0 ? [id.slice(0, space), id.slice(space + 1).trim()] : [id];
    expected += 1;
    const sideRight = point.x >= centroid.x;
    const preferUp = point.y >= centroid.y;
    const sizeMm = textSizeMm(beaconSize);
    const options = [];
    for (const dx of [1.6, 3.2, 5]) {
      for (const up of preferUp ? [true, false] : [false, true]) {
        options.push({ dx, up });
      }
    }
    let placed = false;
    for (const option of options) {
      const x = sideRight ? point.x + option.dx : point.x - option.dx;
      // First line baseline; the second line sits one line step lower (or higher when placed above).
      const step = sizeMm * 1.25;
      const firstY = option.up ? point.y + 0.8 + step * (lines.length - 1) : point.y - 0.8 - sizeMm * 0.74;
      const quads = lines.map((line, k) => {
        const baseline = option.up ? firstY - k * step : firstY - k * step;
        const width = widthOf(line, beaconSize, true);
        const from = sideRight ? 0 : -width;
        return { line, baseline, quad: quadOf({ x, y: baseline }, U_FLAT, N_FLAT, from, from + width, 0.22 * sizeMm, 0.74 * sizeMm) };
      });
      if (quads.every(item => insideRegion(item.quad) && !crossesParcel(item.quad) && !occupied.some(box => satOverlap(item.quad, box)))) {
        quads.forEach(item => {
          addText(commands, x, item.baseline, item.line, beaconSize, { bold: true, align: sideRight ? 'left' : 'right', color: CADASTRAL_INK });
          occupied.push(item.quad);
        });
        placed = true;
        break;
      }
    }
    if (!placed) unresolved += 1;
  });

  // Edge annotations: bearing outside (degrees near one end, minutes near the other), distance inside.
  const edgeSize = 5.5;
  parcelSegments.forEach((segment, i) => {
    const { start, end } = segment;
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    const info = result.segments[i];
    expected += 2;
    if (length < 0.1) { unresolved += 2; return; }
    let ux = (end.x - start.x) / length, uy = (end.y - start.y) / length;
    const flipped = ux < -1e-9 || (Math.abs(ux) <= 1e-9 && uy < 0);
    if (flipped) { ux = -ux; uy = -uy; }
    const u = { x: ux, y: uy }, up = { x: -uy, y: ux };
    const rotation = Math.atan2(uy, ux) * 180 / Math.PI;
    const a = flipped ? end : start, b = flipped ? start : end; // reading order
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    const outward = counterClockwise ? { x: (end.y - start.y) / length, y: -(end.x - start.x) / length } : { x: -(end.y - start.y) / length, y: (end.x - start.x) / length };
    const sizeMm = textSizeMm(edgeSize);
    const below = 0.22 * sizeMm, above = 0.74 * sizeMm;
    // Baseline position so the nearest text edge is `gap` away from the line, on the given side.
    const baselineAt = (side, gap, along) => {
      const textUp = side.x * up.x + side.y * up.y > 0;
      const shift = textUp ? gap + below : gap + above;
      return { x: along.x + side.x * shift, y: along.y + side.y * shift };
    };
    const place = (pieces) => {
      const quads = pieces.map(piece => quadOf(piece.origin, u, up, piece.align === 'left' ? 0 : piece.align === 'right' ? -piece.width : -piece.width / 2, piece.align === 'left' ? piece.width : piece.align === 'right' ? 0 : piece.width / 2, below, above));
      if (!quads.every(q => insideRegion(q) && !crossesParcel(q) && !occupied.some(box => satOverlap(q, box)) && quads.every(other => other === q || !satOverlap(q, other)))) return false;
      pieces.forEach((piece, k) => {
        addText(commands, piece.origin.x, piece.origin.y, piece.text, edgeSize, { align: piece.align, bold: piece.bold, color: CADASTRAL_INK, ...(Math.abs(rotation) > 1e-6 ? { rotation } : {}) });
        occupied.push(quads[k]);
      });
      return true;
    };
    const inside = { x: -outward.x, y: -outward.y };
    // Distance, centred inside the parcel.
    const distanceText = fmt(info.distance, 2) + (unit === 'm' ? 'm' : unit === 'usft' ? 'usft' : 'ft');
    const distanceWidth = widthOf(distanceText, edgeSize, true);
    let distanceOk = false;
    for (const along of [0, 0.12, -0.12, 0.24, -0.24, 0.36, -0.36, 0.45, -0.45]) {
      const at = { x: mid.x + (end.x - start.x) * along, y: mid.y + (end.y - start.y) * along };
      for (const gap of [1.2, 2.6]) {
        if (place([{ origin: baselineAt(inside, gap, at), align: 'center', text: distanceText, width: distanceWidth, bold: true }])) { distanceOk = true; break; }
      }
      if (distanceOk) break;
    }
    if (!distanceOk) unresolved += 1;
    // Bearing, outside the parcel.
    const { degrees, minutes } = formatBearingDms(info.azimuthDegrees);
    const degreeText = degrees + '°', minuteText = String(minutes).padStart(2, '0') + "'";
    const wholeText = degreeText + minuteText;
    const wholeWidth = widthOf(wholeText, edgeSize, false);
    let bearingOk = false;
    for (const gap of [1.2, 2.6, 4.2]) {
      if (length >= wholeWidth + 4) {
        const margin = Math.min(3, (length - wholeWidth) / 2);
        const near = { x: a.x + u.x * margin, y: a.y + u.y * margin };
        const far = { x: b.x - u.x * margin, y: b.y - u.y * margin };
        if (place([
          { origin: baselineAt(outward, gap, near), align: 'left', text: degreeText, width: widthOf(degreeText, edgeSize, false), bold: false },
          { origin: baselineAt(outward, gap, far), align: 'right', text: minuteText, width: widthOf(minuteText, edgeSize, false), bold: false }
        ])) { bearingOk = true; break; }
      }
      if (place([{ origin: baselineAt(outward, gap, mid), align: 'center', text: wholeText, width: wholeWidth, bold: false }])) { bearingOk = true; break; }
    }
    if (!bearingOk) unresolved += 1;
  });

  // Surveyor's drawing content (roads, lines, notes) goes on top of the parcel.
  addAnnotationCommands(commands, validAnnotations, layers, projectToPage);

  // Scale-factor / vector note, bottom left (moved right if the easting label is in the way).
  const noteLines = String(scaleFactorNote ?? '').split(/\r?\n/).flatMap(line => wrapTitleBlockText(line.trim(), 40)).slice(0, 5);
  const noteSize = 4.3;
  const noteWidth = Math.max(0, ...noteLines.map(line => widthOf(line, noteSize, false)));
  const notesOnRight = eastingBox && eastingBox.left < 11 + noteWidth + 4;
  const noteBoxes = [];
  noteLines.forEach((line, k) => {
    const y = footerTop + 6 + (noteLines.length - 1 - k) * lineMm(noteSize) * 1.35;
    const x = notesOnRight ? page.width - 11 : 11;
    addText(commands, x, y, line, noteSize, { align: notesOnRight ? 'right' : 'left', color: CADASTRAL_INK });
    const w = widthOf(line, noteSize, false);
    noteBoxes.push({ left: notesOnRight ? x - w : x, right: notesOnRight ? x : x + w, bottom: y - 0.3, top: y + lineMm(noteSize) });
  });

  // Draft marking and CRS line directly above the footer.
  addText(commands, center, footerTop + 2.2, 'DRAFT - NOT FOR LODGEMENT OR CERTIFICATION', 4.5, { bold: true, align: 'center', color: CADASTRAL_RED });
  addText(commands, 10, footerTop + 2.2, 'CRS: ' + crs + (crsConfirmed ? ' (CONFIRMED)' : ' (UNCONFIRMED)'), 3.6, { color: COLORS.muted });

  // Footer block: surveyor and plan number | blank (stamps) | certification.
  const leftEdge = footer.x + footer.width * 0.40;
  const rightEdge = footer.x + footer.width * 0.62;
  commands.push({ type: 'rect', ...footer, stroke: template.borderColor, lineWidth: 0.3 });
  [leftEdge, rightEdge].forEach(x => commands.push({ type: 'line', x1: x, y1: footer.y, x2: x, y2: footerTop, stroke: CADASTRAL_INK, lineWidth: 0.25 }));
  const planDividerY = footer.y + 11;
  commands.push({ type: 'line', x1: footer.x, y1: planDividerY, x2: leftEdge, y2: planDividerY, stroke: CADASTRAL_INK, lineWidth: 0.25 });
  const surveyorName = d.surveyorName ? (/^SURV\b/i.test(d.surveyorName) ? d.surveyorName : 'SURV. ' + d.surveyorName).toUpperCase() : 'SURVEYOR: TO BE COMPLETED';
  const leftWidthChars = Math.max(12, Math.floor((leftEdge - footer.x - 4) / (lineMm(4.6) * 0.62)));
  const infoRows = [[surveyorName, 5.6, true], [d.surveyorRegistration ? 'REG. NO. ' + d.surveyorRegistration : 'REG. NO. TO BE VERIFIED', 4.6, false]];
  if (d.surveyorAddress) infoRows.push(...wrapTitleBlockText(d.surveyorAddress.toUpperCase(), leftWidthChars).slice(0, 2).map(line => [line, 4.4, false]));
  if (d.surveyorPhone) infoRows.push(['TEL: ' + d.surveyorPhone, 4.4, false]);
  if (d.surveyorEmail) infoRows.push(['E-MAIL: ' + d.surveyorEmail, 4.4, false]);
  const infoTop = footerTop - 4.6, infoBottom = planDividerY + 3.2;
  const infoStep = Math.min(4.2, (infoTop - infoBottom) / Math.max(1, infoRows.length - 1));
  infoRows.forEach(([text, size, bold], k) => addText(commands, footer.x + 2, infoTop - k * infoStep, text, size, { bold }));
  addText(commands, footer.x + 2, planDividerY - 4, 'PLAN   NO.', 4.6, { bold: true });
  addText(commands, footer.x + 2, footer.y + 2.4, d.planNumber || 'TO BE ASSIGNED', 7, { bold: true });
  const certified = Boolean(d.surveyorName && d.surveyorRegistration);
  const rightCenter = (rightEdge + footer.x + footer.width) / 2;
  if (certified) {
    addText(commands, rightCenter, footerTop - 5, 'CERTIFIED TRUE COPY OF', 4.8, { bold: true, align: 'center' });
    addText(commands, rightCenter, footerTop - 9, 'ORIGINAL PLAN MADE BY ME', 4.8, { bold: true, align: 'center' });
  } else {
    addText(commands, rightCenter, footerTop - 5, 'TO BE COMPLETED AND SIGNED', 4.4, { bold: true, align: 'center' });
    addText(commands, rightCenter, footerTop - 9, 'BY A REGISTERED SURVEYOR', 4.4, { bold: true, align: 'center' });
  }
  commands.push({ type: 'line', x1: rightEdge + 8, y1: footer.y + 14, x2: footer.x + footer.width - 8, y2: footer.y + 14, stroke: CADASTRAL_INK, lineWidth: 0.25, dash: 'dotted' });
  if (certified) {
    addText(commands, rightCenter, footer.y + 10.5, surveyorName, 4.6, { bold: true, align: 'center' });
    addText(commands, rightCenter, footer.y + 7, 'REGISTERED SURVEYOR', 4.2, { align: 'center' });
  }
  addText(commands, rightCenter, footer.y + 3, d.surveyDate ? 'DATE: ' + d.surveyDate : 'DATE: ................', 4.2, { align: 'center' });

  for (const item of safeSheetText) commands.push({ type: 'sheetText', ...item });

  // Fit checks. Drawing content the surveyor adds must stay clear of the fixed furniture.
  const furniture = [
    { left: center - 4, right: center + 4, bottom: arrowBottom - 1, top: page.height - 9 },
    ...noteBoxes
  ];
  const reservedAreasClear = !annotationSegments.some(segment => furniture.some(box => segmentIntersectsBox(segment.start, segment.end, box)));
  const available = { width: region.right - region.left, height: region.top - region.bottom };
  const labelsFit = unresolved === 0;
  const fit = {
    fits: xFits && yFits && available.height > 0 && labelsFit && reservedAreasClear,
    xFits, yFits, scheduleFits: true, labelsFit, reservedAreasClear,
    drawnWidthMm, drawnHeightMm, availableWidthMm: available.width, availableHeightMm: available.height,
    offsetXmm, offsetYmm, drawingBounds
  };

  return {
    pageSize, page,
    textObstacles: [
      { id: 'title-block', label: 'Survey plan title block', bounds: { left: footer.x, right: footer.x + footer.width, bottom: page.height - footer.y - footer.height, top: page.height - footer.y } },
      ...textObstaclesFromCommands(commands)
    ],
    layers: normalizeDrawingLayers(layers),
    templateId, template,
    planTitle: String(planTitle || 'SURVEY PLAN'),
    scaleFactorNote: String(scaleFactorNote || ''),
    includeCoordinateSchedule: false,
    schedule: { enabled: false, groups: 0, rowsPerGroup: 0, fits: true, heightMm: 0 },
    annotationLayout: { labelsPlaced: Math.max(0, expected - unresolved), labelsExpected: expected, unresolvedLabels: unresolved, collisionAware: true, occupiedLabelBoxes: occupied.map(quadBounds) },
    placement: { xMm: offsetXmm, yMm: offsetYmm },
    gridInterval: null,
    scale: denominator, unit, crs, crsConfirmed, result, fit, frame,
    parcelPagePoints: pts, commands, details: d
  };
}

export function createSurveyPlanModel({
  points,
  annotations = [],
  unit = 'm',
  pageSize = 'A4',
  scale = 500,
  crs = 'Unknown — not confirmed',
  crsConfirmed = false,
  details = {},
  templateId = 'standard',
  planTitle = 'SURVEY PLAN',
  scaleFactorNote = '',
  includeCoordinateSchedule = true,
  showCoordinateGrid = false,
  placement = {},
  layers = DEFAULT_DRAWING_LAYERS,
  sheetText = []
} = {}) {
  if (!Array.isArray(points)) throw new TypeError('Survey plan needs a coordinate point array.');
  if (!SURVEY_PAGE_SIZES_MM[pageSize]) throw new TypeError('Choose a supported paper size: ' + Object.keys(SURVEY_PAGE_SIZES_MM).join(', ') + '.');
  // Never trust layer or sheet-text objects that came from storage or the cloud.
  layers = normalizeDrawingLayers(layers);
  const safeSheetText = (Array.isArray(sheetText) ? sheetText : []).flatMap(item => {
    try { return [createSheetText(item)]; } catch { return []; }
  });
  const denominator = Number(scale);
  if (!Number.isFinite(denominator) || denominator <= 0) throw new TypeError('Scale denominator must be a positive number.');
  const result = calculatePolygon(points, { unit });
  const validAnnotations = getVisibleDrawingObjects(
    annotations.filter(item => validateDrawingObjects([item]).valid),
    layers
  );
  const drawingCoordinates = getDrawingCoordinates(validAnnotations);
  const allCoordinates = [...result.points, ...drawingCoordinates];
  const minE = Math.min(...allCoordinates.map(point => Number(point.easting)));
  const maxE = Math.max(...allCoordinates.map(point => Number(point.easting)));
  const minN = Math.min(...allCoordinates.map(point => Number(point.northing)));
  const maxN = Math.max(...allCoordinates.map(point => Number(point.northing)));
  // International foot = 0.3048 m exactly; US survey foot = 1200/3937 m exactly.
  const unitToMetres = unit === 'ft' ? 0.3048 : unit === 'usft' ? 1200 / 3937 : 1;
  const unitToMmAtScale = unitToMetres * 1000 / denominator;
  const template = SURVEY_PLAN_TEMPLATES[templateId];
  if (!template) throw new TypeError('Choose a supported survey-plan template profile.');
  if (templateId === 'cadastral') {
    return createCadastralPlanModel({
      points, validAnnotations, layers, safeSheetText, unit, pageSize, denominator, crs, crsConfirmed,
      details, planTitle, scaleFactorNote, placement, result, template, templateId
    });
  }
  const page = SURVEY_PAGE_SIZES_MM[pageSize];
  const frame = { x: 14, y: 53, width: page.width - 28, height: page.height - 99 };
  const scheduleEnabled = includeCoordinateSchedule === true;
  const scheduleGroupCount = scheduleEnabled ? Math.min(3, Math.ceil(result.points.length / 10)) : 0;
  const scheduleRows = scheduleGroupCount ? Math.min(10, Math.ceil(result.points.length / scheduleGroupCount)) : 0;
  const scheduleHeight = scheduleGroupCount ? 5.5 + scheduleRows * 3.4 : 0;
  const scheduleFits = !scheduleEnabled || result.points.length <= 30;
  const scheduleY = frame.y + 4;
  const scaleBarY = scheduleY + scheduleHeight + 4.5;
  const mapBottom = scaleBarY + 14;
  const mapTop = frame.y + frame.height - 8;
  const offsetXmm = Number.isFinite(Number(placement.xMm)) ? Number(placement.xMm) : 0;
  const offsetYmm = Number.isFinite(Number(placement.yMm)) ? Number(placement.yMm) : 0;
  const available = { width: frame.width - 16, height: mapTop - mapBottom };
  const groundWidth = (maxE - minE) * unitToMetres;
  const groundHeight = (maxN - minN) * unitToMetres;
  const drawnWidthMm = groundWidth * 1000 / denominator;
  const drawnHeightMm = groundHeight * 1000 / denominator;
  const mapCenter = {
    x: frame.x + frame.width / 2 + offsetXmm,
    y: (mapBottom + mapTop) / 2 + offsetYmm
  };
  const drawingBounds = {
    left: mapCenter.x - drawnWidthMm / 2,
    right: mapCenter.x + drawnWidthMm / 2,
    bottom: mapCenter.y - drawnHeightMm / 2,
    top: mapCenter.y + drawnHeightMm / 2
  };
  const xFits = drawingBounds.left >= frame.x + 8 - 1e-8 &&
    drawingBounds.right <= frame.x + frame.width - 8 + 1e-8;
  const yFits = drawingBounds.bottom >= mapBottom - 1e-8 &&
    drawingBounds.top <= mapTop + 1e-8;
  const fit = {
    fits: xFits && yFits && scheduleFits && available.height > 0,
    xFits, yFits, scheduleFits,
    drawnWidthMm, drawnHeightMm,
    availableWidthMm: available.width,
    availableHeightMm: available.height,
    offsetXmm, offsetYmm,
    drawingBounds
  };
  const centerE = (minE + maxE) / 2;
  const centerN = (minN + maxN) / 2;
  const projectToPage = point => ({
    x: mapCenter.x + (Number(point.easting) - centerE) * unitToMmAtScale,
    y: mapCenter.y + (Number(point.northing) - centerN) * unitToMmAtScale
  });
  const normalizedDetails = normalizeDetails(details);
  const commands = [];

  // The page and its two-line border are all defined in physical millimetres.
  commands.push({ type: 'rect', x: 5, y: 5, width: page.width - 10, height: page.height - 10, stroke: template.borderColor, lineWidth: template.outerBorderWidth });
  commands.push({ type: 'rect', x: 8, y: 8, width: page.width - 16, height: page.height - 16, stroke: template.borderColor, lineWidth: template.innerBorderWidth });
  const location = [normalizedDetails.locality, normalizedDetails.lga, normalizedDetails.state].filter(Boolean).join(', ');
  addText(commands, page.width / 2, page.height - 15, String(planTitle || 'SURVEY PLAN').trim().toUpperCase(), template.titleFontSize, { bold: true, align: 'center', color: template.borderColor });
  addText(commands, page.width / 2, page.height - 22, 'PLAN SHOWING PROPERTY', 6.5, { align: 'center', color: template.borderColor });
  addText(commands, page.width / 2, page.height - 29, normalizedDetails.propertyOwner ? 'SAID TO BELONG TO ' + normalizedDetails.propertyOwner.toUpperCase() : 'PROPERTY OWNER: NOT SPECIFIED', 6.2, { bold: true, align: 'center' });
  addText(commands, page.width / 2, page.height - 36, location ? 'OFF ' + location.toUpperCase() : 'LOCATION DETAILS TO BE ENTERED', 5.8, { align: 'center' });
  addText(commands, page.width / 2, page.height - 43, 'SCALE 1:' + denominator + '   |   GRID AREA: ' + fmt(result.area, 3) + ' ' + (result.areaUnit ?? (unit === 'm' ? 'SQ. MTS.' : 'SQ. FT.')), 5.8, { bold: true, align: 'center', color: template.borderColor });

  commands.push({ type: 'rect', x: frame.x, y: frame.y, width: frame.width, height: frame.height, stroke: template.borderColor, lineWidth: template.frameBorderWidth });

  // Fixed sheet furniture that drawing content must not cover.
  const northX = page.width / 2;
  const northY = page.height - 66;
  const reservedBoxes = [{ id: 'north-arrow', left: northX - 5, right: northX + 5, bottom: northY - 6.8, top: northY + 12 }];

  // Coordinate grid: light crosses at round Easting/Northing values with labelled margins,
  // so the sheet shows true grid values. Spacing follows the scale (25-70 mm on paper).
  let gridInterval = null;
  if (showCoordinateGrid === true) {
    const region = { left: frame.x + 8, right: frame.x + frame.width - 8, bottom: mapBottom, top: mapTop };
    const mmPerUnit = unitToMmAtScale;
    for (let exponent = -3; exponent <= 7 && gridInterval === null; exponent += 1) {
      for (const step of [1, 2, 5]) {
        const candidate = step * 10 ** exponent;
        if (candidate * mmPerUnit >= 25) { gridInterval = candidate; break; }
      }
    }
    if (gridInterval !== null && region.right > region.left && region.top > region.bottom) {
      const decimals = Math.max(0, -Math.floor(Math.log10(gridInterval) + 1e-9));
      const toE = x => centerE + (x - mapCenter.x) / mmPerUnit;
      const toN = y => centerN + (y - mapCenter.y) / mmPerUnit;
      const toX = e => mapCenter.x + (e - centerE) * mmPerUnit;
      const toY = n => mapCenter.y + (n - centerN) * mmPerUnit;
      const firstE = Math.ceil((toE(region.left) + 1e-9) / gridInterval) * gridInterval;
      const firstN = Math.ceil((toN(region.bottom) + 1e-9) / gridInterval) * gridInterval;
      const eastings = [], northings = [];
      for (let e = firstE; toX(e) <= region.right + 1e-9 && eastings.length < 40; e += gridInterval) eastings.push(Math.round(e / gridInterval) * gridInterval);
      for (let n = firstN; toY(n) <= region.top + 1e-9 && northings.length < 40; n += gridInterval) northings.push(Math.round(n / gridInterval) * gridInterval);
      const arm = 1.8;
      const gridColor = '#8da2ad';
      const inReserved = (x, y, pad = 2) => reservedBoxes.some(box => x >= box.left - pad && x <= box.right + pad && y >= box.bottom - pad && y <= box.top + pad);
      for (const e of eastings) for (const n of northings) {
        const x = toX(e), y = toY(n);
        if (x - arm < region.left || x + arm > region.right || y - arm < region.bottom || y + arm > region.top || inReserved(x, y, arm + 1)) continue;
        commands.push({ type: 'line', x1: x - arm, y1: y, x2: x + arm, y2: y, stroke: gridColor, lineWidth: 0.12 });
        commands.push({ type: 'line', x1: x, y1: y - arm, x2: x, y2: y + arm, stroke: gridColor, lineWidth: 0.12 });
      }
      const label = (value, suffix) => value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false }) + suffix;
      for (const e of eastings) {
        const x = toX(e);
        if (x < region.left + 6 || x > region.right - 6 || inReserved(x, region.top + 2.5, 8)) continue;
        addText(commands, x, region.top + 2.2, label(e, ' E'), 4.2, { align: 'center', color: '#5d7480' });
        commands.push({ type: 'line', x1: x, y1: region.top, x2: x, y2: region.top + 1.2, stroke: gridColor, lineWidth: 0.12 });
      }
      for (const n of northings) {
        const y = toY(n);
        if (y < region.bottom + 6 || y > region.top - 6) continue;
        addText(commands, region.left - 2.4, y, label(n, ' N'), 4.2, { align: 'center', color: '#5d7480', rotation: 90 });
        commands.push({ type: 'line', x1: region.left - 1.2, y1: y, x2: region.left, y2: y, stroke: gridColor, lineWidth: 0.12 });
      }
    }
  }

  // Coordinate-to-paper conversion is fixed by the selected scale. It is never auto-fitted.
  const parcelPagePoints = result.points.map(projectToPage);
  commands.push({ type: 'polyline', points: [...parcelPagePoints, parcelPagePoints[0]], stroke: COLORS.blue, lineWidth: 0.55, fill: null });
  const labelFrame = { x: frame.x + 2, y: mapBottom + 1, width: frame.width - 4, height: Math.max(1, mapTop - mapBottom - 2) };
  const parcelSegments = parcelPagePoints.map((point, index) => ({ start: point, end: parcelPagePoints[(index + 1) % parcelPagePoints.length] }));
  const occupiedLabelBoxes = reservedBoxes.map(({ left, right, bottom, top }) => ({ left, right, bottom, top }));
  let unresolvedLabelCount = 0;
  const labelCandidates = (x, y, radius) => [
    { x, y: y + radius, align: 'center' }, { x: x + radius, y, align: 'left' },
    { x, y: y - radius, align: 'center' }, { x: x - radius, y, align: 'right' },
    { x: x + radius, y: y + radius, align: 'left' }, { x: x - radius, y: y + radius, align: 'right' },
    { x: x + radius, y: y - radius, align: 'left' }, { x: x - radius, y: y - radius, align: 'right' }
  ];
  parcelPagePoints.forEach((point, index) => {
    const source = result.points[index];
    commands.push({ type: 'circle', x: point.x, y: point.y, radius: 0.85, stroke: COLORS.blue, fill: COLORS.white, lineWidth: 0.35 });
    const beacon = String(source.beaconId || source.id || ('P' + (index + 1)));
    if (!addPlacedLabel(commands, occupiedLabelBoxes, labelFrame, labelCandidates(point.x, point.y, 3.4), beacon, 5.2, { bold: true, color: COLORS.blue }, parcelSegments)) unresolvedLabelCount += 1;
    const next = parcelPagePoints[(index + 1) % parcelPagePoints.length];
    const segment = result.segments[index];
    const dx = next.x - point.x, dy = next.y - point.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length, ny = dx / length;
    const midX = (point.x + next.x) / 2, midY = (point.y + next.y) / 2;
    const offsets = [3.2, -3.2, 5.2, -5.2, 7.2, -7.2, 9.2, -9.2];
    const distanceCandidates = offsets.map(offset => ({ x: midX + nx * offset, y: midY + ny * offset, align: 'center' }));
    if (!addPlacedLabel(commands, occupiedLabelBoxes, labelFrame, distanceCandidates, fmt(segment.distance, 2) + ' ' + unit, 4.7, { color: COLORS.ink }, parcelSegments)) unresolvedLabelCount += 1;
    const bearingCandidates = offsets.map(offset => ({ x: midX + nx * offset, y: midY + ny * offset - 2.5, align: 'center' }));
    if (!addPlacedLabel(commands, occupiedLabelBoxes, labelFrame, bearingCandidates, segment.quadrantBearing ?? '', 4.1, { color: COLORS.muted })) unresolvedLabelCount += 1;
  });

  fit.labelsFit = unresolvedLabelCount === 0;
  fit.fits = fit.fits && fit.labelsFit;

  // Parcel lines, contextual linework and label anchors must clear the north arrow.
  const drawingSegments = [...parcelSegments];
  validAnnotations.forEach(annotation => {
    if (annotation.kind === 'line') {
      drawingSegments.push({ start: projectToPage(annotation.start), end: projectToPage(annotation.end) });
    } else if (annotation.kind === 'polyline') {
      const pagePoints = annotation.vertices.map(projectToPage);
      pagePoints.slice(1).forEach((point, index) => drawingSegments.push({ start: pagePoints[index], end: point }));
    } else if (annotation.kind === 'label') {
      const anchor = projectToPage(annotation.anchor);
      const box = rotatedTextBox(anchor, annotation.label, annotationTextSizePt(annotation), annotation.rotationDeg);
      if (box) box.corners.forEach((corner, index) => drawingSegments.push({ start: corner, end: box.corners[(index + 1) % 4] }));
      else drawingSegments.push({ start: anchor, end: anchor });
    }
  });
  fit.reservedAreasClear = !drawingSegments.some(segment =>
    reservedBoxes.some(box => segmentIntersectsBox(segment.start, segment.end, box))
  );
  fit.fits = fit.fits && fit.reservedAreasClear;

  if (scheduleGroupCount && scheduleFits) {
    const scheduleWidth = frame.width - 16;
    const groupWidth = scheduleWidth / scheduleGroupCount;
    const rowHeight = 3.4;
    for (let groupIndex = 0; groupIndex < scheduleGroupCount; groupIndex += 1) {
      const groupX = frame.x + 8 + groupIndex * groupWidth;
      const groupPoints = result.points.slice(groupIndex * scheduleRows, (groupIndex + 1) * scheduleRows);
      commands.push({ type: 'rect', x: groupX, y: scheduleY, width: groupWidth, height: scheduleHeight, stroke: template.borderColor, lineWidth: 0.16 });
      const colX = [groupX + 1.5, groupX + groupWidth * 0.31, groupX + groupWidth * 0.65];
      commands.push({ type: 'line', x1: groupX, y1: scheduleY + scheduleHeight - 5, x2: groupX + groupWidth, y2: scheduleY + scheduleHeight - 5, stroke: template.borderColor, lineWidth: 0.14 });
      addText(commands, colX[0], scheduleY + scheduleHeight - 3.7, 'BEACON', 4.1, { bold: true, color: template.borderColor });
      addText(commands, colX[1], scheduleY + scheduleHeight - 3.7, 'EASTING (' + unit + ')', 4.1, { bold: true, color: template.borderColor });
      addText(commands, colX[2], scheduleY + scheduleHeight - 3.7, 'NORTHING (' + unit + ')', 4.1, { bold: true, color: template.borderColor });
      groupPoints.forEach((point, rowIndex) => {
        const y = scheduleY + scheduleHeight - 8.2 - rowIndex * rowHeight;
        addText(commands, colX[0], y, String(point.beaconId || point.id), 4.2);
        addText(commands, colX[1], y, fmt(point.easting, 3), 4.2);
        addText(commands, colX[2], y, fmt(point.northing, 3), 4.2);
      });
    }
  }

  addAnnotationCommands(commands, validAnnotations, layers, projectToPage);

  // Grid-north indicator (its zone is reserved above).
  addText(commands, northX, northY + 10, 'N', 7, { bold: true, align: 'center', color: COLORS.blue });
  commands.push({ type: 'line', x1: northX, y1: northY - 3, x2: northX, y2: northY + 7, stroke: COLORS.blue, lineWidth: 0.65 });
  commands.push({ type: 'line', x1: northX, y1: northY + 7, x2: northX - 1.8, y2: northY + 3, stroke: COLORS.blue, lineWidth: 0.65 });
  commands.push({ type: 'line', x1: northX, y1: northY + 7, x2: northX + 1.8, y2: northY + 3, stroke: COLORS.blue, lineWidth: 0.65 });
  addText(commands, northX, northY - 6, 'GRID NORTH', 4.2, { align: 'center', color: COLORS.muted });

  const barGroundMetres = niceScaleBarDistance(Math.min(30, frame.width / 7) * denominator / 1000);
  const barLength = barGroundMetres * 1000 / denominator;
  const barX = frame.x + 8;
  const barY = scaleBarY;
  const half = barLength / 2;
  commands.push({ type: 'rect', x: barX, y: barY, width: half, height: 2.2, fill: COLORS.blue, stroke: COLORS.blue, lineWidth: 0.2 });
  commands.push({ type: 'rect', x: barX + half, y: barY, width: half, height: 2.2, fill: COLORS.white, stroke: COLORS.blue, lineWidth: 0.2 });
  addText(commands, barX, barY + 4.5, '0', 4.8);
  addText(commands, barX + barLength, barY + 4.5, fmt(barGroundMetres, barGroundMetres < 10 ? 1 : 0) + ' m', 4.8, { align: 'right' });
  addText(commands, barX, barY + 10.5, 'GRAPHICAL SCALE', 4.5, { color: COLORS.muted });
  addText(commands, barX + 38, barY + 4.5, 'SCALE 1:' + denominator, 6, { bold: true });

  const block = { x: 8, y: 8, width: page.width - 16, height: template.titleBlockHeight };
  const splitY = block.y + block.height * 0.55;
  const leftEdge = block.x + block.width * 0.46;
  const rightEdge = block.x + block.width * 0.68;
  commands.push({ type: 'rect', ...block, stroke: template.borderColor, lineWidth: template.frameBorderWidth + 0.06 });
  const hasContactRows = [normalizedDetails.surveyorAddress, normalizedDetails.surveyorPhone, normalizedDetails.surveyorEmail].some(Boolean);
  commands.push({ type: 'line', x1: hasContactRows ? leftEdge : block.x, y1: splitY, x2: block.x + block.width, y2: splitY, stroke: template.borderColor, lineWidth: 0.2 });
  [leftEdge, rightEdge].forEach(x => commands.push({ type: 'line', x1: x, y1: block.y, x2: x, y2: block.y + block.height, stroke: template.borderColor, lineWidth: 0.2 }));
  const topY = block.y + block.height * 0.77;
  const bottomY = block.y + block.height * 0.22;
  const contactFont = 3.4;
  const maxContactChars = Math.max(10, Math.floor((leftEdge - block.x - 4) / (contactFont * 0.62 * 0.3528)));
  const contactLines = [];
  if (normalizedDetails.surveyorAddress) contactLines.push(...wrapTitleBlockText('ADDRESS: ' + normalizedDetails.surveyorAddress, maxContactChars));
  const reach = [normalizedDetails.surveyorPhone && 'TEL: ' + normalizedDetails.surveyorPhone, normalizedDetails.surveyorEmail && 'EMAIL: ' + normalizedDetails.surveyorEmail].filter(Boolean);
  if (reach.length) contactLines.push(...wrapTitleBlockText(reach.join('   '), maxContactChars));
  const contactShown = contactLines.slice(0, 3);
  if (contactLines.length > 3) contactShown[2] = contactShown[2].slice(0, Math.max(0, maxContactChars - 1)) + '…';
  const locationText = [normalizedDetails.locality, normalizedDetails.lga, normalizedDetails.state].filter(Boolean).join(', ') || 'TO BE COMPLETED';
  if (!contactShown.length) {
    // Original two-row layout, unchanged when no surveyor contact details are entered.
    addText(commands, block.x + 2, topY, 'SURVEYOR: ' + (normalizedDetails.surveyorName || 'TO BE COMPLETED'), 4.8, { bold: true });
    addText(commands, block.x + 2, topY - 4.2, 'REGISTRATION NO: ' + (normalizedDetails.surveyorRegistration || 'TO BE VERIFIED'), 4.1);
    addText(commands, block.x + 2, bottomY, 'PROPERTY OWNER: ' + (normalizedDetails.propertyOwner || 'NOT SPECIFIED'), 4.2);
    addText(commands, block.x + 2, bottomY - 4.2, 'LOCATION: ' + locationText, 4.1);
  } else {
    // Optional contact details: the left cell becomes one column of rows (no split line through it).
    const rows = [
      ['SURVEYOR: ' + (normalizedDetails.surveyorName || 'TO BE COMPLETED'), 4.6, true],
      ['REGISTRATION NO: ' + (normalizedDetails.surveyorRegistration || 'TO BE VERIFIED'), 3.8, false],
      ...contactShown.map(line => [line, contactFont, false]),
      ['PROPERTY OWNER: ' + (normalizedDetails.propertyOwner || 'NOT SPECIFIED'), 3.8, false],
      ['LOCATION: ' + locationText, 3.8, false]
    ];
    const firstY = block.y + block.height - 5;
    const lastY = block.y + 6.2;
    const step = Math.min(4.4, (firstY - lastY) / (rows.length - 1));
    rows.forEach(([text, size, bold], index) => addText(commands, block.x + 2, firstY - index * step, text, size, bold ? { bold: true } : {}));
  }
  addText(commands, leftEdge + 2, topY, 'PLAN NO.', 4.2, { bold: true });
  addText(commands, leftEdge + 2, bottomY, normalizedDetails.planNumber || 'TO BE ASSIGNED', 4.5, { bold: true });
  addText(commands, rightEdge + 2, topY, 'DRAFT COPY', 4.6, { bold: true, align: 'center', color: template.borderColor });
  addText(commands, rightEdge + 2, bottomY, 'FOR PROFESSIONAL REVIEW', 3.8, { align: 'center' });
  addText(commands, block.x + 2, block.y + 1.5, 'DATE: ' + (normalizedDetails.surveyDate || 'NOT SPECIFIED') + '  |  SCALE 1:' + denominator + '  |  GRID AREA: ' + fmt(result.area, 2) + ' ' + (result.areaUnit ?? (unit === 'm' ? 'm²' : 'ft²')), 3.9, { color: COLORS.muted });
  addText(commands, block.x + block.width - 2, block.y + 1.5, 'CRS: ' + crs + (crsConfirmed ? ' (CONFIRMED)' : ' (UNCONFIRMED)'), 3.8, { align: 'right', color: COLORS.muted });
  if (String(scaleFactorNote || '').trim()) addText(commands, page.width / 2, block.y + block.height + 2, 'SCALE FACTOR / VECTOR NOTE: ' + scaleFactorNote, 4, { align: 'center', color: COLORS.muted });
  addText(commands, page.width / 2, block.y + block.height + 5.5, 'DRAFT - NOT FOR LODGEMENT OR CERTIFICATION', 4.2, { bold: true, align: 'center', color: template.borderColor });

  for (const item of safeSheetText) {
    commands.push({ type: 'sheetText', ...item });
  }

  return {
    pageSize,
    page,
    textObstacles: [
      { id: 'title-block', label: 'Survey plan title block', bounds: { left: block.x, right: block.x + block.width, bottom: page.height - block.y - block.height, top: page.height - block.y } },
      ...textObstaclesFromCommands(commands)
    ],
    layers: normalizeDrawingLayers(layers),
    templateId,
    template,
    planTitle: String(planTitle || 'SURVEY PLAN'),
    scaleFactorNote: String(scaleFactorNote || ''),
    includeCoordinateSchedule: scheduleEnabled,
    schedule: { enabled: scheduleEnabled, groups: scheduleGroupCount, rowsPerGroup: scheduleRows, fits: scheduleFits, heightMm: scheduleHeight },
    annotationLayout: { labelsPlaced: result.points.length * 3 - unresolvedLabelCount, labelsExpected: result.points.length * 3, unresolvedLabels: unresolvedLabelCount, collisionAware: true, occupiedLabelBoxes },
    placement: { xMm: offsetXmm, yMm: offsetYmm },
    gridInterval,
    scale: denominator,
    unit,
    crs,
    crsConfirmed,
    result,
    fit,
    frame,
    parcelPagePoints,
    commands,
    details: normalizedDetails
  };
}

export function renderSurveyPlanSvg(model) {
  const { page, commands } = model;
  const dashAttribute = dash => dash === 'dotted' ? ' stroke-dasharray="0.6 1.4"' : dash === 'dashed' ? ' stroke-dasharray="3 2"' : '';
  const nodes = commands.map(command => {
    if (command.type === 'rect') {
      const y = page.height - Number(command.y) - Number(command.height);
      return '<rect x="' + svgNumber(command.x) + '" y="' + svgNumber(y) + '" width="' + svgNumber(command.width) + '" height="' + svgNumber(command.height) + '" fill="' + svgAttribute(command.fill ?? 'none') + '" stroke="' + svgAttribute(command.stroke ?? 'none') + '" stroke-width="' + svgNumber(command.lineWidth ?? 0.2) + '"/>';
    }
    if (command.type === 'line') {
      return '<line x1="' + svgNumber(command.x1) + '" y1="' + svgNumber(page.height - Number(command.y1)) + '" x2="' + svgNumber(command.x2) + '" y2="' + svgNumber(page.height - Number(command.y2)) + '" stroke="' + svgAttribute(command.stroke) + '" stroke-width="' + svgNumber(command.lineWidth) + '"' + dashAttribute(command.dash) + '/>';
    }
    if (command.type === 'polyline') {
      const pts = command.points.map(point => svgNumber(point.x) + ',' + svgNumber(page.height - Number(point.y))).join(' ');
      return '<polyline points="' + pts + '" fill="none" stroke="' + svgAttribute(command.stroke) + '" stroke-width="' + svgNumber(command.lineWidth) + '" stroke-linejoin="round"' + dashAttribute(command.dash) + '/>';
    }
    if (command.type === 'circle') {
      return '<circle cx="' + svgNumber(command.x) + '" cy="' + svgNumber(page.height - Number(command.y)) + '" r="' + svgNumber(command.radius) + '" fill="' + svgAttribute(command.fill ?? 'none') + '" stroke="' + svgAttribute(command.stroke ?? 'none') + '" stroke-width="' + svgNumber(command.lineWidth ?? 0.2) + '"/>';
    }
    if (command.type === 'sheetText') {
      const anchor = command.align === 'center' ? 'middle' : command.align === 'right' ? 'end' : 'start';
      const x = svgNumber(command.xMm);
      const y = svgNumber(page.height - Number(command.yMm));
      const transform = 'rotate(' + svgNumber(-Number(command.rotationDeg || 0)) + ' ' + x + ' ' + y + ')';
      return '<text data-sheet-text-id="' + svgAttribute(command.id) + '" x="' + x + '" y="' + y + '" text-anchor="' + anchor + '" font-family="' + svgAttribute(command.fontFamily || 'Arial, sans-serif') + '" font-size="' + svgNumber(command.fontSizeMm || 3) + '" font-weight="' + (command.bold ? '700' : '400') + '" font-style="' + (command.italic ? 'italic' : 'normal') + '" fill="' + svgAttribute(command.color || COLORS.ink) + '" transform="' + transform + '">' + escapeXml(command.text) + '</text>';
    }
    if (command.type === 'text') {
      const anchor = command.align === 'center' ? 'middle' : command.align === 'right' ? 'end' : 'start';
      const sizeMm = Number(command.size) * 25.4 / 72;
      const tx = svgNumber(command.x), ty = svgNumber(page.height - Number(command.y));
      const rotate = Number(command.rotation) ? ' transform="rotate(' + svgNumber(-Number(command.rotation)) + ' ' + tx + ' ' + ty + ')"' : '';
      return '<text x="' + tx + '" y="' + ty + '" text-anchor="' + anchor + '" font-family="Arial, sans-serif" font-size="' + svgNumber(sizeMm) + '" font-weight="' + (command.bold ? '700' : '400') + '"' + (command.underline ? ' text-decoration="underline"' : '') + ' fill="' + svgAttribute(command.color) + '"' + rotate + '>' + escapeXml(command.text) + '</text>';
    }
    return '';
  }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + svgNumber(page.width) + 'mm" height="' + svgNumber(page.height) + 'mm" viewBox="0 0 ' + svgNumber(page.width) + ' ' + svgNumber(page.height) + '">' + nodes + '</svg>';
}

// The PDF uses the standard Helvetica fonts with WinAnsi encoding. That covers
// ASCII, Latin-1 (e.g. é, ñ, °, ²) and the Windows-1252 punctuation block, but not
// letters such as the Yoruba under-dot vowels. Characters outside it are never
// dropped silently: they are replaced by their base letter (or "?") and reported
// through describePdfTextLoss() so the person can decide before exporting.
const WIN_ANSI_EXTRA = new Map([
  ['€', 0x80], ['‚', 0x82], ['ƒ', 0x83], ['„', 0x84], ['…', 0x85], ['†', 0x86], ['‡', 0x87],
  ['ˆ', 0x88], ['‰', 0x89], ['Š', 0x8a], ['‹', 0x8b], ['Œ', 0x8c], ['Ž', 0x8e], ['‘', 0x91],
  ['’', 0x92], ['“', 0x93], ['”', 0x94], ['•', 0x95], ['–', 0x96], ['—', 0x97], ['˜', 0x98],
  ['™', 0x99], ['š', 0x9a], ['›', 0x9b], ['œ', 0x9c], ['ž', 0x9e], ['Ÿ', 0x9f]
]);

export function encodePdfText(value) {
  const input = String(value ?? '').replace(/[\r\n\t]/g, ' ').normalize('NFC');
  let literal = '';
  let printed = '';
  let length = 0;
  const replaced = [];
  const emit = byte => {
    length += 1;
    if (byte === 0x5c || byte === 0x28 || byte === 0x29) literal += '\\' + String.fromCharCode(byte);
    else if (byte >= 0x20 && byte <= 0x7e) literal += String.fromCharCode(byte);
    else literal += '\\' + byte.toString(8).padStart(3, '0');
  };
  for (const character of input) {
    const code = character.codePointAt(0);
    let byte = null;
    let shown = character;
    if (character === '′') { byte = 0x27; shown = "'"; }
    else if (character === '″') { byte = 0x22; shown = '"'; }
    else if (code >= 0x20 && code <= 0x7e) byte = code;
    else if (code >= 0xa0 && code <= 0xff) byte = code;
    else if (WIN_ANSI_EXTRA.has(character)) byte = WIN_ANSI_EXTRA.get(character);

    if (byte !== null) {
      emit(byte);
      printed += shown;
      continue;
    }
    if (code >= 0x300 && code <= 0x36f) {
      replaced.push(character);
      continue;
    }
    const base = character.normalize('NFD').replace(/[̀-ͯ]/g, '');
    replaced.push(character);
    if (base && base !== character && /^[\x20-\x7e]+$/.test(base)) {
      for (const letter of base) emit(letter.charCodeAt(0));
      printed += base;
    } else {
      emit(0x3f);
      printed += '?';
    }
  }
  return { literal: '(' + literal + ')', length, printed, replaced };
}

// Which PDF font style a text command uses: F1 regular, F2 bold, F3 italic, F4 bold italic.
function pdfFontKey(command) {
  const bold = Boolean(command.bold);
  const italic = command.type === 'sheetText' && Boolean(command.italic);
  return bold ? (italic ? 'F4' : 'F2') : (italic ? 'F3' : 'F1');
}

function embeddedFontFor(fonts, key) {
  return key === 'F1' ? fonts?.regular : key === 'F2' ? fonts?.bold : null;
}

export function describePdfTextLoss(model, options = {}) {
  const losses = [];
  const seen = new Set();
  for (const command of model?.commands ?? []) {
    if (command.type !== 'text' && command.type !== 'sheetText') continue;
    const original = String(command.text);
    const font = embeddedFontFor(options.fonts, pdfFontKey(command));
    let lost;
    if (font) {
      const encoded = encodeEmbeddedText(font, original);
      if (!encoded.missing.length) continue;
      lost = { original, printed: original.split('').map(character => encoded.missing.includes(character) ? '\u25A1' : character).join(''), characters: [...new Set(encoded.missing)] };
    } else {
      const encoded = encodePdfText(original);
      if (!encoded.replaced.length) continue;
      lost = { original, printed: encoded.printed, characters: [...new Set(encoded.replaced)] };
    }
    if (seen.has(original)) continue;
    seen.add(original);
    losses.push(lost);
  }
  return losses;
}

function pdfColor(hex, stroke = false) {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16) / 255);
  return channels.map(channel => fmt(channel, 4)).join(' ') + (stroke ? ' RG' : ' rg');
}

function pdfNumber(value) {
  return fmt(value, 4).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

export function buildSurveyPlanPdf(model, options = {}) {
  const fonts = options.fonts ?? {};
  const usedGlyphs = { F1: new Map(), F2: new Map() };
  // Text run for one PDF font: an embedded Unicode font when supplied, otherwise Helvetica/WinAnsi.
  const shapeText = (key, text, size) => {
    const font = embeddedFontFor(fonts, key);
    if (font) {
      const encoded = encodeEmbeddedText(font, text);
      encoded.glyphs.forEach((codePoint, glyph) => usedGlyphs[key].set(glyph, codePoint));
      return { operand: encoded.operand, width: encoded.width * size / 1000 };
    }
    const encoded = encodePdfText(text);
    return { operand: encoded.literal, width: helveticaTextWidth(text, size, key === 'F2' || key === 'F4') };
  };
  if (model?.fit?.reservedAreasClear === false) throw new Error('Drawing content overlaps the north arrow. Move the plan with the placement offsets, choose a different scale, or use a larger sheet before exporting.');
  if (!model?.fit?.fits) throw new Error('The selected parcel and annotations do not fit this sheet at the chosen scale. Select a larger sheet or a smaller plotted scale.');
  if ((model.annotationLayout?.unresolvedLabels ?? 0) > 0) throw new Error('Some parcel labels could not be placed without collisions. Choose A3, use a smaller plotted scale, or adjust the parcel placement before exporting.');
  const mmToPt = 72 / 25.4;
  const commands = [];
  const circleK = 0.5522847498;
  for (const item of model.commands) {
    if (item.type === 'rect') {
      const x = item.x * mmToPt;
      const y = item.y * mmToPt;
      const w = item.width * mmToPt;
      const h = item.height * mmToPt;
      commands.push('q', pdfNumber(item.lineWidth * mmToPt) + ' w');
      if (item.stroke) commands.push(pdfColor(item.stroke, true));
      if (item.fill) commands.push(pdfColor(item.fill));
      commands.push(pdfNumber(x) + ' ' + pdfNumber(y) + ' ' + pdfNumber(w) + ' ' + pdfNumber(h) + ' re');
      commands.push(item.fill && item.stroke ? 'B' : item.fill ? 'f' : 'S', 'Q');
    } else if (item.type === 'line') {
      commands.push('q', pdfNumber(item.lineWidth * mmToPt) + ' w', pdfColor(item.stroke, true));
      commands.push(item.dash === 'dotted' ? '[1 2] 0 d' : item.dash === 'dashed' ? '[4 2] 0 d' : '[] 0 d');
      commands.push(pdfNumber(item.x1 * mmToPt) + ' ' + pdfNumber(item.y1 * mmToPt) + ' m ' + pdfNumber(item.x2 * mmToPt) + ' ' + pdfNumber(item.y2 * mmToPt) + ' l S', 'Q');
    } else if (item.type === 'polyline') {
      if (item.points.length < 2) continue;
      commands.push('q', pdfNumber(item.lineWidth * mmToPt) + ' w', pdfColor(item.stroke, true));
      commands.push(pdfNumber(item.points[0].x * mmToPt) + ' ' + pdfNumber(item.points[0].y * mmToPt) + ' m');
      item.points.slice(1).forEach(point => commands.push(pdfNumber(point.x * mmToPt) + ' ' + pdfNumber(point.y * mmToPt) + ' l'));
      commands.push(item.dash === 'dotted' ? '[1 2] 0 d' : item.dash === 'dashed' ? '[4 2] 0 d' : '[] 0 d');
      commands.push('S', 'Q');
    } else if (item.type === 'circle') {
      const x = item.x * mmToPt;
      const y = item.y * mmToPt;
      const r = item.radius * mmToPt;
      const k = r * circleK;
      commands.push('q', pdfNumber(item.lineWidth * mmToPt) + ' w');
      if (item.stroke) commands.push(pdfColor(item.stroke, true));
      if (item.fill) commands.push(pdfColor(item.fill));
      commands.push(
        pdfNumber(x + r) + ' ' + pdfNumber(y) + ' m ' +
        pdfNumber(x + r) + ' ' + pdfNumber(y + k) + ' ' + pdfNumber(x + k) + ' ' + pdfNumber(y + r) + ' ' + pdfNumber(x) + ' ' + pdfNumber(y + r) + ' c ' +
        pdfNumber(x - k) + ' ' + pdfNumber(y + r) + ' ' + pdfNumber(x - r) + ' ' + pdfNumber(y + k) + ' ' + pdfNumber(x - r) + ' ' + pdfNumber(y) + ' c ' +
        pdfNumber(x - r) + ' ' + pdfNumber(y - k) + ' ' + pdfNumber(x - k) + ' ' + pdfNumber(y - r) + ' ' + pdfNumber(x) + ' ' + pdfNumber(y - r) + ' c ' +
        pdfNumber(x + k) + ' ' + pdfNumber(y - r) + ' ' + pdfNumber(x + r) + ' ' + pdfNumber(y - k) + ' ' + pdfNumber(x + r) + ' ' + pdfNumber(y) + ' c'
      );
      commands.push(item.fill && item.stroke ? 'B' : item.fill ? 'f' : 'S', 'Q');
    } else if (item.type === 'sheetText') {
      const font = pdfFontKey(item);
      const size = Number(item.fontSizeMm || 3) * mmToPt;
      const run = shapeText(font, item.text, size);
      const safe = run.operand;
      const width = run.width;
      const x = item.align === 'center' ? Number(item.xMm) * mmToPt - width / 2 : item.align === 'right' ? Number(item.xMm) * mmToPt - width : Number(item.xMm) * mmToPt;
      const y = (model.page.height - Number(item.yMm)) * mmToPt;
      const angle = Number(item.rotationDeg || 0) * Math.PI / 180;
      const c = Math.cos(angle), s = Math.sin(angle);
      commands.push('BT', '/' + font + ' ' + pdfNumber(size) + ' Tf', pdfColor(item.color || COLORS.ink));
      commands.push(pdfNumber(c) + ' ' + pdfNumber(s) + ' ' + pdfNumber(-s) + ' ' + pdfNumber(c) + ' ' + pdfNumber(x) + ' ' + pdfNumber(y) + ' Tm', safe + ' Tj', 'ET');
    } else if (item.type === 'text') {
      const font = pdfFontKey(item);
      const size = item.size;
      const run = shapeText(font, item.text, size);
      const safe = run.operand;
      const approximateWidth = run.width;
      const shift = item.align === 'center' ? approximateWidth / 2 : item.align === 'right' ? approximateWidth : 0;
      commands.push('BT', '/' + font + ' ' + pdfNumber(size) + ' Tf', pdfColor(item.color));
      if (Number(item.rotation)) {
        const angle = Number(item.rotation) * Math.PI / 180;
        const c = Math.cos(angle), s = Math.sin(angle);
        // Alignment shift runs along the rotated baseline.
        const ox = item.x * mmToPt - shift * c, oy = item.y * mmToPt - shift * s;
        commands.push(pdfNumber(c) + ' ' + pdfNumber(s) + ' ' + pdfNumber(-s) + ' ' + pdfNumber(c) + ' ' + pdfNumber(ox) + ' ' + pdfNumber(oy) + ' Tm', safe + ' Tj', 'ET');
      } else {
        commands.push(pdfNumber(item.x * mmToPt - shift) + ' ' + pdfNumber(item.y * mmToPt) + ' Td', safe + ' Tj', 'ET');
      }
      if (item.underline === true) {
        const angle = Number(item.rotation || 0) * Math.PI / 180;
        const c = Math.cos(angle), s = Math.sin(angle);
        const sx = item.x * mmToPt - shift * c, sy = item.y * mmToPt - shift * s;
        const drop = size * 0.14;
        const ux = sx + drop * s, uy = sy - drop * c;
        commands.push('q', pdfNumber(Math.max(0.2, size * 0.05)) + ' w', pdfColor(item.color, true),
          pdfNumber(ux) + ' ' + pdfNumber(uy) + ' m ' + pdfNumber(ux + approximateWidth * c) + ' ' + pdfNumber(uy + approximateWidth * s) + ' l S', 'Q');
      }
    }
  }
  const encoder = new TextEncoder();
  const stream = commands.join('\n') + '\n';
  const streamBytes = encoder.encode(stream);
  const pageWidth = model.page.width * mmToPt;
  const pageHeight = model.page.height * mmToPt;
  const helvetica = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'];
  const fontObjects = helvetica.map(name => ({ body: '<< /Type /Font /Subtype /Type1 /BaseFont /' + name + ' /Encoding /WinAnsiEncoding >>' }));
  const extraObjects = [];
  ['F1', 'F2'].forEach((key, index) => {
    const font = embeddedFontFor(fonts, key);
    if (!font) return;
    const built = buildEmbeddedFontObjects(font, usedGlyphs[key], 9 + extraObjects.length);
    fontObjects[index] = { body: built.type0 };
    extraObjects.push(...built.objects);
  });
  const objects = [
    { body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    { body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pdfNumber(pageWidth) + ' ' + pdfNumber(pageHeight) + '] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R /F4 7 0 R >> >> /Contents 8 0 R >>' },
    ...fontObjects,
    { dict: '<< /Length ' + streamBytes.length + ' >>', stream: streamBytes },
    ...extraObjects
  ];

  const chunks = [];
  let length = 0;
  const push = chunk => {
    const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
    chunks.push(bytes);
    length += bytes.length;
  };
  push('%PDF-1.4\n% SurveyDraft NG vector drawing\n');
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(length);
    push((index + 1) + ' 0 obj\n');
    if (object.stream) {
      push(object.dict + '\nstream\n');
      push(object.stream);
      push('\nendstream');
    } else {
      push(object.body);
    }
    push('\nendobj\n');
  });
  const xrefOffset = length;
  let xref = 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  offsets.forEach(offset => { xref += String(offset).padStart(10, '0') + ' 00000 n \n'; });
  xref += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';
  push(xref);

  const output = new Uint8Array(length);
  let position = 0;
  chunks.forEach(chunk => { output.set(chunk, position); position += chunk.length; });
  return output;
}

// Standard plotting scales tried when fitting a plan to a sheet (1:n, smallest n = biggest drawing first; includes the in-between steps surveyors commonly use).
// Scales offered in the plot-scale menus (1:n).
export const PLOT_SCALE_OPTIONS = Object.freeze(['10', '20', '25', '50', '100', '200', '250', '500', '1000', '2000', '2500', '5000', '10000', '25000', '50000']);

export const AUTO_FIT_SCALES = Object.freeze([5, 10, 20, 25, 50, 75, 100, 200, 250, 500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7500, 10000, 12500, 15000, 20000, 25000, 50000]);

const NEXT_LARGER_SHEET = Object.freeze({
  A4: 'A3', A3: 'A2', A2: 'A1',
  'A4-landscape': 'A3-landscape', 'A3-landscape': 'A2-landscape', 'A2-landscape': 'A1-landscape'
});

const FIT_SHIFTS = Object.freeze([[-1, 0], [1, 0], [0, -1], [0, 1], [-0.5, 0], [0.5, 0], [-1, -1], [1, 1], [-1, 1], [1, -1]]);

// Tries the model as given, then (only if the geometry fits the frame but labels or the north
// arrow collide) a few shifts of the drawing inside its free space.
function fitWithShifts(options, denominator) {
  const model = createSurveyPlanModel({ ...options, scale: denominator });
  if (model.fit?.fits || !model.fit?.xFits || !model.fit?.yFits) return { model, shifted: false };
  const slackX = Math.max(0, (model.fit.availableWidthMm - model.fit.drawnWidthMm) / 2);
  const slackY = Math.max(0, (model.fit.availableHeightMm - model.fit.drawnHeightMm) / 2);
  const baseX = Number(options.placement?.xMm) || 0;
  const baseY = Number(options.placement?.yMm) || 0;
  for (const [fx, fy] of FIT_SHIFTS) {
    const xMm = baseX + fx * slackX, yMm = baseY + fy * slackY;
    if (xMm === baseX && yMm === baseY) continue;
    const candidate = createSurveyPlanModel({ ...options, scale: denominator, placement: { ...options.placement, xMm, yMm } });
    if (candidate.fit?.fits) return { model: candidate, shifted: true };
  }
  return { model, shifted: false };
}

/**
 * Builds a plan model that fits its sheet.
 * - `scale: 'auto'` picks the largest drawing (smallest 1:n) that fits.
 * - A numeric scale that fits is used unchanged. Otherwise the next smaller drawing scale that
 *   fits is used; the drawing may be shifted inside the frame to clear labels and the north arrow.
 * - If nothing up to 1:50000 fits, the next larger ISO sheet (same orientation) is tried, up to A1.
 * The result carries `fittedScale`, `requestedScale`, `scaleAdjusted`, `autoFit`, `fittedPageSize`,
 * `pageSizeAdjusted` and `shifted`. If nothing fits, the model at the requested settings is returned
 * with `noFit: true` and fit.fits === false (export is then refused rather than overflowing).
 */
export function createFittedSurveyPlanModel(options = {}) {
  const auto = String(options.scale).toLowerCase() === 'auto';
  const requested = auto ? null : Number(options.scale);
  if (!auto && !(requested > 0)) return createSurveyPlanModel(options);
  const candidates = auto ? [...AUTO_FIT_SCALES] : [requested, ...AUTO_FIT_SCALES.filter(value => value > requested)];
  const requestedPageSize = options.pageSize ?? 'A4';
  let first = null;
  for (let pageSize = requestedPageSize; pageSize; pageSize = NEXT_LARGER_SHEET[pageSize]) {
    // Prefer keeping the drawing centred: try every scale unshifted first, then allow shifts.
    for (const allowShift of [false, true]) {
      for (const denominator of candidates) {
        const settings = { ...options, pageSize };
        const { model, shifted } = allowShift ? fitWithShifts(settings, denominator)
          : { model: createSurveyPlanModel({ ...settings, scale: denominator }), shifted: false };
        if (!first) first = model;
        if (model.fit?.fits) {
          return Object.assign(model, {
            fittedScale: denominator, requestedScale: auto ? 'auto' : requested, scaleAdjusted: !auto && denominator !== requested,
            autoFit: auto, fittedPageSize: pageSize, requestedPageSize, pageSizeAdjusted: pageSize !== requestedPageSize, shifted
          });
        }
      }
    }
  }
  return Object.assign(first, {
    fittedScale: auto ? AUTO_FIT_SCALES.at(-1) : requested, requestedScale: auto ? 'auto' : requested, scaleAdjusted: false, autoFit: auto,
    fittedPageSize: requestedPageSize, requestedPageSize, pageSizeAdjusted: false, shifted: false, noFit: true
  });
}
