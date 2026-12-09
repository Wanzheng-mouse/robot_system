import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const port = 3317;
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  IPRIS_BACKEND_PORT: String(port),
  IPRIS_ROBOT_SIM: '1',
  IPRIS_VISION_SIM: '1',
  IPRIS_SIM: '1',
  IPRIS_ALGORITHM_RUNS_DB: '.p02-recheck-runs.db'
};
const child = spawn('cmd.exe', ['/c', 'npx', 'tsx', 'backend/server.ts'], { cwd: process.cwd(), env, stdio: 'ignore' });
let cookie = '';
const api = async (path, { method = 'GET', body } = {}) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60_000)
  });
  const set = response.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
};
const check = (ok, message, detail) => {
  if (!ok) throw new Error(`${message}: ${JSON.stringify(detail).slice(0, 1000)}`);
  console.log(`PASS ${message}`);
};
const poll = async (id, timeoutMs = 120_000) => {
  const deadline = Date.now() + timeoutMs;
  let detail;
  while (Date.now() < deadline) {
    const response = await api(`/api/algorithm-runs/${id}`);
    detail = response.data?.data;
    if (!detail) throw new Error(`读取详情失败: ${JSON.stringify(response).slice(0, 400)}`);
    if (['succeeded', 'failed', 'cancelled', 'interrupted'].includes(detail.status)) return detail;
    await delay(700);
  }
  throw new Error(`等待 ${id} 超时，状态=${detail?.status}`);
};

function chunk(tag, data) {
  const body = Buffer.concat([Buffer.from(tag), data]);
  let checksum = 0xffffffff;
  for (const byte of body) {
    checksum ^= byte;
    for (let i = 0; i < 8; i++) checksum = (checksum >>> 1) ^ ((checksum & 1) ? 0xedb88320 : 0);
  }
  const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE((checksum ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, body, crc]);
}
function blackPngDataUrl() {
  const width = 8, height = 8;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 0;
  const raw = Buffer.alloc((width + 1) * height);
  const bytes = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try { ready = (await fetch(`${base}/api/health`)).ok; } catch { /* wait */ }
    if (ready) break;
    await delay(500);
  }
  check(ready, '隔离后端启动');
  const login = await api('/api/login', { method: 'POST', body: { username: 'admin', password: 'password123', role: 'admin' } });
  check(login.status === 200 && login.data?.success, '登录');

  // 先建立并激活标定，抓帧时才能绑定标定版本。
  const session = await api('/api/calibration/sessions', {
    method: 'POST',
    body: { cameraKey: 'sim-camera-0', rigType: 'eye_to_hand', intrinsics: { fx: 600, fy: 600, cx: 320, cy: 240 } }
  });
  check(session.status === 200 && session.data?.data?.id, '建立仿真标定会话', session);
  await api(`/api/calibration/sessions/${session.data.data.id}/simulate-samples`, { method: 'POST', body: { count: 20, seed: 7 } });
  const solved = await api(`/api/calibration/sessions/${session.data.data.id}/solve`, { method: 'POST', body: {} });
  const calibrationId = solved.data?.data?.calibrationId;
  check(Boolean(calibrationId), '求解标定', solved);
  await api(`/api/calibration/calibrations/${calibrationId}/activate`, { method: 'POST', body: {} });

  const captured = await api('/api/vision/capture', {
    method: 'POST', body: { camera: { index: 0, type: 'webcam' }, simulate: true, seed: 7, noiseMm: 0.5 }
  });
  const captureId = captured.data?.data?.id;
  check(Boolean(captureId && captured.data.data.calibrationId === calibrationId), '抓帧绑定激活标定', captured.data.data);
  const captureMeta = await api(`/api/vision/capture/${captureId}`);
  check(captureMeta.status === 200 && captureMeta.data?.data?.captureClock === 'utc'
    && Boolean(captureMeta.data?.data?.robotPose) && captureMeta.data?.data?.calibrationId === calibrationId,
  '观测元数据下发时钟、位姿与标定绑定', captureMeta.data?.data);

  const payload = (extra = {}) => ({
    requestId: randomUUID(), mode: '抓取规划', model: 'yolo26', source: 'monitor',
    input: { kind: 'sample', sampleId: 'workpieces-v1' },
    parameters: { steps: {} }, executionMode: 'validation', captureId, ...extra
  });
  const tasksBefore = await api('/api/tasks?page=1&pageSize=1');
  const first = await api('/api/algorithm-runs/execute', { method: 'POST', body: payload() });
  const firstDetail = await poll(first.data.data.id);
  check(firstDetail.status === 'succeeded', '首次抓取规划成功', firstDetail);
  check((firstDetail.steps[0].output?.candidates?.length ?? 0) > 0
    && String(firstDetail.steps[0].summary || '').includes('候选:')
    && String(firstDetail.steps[0].summary || '').includes('深度:')
    && String(firstDetail.steps[0].summary || '').includes('标定:'),
  '抓取结果栏包含候选、深度质量与标定版本', firstDetail.steps[0]);

  const captureOnlyBody = payload();
  delete captureOnlyBody.input;
  const captureOnly = await api('/api/algorithm-runs/execute', { method: 'POST', body: captureOnlyBody });
  const captureOnlyDetail = await poll(captureOnly.data.data.id);
  check(captureOnlyDetail.status === 'succeeded'
    && captureOnlyDetail.steps[0].output?.observation?.captureId === captureId,
  '仅凭已锁定 captureId 可完成抓取规划', captureOnlyDetail);

  const segmented = await api('/api/segment', {
    method: 'POST',
    body: {
      capture_id: captureId, box: [180, 120, 460, 360], method: 'GrabCut',
      params: { grabcut_iterations: 2 }, operator: 'e2e'
    }
  });
  check(segmented.status === 200 && segmented.data?.success
    && Boolean(segmented.data?.maskArtifactId)
    && segmented.data?.mask_artifact?.captureId === captureId,
  '分割掩膜绑定同一 captureId 并生成 artifact', segmented.data);
  const maskPlanBody = payload({ maskArtifactId: segmented.data.maskArtifactId });
  maskPlanBody.parameters.steps['抓取规划'] = { gripperMaxWidthMm: 500 };
  const maskPlan = await api('/api/algorithm-runs/execute', {
    method: 'POST', body: maskPlanBody
  });
  const maskPlanDetail = await poll(maskPlan.data.data.id);
  check(maskPlanDetail.status === 'succeeded'
    && maskPlanDetail.steps[0].output?.observation?.captureId === captureId
    && maskPlanDetail.steps[0].output?.maskArtifactId === segmented.data.maskArtifactId,
  '分割 artifact 在同一 captureId 下复用于抓取候选', maskPlanDetail.steps[0]);

  // 新建并激活第二版标定；旧观测必须仍按绑定版本复算。
  const session2 = await api('/api/calibration/sessions', {
    method: 'POST',
    body: { cameraKey: 'sim-camera-0', rigType: 'eye_to_hand', intrinsics: { fx: 600, fy: 600, cx: 320, cy: 240 } }
  });
  await api(`/api/calibration/sessions/${session2.data.data.id}/simulate-samples`, { method: 'POST', body: { count: 20, seed: 99 } });
  const solved2 = await api(`/api/calibration/sessions/${session2.data.data.id}/solve`, { method: 'POST', body: {} });
  await api(`/api/calibration/calibrations/${solved2.data.data.calibrationId}/activate`, { method: 'POST', body: {} });

  const second = await api('/api/algorithm-runs/execute', { method: 'POST', body: payload() });
  const secondDetail = await poll(second.data.data.id);
  check(secondDetail.status === 'succeeded', '切换激活标定后旧观测仍可复算', secondDetail);
  const firstX = firstDetail.steps[0].output.candidates[0].positionBaseMm[0];
  const secondX = secondDetail.steps[0].output.candidates[0].positionBaseMm[0];
  check(Math.abs(firstX - secondX) < 1e-6 && secondDetail.steps[0].output.observation.calibrationId === calibrationId,
    '旧观测使用绑定标定而非当前激活标定', { firstX, secondX, calibrationId });
  check(JSON.stringify(firstDetail.steps[0].output.candidates[0]) === JSON.stringify(secondDetail.steps[0].output.candidates[0]),
    '相同观测与参数得到相同候选', { first: firstDetail.steps[0].output.candidates[0], second: secondDetail.steps[0].output.candidates[0] });

  const badMask = await api('/api/algorithm-runs/execute', { method: 'POST', body: payload({ maskBase64: '%%%%' }) });
  const badDetail = await poll(badMask.data.data.id);
  const badStep = badDetail.steps[0];
  check(badDetail.status === 'failed' && badStep.status === 'blocked' && badStep.error_code === 'GRASP_MASK_INVALID',
    '非法 Base64 掩膜阻断且保留错误码', badStep);
  check((badStep.output?.candidates?.length ?? 0) === 0, '非法掩膜不产出候选', badStep.output);

  const blackMask = await api('/api/algorithm-runs/execute', { method: 'POST', body: payload({ maskBase64: blackPngDataUrl() }) });
  const blackDetail = await poll(blackMask.data.data.id);
  const blackStep = blackDetail.steps[0];
  check(blackDetail.status === 'failed' && blackStep.status === 'blocked' && blackStep.error_code === 'GRASP_EMPTY_MASK',
    '全黑掩膜阻断且保留错误码', blackStep);
  check((blackStep.output?.candidates?.length ?? 0) === 0, '全黑掩膜不产出候选', blackStep.output);

  const emptyBase64 = await api('/api/algorithm-runs/execute', { method: 'POST', body: payload({ maskBase64: '' }) });
  const emptyBase64Detail = await poll(emptyBase64.data.data.id);
  const emptyBase64Step = emptyBase64Detail.steps[0];
  check(emptyBase64Detail.status === 'failed' && emptyBase64Step.status === 'blocked'
    && emptyBase64Step.error_code === 'GRASP_EMPTY_MASK' && (emptyBase64Step.output?.candidates?.length ?? 0) === 0,
  '显式空 Base64 掩膜阻断且无候选', emptyBase64Step);

  const emptyArtifact = await api('/api/algorithm-runs/execute', { method: 'POST', body: payload({ maskArtifactId: '' }) });
  const emptyArtifactDetail = await poll(emptyArtifact.data.data.id);
  const emptyArtifactStep = emptyArtifactDetail.steps[0];
  check(emptyArtifactDetail.status === 'failed' && emptyArtifactStep.status === 'blocked'
    && emptyArtifactStep.error_code === 'GRASP_MASK_ARTIFACT_INVALID' && (emptyArtifactStep.output?.candidates?.length ?? 0) === 0,
  '显式空 artifact 引用阻断且无候选', emptyArtifactStep);

  const cap = await api(`/api/algorithm-runs/capabilities?captureId=${encodeURIComponent(captureId)}`);
  const pose = cap.data?.data?.availability?.find(item => item.stage === 'pose');
  check(pose?.implemented === false && pose.available === false, 'pose 如实声明未接入', pose);
  const graspCap = cap.data?.data?.availability?.find(item => item.stage === 'grasp_plan');
  check(graspCap?.calibrationId === calibrationId && graspCap.available === true,
    '能力检查与规划共用观测绑定标定', graspCap);

  const tasksAfter = await api('/api/tasks?page=1&pageSize=1');
  check(Number(tasksBefore.data?.total ?? 0) === Number(tasksAfter.data?.total ?? 0),
    '抓取规划未创建任务或下发运动命令', { before: tasksBefore.data?.total, after: tasksAfter.data?.total });

  console.log('P0.2 复核端到端回归全部通过');
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ }
  await delay(500);
  await rm('backend/data/db/.p02-recheck-runs.db', { force: true }).catch(() => {});
}
