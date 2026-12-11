// Reads the first worksheet of a legacy Excel (.xls, BIFF8) workbook as CSV text, so the same
// coordinate parser that handles .csv files can read it. No dependencies; runs in the browser and Node.
//
// Scope: Excel 97-2003 workbooks (the OLE2 container with a "Workbook" stream). Numbers, text,
// RK and multi-RK cells and formula results are read. Cell formatting (including dates) is not applied.
// Password-protected files, Excel 5/95 files and .xlsx are refused with a clear message.

export const XLS_MAX_BYTES = 12 * 1024 * 1024;
export const MAX_ROWS = 100000;
export const MAX_COLS = 256;

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

export class XlsError extends Error {}

const fail = message => { throw new XlsError(message); };

export function isLegacyXls(bytes) {
  return bytes.length > 8 && [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((value, index) => bytes[index] === value);
}

export function isZipFile(bytes) {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

// --- OLE2 compound file ---------------------------------------------------------------------------

function readCompoundStream(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = view.getUint16(0x1e, true);
  const miniShift = view.getUint16(0x20, true);
  if (sectorShift < 7 || sectorShift > 16 || miniShift > sectorShift) fail('This does not look like a valid .xls file.');
  const sectorSize = 1 << sectorShift;
  const miniSize = 1 << miniShift;
  const sectorOffset = id => (id + 1) * sectorSize;
  const sectorValid = id => id < 0xfffffffa && sectorOffset(id) + sectorSize <= bytes.length;

  // FAT: the list of FAT sectors is in the header (first 109) and then in DIFAT sectors.
  const fatSectors = [];
  for (let index = 0; index < 109; index += 1) {
    const id = view.getUint32(0x4c + index * 4, true);
    if (id === FREESECT || id === ENDOFCHAIN) break;
    fatSectors.push(id);
  }
  let difat = view.getUint32(0x44, true);
  for (let guard = 0; difat < 0xfffffffa && guard < 4096; guard += 1) {
    if (!sectorValid(difat)) fail('The .xls file is damaged.');
    const base = sectorOffset(difat);
    for (let index = 0; index < sectorSize / 4 - 1; index += 1) {
      const id = view.getUint32(base + index * 4, true);
      if (id !== FREESECT && id !== ENDOFCHAIN) fatSectors.push(id);
    }
    difat = view.getUint32(base + sectorSize - 4, true);
  }
  const fat = [];
  for (const id of fatSectors) {
    if (!sectorValid(id)) fail('The .xls file is damaged.');
    const base = sectorOffset(id);
    for (let index = 0; index < sectorSize / 4; index += 1) fat.push(view.getUint32(base + index * 4, true));
  }

  const chain = (start, table) => {
    const list = [];
    let id = start;
    while (id < 0xfffffffa) {
      if (list.length > table.length) fail('The .xls file is damaged.');
      list.push(id);
      id = table[id] ?? ENDOFCHAIN;
    }
    return list;
  };
  const readBig = (start, size) => {
    const ids = chain(start, fat);
    const out = new Uint8Array(ids.length * sectorSize);
    ids.forEach((id, index) => {
      if (!sectorValid(id)) fail('The .xls file is damaged.');
      out.set(bytes.subarray(sectorOffset(id), sectorOffset(id) + sectorSize), index * sectorSize);
    });
    return size === undefined ? out : out.subarray(0, size);
  };

  // Directory entries.
  const directory = readBig(view.getUint32(0x30, true));
  const dirView = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const entries = [];
  for (let offset = 0; offset + 128 <= directory.length; offset += 128) {
    const nameLength = dirView.getUint16(offset + 64, true);
    let name = '';
    for (let index = 0; index + 2 <= Math.min(nameLength, 64) - 2; index += 2) name += String.fromCharCode(dirView.getUint16(offset + index, true));
    entries.push({ name, type: directory[offset + 66], start: dirView.getUint32(offset + 116, true), size: dirView.getUint32(offset + 120, true) });
  }
  const book = entries.find(entry => entry.type === 2 && /^(workbook|book)$/i.test(entry.name));
  if (!book) fail('No Excel workbook was found inside this file.');

  if (book.size >= view.getUint32(0x38, true)) return readBig(book.start, book.size);

  // Small streams live in the mini stream, which is stored inside the root entry.
  const root = entries.find(entry => entry.type === 5);
  if (!root) fail('The .xls file is damaged.');
  const miniStream = readBig(root.start, root.size);
  const miniFatBytes = readBig(view.getUint32(0x3c, true));
  const miniFatView = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
  const miniFat = [];
  for (let index = 0; index + 4 <= miniFatBytes.length; index += 4) miniFat.push(miniFatView.getUint32(index, true));
  const ids = chain(book.start, miniFat);
  const out = new Uint8Array(ids.length * miniSize);
  ids.forEach((id, index) => {
    if ((id + 1) * miniSize > miniStream.length) fail('The .xls file is damaged.');
    out.set(miniStream.subarray(id * miniSize, (id + 1) * miniSize), index * miniSize);
  });
  return out.subarray(0, book.size);
}

// --- BIFF8 records --------------------------------------------------------------------------------

function* records(stream, start = 0) {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  let offset = start;
  while (offset + 4 <= stream.length) {
    const id = view.getUint16(offset, true);
    const length = view.getUint16(offset + 2, true);
    if (offset + 4 + length > stream.length) return;
    yield { id, data: stream.subarray(offset + 4, offset + 4 + length), offset };
    offset += 4 + length;
  }
}

// Reads the shared string table, whose strings may continue across CONTINUE records.
function readSharedStrings(segments) {
  let segment = 0;
  let position = 8; // skip the two counts
  const view = () => new DataView(segments[segment].buffer, segments[segment].byteOffset, segments[segment].byteLength);
  const advance = () => { segment += 1; position = 0; if (segment >= segments.length) fail('The .xls file is damaged.'); };
  const byte = () => { if (position >= segments[segment].length) advance(); return segments[segment][position++]; };
  const u16 = () => byte() | (byte() << 8);
  const u32 = () => (u16() | (u16() << 16)) >>> 0;
  const skip = count => {
    let left = count;
    while (left > 0) {
      if (position >= segments[segment].length) advance();
      const step = Math.min(left, segments[segment].length - position);
      position += step; left -= step;
    }
  };
  void view;
  const total = new DataView(segments[0].buffer, segments[0].byteOffset, segments[0].byteLength).getUint32(4, true);
  const strings = [];
  for (let index = 0; index < total && index < 1000000; index += 1) {
    if (segment === segments.length - 1 && position >= segments[segment].length) break;
    const characters = u16();
    const flags = byte();
    const runs = flags & 0x08 ? u16() : 0;
    const extra = flags & 0x04 ? u32() : 0;
    let wide = Boolean(flags & 0x01);
    let text = '';
    let left = characters;
    while (left > 0) {
      if (position >= segments[segment].length) { advance(); wide = Boolean(byte() & 0x01); }
      const available = segments[segment].length - position;
      const count = Math.min(left, wide ? Math.floor(available / 2) : available);
      if (count <= 0) { advance(); wide = Boolean(byte() & 0x01); continue; }
      for (let i = 0; i < count; i += 1) text += String.fromCharCode(wide ? u16() : byte());
      left -= count;
    }
    skip(runs * 4 + extra);
    strings.push(text);
  }
  return strings;
}

function decodeRk(raw) {
  const divide = raw & 1;
  let value;
  if (raw & 2) {
    value = raw >> 2;
  } else {
    const buffer = new DataView(new ArrayBuffer(8));
    buffer.setUint32(4, (raw & 0xfffffffc) >>> 0, true);
    value = buffer.getFloat64(0, true);
  }
  return divide ? value / 100 : value;
}

function readUnicodeString(data, offset, lengthBytes) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const characters = lengthBytes === 2 ? view.getUint16(offset, true) : data[offset];
  const flags = data[offset + lengthBytes];
  let position = offset + lengthBytes + 1;
  if (flags & 0x08) position += 2;
  if (flags & 0x04) position += 4;
  let text = '';
  for (let index = 0; index < characters; index += 1) {
    if (flags & 0x01) { text += String.fromCharCode(view.getUint16(position, true)); position += 2; } else { text += String.fromCharCode(data[position]); position += 1; }
  }
  return text;
}

function readSheetCells(stream, sheetOffset, shared) {
  const cells = new Map(); // "row,col" -> value
  let pendingFormula = null;
  let depth = 0;
  const put = (row, col, value) => {
    if (row >= MAX_ROWS || col >= MAX_COLS) return;
    cells.set(row * 1024 + col, value);
  };
  for (const record of records(stream, sheetOffset)) {
    const { id, data } = record;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (id === 0x0809) { depth += 1; continue; }
    if (id === 0x000a) { depth -= 1; if (depth <= 0) break; continue; }
    if (depth !== 1) continue; // ignore embedded charts and the like
    if (id === 0x00fd && data.length >= 10) put(view.getUint16(0, true), view.getUint16(2, true), shared[view.getUint32(6, true)] ?? '');
    else if (id === 0x0203 && data.length >= 14) put(view.getUint16(0, true), view.getUint16(2, true), view.getFloat64(6, true));
    else if (id === 0x027e && data.length >= 10) put(view.getUint16(0, true), view.getUint16(2, true), decodeRk(view.getUint32(6, true)));
    else if (id === 0x00bd && data.length >= 6) {
      const row = view.getUint16(0, true);
      const first = view.getUint16(2, true);
      const last = view.getUint16(data.length - 2, true);
      for (let col = first; col <= last; col += 1) {
        const at = 4 + (col - first) * 6;
        if (at + 6 > data.length - 2) break;
        put(row, col, decodeRk(view.getUint32(at + 2, true)));
      }
    } else if (id === 0x0204 && data.length >= 8) put(view.getUint16(0, true), view.getUint16(2, true), readUnicodeString(data, 6, 2));
    else if (id === 0x0006 && data.length >= 20) {
      const row = view.getUint16(0, true);
      const col = view.getUint16(2, true);
      if (view.getUint16(12, true) === 0xffff) {
        pendingFormula = data[6] === 0 ? { row, col } : null; // 0 = text result, which follows in a STRING record
      } else {
        const value = view.getFloat64(6, true);
        if (Number.isFinite(value)) put(row, col, value);
        pendingFormula = null;
      }
    } else if (id === 0x0207 && pendingFormula) {
      put(pendingFormula.row, pendingFormula.col, readUnicodeString(data, 0, 2));
      pendingFormula = null;
    }
  }
  return cells;
}

const csvCell = value => {
  const text = typeof value === 'number' ? String(value) : String(value ?? '').replace(/[\r\n]+/g, ' ');
  return /[",]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
};

// Cells are keyed row * 1024 + column.
export function cellsToCsv(cells) {
  let maxRow = 0; let maxCol = 0;
  for (const key of cells.keys()) { maxRow = Math.max(maxRow, Math.floor(key / 1024)); maxCol = Math.max(maxCol, key % 1024); }
  const lines = [];
  for (let row = 0; row <= maxRow; row += 1) {
    const line = [];
    for (let col = 0; col <= maxCol; col += 1) line.push(csvCell(cells.get(row * 1024 + col)));
    lines.push(line.join(','));
  }
  return lines.join('\n');
}

// Returns CSV text for the first worksheet that has any data.
export function xlsToCsv(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > XLS_MAX_BYTES) fail('That file is too large to import (limit 12 MB).');
  if (isZipFile(bytes)) fail('This is a newer .xlsx workbook. In Excel choose File, Save As, and pick "Excel 97-2003 Workbook (.xls)" or "CSV", then import that file.');
  if (!isLegacyXls(bytes)) fail('This does not look like an Excel .xls file.');

  let stream;
  try { stream = readCompoundStream(bytes); } catch (error) {
    if (error instanceof XlsError) throw error;
    fail('The .xls file is damaged or unreadable.');
  }
  try {
    const sheets = [];
    let sstSegments = null;
    let collecting = false;
    let globalsDone = false;
    let version = 0;
    for (const record of records(stream)) {
      const view = new DataView(record.data.buffer, record.data.byteOffset, record.data.byteLength);
      if (record.id === 0x0809 && !version) { version = view.getUint16(0, true); if (version !== 0x0600) fail('This is an Excel 5/95 file. Open it in Excel and save it as .xls (97-2003) or CSV, then import that.'); continue; }
      if (record.id === 0x002f) fail('This workbook is password protected. Remove the password in Excel, then import it again.');
      if (record.id === 0x00fc) { sstSegments = [record.data]; collecting = true; continue; }
      if (record.id === 0x003c && collecting) { sstSegments.push(record.data); continue; }
      collecting = false;
      if (record.id === 0x0085 && record.data.length >= 8) {
        const sheetType = record.data[5] & 0x0f;
        const hidden = record.data[4] & 0x03;
        if (sheetType === 0 && !hidden) sheets.push(view.getUint32(0, true));
      }
      if (record.id === 0x000a) { globalsDone = true; break; }
    }
    void globalsDone;
    if (!version) fail('No Excel data was found in this file.');
    const shared = sstSegments ? readSharedStrings(sstSegments) : [];
    for (const offset of sheets) {
      const cells = readSheetCells(stream, offset, shared);
      if (!cells.size) continue;
      return cellsToCsv(cells);
    }
    return '';
  } catch (error) {
    if (error instanceof XlsError) throw error;
    fail('The .xls file is damaged or uses a feature this reader does not support. Save it as CSV and import that.');
  }
}
