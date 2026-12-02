// Minimal TrueType reader and PDF font-object writer, used to embed a full
// Unicode font (e.g. DejaVu Sans) so letters outside Helvetica's WinAnsi range,
// such as the Yoruba under-dot vowels, print correctly. No dependencies.

const textEncoder = new TextEncoder();

function readTables(view) {
  const count = view.getUint16(4);
  const tables = {};
  for (let i = 0; i < count; i += 1) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
    tables[tag] = { offset: view.getUint32(at + 8), length: view.getUint32(at + 12) };
  }
  return tables;
}

function buildCmapLookup(view, cmapOffset) {
  const subtableCount = view.getUint16(cmapOffset + 2);
  const candidates = [];
  for (let i = 0; i < subtableCount; i += 1) {
    const at = cmapOffset + 4 + i * 8;
    const platform = view.getUint16(at);
    const encoding = view.getUint16(at + 2);
    const offset = cmapOffset + view.getUint32(at + 4);
    const format = view.getUint16(offset);
    // Prefer full-Unicode (format 12), then BMP (format 4).
    const rank = format === 12 && (platform === 3 && encoding === 10 || platform === 0) ? 0
      : format === 4 && (platform === 3 && encoding === 1 || platform === 0) ? 1 : 9;
    if (rank < 9) candidates.push({ rank, offset, format });
  }
  candidates.sort((a, b) => a.rank - b.rank);
  const chosen = candidates[0];
  if (!chosen) throw new Error('The font has no Unicode character map.');

  if (chosen.format === 12) {
    const groups = view.getUint32(chosen.offset + 12);
    return codePoint => {
      let low = 0;
      let high = groups - 1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const at = chosen.offset + 16 + mid * 12;
        const start = view.getUint32(at);
        const end = view.getUint32(at + 4);
        if (codePoint < start) high = mid - 1;
        else if (codePoint > end) low = mid + 1;
        else return view.getUint32(at + 8) + (codePoint - start);
      }
      return 0;
    };
  }

  const segCount = view.getUint16(chosen.offset + 6) / 2;
  const endCodes = chosen.offset + 14;
  const startCodes = endCodes + segCount * 2 + 2;
  const deltas = startCodes + segCount * 2;
  const rangeOffsets = deltas + segCount * 2;
  return codePoint => {
    if (codePoint > 0xffff) return 0;
    for (let i = 0; i < segCount; i += 1) {
      if (codePoint > view.getUint16(endCodes + i * 2)) continue;
      const start = view.getUint16(startCodes + i * 2);
      if (codePoint < start) return 0;
      const delta = view.getInt16(deltas + i * 2);
      const rangeOffset = view.getUint16(rangeOffsets + i * 2);
      if (rangeOffset === 0) return (codePoint + delta) & 0xffff;
      const glyph = view.getUint16(rangeOffsets + i * 2 + rangeOffset + (codePoint - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };
}

export function createPdfFont(input, { name = 'EmbeddedFont' } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = view.getUint32(0);
  if (signature !== 0x00010000 && signature !== 0x74727565) {
    throw new Error('Only TrueType (glyf) fonts can be embedded.');
  }
  const tables = readTables(view);
  for (const tag of ['head', 'hhea', 'hmtx', 'maxp', 'cmap', 'glyf']) {
    if (!tables[tag]) throw new Error('The font is missing its ' + tag + ' table.');
  }
  const unitsPerEm = view.getUint16(tables.head.offset + 18);
  const boundingBox = [36, 38, 40, 42].map(at => view.getInt16(tables.head.offset + at));
  const ascent = view.getInt16(tables.hhea.offset + 4);
  const descent = view.getInt16(tables.hhea.offset + 6);
  const metricCount = view.getUint16(tables.hhea.offset + 34);
  const glyphCount = view.getUint16(tables.maxp.offset + 4);
  let capHeight = Math.round(ascent * 0.72);
  if (tables['OS/2'] && tables['OS/2'].length >= 90 && view.getUint16(tables['OS/2'].offset) >= 2) {
    capHeight = view.getInt16(tables['OS/2'].offset + 88) || capHeight;
  }
  const lookup = buildCmapLookup(view, tables.cmap.offset);
  const scale = 1000 / unitsPerEm;

  const advanceUnits = glyph => {
    const index = Math.min(glyph, metricCount - 1);
    return view.getUint16(tables.hmtx.offset + index * 4);
  };

  return {
    bytes, name, unitsPerEm, glyphCount,
    ascent: Math.round(ascent * scale),
    descent: Math.round(descent * scale),
    capHeight: Math.round(capHeight * scale),
    boundingBox: boundingBox.map(value => Math.round(value * scale)),
    glyphId: codePoint => lookup(codePoint),
    has: codePoint => lookup(codePoint) !== 0,
    // Advance width in 1/1000 em, the unit PDF font widths use.
    advance: glyph => Math.round(advanceUnits(glyph) * scale)
  };
}

const NON_PRINTING = /[\r\n\t]/g;

/**
 * Encode text for a Type0/Identity-H font. Characters the font does not contain are
 * reported in `missing` and drawn with the font's .notdef glyph - never dropped.
 */
export function encodeEmbeddedText(font, value) {
  const text = String(value ?? '').replace(NON_PRINTING, ' ').normalize('NFC');
  let hex = '';
  let width = 0;
  const missing = [];
  const glyphs = new Map();
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    const glyph = font.glyphId(codePoint);
    if (glyph === 0) missing.push(character);
    hex += glyph.toString(16).padStart(4, '0');
    width += font.advance(glyph);
    glyphs.set(glyph, codePoint);
  }
  return { operand: '<' + hex + '>', width, missing, glyphs };
}

function utf16Hex(codePoint) {
  if (codePoint <= 0xffff) return codePoint.toString(16).padStart(4, '0');
  const offset = codePoint - 0x10000;
  return (0xd800 + (offset >> 10)).toString(16) + (0xdc00 + (offset & 0x3ff)).toString(16);
}

/**
 * Build the PDF objects for one embedded font. Returns the Type0 dictionary and the
 * extra objects it references, numbered from `firstObjectNumber`.
 * Each object is { body: string } or { dict: string, stream: Uint8Array }.
 */
export function buildEmbeddedFontObjects(font, usedGlyphs, firstObjectNumber) {
  const descendantId = firstObjectNumber;
  const descriptorId = firstObjectNumber + 1;
  const fileId = firstObjectNumber + 2;
  const toUnicodeId = firstObjectNumber + 3;
  const glyphs = [...usedGlyphs.entries()].filter(([glyph]) => glyph !== 0).sort((a, b) => a[0] - b[0]);

  const widths = glyphs.map(([glyph]) => glyph + ' [' + font.advance(glyph) + ']').join(' ');
  const characterMap = [];
  for (let start = 0; start < glyphs.length; start += 100) {
    const chunk = glyphs.slice(start, start + 100);
    characterMap.push(chunk.length + ' beginbfchar\n' +
      chunk.map(([glyph, codePoint]) => '<' + glyph.toString(16).padStart(4, '0') + '> <' + utf16Hex(codePoint) + '>').join('\n') +
      '\nendbfchar');
  }
  const toUnicode = [
    '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def', '/CMapType 2 def',
    '1 begincodespacerange', '<0000> <FFFF>', 'endcodespacerange',
    ...characterMap, 'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end'
  ].join('\n');
  const toUnicodeBytes = textEncoder.encode(toUnicode);

  const objects = [
    { body: '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /' + font.name + ' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ' + descriptorId + ' 0 R /CIDToGIDMap /Identity /DW 600 /W [' + widths + '] >>' },
    { body: '<< /Type /FontDescriptor /FontName /' + font.name + ' /Flags 32 /FontBBox [' + font.boundingBox.join(' ') + '] /ItalicAngle 0 /Ascent ' + font.ascent + ' /Descent ' + font.descent + ' /CapHeight ' + font.capHeight + ' /StemV 80 /FontFile2 ' + fileId + ' 0 R >>' },
    { dict: '<< /Length ' + font.bytes.length + ' /Length1 ' + font.bytes.length + ' >>', stream: font.bytes },
    { dict: '<< /Length ' + toUnicodeBytes.length + ' >>', stream: toUnicodeBytes }
  ];
  const type0 = '<< /Type /Font /Subtype /Type0 /BaseFont /' + font.name + ' /Encoding /Identity-H /DescendantFonts [' + descendantId + ' 0 R] /ToUnicode ' + toUnicodeId + ' 0 R >>';
  return { type0, objects };
}
