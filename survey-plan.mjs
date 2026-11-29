import { calculatePolygon } from './geometry.mjs';
import { getDrawingCoordinates, validateDrawingObjects, drawingLineAppearance } from './drawing.mjs';

export const SURVEY_PAGE_SIZES_MM = Object.freeze({
  A4: Object.freeze({ width: 297, height: 210 }),
  A3: Object.freeze({ width: 420, height: 297 })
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
  planNumber: '',
  surveyDate: ''
});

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

function normalizeDetails(details = {}) {
  return Object.fromEntries(Object.keys(DEFAULT_DETAILS).map(key => [
    key, String(details[key] ?? '').trim()
  ]));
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
      color: options.color ?? COLORS.ink
    });
  }
}

export function createSurveyPlanModel({
  points,
  annotations = [],
  unit = 'm',
  pageSize = 'A4',
  scale = 500,
  crs = 'Unknown — not confirmed',
  crsConfirmed = false,
  details = {}
} = {}) {
  if (!Array.isArray(points)) throw new TypeError('Survey plan needs a coordinate point array.');
  if (!SURVEY_PAGE_SIZES_MM[pageSize]) throw new TypeError('Choose A4 or A3 paper size.');
  const denominator = Number(scale);
  if (!Number.isFinite(denominator) || denominator <= 0) throw new TypeError('Scale denominator must be a positive number.');
  const result = calculatePolygon(points, { unit });
  const validAnnotations = annotations.filter(item => validateDrawingObjects([item]).valid);
  const drawingCoordinates = getDrawingCoordinates(validAnnotations);
  const allCoordinates = [...result.points, ...drawingCoordinates];
  const minE = Math.min(...allCoordinates.map(point => Number(point.easting)));
  const maxE = Math.max(...allCoordinates.map(point => Number(point.easting)));
  const minN = Math.min(...allCoordinates.map(point => Number(point.northing)));
  const maxN = Math.max(...allCoordinates.map(point => Number(point.northing)));
  const unitToMetres = unit === 'ft' ? 0.3048 : 1;
  const unitToMmAtScale = unitToMetres * 1000 / denominator;
  const page = SURVEY_PAGE_SIZES_MM[pageSize];
  const frame = { x: 20, y: 47, width: page.width - 40, height: page.height - 87 };
  const available = { width: frame.width - 16, height: frame.height - 16 };
  const groundWidth = (maxE - minE) * unitToMetres;
  const groundHeight = (maxN - minN) * unitToMetres;
  const drawnWidthMm = groundWidth * 1000 / denominator;
  const drawnHeightMm = groundHeight * 1000 / denominator;
  const fit = {
    fits: drawnWidthMm <= available.width + 1e-8 && drawnHeightMm <= available.height + 1e-8,
    drawnWidthMm,
    drawnHeightMm,
    availableWidthMm: available.width,
    availableHeightMm: available.height
  };
  const centerE = (minE + maxE) / 2;
  const centerN = (minN + maxN) / 2;
  const mapCenter = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
  const projectToPage = point => ({
    x: mapCenter.x + (Number(point.easting) - centerE) * unitToMmAtScale,
    y: mapCenter.y + (Number(point.northing) - centerN) * unitToMmAtScale
  });
  const normalizedDetails = normalizeDetails(details);
  const commands = [];

  // The page and its two-line border are all defined in physical millimetres.
  commands.push({ type: 'rect', x: 5, y: 5, width: page.width - 10, height: page.height - 10, stroke: COLORS.blue, lineWidth: 0.45 });
  commands.push({ type: 'rect', x: 8, y: 8, width: page.width - 16, height: page.height - 16, stroke: COLORS.blue, lineWidth: 0.22 });
  addText(commands, page.width / 2, page.height - 17, 'SURVEY PLAN', 14, { bold: true, align: 'center', color: COLORS.blue });
  const location = [normalizedDetails.locality, normalizedDetails.lga, normalizedDetails.state].filter(Boolean).join(', ');
  addText(commands, page.width / 2, page.height - 25, location ? 'LAND AT ' + location.toUpperCase() : 'LOCATION DETAILS TO BE ENTERED', 7, { bold: true, align: 'center' });
  addText(commands, page.width / 2, page.height - 32, normalizedDetails.propertyOwner ? 'PROPERTY OWNER: ' + normalizedDetails.propertyOwner : 'PROPERTY OWNER: NOT SPECIFIED', 6.5, { align: 'center' });

  commands.push({ type: 'rect', x: frame.x, y: frame.y, width: frame.width, height: frame.height, stroke: COLORS.blue, lineWidth: 0.22 });

  // Coordinate-to-paper conversion is fixed by the selected scale. It is never auto-fitted.
  const parcelPagePoints = result.points.map(projectToPage);
  commands.push({ type: 'polyline', points: [...parcelPagePoints, parcelPagePoints[0]], stroke: COLORS.blue, lineWidth: 0.55, fill: null });
  parcelPagePoints.forEach((point, index) => {
    const source = result.points[index];
    commands.push({ type: 'circle', x: point.x, y: point.y, radius: 0.85, stroke: COLORS.blue, fill: COLORS.white, lineWidth: 0.35 });
    const beacon = String(source.beaconId || source.id || ('P' + (index + 1)));
    addText(commands, point.x + 1.6, point.y + 2.1, beacon, 6.2, { bold: true, color: COLORS.blue });
    const next = parcelPagePoints[(index + 1) % parcelPagePoints.length];
    const segment = result.segments[index];
    const dx = next.x - point.x;
    const dy = next.y - point.y;
    const length = Math.hypot(dx, dy) || 1;
    const offset = 2.2;
    const midX = (point.x + next.x) / 2 - (dy / length) * offset;
    const midY = (point.y + next.y) / 2 + (dx / length) * offset;
    addText(commands, midX, midY + 1.5, fmt(segment.distance, 2) + ' ' + unit, 5.1, { align: 'center', color: COLORS.ink });
    addText(commands, midX, midY - 1.4, segment.quadrantBearing ?? '', 4.4, { align: 'center', color: COLORS.muted });
  });

  validAnnotations.forEach(annotation => {
    if (annotation.kind === 'line') {
      const start = projectToPage(annotation.start);
      const end = projectToPage(annotation.end);
      const appearance = drawingLineAppearance(annotation.category);
      const color = annotation.category === 'proposed-road' ? COLORS.proposed
        : annotation.category === 'road' ? COLORS.road
        : COLORS.boundary;
      commands.push({
        type: 'line', x1: start.x, y1: start.y, x2: end.x, y2: end.y,
        stroke: color, lineWidth: Math.max(0.22, appearance.width * 0.13),
        dash: annotation.lineStyle === 'dotted' ? 'dotted' : annotation.lineStyle === 'dashed' ? 'dashed' : ''
      });
      addText(commands, (start.x + end.x) / 2, (start.y + end.y) / 2 + 2, annotation.label, 5.5, { align: 'center', color });
    } else if (annotation.kind === 'label') {
      const anchor = projectToPage(annotation.anchor);
      addText(commands, anchor.x, anchor.y, annotation.label, 6, { bold: true, color: COLORS.ink });
    }
  });

  // Grid-north indicator.
  const northX = frame.x + frame.width - 14;
  const northY = frame.y + frame.height - 23;
  addText(commands, northX, northY + 18, 'N', 8, { bold: true, align: 'center', color: COLORS.blue });
  commands.push({ type: 'line', x1: northX, y1: northY, x2: northX, y2: northY + 14, stroke: COLORS.blue, lineWidth: 0.65 });
  commands.push({ type: 'line', x1: northX, y1: northY + 14, x2: northX - 2.2, y2: northY + 9, stroke: COLORS.blue, lineWidth: 0.65 });
  commands.push({ type: 'line', x1: northX, y1: northY + 14, x2: northX + 2.2, y2: northY + 9, stroke: COLORS.blue, lineWidth: 0.65 });
  addText(commands, northX, northY - 4, 'GRID NORTH', 4.6, { align: 'center', color: COLORS.muted });

  const barGroundMetres = niceScaleBarDistance(Math.min(30, frame.width / 7) * denominator / 1000);
  const barLength = barGroundMetres * 1000 / denominator;
  const barX = frame.x + 8;
  const barY = frame.y + 8;
  const half = barLength / 2;
  commands.push({ type: 'rect', x: barX, y: barY, width: half, height: 2.2, fill: COLORS.blue, stroke: COLORS.blue, lineWidth: 0.2 });
  commands.push({ type: 'rect', x: barX + half, y: barY, width: half, height: 2.2, fill: COLORS.white, stroke: COLORS.blue, lineWidth: 0.2 });
  addText(commands, barX, barY + 5.2, '0', 4.8);
  addText(commands, barX + barLength, barY + 5.2, fmt(barGroundMetres, barGroundMetres < 10 ? 1 : 0) + ' m', 4.8, { align: 'right' });
  addText(commands, barX, barY - 3.5, 'GRAPHICAL SCALE', 4.5, { color: COLORS.muted });
  addText(commands, frame.x + frame.width - 8, frame.y + 8, 'SCALE 1:' + denominator, 6, { bold: true, align: 'right' });

  addText(commands, page.width / 2, 41.5, 'DRAFT FOR PROFESSIONAL REVIEW - NOT FOR LODGEMENT OR CERTIFICATION', 5.5, { bold: true, align: 'center', color: COLORS.blue });
  const block = { x: 14, y: 11, width: page.width - 28, height: 27 };
  commands.push({ type: 'rect', ...block, stroke: COLORS.blue, lineWidth: 0.28 });
  commands.push({ type: 'line', x1: block.x, y1: block.y + 13.5, x2: block.x + block.width, y2: block.y + 13.5, stroke: COLORS.blue, lineWidth: 0.2 });
  [block.x + block.width / 3, block.x + block.width * 2 / 3].forEach(x => {
    commands.push({ type: 'line', x1: x, y1: block.y, x2: x, y2: block.y + block.height, stroke: COLORS.blue, lineWidth: 0.2 });
  });
  const col1 = block.x + 3;
  const col2 = block.x + block.width / 3 + 3;
  const col3 = block.x + block.width * 2 / 3 + 3;
  addText(commands, col1, 32, 'PROPERTY OWNER: ' + (normalizedDetails.propertyOwner || 'NOT SPECIFIED'), 5.3, { bold: true });
  addText(commands, col1, 18, 'SURVEYOR: ' + (normalizedDetails.surveyorName || 'TO BE COMPLETED'), 5.1);
  addText(commands, col2, 32, 'LOCATION: ' + ([normalizedDetails.locality, normalizedDetails.lga, normalizedDetails.state].filter(Boolean).join(', ') || 'TO BE COMPLETED'), 5.1);
  addText(commands, col2, 18, 'REG. NO: ' + (normalizedDetails.surveyorRegistration || 'TO BE VERIFIED'), 5.1);
  addText(commands, col3, 32, 'PLAN NO: ' + (normalizedDetails.planNumber || 'TO BE ASSIGNED'), 5.1);
  addText(commands, col3, 18, 'DATE: ' + (normalizedDetails.surveyDate || 'NOT SPECIFIED') + '  |  1:' + denominator + '  |  ' + fmt(result.area, 2) + ' ' + (result.areaUnit ?? (unit === 'm' ? 'm²' : 'ft²')), 4.8);
  addText(commands, block.x + 2, 12.5, 'CRS: ' + crs + (crsConfirmed ? ' (USER CONFIRMED)' : ' (UNCONFIRMED)'), 4.3, { color: COLORS.muted });

  return {
    pageSize,
    page,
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
  const nodes = commands.map(command => {
    if (command.type === 'rect') {
      const y = page.height - command.y - command.height;
      return '<rect x="' + command.x + '" y="' + y + '" width="' + command.width + '" height="' + command.height + '" fill="' + (command.fill ?? 'none') + '" stroke="' + (command.stroke ?? 'none') + '" stroke-width="' + (command.lineWidth ?? 0.2) + '"/>';
    }
    if (command.type === 'line') {
      const dash = command.dash === 'dotted' ? ' stroke-dasharray="0.6 1.4"' : command.dash === 'dashed' ? ' stroke-dasharray="3 2"' : '';
      return '<line x1="' + command.x1 + '" y1="' + (page.height - command.y1) + '" x2="' + command.x2 + '" y2="' + (page.height - command.y2) + '" stroke="' + command.stroke + '" stroke-width="' + command.lineWidth + '"' + dash + '/>';
    }
    if (command.type === 'polyline') {
      const pts = command.points.map(point => point.x + ',' + (page.height - point.y)).join(' ');
      return '<polyline points="' + pts + '" fill="none" stroke="' + command.stroke + '" stroke-width="' + command.lineWidth + '" stroke-linejoin="round"/>';
    }
    if (command.type === 'circle') {
      return '<circle cx="' + command.x + '" cy="' + (page.height - command.y) + '" r="' + command.radius + '" fill="' + (command.fill ?? 'none') + '" stroke="' + (command.stroke ?? 'none') + '" stroke-width="' + (command.lineWidth ?? 0.2) + '"/>';
    }
    if (command.type === 'text') {
      const anchor = command.align === 'center' ? 'middle' : command.align === 'right' ? 'end' : 'start';
      const y = page.height - command.y;
      const sizeMm = command.size * 25.4 / 72;
      return '<text x="' + command.x + '" y="' + y + '" text-anchor="' + anchor + '" font-family="Arial, sans-serif" font-size="' + sizeMm + '" font-weight="' + (command.bold ? '700' : '400') + '" fill="' + command.color + '">' + escapeXml(command.text) + '</text>';
    }
    return '';
  }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + page.width + 'mm" height="' + page.height + 'mm" viewBox="0 0 ' + page.width + ' ' + page.height + '">' + nodes + '</svg>';
}

function pdfSafeText(value) {
  return String(value)
    .replace(/[–—]/g, '-').replace(/°/g, ' deg').replace(/²/g, '2')
    .replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/×/g, 'x')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/[^\x20-\x7E]/g, '');
}

function pdfString(value) {
  return '(' + pdfSafeText(value).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)') + ')';
}

function pdfColor(hex, stroke = false) {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map(index => parseInt(value.slice(index, index + 2), 16) / 255);
  return channels.map(channel => fmt(channel, 4)).join(' ') + (stroke ? ' RG' : ' rg');
}

function pdfNumber(value) {
  return fmt(value, 4).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

export function buildSurveyPlanPdf(model) {
  if (!model?.fit?.fits) throw new Error('The selected parcel and annotations do not fit this sheet at the chosen scale. Select a larger sheet or a smaller plotted scale.');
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
    } else if (item.type === 'text') {
      const font = item.bold ? 'F2' : 'F1';
      const size = item.size;
      const safe = pdfString(item.text);
      const approximateWidth = pdfSafeText(item.text).length * size * 0.5;
      const x = item.align === 'center' ? item.x * mmToPt - approximateWidth / 2
        : item.align === 'right' ? item.x * mmToPt - approximateWidth : item.x * mmToPt;
      commands.push('BT', '/' + font + ' ' + pdfNumber(size) + ' Tf', pdfColor(item.color));
      commands.push(pdfNumber(x) + ' ' + pdfNumber(item.y * mmToPt) + ' Td', safe + ' Tj', 'ET');
    }
  }
  const stream = commands.join('\n') + '\n';
  const streamLength = new TextEncoder().encode(stream).length;
  const pageWidth = model.page.width * mmToPt;
  const pageHeight = model.page.height * mmToPt;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pdfNumber(pageWidth) + ' ' + pdfNumber(pageHeight) + '] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Length ' + streamLength + ' >>\nstream\n' + stream + 'endstream'
  ];
  let pdf = '%PDF-1.4\n% SurveyDraft NG vector drawing\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(new TextEncoder().encode(pdf).length);
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  });
  const xrefOffset = new TextEncoder().encode(pdf).length;
  pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  offsets.slice(1).forEach(offset => {
    pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';
  return new TextEncoder().encode(pdf);
}
