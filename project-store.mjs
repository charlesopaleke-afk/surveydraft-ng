import { normalizeDrawingLayers } from './drawing.mjs';
import { createSheetText } from './sheet-text.mjs';
import { workspaceSuffix } from './workspace.mjs';

const DATABASE_BASE_NAME = 'surveydraft-ng-local';
const DATABASE_VERSION = 1;
const STORE_NAME = 'projects';

function createId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'project-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

export function createProjectRecord(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Project data must be an object.');
  }
  const name = String(input.name ?? '').trim();
  if (!name) throw new TypeError('A project name is required.');
  if (!Array.isArray(input.points)) throw new TypeError('Project coordinates must be an array.');
  if (!Array.isArray(input.annotations)) throw new TypeError('Project annotations must be an array.');

  const now = new Date().toISOString();
  return {
    schemaVersion: 6,
    id: String(input.id ?? createId()),
    name,
    status: ['draft', 'in-progress', 'completed'].includes(input.status) ? input.status : 'in-progress',
    // Sheet text can arrive from a backup file or the cloud, so every item is
    // rebuilt through the validating constructor; malformed items are dropped.
    sheetText: Array.isArray(input.sheetText)
      ? input.sheetText.flatMap(item => {
        try { return [createSheetText(item)]; } catch { return []; }
      })
      : [],
    unit: input.unit === 'ft' || input.unit === 'usft' ? input.unit : 'm',
    crs: String(input.crs ?? 'Unknown — not confirmed'),
    crsConfirmed: input.crsConfirmed === true,
    points: input.points.map(point => ({ ...point })),
    annotations: input.annotations.map(annotation => structuredClone(annotation)),
    planDetails: { ...(input.planDetails ?? {}) },
    pageSize: input.pageSize === 'A3' ? 'A3' : 'A4',
    planScale: String(input.planScale).toLowerCase() === 'auto' ? 'auto' : Number(input.planScale) > 0 ? Number(input.planScale) : 500,
    templateId: ['standard', 'compact', 'expanded'].includes(input.templateId) ? input.templateId : 'standard',
    planTitle: String(input.planTitle ?? 'SURVEY PLAN'),
    scaleFactorNote: String(input.scaleFactorNote ?? ''),
    includeCoordinateSchedule: input.includeCoordinateSchedule !== false,
    showCoordinateGrid: input.showCoordinateGrid === true,
    planOffsetXmm: Number.isFinite(Number(input.planOffsetXmm)) ? Number(input.planOffsetXmm) : 0,
    planOffsetYmm: Number.isFinite(Number(input.planOffsetYmm)) ? Number(input.planOffsetYmm) : 0,
    layers: normalizeDrawingLayers(input.layers),
    createdAt: input.createdAt ?? now,
    updatedAt: now
  };
}

export function serializeProjectBackup(input) {
  const record = createProjectRecord(input);
  return JSON.stringify({
    application: 'SurveyDraft NG',
    backupVersion: 1,
    exportedAt: new Date().toISOString(),
    project: record
  }, null, 2);
}

export function parseProjectBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(String(text));
  } catch {
    throw new TypeError('The selected backup is not valid JSON.');
  }
  if (parsed?.application !== 'SurveyDraft NG' || parsed?.backupVersion !== 1) {
    throw new TypeError('This file is not a supported SurveyDraft NG project backup.');
  }
  return createProjectRecord(parsed.project);
}

function openDatabase(name = DATABASE_BASE_NAME + workspaceSuffix()) {
  if (!globalThis.indexedDB) {
    return Promise.reject(new Error('IndexedDB is not available in this browser context. Open the app over HTTPS or localhost.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local project storage.'));
    request.onblocked = () => reject(new Error('Project storage upgrade is blocked by another open SurveyDraft tab.'));
  });
}

function runTransaction(mode, operation) {
  return openDatabase().then(database => new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    let request;
    try {
      request = operation(store);
    } catch (error) {
      database.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => {
      resolve(request?.result);
      database.close();
    };
    transaction.onerror = () => {
      reject(transaction.error ?? new Error('Local project storage transaction failed.'));
      database.close();
    };
    transaction.onabort = () => {
      reject(transaction.error ?? new Error('Local project storage transaction was aborted.'));
      database.close();
    };
  }));
}

// Drafts saved before accounts existed live in the unsuffixed database. The first account to
// sign in on a device takes them over once, so nothing is stranded. Returns how many were copied.
export async function copyLegacyProjectsToWorkspace() {
  if (!workspaceSuffix()) return 0;
  const legacyDatabase = await openDatabase(DATABASE_BASE_NAME);
  const legacy = await new Promise((resolve, reject) => {
    const request = legacyDatabase.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(request.result ?? []);
    request.onerror = () => reject(request.error ?? new Error('Could not read earlier local projects.'));
  }).finally(() => legacyDatabase.close());
  const existing = new Set((await runTransaction('readonly', store => store.getAllKeys())) ?? []);
  let copied = 0;
  for (const record of legacy) {
    if (!record?.id || existing.has(record.id)) continue;
    await runTransaction('readwrite', store => store.put(record));
    copied += 1;
  }
  return copied;
}

export async function saveProject(input) {
  const record = createProjectRecord(input);
  if (!input.createdAt) {
    const existing = await runTransaction('readonly', store => store.get(record.id));
    if (existing?.createdAt) record.createdAt = existing.createdAt;
  }
  await runTransaction('readwrite', store => store.put(record));
  return record;
}

export async function getProject(id) {
  const record = await runTransaction('readonly', store => store.get(String(id)));
  if (!record) throw new Error('The selected project could not be found in this browser.');
  return record;
}

export async function listProjects() {
  const records = await runTransaction('readonly', store => store.getAll());
  return records
    .map(record => ({
      id: record.id,
      name: record.name,
      updatedAt: record.updatedAt,
      pointCount: record.points?.length ?? 0,
      status: record.status ?? 'in-progress'
    }))
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export async function deleteProject(id) {
  await runTransaction('readwrite', store => store.delete(String(id)));
  return true;
}

/**
 * True when the stored copy of a project was saved by someone else (another tab or
 * window) after this tab last loaded or saved it, so writing now would replace
 * their changes. Unknown timestamps never count as stale.
 */
export function isStaleLocalWrite(lastKnownUpdatedAt, storedUpdatedAt) {
  return Boolean(lastKnownUpdatedAt && storedUpdatedAt && lastKnownUpdatedAt !== storedUpdatedAt);
}
