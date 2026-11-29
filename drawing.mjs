const LINE_CATEGORIES = new Set(['road', 'proposed-road', 'adjoining-boundary', 'reference-line', 'custom-line']);
const LINE_STYLES = new Set(['solid', 'dashed', 'dotted']);

function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'draw-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function coordinate(value, fieldName) {
  if (value === null || value === undefined || String(value).trim() === '') {
    throw new TypeError(fieldName + ' is required.');
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new TypeError(fieldName + ' must be a finite number.');
  return parsed;
}

export function createLineAnnotation(input) {
  const category = String(input.category ?? 'custom-line');
  if (!LINE_CATEGORIES.has(category)) throw new RangeError('Unsupported line category.');
  const label = String(input.label ?? '').trim();
  if (!label) throw new TypeError('A line annotation label is required.');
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
  const lineStyle = String(input.lineStyle ?? 'solid');
  if (!LINE_STYLES.has(lineStyle)) throw new RangeError('Unsupported line style.');

  return {
    id: String(input.id ?? makeId()),
    kind: 'line',
    category,
    label,
    start,
    end,
    lineStyle,
    createdAt: input.createdAt ?? new Date().toISOString()
  };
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
    createdAt: input.createdAt ?? new Date().toISOString()
  };
}

export function validateDrawingObjects(objects) {
  const errors = [];
  if (!Array.isArray(objects)) return { valid: false, errors: ['Drawing annotations must be an array.'] };
  const ids = new Set();

  objects.forEach((object, index) => {
    const label = object?.label ? String(object.label) : 'Annotation ' + (index + 1);
    if (!object || !['line', 'label'].includes(object.kind)) {
      errors.push(label + ' has an unsupported drawing object kind.');
      return;
    }
    if (!String(object.id ?? '').trim()) errors.push(label + ' is missing an object ID.');
    if (ids.has(object.id)) errors.push('Duplicate drawing object ID: ' + object.id + '.');
    ids.add(object.id);
    if (!String(object.label ?? '').trim()) errors.push('A drawing annotation has an empty label.');

    const coordinates = object.kind === 'line'
      ? [object.start?.easting, object.start?.northing, object.end?.easting, object.end?.northing]
      : [object.anchor?.easting, object.anchor?.northing];
    if (coordinates.some(value => value === null || value === undefined || String(value).trim() === '' || !Number.isFinite(Number(value)))) {
      errors.push(label + ' has missing or invalid coordinate values.');
    }
    if (object.kind === 'line') {
      if (!LINE_CATEGORIES.has(object.category)) errors.push(label + ' has an unsupported line category.');
      if (!LINE_STYLES.has(object.lineStyle)) errors.push(label + ' has an unsupported line style.');
      if (Number(object.start?.easting) === Number(object.end?.easting) &&
          Number(object.start?.northing) === Number(object.end?.northing)) {
        errors.push(label + ' has identical start and end points.');
      }
    }
  });

  return { valid: errors.length === 0, errors };
}

export function getDrawingCoordinates(objects = []) {
  const coordinates = [];
  objects.forEach(object => {
    if (object.kind === 'line') coordinates.push(object.start, object.end);
    if (object.kind === 'label') coordinates.push(object.anchor);
  });
  return coordinates.filter(point =>
    point?.easting !== null && point?.easting !== undefined && String(point.easting).trim() !== '' &&
    point?.northing !== null && point?.northing !== undefined && String(point.northing).trim() !== '' &&
    Number.isFinite(Number(point.easting)) && Number.isFinite(Number(point.northing))
  );
}

export function drawingLineAppearance(category) {
  switch (category) {
    case 'road': return { color: '#647785', dash: '9 6', width: 2.4 };
    case 'proposed-road': return { color: '#c07829', dash: '7 5', width: 2.4 };
    case 'adjoining-boundary': return { color: '#397a91', dash: '3 4', width: 2 };
    case 'reference-line': return { color: '#8a69a8', dash: '2 5', width: 1.8 };
    default: return { color: '#4b6875', dash: '', width: 2 };
  }
}
