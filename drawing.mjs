const LINE_CATEGORIES = new Set(['road', 'proposed-road', 'adjoining-boundary', 'reference-line', 'custom-line']);
const LINE_STYLES = new Set(['solid', 'dashed', 'dotted']);

export const DEFAULT_DRAWING_LAYERS = Object.freeze([
  Object.freeze({ id: 'roads', name: 'Roads & access', visible: true, locked: false, color: null }),
  Object.freeze({ id: 'context', name: 'Adjoining context', visible: true, locked: false, color: null }),
  Object.freeze({ id: 'references', name: 'References', visible: true, locked: false, color: null }),
  Object.freeze({ id: 'notes', name: 'Text & notes', visible: true, locked: false, color: null })
]);
const MAX_CUSTOM_LAYERS = 20;
const LAYER_COLOR = /^#[0-9a-f]{6}$/i;

function makeId(prefix = 'draw') {
  if (globalThis.crypto?.randomUUID) return prefix + '-' + globalThis.crypto.randomUUID();
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function coordinate(value, fieldName) {
  if (value === null || value === undefined || String(value).trim() === '') {
    throw new TypeError(fieldName + ' is required.');
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new TypeError(fieldName + ' must be a finite number.');
  return parsed;
}

function defaultLayerFor(category, kind = 'line') {
  if (kind === 'label') return 'notes';
  if (category === 'road' || category === 'proposed-road') return 'roads';
  if (category === 'reference-line') return 'references';
  return 'context';
}

function validLayerColor(value, fallback = null) {
  const color = String(value ?? '').trim();
  return LAYER_COLOR.test(color) ? color.toLowerCase() : fallback;
}

export function normalizeDrawingLayers(layers) {
  const source = Array.isArray(layers) ? layers : [];
  const supplied = new Map(source.filter(layer => layer && typeof layer === 'object' && String(layer.id ?? '').trim())
    .map(layer => [String(layer.id), layer]));
  const normalizedDefaults = DEFAULT_DRAWING_LAYERS.map(fallback => {
    const layer = supplied.get(fallback.id) ?? fallback;
    return {
      id: fallback.id,
      name: fallback.name,
      visible: layer.visible !== false,
      locked: layer.locked === true,
      color: validLayerColor(layer.color, null)
    };
  });
  const custom = [];
  const seen = new Set(DEFAULT_DRAWING_LAYERS.map(layer => layer.id));
  for (const layer of source) {
    const id = String(layer?.id ?? '');
    if (!id.startsWith('custom-layer-') || !/^[a-z0-9-]{12,80}$/i.test(id) || seen.has(id)) continue;
    const name = String(layer.name ?? '').trim().slice(0, 48);
    if (!name || custom.length >= MAX_CUSTOM_LAYERS) continue;
    seen.add(id);
    custom.push({
      id,
      name,
      visible: layer.visible !== false,
      locked: layer.locked === true,
      color: validLayerColor(layer.color, '#526d7a')
    });
  }
  return [...normalizedDefaults, ...custom];
}

export function createCustomDrawingLayer(name, color = '#526d7a', existingLayers = []) {
  const normalizedName = String(name ?? '').trim().slice(0, 48);
  if (!normalizedName) throw new TypeError('Enter a name for the custom drawing layer.');
  const layers = normalizeDrawingLayers(existingLayers);
  if (layers.filter(layer => layer.id.startsWith('custom-layer-')).length >= MAX_CUSTOM_LAYERS) {
    throw new RangeError('A project can have at most ' + MAX_CUSTOM_LAYERS + ' custom drawing layers.');
  }
  if (layers.some(layer => layer.name.toLowerCase() === normalizedName.toLowerCase())) {
    throw new RangeError('A drawing layer with this name already exists.');
  }
  const normalizedColor = validLayerColor(color, null);
  if (!normalizedColor) throw new TypeError('Choose a valid six-digit hexadecimal layer colour.');
  return {
    id: makeId('custom-layer'),
    name: normalizedName,
    visible: true,
    locked: false,
    color: normalizedColor
  };
}

export function getAnnotationLayerId(object, layers = DEFAULT_DRAWING_LAYERS) {
  const id = String(object?.layerId ?? '').trim();
  return normalizeDrawingLayers(layers).some(layer => layer.id === id)
    ? id
    : defaultLayerFor(object?.category, object?.kind);
}

export function getVisibleDrawingObjects(objects = [], layers = DEFAULT_DRAWING_LAYERS) {
  const normalized = normalizeDrawingLayers(layers);
  const states = new Map(normalized.map(layer => [layer.id, layer]));
  return objects.filter(object => states.get(getAnnotationLayerId(object, normalized))?.visible !== false);
}

export function isDrawingObjectLocked(object, layers = DEFAULT_DRAWING_LAYERS) {
  const normalized = normalizeDrawingLayers(layers);
  return normalized.find(layer => layer.id === getAnnotationLayerId(object, normalized))?.locked === true;
}

export function parseDrawingVertices(input) {
  const lines = String(input ?? '').split(/[\n;]+/).map(line => line.trim()).filter(Boolean);
  if (lines.length < 2) throw new TypeError('A polyline requires at least two coordinate rows.');
  return lines.map((line, index) => {
    const parts = line.includes('\t') ? line.split('\t') : line.split(',');
    if (parts.length !== 2) {
      throw new TypeError('Polyline row ' + (index + 1) + ' must contain Easting,Northing.');
    }
    return {
      easting: coordinate(parts[0], 'Polyline row ' + (index + 1) + ' Easting'),
      northing: coordinate(parts[1], 'Polyline row ' + (index + 1) + ' Northing')
    };
  });
}

function validateLineProperties(input) {
  const category = String(input.category ?? 'custom-line');
  if (!LINE_CATEGORIES.has(category)) throw new RangeError('Unsupported line category.');
  const label = String(input.label ?? '').trim(); // optional for lines and polylines
  const lineStyle = String(input.lineStyle ?? 'solid');
  if (!LINE_STYLES.has(lineStyle)) throw new RangeError('Unsupported line style.');
  return { category, label, lineStyle };
}

export function createLineAnnotation(input) {
  const { category, label, lineStyle } = validateLineProperties(input);
  const start = {
    easting: coordinate(input.start?.easting, 'Start Easting'),
    northing: coordinate(input.start?.northing, 'Start Northing')
  };
  const end = {
    easting: coordinate(input.end?.easting, 'End Easting'),
    northing: coordinate(input.end?.northing, 'End Northing')
  };
  if (start.easting === end.easting && start.northing === end.northing) {
    throw new RangeError('A drawing line must have two distinct endpoints.');
  }
  return {
    id: String(input.id ?? makeId()),
    kind: 'line',
    category,
    label,
    start,
    end,
    lineStyle,
    layerId: String(input.layerId ?? defaultLayerFor(category)),
    createdAt: input.createdAt ?? new Date().toISOString()
  };
}

export function createPolylineAnnotation(input) {
  const { category, label, lineStyle } = validateLineProperties(input);
  if (!Array.isArray(input.vertices) || input.vertices.length < 2) {
    throw new TypeError('A polyline requires at least two vertices.');
  }
  const vertices = input.vertices.map((point, index) => ({
    easting: coordinate(point?.easting, 'Polyline vertex ' + (index + 1) + ' Easting'),
    northing: coordinate(point?.northing, 'Polyline vertex ' + (index + 1) + ' Northing')
  }));
  for (let index = 1; index < vertices.length; index += 1) {
    if (vertices[index].easting === vertices[index - 1].easting &&
        vertices[index].northing === vertices[index - 1].northing) {
      throw new RangeError('A polyline cannot contain consecutive duplicate vertices.');
    }
  }
  return {
    id: String(input.id ?? makeId('polyline')),
    kind: 'polyline',
    category,
    label,
    vertices,
    lineStyle,
    layerId: String(input.layerId ?? defaultLayerFor(category)),
    createdAt: input.createdAt ?? new Date().toISOString()
  };
}

export const TEXT_SIZE_MM = Object.freeze({ min: 1, max: 20, default: 2.1 });

export function normalizeTextSizeMm(value) {
  if (value === null || value === undefined || String(value).trim() === '') return TEXT_SIZE_MM.default;
  const size = Number(value);
  if (!Number.isFinite(size) || size < TEXT_SIZE_MM.min || size > TEXT_SIZE_MM.max) {
    throw new RangeError('Text size must be between ' + TEXT_SIZE_MM.min + ' and ' + TEXT_SIZE_MM.max + ' mm.');
  }
  return size;
}

// Rotation in degrees, counter-clockwise positive, normalised to (-180, 180].
export function normalizeRotationDeg(value) {
  if (value === null || value === undefined || String(value).trim() === '') return 0;
  const angle = Number(value);
  if (!Number.isFinite(angle)) throw new TypeError('Rotation must be a number of degrees.');
  let wrapped = ((angle % 360) + 360) % 360;
  if (wrapped > 180) wrapped -= 360;
  return Math.round(wrapped * 100) / 100;
}

export function createTextAnnotation(input) {
  const label = String(input.label ?? '').trim();
  if (!label) throw new TypeError('A text annotation label is required.');
  return {
    id: String(input.id ?? makeId()),
    kind: 'label',
    category: 'text-label',
    label,
    anchor: {
      easting: coordinate(input.anchor?.easting, 'Label Easting'),
      northing: coordinate(input.anchor?.northing, 'Label Northing')
    },
    textSizeMm: normalizeTextSizeMm(input.textSizeMm),
    rotationDeg: normalizeRotationDeg(input.rotationDeg),
    layerId: String(input.layerId ?? 'notes'),
    createdAt: input.createdAt ?? new Date().toISOString()
  };
}

export function validateDrawingObjects(objects) {
  const errors = [];
  if (!Array.isArray(objects)) return { valid: false, errors: ['Drawing annotations must be an array.'] };
  const ids = new Set();
  objects.forEach((object, index) => {
    const label = object?.label ? String(object.label) : 'Annotation ' + (index + 1);
    if (!object || !['line', 'polyline', 'label'].includes(object.kind)) {
      errors.push(label + ' has an unsupported drawing object kind.');
      return;
    }
    if (!String(object.id ?? '').trim()) errors.push(label + ' is missing an object ID.');
    if (ids.has(object.id)) errors.push('Duplicate drawing object ID: ' + object.id + '.');
    ids.add(object.id);
    if (object.kind === 'label' && !String(object.label ?? '').trim()) errors.push('A text annotation has no text.');
    if (object.layerId && !/^[a-z0-9_-]{1,80}$/i.test(String(object.layerId))) {
      errors.push(label + ' references an invalid drawing layer ID.');
    }

    if (object.kind === 'label') {
      try { normalizeTextSizeMm(object.textSizeMm); normalizeRotationDeg(object.rotationDeg); }
      catch (error) { errors.push(label + ': ' + error.message); }
      const coordinates = [object.anchor?.easting, object.anchor?.northing];
      if (coordinates.some(value => value === null || value === undefined || String(value).trim() === '' || !Number.isFinite(Number(value)))) {
        errors.push(label + ' has missing or invalid coordinate values.');
      }
      return;
    }

    if (!LINE_CATEGORIES.has(object.category)) errors.push(label + ' has an unsupported line category.');
    if (!LINE_STYLES.has(object.lineStyle)) errors.push(label + ' has an unsupported line style.');

    if (object.kind === 'line') {
      const coordinates = [object.start?.easting, object.start?.northing, object.end?.easting, object.end?.northing];
      if (coordinates.some(value => value === null || value === undefined || String(value).trim() === '' || !Number.isFinite(Number(value)))) {
        errors.push(label + ' has missing or invalid coordinate values.');
      }
      if (Number(object.start?.easting) === Number(object.end?.easting) &&
          Number(object.start?.northing) === Number(object.end?.northing)) {
        errors.push(label + ' has identical start and end points.');
      }
    } else {
      if (!Array.isArray(object.vertices) || object.vertices.length < 2) {
        errors.push(label + ' must have at least two polyline vertices.');
      } else {
        object.vertices.forEach((point, vertexIndex) => {
          if (point?.easting === null || point?.easting === undefined || String(point.easting).trim() === '' ||
              point?.northing === null || point?.northing === undefined || String(point.northing).trim() === '' ||
              !Number.isFinite(Number(point.easting)) || !Number.isFinite(Number(point.northing))) {
            errors.push(label + ' has an invalid coordinate at vertex ' + (vertexIndex + 1) + '.');
          }
          const previous = vertexIndex > 0 ? object.vertices[vertexIndex - 1] : null;
          if (point && previous && Number(point.easting) === Number(previous.easting) &&
              Number(point.northing) === Number(previous.northing)) {
            errors.push(label + ' has consecutive duplicate polyline vertices.');
          }
        });
      }
    }
  });
  return { valid: errors.length === 0, errors };
}

export function getDrawingCoordinates(objects = []) {
  const coordinates = [];
  objects.forEach(object => {
    if (object.kind === 'line') coordinates.push(object.start, object.end);
    if (object.kind === 'polyline' && Array.isArray(object.vertices)) coordinates.push(...object.vertices);
    if (object.kind === 'label') coordinates.push(object.anchor);
  });
  return coordinates.filter(point =>
    point?.easting !== null && point?.easting !== undefined && String(point.easting).trim() !== '' &&
    point?.northing !== null && point?.northing !== undefined && String(point.northing).trim() !== '' &&
    Number.isFinite(Number(point.easting)) && Number.isFinite(Number(point.northing))
  );
}


/**
 * Invert the screen-space plot transform without altering source coordinates.
 * screenPoint is expressed in the SVG viewBox coordinate system (not browser pixels).
 */
export function screenPointToDrawingCoordinate(screenPoint, view = {}) {
  const x = Number(screenPoint?.x);
  const y = Number(screenPoint?.y);
  const width = Number(view.width ?? 760);
  const height = Number(view.height ?? 510);
  const centerE = Number(view.centerE);
  const centerN = Number(view.centerN);
  const scale = Number(view.scale);
  const zoom = Number(view.zoom ?? 1);
  const panX = Number(view.pan?.x ?? 0);
  const panY = Number(view.pan?.y ?? 0);

  if (![x, y, width, height, centerE, centerN, scale, zoom, panX, panY].every(Number.isFinite)) {
    throw new TypeError('Screen position and drawing view must contain finite numbers.');
  }
  if (width <= 0 || height <= 0 || scale <= 0 || zoom <= 0) {
    throw new RangeError('Drawing view width, height, scale and zoom must be greater than zero.');
  }

  const unitsPerScreenPixel = 1 / (scale * zoom);
  return {
    easting: centerE + (x - width / 2 - panX) * unitsPerScreenPixel,
    northing: centerN - (y - height / 2 - panY) * unitsPerScreenPixel
  };
}

export function drawingLineAppearance(category, layer = null) {
  let appearance;
  switch (category) {
    case 'road': appearance = { color: '#647785', dash: '9 6', width: 2.4 }; break;
    case 'proposed-road': appearance = { color: '#c07829', dash: '7 5', width: 2.4 }; break;
    case 'adjoining-boundary': appearance = { color: '#397a91', dash: '3 4', width: 2 }; break;
    case 'reference-line': appearance = { color: '#8a69a8', dash: '2 5', width: 1.8 }; break;
    default: appearance = { color: '#4b6875', dash: '', width: 2 };
  }
  return { ...appearance, color: validLayerColor(layer?.color, appearance.color) };
}

const roundCoordinate = value => Math.round(value * 1e6) / 1e6;

/**
 * Returns a copy of a drawing object shifted by (deltaEasting, deltaNorthing) in
 * grid units. Used by drag-to-move; no coordinates are typed by the user.
 */
export function translateDrawingObject(object, deltaEasting, deltaNorthing) {
  const dE = Number(deltaEasting);
  const dN = Number(deltaNorthing);
  if (!Number.isFinite(dE) || !Number.isFinite(dN)) {
    throw new TypeError('Translation must be finite numbers.');
  }
  const shift = point => ({
    ...point,
    easting: roundCoordinate(Number(point.easting) + dE),
    northing: roundCoordinate(Number(point.northing) + dN)
  });
  if (object.kind === 'line') return { ...object, start: shift(object.start), end: shift(object.end) };
  if (object.kind === 'polyline') return { ...object, vertices: object.vertices.map(shift) };
  if (object.kind === 'label') return { ...object, anchor: shift(object.anchor) };
  return object;
}

/**
 * Default coordinates for an object added without typed coordinates: centred on
 * the existing drawing (parcel + objects) so it appears in view and can be dragged.
 * With an empty drawing it falls back to the grid origin.
 */
export function defaultDrawingPlacement(kind, coordinates = []) {
  const valid = coordinates.filter(point =>
    Number.isFinite(Number(point?.easting)) && Number.isFinite(Number(point?.northing))
  );
  let centerE = 0;
  let centerN = 0;
  let span = 0;
  if (valid.length) {
    const eastings = valid.map(point => Number(point.easting));
    const northings = valid.map(point => Number(point.northing));
    const minE = Math.min(...eastings); const maxE = Math.max(...eastings);
    const minN = Math.min(...northings); const maxN = Math.max(...northings);
    centerE = (minE + maxE) / 2;
    centerN = (minN + maxN) / 2;
    span = Math.max(maxE - minE, maxN - minN);
  }
  const length = Math.max(10, Math.round(span / 3));
  const round = value => roundCoordinate(value);
  if (kind === 'label') return [{ easting: round(centerE), northing: round(centerN) }];
  if (kind === 'polyline') {
    return [
      { easting: round(centerE - length / 2), northing: round(centerN - length / 4) },
      { easting: round(centerE), northing: round(centerN + length / 4) },
      { easting: round(centerE + length / 2), northing: round(centerN - length / 4) }
    ];
  }
  return [
    { easting: round(centerE - length / 2), northing: round(centerN) },
    { easting: round(centerE + length / 2), northing: round(centerN) }
  ];
}
