// Reads the first worksheet of an .xlsx workbook (a zip of XML files) as CSV text, so the same
// coordinate parser that handles .csv files can read it. No dependencies: it uses the browser's
// (and Node's) built-in DecompressionStream. Cell formatting, including dates, is not applied.

import { XlsError, cellsToCsv, MAX_ROWS, MAX_COLS, XLS_MAX_BYTES } from './xls.mjs';

const MAX_PART_BYTES = 40 * 1024 * 1024; // decompressed size cap per part, against zip bombs
const MAX_ENTRIES = 2000;

const fail = message => { throw new XlsError(message); };

async function inflateRaw(data) {
  if (typeof DecompressionStream === 'undefined') fail('This browser cannot open .xlsx files. Save the workbook as CSV and import that.');
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_PART_BYTES) { await reader.cancel(); fail('The workbook is too large to import.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

function readZipDirectory(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65535); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) { eocd = at; break; }
  }
  if (eocd < 0) fail('This does not look like a valid .xlsx file.');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  if (count > MAX_ENTRIES) fail('The workbook has too many parts to import.');
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) fail('The .xlsx file is damaged.');
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { method, compressed, localOffset });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return { entries, view };
}

async function readPart(bytes, directory, name) {
  const entry = directory.entries.get(name);
  if (!entry) return null;
  const { view } = directory;
  const at = entry.localOffset;
  if (at + 30 > bytes.length || view.getUint32(at, true) !== 0x04034b50) fail('The .xlsx file is damaged.');
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  if (start + entry.compressed > bytes.length) fail('The .xlsx file is damaged.');
  const data = bytes.subarray(start, start + entry.compressed);
  if (entry.method === 0) return data;
  if (entry.method !== 8) fail('The .xlsx file uses a compression method this reader does not support.');
  try { return await inflateRaw(data); } catch (error) {
    if (error instanceof XlsError) throw error;
    fail('The .xlsx file is damaged.');
  }
}

const decodeText = bytes => new TextDecoder('utf-8').decode(bytes);

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, code) => {
    const lower = code.toLowerCase();
    if (lower === 'amp') return '&'; if (lower === 'lt') return '<'; if (lower === 'gt') return '>';
    if (lower === 'quot') return '"'; if (lower === 'apos') return "'";
    const number = lower[1] === 'x' ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
    return Number.isFinite(number) && number > 0 && number < 0x110000 ? String.fromCodePoint(number) : '';
  });
}

// All <t> text inside a fragment (a shared string or inline string, with or without rich-text runs).
function textOf(fragment) {
  let text = '';
  const pattern = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t\s*\/>/g;
  let match;
  while ((match = pattern.exec(fragment))) text += decodeEntities(match[1] ?? '');
  return text;
}

function columnIndex(letters) {
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function attribute(tag, name) {
  const match = new RegExp('\\s' + name + '="([^"]*)"').exec(tag);
  return match ? decodeEntities(match[1]) : null;
}

function readSharedStrings(xml) {
  const strings = [];
  const pattern = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>|<si\s*\/>/g;
  let match;
  while ((match = pattern.exec(xml))) strings.push(textOf(match[1] ?? ''));
  return strings;
}

function readSheetCells(xml, shared) {
  const cells = new Map();
  const cellPattern = /<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g;
  let match; let nextRow = 0; let nextCol = 0;
  const rowPattern = /<row(\s[^>]*)?>([\s\S]*?)<\/row>/g;
  let rowMatch;
  while ((rowMatch = rowPattern.exec(xml))) {
    const rowNumber = attribute(rowMatch[1] ?? '', 'r');
    const row = rowNumber ? Number(rowNumber) - 1 : nextRow;
    nextRow = row + 1; nextCol = 0;
    cellPattern.lastIndex = 0;
    const body = rowMatch[2];
    while ((match = cellPattern.exec(body))) {
      const tag = match[1] ?? '';
      const reference = /^([A-Z]+)(\d+)$/.exec(attribute(tag, 'r') ?? '');
      const col = reference ? columnIndex(reference[1]) : nextCol;
      nextCol = col + 1;
      if (row < 0 || row >= MAX_ROWS || col < 0 || col >= MAX_COLS) continue;
      const inner = match[2] ?? '';
      const type = attribute(tag, 't');
      const rawValue = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value;
      if (type === 'inlineStr') value = textOf(inner);
      else if (rawValue === undefined) continue;
      else if (type === 's') value = shared[Number(rawValue)] ?? '';
      else if (type === 'str') value = decodeEntities(rawValue);
      else if (type === 'b') value = rawValue === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'e') continue;
      else { value = Number(rawValue); if (!Number.isFinite(value)) continue; }
      cells.set(row * 1024 + col, value);
    }
  }
  return cells;
}

export function isXlsxZip(bytes) {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

// Returns CSV text for the first visible worksheet that has data.
export async function xlsxToCsv(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > XLS_MAX_BYTES) fail('That file is too large to import (limit 12 MB).');
  if (!isXlsxZip(bytes)) fail('This does not look like an Excel .xlsx file.');
  const directory = readZipDirectory(bytes);
  if (directory.entries.has('EncryptedPackage')) fail('This workbook is password protected. Remove the password in Excel, then import it again.');
  const workbook = await readPart(bytes, directory, 'xl/workbook.xml');
  if (!workbook) fail('No Excel workbook was found inside this file.');
  const workbookXml = decodeText(workbook);
  const relsPart = await readPart(bytes, directory, 'xl/_rels/workbook.xml.rels');
  const rels = new Map();
  if (relsPart) {
    for (const tag of decodeText(relsPart).match(/<Relationship\s[^>]*>/g) ?? []) rels.set(attribute(tag, 'Id'), attribute(tag, 'Target'));
  }
  const sheetPaths = [];
  for (const tag of workbookXml.match(/<sheet\s[^>]*>/g) ?? []) {
    if (attribute(tag, 'state') && attribute(tag, 'state') !== 'visible') continue;
    const target = rels.get(attribute(tag, 'r:id'));
    if (!target) continue;
    sheetPaths.push(target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.?\//, ''));
  }
  if (!sheetPaths.length && directory.entries.has('xl/worksheets/sheet1.xml')) sheetPaths.push('xl/worksheets/sheet1.xml');
  const sharedPart = await readPart(bytes, directory, 'xl/sharedStrings.xml');
  const shared = sharedPart ? readSharedStrings(decodeText(sharedPart)) : [];
  for (const path of sheetPaths) {
    const part = await readPart(bytes, directory, path);
    if (!part) continue;
    const cells = readSheetCells(decodeText(part), shared);
    if (cells.size) return cellsToCsv(cells);
  }
  return '';
}
