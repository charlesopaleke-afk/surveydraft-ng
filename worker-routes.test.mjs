import test from 'node:test';
import assert from 'node:assert/strict';
import { handleProjects } from './worker.js';

// A tiny stand-in for D1 that records every statement and returns canned rows.
function fakeDb({ rows = [], failOn = null, existing = null } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        bind(...args) {
          calls.push({ sql, args });
          const guard = () => { if (failOn && sql.includes(failOn)) throw new Error('simulated D1 failure'); };
          return {
            all: async () => { guard(); return { results: rows }; },
            first: async () => { guard(); return sql.startsWith('SELECT owner_id') ? existing : (rows[0] ?? null); },
            run: async () => { guard(); return { success: true }; }
          };
        }
      };
    }
  };
}

const user = { id: 'owner-1', email: 'owner@example.com' };
const row = {
  id: 'project-1', name: 'Plot A', schema_version: 6,
  metadata_json: JSON.stringify({ id: 'project-1', name: 'Plot A', points: [{ id: '1', easting: 1, northing: 1 }] }),
  created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T11:00:00.000Z'
};
const call = (env, path, init) => {
  const url = new URL('https://example.workers.dev' + path);
  return handleProjects(new Request(url, init), env, user, url);
};

test('the summary list never reads or returns project JSON', async () => {
  const db = fakeDb({ rows: [{ ...row, metadata_json: undefined }] });
  const response = await call({ DB: db }, '/api/projects?summary=1');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.ok(!db.calls[0].sql.includes('metadata_json'));
  assert.deepEqual(db.calls[0].args, ['owner-1']);
  assert.deepEqual(Object.keys(body.projects[0]).sort(), ['createdAt', 'id', 'name', 'schemaVersion', 'updatedAt']);
});

test('the full list still returns each project and is scoped to the signed-in owner', async () => {
  const db = fakeDb({ rows: [row] });
  const body = await (await call({ DB: db }, '/api/projects')).json();
  assert.equal(body.projects[0].project.points.length, 1);
  assert.match(db.calls[0].sql, /WHERE owner_id = \?/);
  assert.deepEqual(db.calls[0].args, ['owner-1']);
});

test('fetching one project is scoped by both project ID and owner', async () => {
  const db = fakeDb({ rows: [row] });
  const response = await call({ DB: db }, '/api/projects/project-1');
  assert.equal(response.status, 200);
  assert.match(db.calls[0].sql, /owner_id = \?/);
  assert.deepEqual(db.calls[0].args, ['project-1', 'owner-1']);
  const missing = await call({ DB: fakeDb({ rows: [] }) }, '/api/projects/project-1');
  assert.equal(missing.status, 404);
});

const newProject = {
  schemaVersion: 6, id: 'project-2', name: 'New plot',
  points: [{ id: '1', easting: 500000, northing: 760250 }], annotations: [], layers: []
};

test('creating a project succeeds even if writing the audit event fails', async () => {
  const db = fakeDb({ failOn: 'sync_events' });
  const response = await call({ DB: db }, '/api/projects', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: newProject })
  });
  assert.equal(response.status, 201);
  assert.ok(db.calls.some(c => c.sql.startsWith('INSERT INTO projects')));
});

test('creating a project with an ID that already exists is a conflict, not an overwrite', async () => {
  const db = fakeDb({ existing: { owner_id: 'someone-else' } });
  const response = await call({ DB: db }, '/api/projects', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: newProject })
  });
  assert.equal(response.status, 409);
  assert.ok(!db.calls.some(c => c.sql.startsWith('INSERT INTO projects')));
});
