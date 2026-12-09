import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import sqlite3 from 'sqlite3';
import { createAlgorithmImageInputs, IMAGE_UPLOAD_LIMIT } from '../services/algorithmImageInputs.js';
import { createAlgorithmRunModel } from '../db/algorithmRunModel.js';
import { PYTHON_CMD } from '../utils/pythonEnv.js';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const camera = { type: 'webcam', index: 3 };

test('live or offline input is explicit, and production task sources cannot consume offline images', () => {
  const inputs = createAlgorithmImageInputs();
  const [sample] = inputs.samples();
  assert.deepEqual(inputs.lockInput('a', { kind: 'live', camera, channel: 'local' }, undefined, 'monitor'), {
    camera, imageInput: { kind: 'live', channel: 'local' }
  });
  assert.equal(inputs.lockInput('a', undefined, camera, 'task-monitor').camera.index, 3);
  const offline = inputs.lockInput('a', { kind: 'sample', sampleId: sample.sampleId }, camera, 'monitor');
  assert.equal(offline.camera, null);
  assert.equal(offline.imageInput.kind, 'sample');
  assert.equal(offline.imageInput.sha256, sha(inputs.previewSample(sample.sampleId)));
  assert.throws(() => inputs.lockInput('a', { kind: 'sample', sampleId: sample.sampleId }, undefined, 'task-monitor'), { status: 400 });
  assert.throws(() => inputs.lockInput('a', { kind: 'upload', assetId: randomUUID() }, undefined, 'task-monitor'), { status: 400 });
  assert.throws(() => inputs.lockInput('a', { kind: 'sample', sampleId: '../unknown.png' }, camera, 'monitor'), { status: 400 });
  assert.throws(() => inputs.lockInput('a', undefined, undefined, 'monitor'), { status: 400 });
  assert.throws(() => inputs.lockInput('a', { kind: 'live', camera: { type: 'realsense', index: 1 } }, undefined, 'monitor'), { status: 400 });
});

test('validated upload is private, pinned across stages, bounded and never silently replaced', async () => {
  let clock = 100;
  const normalize = async bytes => ({ bytes: Buffer.from(bytes), width: 3, height: 2 });
  const inputs = createAlgorithmImageInputs({ now: () => clock, normalize, ttl: 30, maxBytes: 10 });
  const upload = await inputs.upload('a', Buffer.from('offline'), 'image/png', '../实验工件.png');
  assert.equal(upload.name, '实验工件.png');
  assert.equal(upload.expiresAt, 130);
  assert.throws(() => inputs.previewUpload('b', upload.assetId), { status: 404 });
  assert.throws(() => inputs.lockInput('b', upload, camera, 'monitor'), { status: 404 });
  clock = 120;
  const snapshot = inputs.lockInput('a', upload, camera, 'monitor');
  assert.equal(snapshot.camera, null);
  const simulateStep = () => inputs.withOfflineInput('a', snapshot.imageInput, async resolved => {
    assert.equal(resolved.captureId, null);
    assert.equal(resolved.source, 'upload');
    assert.equal(sha(await readFile(resolved.imagePath)), upload.sha256);
    return resolved.imagePath;
  });
  const temporary = await simulateStep();
  await assert.rejects(readFile(temporary), { code: 'ENOENT' });
  assert.equal(sha(inputs.previewUpload('a', upload.assetId)), upload.sha256);
  await assert.rejects(inputs.upload('a', Buffer.from('oversize'), 'image/png', 'new.png'), { status: 429 });
  await assert.rejects(inputs.upload('a', Buffer.alloc(IMAGE_UPLOAD_LIMIT + 1), 'image/png', 'large.png'), { status: 413 });
  await assert.rejects(inputs.upload('a', Buffer.from('gif'), 'image/gif', 'demo.gif'), { status: 415 });
  clock = 131; // the pre-run expiry passed, but the selected image was renewed
  await simulateStep();
  clock = 151;
  await assert.rejects(simulateStep(), { status: 404 });
});

test('actual Pillow validation rejects corrupted/mislabeled images and preserves preview orientation', async () => {
  const inputs = createAlgorithmImageInputs();
  const [sample] = inputs.samples();
  const png = inputs.previewSample(sample.sampleId);
  const accepted = await inputs.upload('a', png, 'image/png', 'sample.png');
  assert.equal(accepted.width, sample.width);
  assert.equal(accepted.height, sample.height);
  assert.equal(sha(inputs.previewUpload('a', accepted.assetId)), accepted.sha256);
  await assert.rejects(inputs.upload('a', png, 'image/jpeg', 'mislabeled.jpg'), { status: 422 });
  await assert.rejects(inputs.upload('a', png.subarray(0, 20), 'image/png', 'broken.png'), { status: 422 });
  const makeJpeg = spawnSync(PYTHON_CMD, ['-c', [
    'from PIL import Image', 'import sys', 'img=Image.new("RGB", (12, 20), (255, 0, 0))',
    'exif=img.getexif()', 'exif[274]=6', 'img.save(sys.stdout.buffer, format="JPEG", exif=exif)'
  ].join('\n')]);
  assert.equal(makeJpeg.status, 0, String(makeJpeg.stderr));
  const jpeg = await inputs.upload('a', makeJpeg.stdout, 'image/jpeg', 'rotated.jpg');
  assert.equal(jpeg.width, 20);
  assert.equal(jpeg.height, 12);
  const toowide = spawnSync(PYTHON_CMD, ['-c', 'from PIL import Image; import sys; Image.new("RGB",(5000,12)).save(sys.stdout.buffer,format="PNG")']);
  assert.equal(toowide.status, 0);
  await assert.rejects(inputs.upload('a', toowide.stdout, 'image/png', 'wide.png'), { status: 422 });
});

test('trace snapshots keep version 2, hide private asset identifiers and survive step handoff', async t => {
  const db = new sqlite3.Database(':memory:');
  t.after(() => new Promise((resolve, reject) => db.close(error => error ? reject(error) : resolve())));
  const model = createAlgorithmRunModel(db);
  const input = { kind: 'upload', assetId: randomUUID(), name: 'offline.png', width: 20, height: 12, sha256: 'input-hash' };
  const { id } = await model.start('a', '测试', { requestId: randomUUID(), mode: '全流程自动', source: 'monitor', model: 'yolo26', imageInput: input, parameters: {} });
  const detect = await model.beginStep(id, 'a', 'detect', randomUUID(), false);
  assert.deepEqual(detect.imageInput, input);
  await model.finishStep(id, detect.stepId, { ok: true, output: [{ confidence: 0.9 }] });
  const select = await model.beginStep(id, 'a', 'select', randomUUID(), false);
  assert.deepEqual(select.imageInput, input);
  assert.deepEqual(select.input, [{ confidence: 0.9 }]);
  const detail = await model.detail(id);
  assert.equal(detail.rule_version, 2);
  assert.equal(detail.image_input.name, input.name);
  assert.equal(detail.image_input.assetId, undefined);
  assert.equal((await model.list({ limit: 1 })).rows[0].image_input.kind, 'upload');
});
