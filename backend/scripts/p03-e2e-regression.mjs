import { spawn, execFileSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import sqlite3 from 'sqlite3';

const port = 3318;
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  IPRIS_BACKEND_PORT: String(port),
  IPRIS_SIM: '1',
  IPRIS_ROBOT_SIM: '1',
  IPRIS_TASK_SIM: '1',
  IPRIS_TASK_DB: '.p03-e2e-tasks.db',
  IPRIS_ALGORITHM_RUNS_DB: '.p03-e2e-runs.db',
  IPRIS_VISION_DB: '.p03-e2e-vision.db'
};
let child = null;
const spawnBackend = () => spawn('cmd.exe', ['/c', 'npx', 'tsx', 'backend/server.ts'], {
  cwd: process.cwd(), env, stdio: 'ignore'
});
const waitReady = async () => {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) return true; } catch { /* wait */ }
    await delay(500);
  }
  return false;
};
child = spawnBackend();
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
  if (!ok) throw new Error(`${message}: ${JSON.stringify(detail).slice(0, 6000)}`);
  console.log(`PASS ${message}`);
};
const updateTaskRow = (id, fields) => new Promise((resolve, reject) => {
  const db = new sqlite3.Database('backend/data/db/.p03-e2e-tasks.db');
  const entries = Object.entries(fields);
  const sql = `UPDATE tasks SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`;
  db.run(sql, [...entries.map(([, value]) => value), id], err => {
    db.close(() => err ? reject(err) : resolve());
  });
});
const pollTask = async (id, timeoutMs = 60_000) => {
  const deadline = Date.now() + timeoutMs;
  let detail;
  while (Date.now() < deadline) {
    const response = await api(`/api/tasks/${id}`);
    detail = response.data?.data;
    if (!detail) throw new Error(`读取任务失败: ${JSON.stringify(response).slice(0, 400)}`);
    if (['completed', 'failed', 'cancelled', 'interrupted', 'paused'].includes(detail.status)) return detail;
    await delay(400);
  }
  throw new Error(`等待任务 ${id} 超时，状态=${detail?.status}`);
};
const createAndStart = async payload => {
  const created = await api('/api/tasks', {
    method: 'POST',
    body: {
      name: 'P0.3 仿真闭环', type: 'grasp', target: 'Zone-A', priority: 'normal',
      operator: 'e2e', payload, max_retries: 0
    }
  });
  check(created.status === 200 && created.data?.id, '创建任务', created);
  const id = created.data.id;
  const started = await api(`/api/tasks/${id}/start`, { method: 'PUT', body: {} });
  check(started.status === 200, '任务入队', started);
  return pollTask(id);
};

const graspPose = {
  positionBaseMm: [500, 0, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 },
  graspWidthMm: 60, score: 1
};
const placePose = {
  positionBaseMm: [620, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 }
};

try {
  check(await waitReady(), '隔离后端启动');
  const login = await api('/api/login', {
    method: 'POST', body: { username: 'admin', password: 'password123', role: 'admin' }
  });
  check(login.status === 200 && login.data?.success, '登录');

  const capabilities = await api('/api/robot/capabilities');
  check(capabilities.data?.data?.simulated === true && capabilities.data.data.realMotionApproved === false,
    '控制器能力确认：仿真可用、真机未批准', capabilities.data?.data);

  const completed = await createAndStart({
    executionMode: 'sim', simulate: true, stepDelayMs: 10,
    graspPose, placePose, motionTimeoutSec: 5
  });
  check(completed.status === 'completed', '仿真闭环任务完成', completed);
  const steps = completed.steps || [];
  check(steps.length === 11, '闭环包含 11 个步骤', steps.map(step => step.step_type || step.type));
  const graspVerify = steps.find(step => step.step_type === 'grasp_verify' || step.type === 'grasp_verify');
  const placeVerify = steps.find(step => step.step_type === 'place_verify' || step.type === 'place_verify');
  const parseResult = step => {
    const raw = step?.result_data || step?.result;
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
  };
  check(parseResult(graspVerify)?.verificationStatus === 'passed', '抓取校验三态为 passed', graspVerify);
  check(parseResult(placeVerify)?.verificationStatus === 'passed', '放置校验三态为 passed', placeVerify);
  check(JSON.stringify(parseResult(graspVerify)).includes('"source":"sim"'), '校验证据标记为仿真来源', parseResult(graspVerify));
  const types = steps.map(step => step.step_type);
  check(types.indexOf('open') < types.indexOf('place_verify'), '放置校验发生在释放夹爪之后', types);

  const guardTask = await api('/api/tasks', {
    method: 'POST',
    body: { name: 'P0.3 未确认命令', type: 'grasp', operator: 'e2e', payload: { executionMode: 'sim', graspPose, placePose } }
  });
  const guardId = guardTask.data.id;
  await updateTaskRow(guardId, {
    status: 'interrupted', error_code: 'ROBOT_TIMEOUT', unconfirmed_command_id: `unknown-${guardId}`
  });
  const blockedStart = await api(`/api/tasks/${guardId}/start`, { method: 'PUT', body: {} });
  const blockedResume = await api(`/api/tasks/${guardId}/resume`, { method: 'POST', body: {} });
  const blockedRetry = await api(`/api/tasks/${guardId}/retry`, { method: 'POST', body: {} });
  check(blockedStart.status === 409 && blockedResume.status === 409 && blockedRetry.status === 409,
    '未确认命令禁止 start/resume/retry 三个入队入口', { blockedStart, blockedResume, blockedRetry });
  // 后端重启后，持久化未确认命令必须恢复为设备级冻结。
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ }
  await delay(700);
  child = spawnBackend();
  check(await waitReady(), '隔离后端重启');
  const relogin = await api('/api/login', {
    method: 'POST', body: { username: 'admin', password: 'password123', role: 'admin' }
  });
  check(relogin.status === 200, '重启后登录');
  const otherCreated = await api('/api/tasks', {
    method: 'POST',
    body: {
      name: 'P0.3 重启后其他任务', type: 'grasp', operator: 'e2e',
      payload: { executionMode: 'sim', simulate: true, graspPose, placePose }
    }
  });
  const otherStart = await api(`/api/tasks/${otherCreated.data.id}/start`, { method: 'PUT', body: {} });
  check(otherStart.status === 409, '重启后其他任务入队被未确认命令阻断', otherStart);

  const guard2 = await api('/api/tasks', {
    method: 'POST',
    body: { name: 'P0.3 未确认命令二', type: 'grasp', operator: 'e2e', payload: { executionMode: 'sim' } }
  });
  await updateTaskRow(guard2.data.id, {
    status: 'interrupted', error_code: 'ROBOT_UNCONFIRMED', unconfirmed_command_id: `unknown-${guard2.data.id}`
  });

  const confirmed = await api(`/api/tasks/${guardId}/confirm-unknown`, {
    method: 'POST', body: { decision: 'failed' }
  });
  check(confirmed.status === 200 && confirmed.data?.status === 'failed' && confirmed.data.retryAllowed === true,
    '人工确认未执行后可安全解除未确认状态', confirmed);

  const stillBlocked = await api(`/api/tasks/${otherCreated.data.id}/start`, { method: 'PUT', body: {} });
  check(stillBlocked.status === 409, '只确认一条未知命令后设备仍保持冻结', stillBlocked);
  await api(`/api/tasks/${guard2.data.id}/confirm-unknown`, { method: 'POST', body: { decision: 'failed' } });

  const realTask = await createAndStart({ executionMode: 'real', graspPose, placePose });
  check(realTask.status === 'failed' && realTask.error_code === 'TASK_REAL_NOT_APPROVED',
    '真机自动执行被拒绝', realTask);

  const validationTask = await createAndStart({ executionMode: 'validation', graspPose, placePose });
  check(validationTask.status === 'failed' && validationTask.error_code === 'SAFETY_VALIDATION_BLOCK',
    '验证模式禁止运动并阻断任务', validationTask);

  console.log('P0.3 仿真闭环端到端复核全部通过');
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ }
  await delay(500);
  await rm('backend/data/db/.p03-e2e-tasks.db', { force: true }).catch(() => {});
  await rm('backend/data/db/.p03-e2e-runs.db', { force: true }).catch(() => {});
  await rm('backend/data/db/.p03-e2e-vision.db', { force: true }).catch(() => {});
}
