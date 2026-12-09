import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';

import { PYTHON_CMD } from '../utils/pythonEnv.js';

const execFileAsync = promisify(execFile);
const script = fileURLToPath(new URL('../../algorithm/vision/pose_estimate.py', import.meta.url));

const runPose = payload => new Promise((resolve, reject) => {
  const proc = spawn(PYTHON_CMD, ['-u', script], { windowsHide: true });
  let stdout = '', stderr = '';
  proc.stdout.on('data', chunk => { stdout += chunk; });
  proc.stderr.on('data', chunk => { stderr += chunk; });
  proc.on('close', () => {
    try { resolve(JSON.parse(stdout.trim())); } catch { reject(new Error(stderr || stdout)); }
  });
  proc.stdin.end(JSON.stringify(payload));
});

test('阶段 C：姿态深度按毫米输出且严重遮挡阻断', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ipris-pose-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const depth = path.join(dir, 'depth.png');
  const mask = path.join(dir, 'mask.png');
  const rotated30 = path.join(dir, 'rotated30.png');
  const rotated45 = path.join(dir, 'rotated45.png');
  const occluded = path.join(dir, 'occluded.png');
  const code = `
import cv2, numpy as np
d = np.full((480, 640), 500, dtype=np.uint16)
m = np.zeros((480, 640), dtype=np.uint8); m[190:290, 270:370] = 255
r30 = np.zeros((480, 640), dtype=np.uint8)
cv2.fillPoly(r30, [cv2.boxPoints(((320, 240), (180, 60), 30)).astype(np.int32)], 255)
r45 = np.zeros((480, 640), dtype=np.uint8)
cv2.fillPoly(r45, [cv2.boxPoints(((320, 240), (160, 70), -45)).astype(np.int32)], 255)
o = np.zeros((480, 640), dtype=np.uint16); o[240, 320] = 500
cv2.imwrite(${JSON.stringify(depth)}, d)
cv2.imwrite(${JSON.stringify(mask)}, m)
cv2.imwrite(${JSON.stringify(rotated30)}, r30)
cv2.imwrite(${JSON.stringify(rotated45)}, r45)
cv2.imwrite(${JSON.stringify(occluded)}, o)
`;
  await execFileAsync(PYTHON_CMD, ['-c', code]);
  const payload = (file, maskFile = mask) => ({
    depthPath: file, maskPath: maskFile,
    intrinsics: { fx: 600, fy: 600, cx: 320, cy: 240 },
    extrinsics: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]]
  });
  const angleError = (actual, expected) => {
    const diff = Math.abs(actual - expected) % 180;
    return Math.min(diff, 180 - diff);
  };
  const normal = await runPose(payload(depth));
  assert.equal(normal.success, true);
  assert.ok(Math.abs(normal.positionBaseMm[2] - 500) < 0.01, JSON.stringify(normal.positionBaseMm));

  for (const [maskFile, expected] of [[rotated30, 30], [rotated45, -45]]) {
    const posed = await runPose(payload(depth, maskFile));
    assert.equal(posed.success, true);
    assert.ok(angleError(posed.orientationDeg.rz, expected) < 0.5,
      `yaw ${posed.orientationDeg.rz} vs ${expected}`);
  }

  const blocked = await runPose(payload(occluded));
  assert.equal(blocked.success, false);
  assert.match(blocked.message, /POSE_(OCCLUDED|INSUFFICIENT_DEPTH)/);
});
