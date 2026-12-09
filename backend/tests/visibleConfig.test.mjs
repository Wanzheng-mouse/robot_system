import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

test('visible config save, reset and rollback preserve live visual defaults without changing legacy calls', async () => {
  // Both the app DBs and the robot service stay isolated when this test runs from a live checkout.
  const root = await mkdtemp(join(tmpdir(), 'ipris-visible-config-'));
  const expr = import.meta.resolve('express');
  const sqlite = import.meta.resolve('sqlite3');
  const source = relative => new URL(relative, import.meta.url);
  const copy = (relative, destination) => copyFile(source(relative), join(root, destination));
  try {
    await Promise.all(['db', 'routes', 'middleware', 'services'].map(name => mkdir(join(root, name))));
    await Promise.all([
      writeFile(join(root, 'package.json'), '{"type":"module"}'),
      copy('../db/configModel.js', 'db/configModel.js'),
      copy('../db/logModel.js', 'db/logModel.js'),
      copy('../middleware/permissions.js', 'middleware/permissions.js'),
      writeFile(join(root, 'db/database.js'),
        (await readFile(source('../db/database.js'), 'utf8')).replace("'sqlite3'", JSON.stringify(sqlite))),
      writeFile(join(root, 'routes/configRoutes.js'),
        (await readFile(source('../routes/configRoutes.js'), 'utf8')).replace("'express'", JSON.stringify(expr))),
      writeFile(join(root, 'services/robotService.js'),
        'export const robotService = { async restart() {}, async applySafetyConfig() {} };')
    ]);

    await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { fileURLToPath } from 'node:url';
      import express from ${JSON.stringify(expr)};
      import sqlite3 from ${JSON.stringify(sqlite)};
      const base = ${JSON.stringify(pathToFileURL(root + '/').href)};
      const { default: router } = await import(base + 'routes/configRoutes.js');
      const logs = await import(base + 'db/logModel.js');
      const { getVisionConfig } = await import(base + 'db/configModel.js');
      await logs.init();
      const app = express();
      app.use(express.json());
      let role = 'admin';
      // Inject a server-side fixture identity, not a client-provided role.
      app.use('/api', (req, _res, next) => { req.user = { role, username: 'fixture' }; next(); }, router);
      const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
      try {
        const api = 'http://127.0.0.1:' + server.address().port + '/api/config';
        const request = async (path = '', method = 'GET', data) => {
          const response = await fetch(api + path, {
            method, ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {})
          });
          return { status: response.status, ...(await response.json()) };
        };
        const config = async (...args) => {
          const response = await request(...args);
          assert.equal(response.status, 200, JSON.stringify(response));
          assert.equal(response.success, true);
          return response;
        };
        const initial = await config();
        const original = { ...initial.data.vision, detectionConf: 0.42, detectionIou: 0.38, samThreshold: 0.61, grabcutIterations: 8, cameraIndex: 3 };
        const older = await config('', 'PUT', { data: { ...initial.data, vision: original,
          robot: { ...initial.data.robot, gripForceN: 48 } } });
        const current = { ...original, detectionConf: 0.72, cameraIndex: 7 };
        const latest = await config('', 'PUT', { data: { ...older.data, vision: current } });
        assert.equal(latest.version, older.version + 1);

        const saved = await config('/visible', 'PUT', { data: { comm: { logLevel: 'warn' },
          vision: { detectionConf: 'invalid legacy value', cameraIndex: 19 } } });
        assert.deepEqual(saved.data.vision, current);
        assert.equal(saved.data.comm.logLevel, 'warn');
        assert.equal(saved.data.robot.gripForceN, 48);
        assert.deepEqual(await getVisionConfig(), current);

        const { robot, safety, comm } = initial.defaults;
        const reset = await config('/visible', 'PUT', { data: { robot, safety, comm } });
        assert.deepEqual(reset.data.vision, current);
        assert.equal(reset.data.robot.gripForceN, robot.gripForceN);
        const restored = await config('/visible/rollback', 'POST', { version: older.version });
        assert.deepEqual(restored.data.vision, current);
        assert.equal(restored.data.robot.gripForceN, 48);
        assert.equal(restored.version, reset.version + 1);
        const history = await config('/history');
        assert(history.data.some(row => row.version === older.version));
        assert(history.data.some(row => row.version === restored.version && row.comment.includes('保留视觉默认值')));
        assert.deepEqual(await getVisionConfig(), current);

        for (const deniedRole of ['operator', 'engineer']) {
          role = deniedRole;
          assert.equal((await request('/visible', 'PUT', { data: { comm: { logLevel: 'debug' } } })).status, 403);
          assert.equal((await request('/visible/rollback', 'POST', { version: older.version })).status, 403);
        }
        role = 'admin';
        assert.equal((await config()).version, restored.version);
        // Simulate a concurrent writer changing vision after this process cached the config.
        const newer = { ...current, detectionConf: 0.81 };
        const db = new sqlite3.Database(fileURLToPath(base + 'data/db/config.db'));
        try {
          await new Promise((resolve, reject) => db.run('UPDATE app_config SET data = ?, version = ? WHERE id = 1',
            [JSON.stringify({ ...restored.data, vision: newer }), restored.version + 1],
            error => error ? reject(error) : resolve()));
        } finally {
          await new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve()));
        }
        assert.equal((await request('/visible', 'PUT', { data: { comm: { logLevel: 'warn' } } })).status, 409);
        assert.deepEqual(await getVisionConfig(), newer);
        const legacyRollback = await config('/rollback', 'POST', { version: older.version });
        assert.deepEqual(legacyRollback.data.vision, original);
      } finally {
        await new Promise(resolve => server.close(resolve));
      }
    `], { timeout: 15000, maxBuffer: 1024 * 1024 });
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
