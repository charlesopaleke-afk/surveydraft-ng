// KML export. Positions are produced ONLY for WGS 84 / UTM zones (see utm.mjs); there is no
// datum transformation. Local grids and unknown CRS values are refused, never guessed.

import { calculatePolygon } from './geometry.mjs';
import { getAnnotationLayerId, getVisibleDrawingObjects, normalizeDrawingLayers } from './drawing.mjs';
import { parseUtmZone, utmToLonLat } from './utm.mjs';

export class KmlExportError extends Error {}

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// KML colours are aabbggrr.
export function kmlColor(hex, alpha = 'ff', fallback = '4b6875') {
  const clean = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? ''))?.[1] ?? fallback;
  return alpha + clean.slice(4, 6) + clean.slice(2, 4) + clean.slice(0, 2);
}

const unitMetres = unit => unit === 'ft' ? 0.3048 : unit === 'usft' ? 1200 / 3937 : 1;

export function buildKml(options = {}) {
  const { points = [], annotations = [], unit = 'm', projectName = 'Untitled survey project' } = options;
  const utm = parseUtmZone(options.crs);
  if (!utm) {
    throw new KmlExportError('KML needs geographic positions. Choose a WGS 84 UTM zone as the coordinate reference (local, unknown or other grids cannot be converted without datum parameters this app does not hold).');
  }
  const result = calculatePolygon(points, { unit });
  const layers = normalizeDrawingLayers(options.layers);
  const visible = getVisibleDrawingObjects(annotations, layers);
  const factor = unitMetres(unit);
  const lonLat = point => utmToLonLat(Number(point.easting) * factor, Number(point.northing) * factor, utm.zone, utm.hemisphere);
  const coordinate = point => {
    const { longitude, latitude } = lonLat(point);
    return longitude.toFixed(8) + ',' + latitude.toFixed(8) + ',0';
  };

  // KML outer rings should run counter-clockwise.
  const ring = result.orientation === 'counterclockwise' ? result.points : [...result.points].reverse();
  const ringCoordinates = [...ring, ring[0]].map(coordinate).join(' ');
  const layerOf = object => layers.find(layer => layer.id === getAnnotationLayerId(object, layers));

  const out = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push('<kml xmlns="http://www.opengis.net/kml/2.2">');
  out.push('<Document>');
  out.push('<name>' + escapeXml(projectName) + '</name>');
  out.push('<description>' + escapeXml(
    'SurveyDraft NG draft export - not a certified survey plan. Positions assume the grid coordinates are WGS 84 / UTM zone ' +
    utm.zone + utm.hemisphere + '; no datum shift was applied. CRS declared in the project: ' + options.crs + '.') + '</description>');
  out.push('<Style id="parcel"><LineStyle><color>ff53b02f</color><width>3</width></LineStyle><PolyStyle><color>4d53b02f</color></PolyStyle></Style>');
  out.push('<Style id="corner"><IconStyle><scale>0.7</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle><LabelStyle><scale>0.8</scale></LabelStyle></Style>');
  out.push('<Style id="note"><IconStyle><scale>0</scale></IconStyle><LabelStyle><scale>0.9</scale></LabelStyle></Style>');
  const lineStyles = new Map();
  const lineStyleId = layer => {
    const id = 'line-' + escapeXml(layer?.id ?? 'default');
    if (!lineStyles.has(id)) lineStyles.set(id, '<Style id="' + id + '"><LineStyle><color>' + kmlColor(layer?.color) + '</color><width>2</width></LineStyle></Style>');
    return id;
  };
  // Collect object placemarks first so their styles can be declared at the top of the Document.
  const objectMarks = [];
  for (const object of visible) {
    const layer = layerOf(object);
    const layerName = layer?.name ?? 'Drawing objects';
    if (object.kind === 'line' || object.kind === 'polyline') {
      const vertices = object.kind === 'line' ? [object.start, object.end] : object.vertices;
      objectMarks.push('<Placemark><name>' + escapeXml(object.label || layerName) + '</name><description>' + escapeXml(layerName + ' - ' + object.category) +
        '</description><styleUrl>#' + lineStyleId(layer) + '</styleUrl><LineString><tessellate>1</tessellate><coordinates>' + vertices.map(coordinate).join(' ') + '</coordinates></LineString></Placemark>');
    } else if (object.kind === 'label') {
      objectMarks.push('<Placemark><name>' + escapeXml(object.label) + '</name><description>' + escapeXml(layerName) +
        '</description><styleUrl>#note</styleUrl><Point><coordinates>' + coordinate(object.anchor) + '</coordinates></Point></Placemark>');
    }
  }
  out.push(...lineStyles.values());

  out.push('<Folder><name>Parcel</name>');
  out.push('<Placemark><name>' + escapeXml(projectName) + ' - parcel</name><styleUrl>#parcel</styleUrl>');
  out.push('<description>' + escapeXml('Grid area ' + result.area.toFixed(3) + ' ' + result.areaUnit + '; perimeter ' + result.perimeter.toFixed(3) + ' ' + unit + '. Planar grid values, no scale-factor reduction.') + '</description>');
  out.push('<ExtendedData><Data name="grid_area"><value>' + result.area.toFixed(3) + '</value></Data><Data name="area_unit"><value>' + escapeXml(result.areaUnit) +
    '</value></Data><Data name="perimeter"><value>' + result.perimeter.toFixed(3) + '</value></Data><Data name="crs"><value>' + escapeXml(options.crs) + '</value></Data></ExtendedData>');
  out.push('<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>' + ringCoordinates + '</coordinates></LinearRing></outerBoundaryIs></Polygon>');
  out.push('</Placemark></Folder>');

  out.push('<Folder><name>Corner points</name>');
  result.points.forEach(point => {
    out.push('<Placemark><name>' + escapeXml('P' + point.id + (point.beaconId ? ' (' + point.beaconId + ')' : '')) + '</name><styleUrl>#corner</styleUrl>' +
      '<ExtendedData><Data name="easting"><value>' + point.easting + '</value></Data><Data name="northing"><value>' + point.northing + '</value></Data></ExtendedData>' +
      '<Point><coordinates>' + coordinate(point) + '</coordinates></Point></Placemark>');
  });
  out.push('</Folder>');

  if (objectMarks.length) {
    out.push('<Folder><name>Drawing objects</name>');
    out.push(...objectMarks);
    out.push('</Folder>');
  }
  out.push('</Document>');
  out.push('</kml>');
  return out.join('\n') + '\n';
}
