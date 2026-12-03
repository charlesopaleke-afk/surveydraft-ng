// Inverse UTM (transverse Mercator) on the WGS 84 ellipsoid, Kruger n-series (sub-millimetre
// within a UTM zone). It assumes the input grid coordinates are WGS 84 / UTM. It does NOT
// perform any datum shift: coordinates on another datum (for example Minna) will be wrongly
// placed. Callers must make that assumption explicit to the user.

const A = 6378137;
const F = 1 / 298.257223563;
const K0 = 0.9996;
const FALSE_EASTING = 500000;
const FALSE_NORTHING_SOUTH = 10000000;

const N = F / (2 - F);
const N2 = N * N, N3 = N2 * N, N4 = N3 * N;
const RECTIFYING_RADIUS = A / (1 + N) * (1 + N2 / 4 + N4 / 64);
const BETA = [
  N / 2 - 2 * N2 / 3 + 37 * N3 / 96 - N4 / 360,
  N2 / 48 + N3 / 15 - 437 * N4 / 1440,
  17 * N3 / 480 - 37 * N4 / 840,
  4397 * N4 / 161280
];
const DELTA = [
  2 * N - 2 * N2 / 3 - 2 * N3 + 116 * N4 / 45,
  7 * N2 / 3 - 8 * N3 / 5 - 227 * N4 / 45,
  56 * N3 / 15 - 136 * N4 / 35,
  4279 * N4 / 630
];

/** Parses labels such as "UTM Zone 31N" into { zone, hemisphere }; returns null for anything else. */
export function parseUtmZone(label) {
  const match = /^\s*UTM\s+Zone\s+(\d{1,2})\s*([NS])\s*$/i.exec(String(label ?? ''));
  if (!match) return null;
  const zone = Number(match[1]);
  if (zone < 1 || zone > 60) return null;
  return { zone, hemisphere: match[2].toUpperCase() };
}

export function utmToLonLat(easting, northing, zone, hemisphere = 'N') {
  const e = Number(easting), n = Number(northing);
  if (!Number.isFinite(e) || !Number.isFinite(n)) throw new RangeError('UTM coordinates must be finite numbers.');
  if (!Number.isInteger(zone) || zone < 1 || zone > 60) throw new RangeError('UTM zone must be 1 to 60.');
  const north = String(hemisphere).toUpperCase() !== 'S';
  const xi = (north ? n : n - FALSE_NORTHING_SOUTH) / (K0 * RECTIFYING_RADIUS);
  const eta = (e - FALSE_EASTING) / (K0 * RECTIFYING_RADIUS);
  let xiPrime = xi, etaPrime = eta;
  BETA.forEach((beta, index) => {
    const j = 2 * (index + 1);
    xiPrime -= beta * Math.sin(j * xi) * Math.cosh(j * eta);
    etaPrime -= beta * Math.cos(j * xi) * Math.sinh(j * eta);
  });
  const chi = Math.asin(Math.sin(xiPrime) / Math.cosh(etaPrime));
  let phi = chi;
  DELTA.forEach((delta, index) => { phi += delta * Math.sin(2 * (index + 1) * chi); });
  const centralMeridian = (zone * 6 - 183) * Math.PI / 180;
  const lambda = centralMeridian + Math.atan2(Math.sinh(etaPrime), Math.cos(xiPrime));
  return { longitude: lambda * 180 / Math.PI, latitude: phi * 180 / Math.PI };
}
