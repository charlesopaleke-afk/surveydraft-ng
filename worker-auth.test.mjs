import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyAccessIdentity, validateProjectPayload } from './worker.js';

test('cloud endpoints fail closed when Cloudflare Access is not configured', async () => {
  const request = new Request('https://example.workers.dev/api/projects');
  const result = await verifyAccessIdentity(request, {});
  assert.deepEqual(result, { ok: false, status: 503, code: 'AUTH_NOT_CONFIGURED' });
});

test('cloud endpoints reject missing Access JWTs before attempting key retrieval', async () => {
  const request = new Request('https://example.workers.dev/api/projects');
  const result = await verifyAccessIdentity(request, {
    ACCESS_TEAM_DOMAIN: 'https://example-team.cloudflareaccess.com',
    ACCESS_AUD: 'test-audience'
  });
  assert.deepEqual(result, { ok: false, status: 401, code: 'AUTH_REQUIRED' });
});

test('Access authentication refuses non-Cloudflare issuer domains', async () => {
  const request = new Request('https://example.workers.dev/api/projects');
  const result = await verifyAccessIdentity(request, {
    ACCESS_TEAM_DOMAIN: 'https://attacker.example',
    ACCESS_AUD: 'test-audience'
  });
  assert.deepEqual(result, { ok: false, status: 503, code: 'AUTH_CONFIGURATION_INVALID' });
});

test('cloud project validation accepts the current local project record shape', () => {
  const project = {
    schemaVersion: 5,
    id: '8a83eeb9-6dcc-47ea-9e13-5ebf1a5bc408',
    name: 'Test field survey',
    points: [
      { id: '1', easting: 500000, northing: 760250 },
      { id: '2', easting: 500016.5, northing: 760250 },
      { id: '3', easting: 500017, northing: 760220 }
    ],
    annotations: [],
    layers: []
  };
  assert.equal(validateProjectPayload(project), null);
});

test('cloud project validation refuses malformed identifiers and coordinates', () => {
  const base = {
    schemaVersion: 5,
    id: '../other-user-project',
    name: 'Test',
    points: [{ id: '1', easting: 500000, northing: 760250 }],
    annotations: []
  };
  assert.match(validateProjectPayload(base), /Project ID is invalid/);
  assert.match(validateProjectPayload({
    ...base,
    id: 'valid-project',
    points: [{ id: '1', easting: Number.NaN, northing: 760250 }]
  }), /invalid coordinate values/);
});

test('cloud project validation enforces metadata size limits', () => {
  const project = {
    schemaVersion: 5,
    id: 'valid-project',
    name: 'Large project',
    points: [],
    annotations: [],
    notes: 'x'.repeat(1024 * 1024)
  };
  assert.match(validateProjectPayload(project), /1 MiB cloud metadata limit/);
});
