import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listenOnBackendPort, resolveBackendPort } from './backendPort.mjs';

test('uses the same default, local development value and environment overrides', async t => {
  const missing = new URL('./missing-port-test-file', import.meta.url);
  const folder = await mkdtemp(join(tmpdir(), 'ipris-port-'));
  const local = join(folder, '.env.development.local');
  await writeFile(local, 'UNRELATED=1\nIPRIS_BACKEND_PORT = "3001" # local port\n');
  t.after(async () => { await unlink(local); await rmdir(folder); });
  assert.equal(resolveBackendPort({}, missing), 3000);
  assert.equal(resolveBackendPort({}, local), 3001);
  assert.equal(resolveBackendPort({ NODE_ENV: 'production' }, local), 3000);
  assert.equal(resolveBackendPort({ PORT: '3002' }, local), 3002);
  assert.equal(resolveBackendPort({ IPRIS_BACKEND_PORT: '3003', PORT: '3002' }, local), 3003);
  assert.throws(() => resolveBackendPort({ IPRIS_BACKEND_PORT: '3001x' }), /端口号/);
  assert.throws(() => resolveBackendPort({ IPRIS_BACKEND_PORT: '65536' }), /端口号/);
});

test('occupied backend keeps its port; a second instance fails explicitly', async t => {
  const existing = createServer();
  existing.listen(0, '0.0.0.0');
  await once(existing, 'listening');
  t.after(() => new Promise(resolve => existing.close(resolve)));
  const port = existing.address().port;
  const attempted = [];
  await assert.rejects(listenOnBackendPort({ listen(value, host) {
    attempted.push(value);
    return createServer().listen(value, host);
  } }, port), /已被占用，未启动第二个后端/);
  assert.deepEqual(attempted, [port]);
  assert.equal(existing.listening, true);
});
