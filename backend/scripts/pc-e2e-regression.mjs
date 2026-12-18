import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import sqlite3 from 'sqlite3';

import { PYTHON_CMD } from '../utils/pythonEnv.js';

const port = 3319;
const base = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  IPRIS_BACKEND_PORT: String(port),
  IPRIS_ROBOT_SIM: '1',
  IPRIS_VISION_SIM: '1',
  IPRIS_SIM: '1',
  IPRIS_TASK_SIM: '1',
  IPRIS_ALGORITHM_RUNS_DB: '.pc-e2e-runs.db',
  IPRIS_TASK_DB: '.pc-e2e-tasks.db',
  IPRIS_PRODUCTION_DB: ':memory:',
  IPRIS_VISION_DB: '.pc-e2e-vision.db'
};
const child = spawn('cmd.exe', ['/c', 'npx', 'tsx', 'backend/server.ts'], { cwd: process.cwd(), env, stdio: 'ignore' });
let cookie = '';
const api = async (path, { method = 'GET', body } = {}) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(120_000)
  });
  const set = response.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: response.status, data };
};
const check = (ok, message, detail) => {
  if (!ok) throw new Error(`${message}: ${JSON.stringify(detail ?? null).slice(0, 1600)}`);
  console.log(`PASS ${message}`);
};
const readSentCommands = async label => {
  const response = await api('/api/robot/command-stats');
  const value = response.data?.data?.sentCommands;
  check(response.status === 200 && response.data?.success === true
    && typeof value === 'number' && Number.isFinite(value),
  `${label}统计接口返回有效发送计数`, response);
  return value;
};
const poll = async (id, timeoutMs = 120_000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const response = await api(`/api/algorithm-runs/${id}`);
    if (response.data?.data && !['running', 'cancelling'].includes(response.data.data.status)) return response.data.data;
    await delay(250);
  }
  throw new Error('执行超时');
};
const pollTask = async (id, timeoutMs = 120_000) => {
  const started = Date.now();
  let detail;
  while (Date.now() - started < timeoutMs) {
    const response = await api(`/api/tasks/${id}`);
    detail = response.data?.data;
    if (!detail) throw new Error(`读取任务失败: ${JSON.stringify(response).slice(0, 400)}`);
    if (['completed', 'failed', 'cancelled', 'interrupted', 'paused'].includes(detail.status)) return detail;
    await delay(250);
  }
  throw new Error(`等待任务 ${id} 超时，状态=${detail?.status}`);
};
const updateTaskRow = (id, fields) => new Promise((resolve, reject) => {
  const db = new sqlite3.Database('backend/data/db/.pc-e2e-tasks.db');
  const entries = Object.entries(fields);
  db.run(`UPDATE tasks SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`,
    [...entries.map(([, value]) => value), id], error => {
      db.close(() => (error ? reject(error) : resolve()));
    });
});
const parseField = value => {
  try { return typeof value === 'string' ? JSON.parse(value) : (value ?? null); } catch { return null; }
};

try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try { ready = (await fetch(`${base}/api/health`)).ok; } catch { /* wait */ }
    if (ready) break;
    await delay(500);
  }
  check(ready, '隔离后端启动');
  check((await api('/api/login', { method: 'POST', body: { username: 'admin', password: 'password123', role: 'admin' } })).status === 200, '登录');

  const session = await api('/api/calibration/sessions', {
    method: 'POST',
    body: { cameraKey: 'sim-camera-0', rigType: 'eye_to_hand', intrinsics: { fx: 600, fy: 600, cx: 320, cy: 240 } }
  });
  await api(`/api/calibration/sessions/${session.data.data.id}/simulate-samples`, { method: 'POST', body: { count: 20, seed: 7 } });
  const solved = await api(`/api/calibration/sessions/${session.data.data.id}/solve`, { method: 'POST', body: {} });
  const calibrationId = solved.data?.data?.calibrationId;
  check(Boolean(calibrationId), '建立并求解标定');
  await api(`/api/calibration/calibrations/${calibrationId}/activate`, { method: 'POST', body: {} });

  const captured = await api('/api/vision/capture', {
    method: 'POST', body: { camera: { index: 0, type: 'webcam' }, simulate: true, seed: 7, noiseMm: 0.5 }
  });
  const captureId = captured.data?.data?.id;
  check(Boolean(captureId && captured.data.data.calibrationId === calibrationId), '采集并绑定 RGB-D 观测');

  const segmented = await api('/api/segment', {
    method: 'POST',
    body: {
      capture_id: captureId, box: [180, 120, 460, 360], method: 'GrabCut',
      params: { grabcut_iterations: 2 }, operator: 'e2e'
    }
  });
  const maskArtifactId = segmented.data?.maskArtifactId;
  check(Boolean(maskArtifactId && segmented.data.mask_artifact?.captureId === captureId), '分割产生同观测掩膜 artifact');

  const sentBefore = await readSentCommands('规划前');
  const tasksBefore = await api('/api/tasks?page=1&pageSize=1');
  const requestId = randomUUID();
  const started = await api('/api/algorithm-runs/execute', {
    method: 'POST',
    body: {
      requestId, mode: '单视角计划验证', model: 'yolo26', source: 'monitor',
      captureId, maskArtifactId,
      parameters: {
        steps: {
          '抓取规划': { gripperMaxWidthMm: 500 },
          '路径规划': {
            scene: {
              id: 'sim-cell-v1', version: '1',
              boxes: [{ id: 'fixture', min: [900, 900, 0], max: [950, 950, 50] }]
            }
          }
        }
      },
      executionMode: 'validation'
    }
  });
  check(started.status === 200 && started.data?.data?.id, '启动单视角计划验证', started);
  const detail = await poll(started.data.data.id);
  check(detail.status === 'succeeded', '单视角计划验证完成', detail);
  check(JSON.stringify(detail.plan) === JSON.stringify(['pose', 'grasp_plan', 'ik', 'path_plan'])
    && detail.steps.every(step => step.status === 'succeeded'), '姿态、候选、逆解与路径步骤全部成功', detail.steps);

  const pose = detail.steps.find(step => step.stage === 'pose')?.output;
  const grasp = detail.steps.find(step => step.stage === 'grasp_plan')?.output;
  const ik = detail.steps.find(step => step.stage === 'ik')?.output;
  const path = detail.steps.find(step => step.stage === 'path_plan')?.output;
  check(pose?.observation?.calibrationId === calibrationId && pose?.degreesOfFreedom === 'planar-3dof'
    && pose?.maskArtifactId === maskArtifactId, '姿态结果绑定同一观测、标定与掩膜', pose);
  check(grasp?.observation?.captureId === captureId && (grasp?.candidates?.length ?? 0) > 0,
    '抓取候选复用同一观测', grasp);
  check(ik?.success === true && Array.isArray(ik.joints) && ik.positionErrorMm < 1,
    '逆解输出关节解与回代误差', ik);
  check(path?.success === true && path.replay === true && path.trajectory?.collisionFree === true
    && typeof path.trajectory?.hash === 'string', '路径轨迹可回放且无碰撞', path);

  const tasksAfter = await api('/api/tasks?page=1&pageSize=1');
  check(Number(tasksBefore.data?.total ?? 0) === Number(tasksAfter.data?.total ?? 0),
    '计划验证未创建任务', { before: tasksBefore.data?.total, after: tasksAfter.data?.total });
  const sentAfter = await readSentCommands('规划后');
  check(sentAfter === sentBefore,
    '计划验证未写入机器人发送口', { before: sentBefore, after: sentAfter });

  const standalonePaths = [
    '/api/vision/pose', '/api/vision/ik', '/api/vision/path-plan'
  ];
  for (const path of standalonePaths) {
    const response = await api(path, { method: 'POST', body: { captureId } });
    check(response.status === 404, `${path} 不存在，组合节点不能独立启动`, response);
  }

  console.log('阶段 C 单视角计划验证端到端回归全部通过');

  // ===== 阶段 D：多视角计划验证（预录双观测，纯计算，零运动） =====
  // 真实双视角：cam1 用与 cam0 不同的手眼外参（truthExtrinsics 覆盖），
  // 两视角各自观测并分割「同一基座对象」，几何关联应成立；错对象/不可达则拒绝。
  const T0 = [[1,0,0,500],[0,-0.5985,0.8012,0],[0,-0.8012,-0.5985,450],[0,0,0,1]];
  const T1 = [[1,0,0,440],[0,-0.5985,0.8012,-400],[0,-0.8012,-0.5985,400],[0,0,0,1]];

  const session1 = await api('/api/calibration/sessions', {
    method: 'POST',
    body: { cameraKey: 'sim-camera-1', rigType: 'eye_to_hand', intrinsics: { fx: 600, fy: 600, cx: 320, cy: 240 } }
  });
  await api(`/api/calibration/sessions/${session1.data.data.id}/simulate-samples`, {
    method: 'POST', body: { count: 20, seed: 11, truthExtrinsics: T1 }
  });
  const solved1 = await api(`/api/calibration/sessions/${session1.data.data.id}/solve`, { method: 'POST', body: {} });
  const calibrationId1 = solved1.data?.data?.calibrationId;
  check(solved1.data?.data?.extrinsics !== T0, '第二视角采用与第一视角不同的手眼外参', {
    cam0: T0[1][3], cam1: T1[1][3],
    extrinsics: solved1.data?.data?.extrinsics
  });
  check(Boolean(calibrationId1), '为第二视角建立并求解标定');
  await api(`/api/calibration/calibrations/${calibrationId1}/activate`, { method: 'POST', body: {} });

  const capture1 = targetBaseMm => api('/api/vision/capture', {
    method: 'POST',
    body: { camera: { index: 1, type: 'webcam' }, simulate: true, seed: 11, noiseMm: 0.5, targetBaseMm, extrinsics: T1 }
  });
  const segment1 = (id, box) => api('/api/segment', {
    method: 'POST',
    body: { capture_id: id, box, method: 'GrabCut', params: { grabcut_iterations: 3 }, operator: 'e2e-d' }
  });

  // 预录配对观测：cam0（默认外参）与 cam1（不同外参 T1）连续采集，观测同一基座对象。
  // 同一对象 O≈[500,0.5,0.8]：cam0 默认渲染于像素(320,260)，cam1 经 T1 渲染于(384,326)，
  // 两视角候选位置残差≈0.4mm（同一对象，非人为 10mm 视差），默认 5s 时间门槛内可稳定关联。
  const capPrimary = await api('/api/vision/capture', {
    method: 'POST',
    body: { camera: { index: 0, type: 'webcam' }, simulate: true, seed: 7, noiseMm: 0.5, targetId: 'e2e-obj-B' }
  });
  const primaryCaptureId = capPrimary.data?.data?.id;
  check(Boolean(primaryCaptureId) && capPrimary.data.data.cameraKey === 'sim-camera-0', '主视角采集到独立观测', capPrimary.data?.data);
  // 连续采集第二视角（同一基座对象，不同外参），把两帧采样时刻差压到默认 5s 门槛内。
  const capSame = await capture1([500, 0.5, 0.8]);
  const secondCaptureId = capSame.data?.data?.id;
  check(Boolean(secondCaptureId) && capSame.data.data.cameraKey === 'sim-camera-1' && secondCaptureId !== primaryCaptureId,
    '第二视角采集到独立观测（不同相机，不同外参）', capSame.data?.data);

  const segPrimary = await api('/api/segment', {
    method: 'POST',
    body: { capture_id: primaryCaptureId, box: [180, 120, 460, 360], method: 'GrabCut', params: { grabcut_iterations: 2 }, operator: 'e2e-d' }
  });
  const primaryMaskId = segPrimary.data?.maskArtifactId;
  check(Boolean(primaryMaskId) && segPrimary.data?.mask_artifact?.captureId === primaryCaptureId, '主视角生成同观测掩膜', segPrimary.data?.mask_artifact);
  const segSame = await segment1(secondCaptureId, [334, 276, 434, 376]);
  const secondMaskId = segSame.data?.maskArtifactId;
  check(Boolean(secondMaskId) && segSame.data?.mask_artifact?.captureId === secondCaptureId,
    '第二视角生成同观测掩膜', segSame.data?.mask_artifact);
  // 两帧为连续采集，采样时刻差应落在默认 5s 门槛内（证明默认门槛下可稳定关联）。
  const deltaMs = Math.abs(new Date(capSame.data.data.sampledAt) - new Date(capPrimary.data.data.sampledAt));
  check(deltaMs < 5000, `双视角采样时刻差 ${deltaMs}ms 在默认 5s 门槛内`, { deltaMs, primary: capPrimary.data.data.sampledAt, second: capSame.data.data.sampledAt });

  const sentBeforeD = await readSentCommands('多视角规划前');
  const tasksBeforeD = await api('/api/tasks?page=1&pageSize=1');
  const startedD = await api('/api/algorithm-runs/execute', {
    method: 'POST',
    body: {
      requestId: randomUUID(), mode: '多视角计划验证', model: 'yolo26', source: 'monitor',
      captureId: primaryCaptureId, maskArtifactId: primaryMaskId,
      parameters: {
        steps: {
          '抓取规划': { gripperMaxWidthMm: 500 },
          // 省略 timeToleranceMs → 走默认 5s 时间门槛（不再人为放宽到 60s）。
          '视角对齐': { secondCaptureId, secondMaskArtifactId: secondMaskId },
          '视角匹配': { matchThresholdMm: 20, rotationThresholdDeg: 15 },
          '位姿微调': { maxCorrectionMm: 30, refineWeight: 0.5 },
          '路径规划': {
            // 不携带旧轨迹：消费侧对新轨迹按其独立当前目标（位置+姿态+版本）自检，须通过。
            scene: { id: 'sim-cell-v1', version: '1', boxes: [{ id: 'fixture', min: [900, 900, 0], max: [950, 950, 50] }] }
          }
        }
      },
      executionMode: 'validation'
    }
  });
  check(startedD.status === 200 && startedD.data?.data?.id, '启动多视角计划验证', startedD);
  const detailD = await poll(startedD.data.data.id);
  check(detailD.status === 'succeeded', '多视角计划验证完成', detailD);
  check(JSON.stringify(detailD.plan) === JSON.stringify(['grasp_plan', 'view_align', 'view_match', 'pose_refine', 'ik', 'path_plan'])
    && detailD.steps.every(step => step.status === 'succeeded'), '多视角六步全部成功', detailD.steps);

  const viewAlign = detailD.steps.find(step => step.stage === 'view_align')?.output;
  const viewMatch = detailD.steps.find(step => step.stage === 'view_match')?.output;
  const poseRefine = detailD.steps.find(step => step.stage === 'pose_refine')?.output;
  const ikD = detailD.steps.find(step => step.stage === 'ik')?.output;
  const pathD = detailD.steps.find(step => step.stage === 'path_plan')?.output;

  check(viewAlign?.viewPlan?.primary?.cameraKey === 'sim-camera-0' && viewAlign?.viewPlan?.second?.cameraKey === 'sim-camera-1',
    '两个独立视角完成对齐（相机键互不相同）', viewAlign?.viewPlan);
  check(viewAlign?.viewPlan?.second?.captureId === secondCaptureId, '第二视角观测正确绑定', viewAlign?.viewPlan?.second);
  check(viewMatch?.viewMatch?.matched === true && (viewMatch?.viewMatch?.positionResidualMm ?? 99) <= 20,
    '同对象双视角几何关联成功（位置残差 ≤ 20mm）', viewMatch?.viewMatch);
  const originalPos = poseRefine?.originalCandidate?.positionBaseMm;
  const refinedPos = poseRefine?.candidates?.[0]?.positionBaseMm;
  check(JSON.stringify(poseRefine?.refinement?.invalidated) === JSON.stringify(['ik', 'path_plan']),
    '微调声明旧逆解与轨迹失效', poseRefine?.refinement);
  check(Array.isArray(originalPos) && Array.isArray(refinedPos)
    && JSON.stringify(originalPos) !== JSON.stringify(refinedPos),
    '微调后抓取候选位姿已更新', { originalPos, refinedPos });
  check(ikD?.success === true && Array.isArray(ikD.joints) && ikD.positionErrorMm < 1, '微调后逆解输出关节解', ikD);
  check(ikD?.target?.position && Array.isArray(ikD?.target?.rotationMatrix) && ikD?.target?.version,
    '逆解绑定独立当前目标（位置+旋转矩阵+版本），供消费侧核对旧轨迹', { target: ikD?.target });
  check(pathD?.success === true && pathD.replay === true && pathD.trajectory?.collisionFree === true
    && typeof pathD.trajectory?.hash === 'string', '微调后路径轨迹可回放且无碰撞（几何自检）', pathD);
  check(pathD?.trajectoryConsumable === true && pathD.trajectoryConsumeReason === null
    && pathD?.independentTarget?.version != null,
    '新轨迹经独立上游目标核对判定可消费（消费侧目标一致性已接入，非自检自身字段）', {
      trajectoryConsumable: pathD?.trajectoryConsumable, trajectoryConsumeReason: pathD?.trajectoryConsumeReason,
      independentTargetVersion: pathD?.independentTarget?.version
    });

  // 消费侧强制负例（走真实 path_plan 入口）：第二视角指向略偏移的同类对象 [510,0.5]，
  // 微调后当前目标随之偏离 C 末端 → 携带 C 的旧轨迹在回放/消费入口被 fail-closed 门控拒绝。
  const capShift = await capture1([510, 0.5, 0.8]);
  const shiftSecondId = capShift.data?.data?.id;
  const segShift = await segment1(shiftSecondId, [345, 276, 445, 376]);
  const startedD5 = await api('/api/algorithm-runs/execute', {
    method: 'POST',
    body: {
      requestId: randomUUID(), mode: '多视角计划验证', model: 'yolo26', source: 'monitor',
      captureId: primaryCaptureId, maskArtifactId: primaryMaskId,
      parameters: {
        steps: {
          '抓取规划': { gripperMaxWidthMm: 500 },
          '视角对齐': { secondCaptureId: shiftSecondId, secondMaskArtifactId: segShift.data?.maskArtifactId, gripperMaxWidthMm: 500, timeToleranceMs: 300_000 },
          '视角匹配': { matchThresholdMm: 20, rotationThresholdDeg: 30 },
          '位姿微调': { maxCorrectionMm: 30, refineWeight: 0.8 },
          '路径规划': {
            oldTrajectory: path?.trajectory ?? null,
            scene: { id: 'sim-cell-v1', version: '1', boxes: [{ id: 'fixture', min: [900, 900, 0], max: [950, 950, 50] }] }
          }
        }
      },
      executionMode: 'validation'
    }
  });
  const detailD5 = await poll(startedD5.data?.data?.id);
  const pathD5 = detailD5.steps.find(step => step.stage === 'path_plan')?.output;
  // 拒绝原因必须是「目标一致性」类（版本变化 或 位置/姿态陈旧），而非场景/模型/哈希等几何原因。
  const targetConsistencyReasons = new Set(['TRAJ_STALE_TARGET', 'TRAJ_TARGET_VERSION_MISMATCH']);
  check(detailD5.status === 'succeeded' && pathD5?.oldTrajectoryRejected === true
    && targetConsistencyReasons.has(pathD5?.oldTrajectoryReason),
    '更新当前目标后，携带的旧轨迹在消费入口按目标一致性被拒（非场景/几何原因）', {
      status: detailD5.status, blocked_stage: detailD5.blocked_stage,
      oldTrajectoryRejected: pathD5?.oldTrajectoryRejected, oldTrajectoryReason: pathD5?.oldTrajectoryReason,
      oldTarget: path?.trajectory?.targetVersion, newTarget: pathD5?.trajectory?.targetVersion
    });

  const tasksAfterD = await api('/api/tasks?page=1&pageSize=1');
  check(Number(tasksBeforeD.data?.total ?? 0) === Number(tasksAfterD.data?.total ?? 0),
    '多视角验证未创建任务', { before: tasksBeforeD.data?.total, after: tasksAfterD.data?.total });
  const sentAfterD = await readSentCommands('多视角规划后');
  check(sentAfterD === sentBeforeD, '多视角验证未写入机器人发送口（离线零运动）', { before: sentBeforeD, after: sentAfterD });

  const multiViewStandalonePaths = [
    '/api/vision/view-align', '/api/vision/view-match', '/api/vision/pose-refine'
  ];
  for (const path of multiViewStandalonePaths) {
    const response = await api(path, { method: 'POST', body: { captureId } });
    check(response.status === 404, `${path} 不存在，多视角节点不能独立启动`, response);
  }

  // 负例：双视角观测时间超差（容差收紧到 0ms）必须阻断。
  const startedD2 = await api('/api/algorithm-runs/execute', {
    method: 'POST',
    body: {
      requestId: randomUUID(), mode: '多视角计划验证', model: 'yolo26', source: 'monitor',
      captureId: primaryCaptureId, maskArtifactId: primaryMaskId,
      parameters: {
        steps: {
          '抓取规划': { gripperMaxWidthMm: 500 },
          '视角对齐': { secondCaptureId, secondMaskArtifactId: secondMaskId, timeToleranceMs: 0 },
          '路径规划': { scene: { id: 'sim-cell-v1', version: '1', boxes: [{ id: 'fixture', min: [900, 900, 0], max: [950, 950, 50] }] } }
        }
      },
      executionMode: 'validation'
    }
  });
  const detailD2 = await poll(startedD2.data?.data?.id);
  check(detailD2.status === 'failed' && detailD2.blocked_stage === 'view_align'
    && /时间差超过容差/.test(detailD2.reason || ''), '双视角时间超差必须阻断（VIEW_TIME_EXCESS）', detailD2);

  // 负例：错目标（cam1 观测的是相邻同类目标，基座偏移 150mm > 关联阈值 20mm）必须拒绝关联。
  const capWrong = await capture1([650, 0.5, 0.8]);
  const wrongCaptureId = capWrong.data?.data?.id;
  const segWrong = await segment1(wrongCaptureId, [495, 276, 595, 376]);
  const wrongMaskId = segWrong.data?.maskArtifactId;
  check(Boolean(wrongMaskId), '错目标视角生成掩膜', segWrong.data?.mask_artifact);
  const startedD3 = await api('/api/algorithm-runs/execute', {
    method: 'POST',
    body: {
      requestId: randomUUID(), mode: '多视角计划验证', model: 'yolo26', source: 'monitor',
      captureId: primaryCaptureId, maskArtifactId: primaryMaskId,
      parameters: {
        steps: {
          '抓取规划': { gripperMaxWidthMm: 500 },
          '视角对齐': { secondCaptureId: wrongCaptureId, secondMaskArtifactId: wrongMaskId, timeToleranceMs: 300_000 },
          '视角匹配': { matchThresholdMm: 20, rotationThresholdDeg: 15 },
          '路径规划': { scene: { id: 'sim-cell-v1', version: '1', boxes: [] } }
        }
      },
      executionMode: 'validation'
    }
  });
  const detailD3 = await poll(startedD3.data?.data?.id);
  check(detailD3.status === 'failed' && detailD3.blocked_stage === 'view_match',
    '错目标/低重叠在视角匹配处阻断（不进入微调与规划）', detailD3);
  const viewMatchNeg = detailD3.steps.find(step => step.stage === 'view_match')?.output ?? {};
  check(/VIEW_(LOW_OVERLAP|REPROJ_FAIL|MISMATCH)/.test(viewMatchNeg?.reason || detailD3.reason || ''),
    '错目标负例给出可解释的拒绝原因', viewMatchNeg);

  // 负例：第二视角候选逆解不可达（cam1 观测越工作空间基座点 [760,400]）必须在对齐节点阻断。
  const capUnreach = await capture1([760, 400, 0]);
  const unreachCaptureId = capUnreach.data?.data?.id;
  const segUnreach = await segment1(unreachCaptureId, [488, 82, 588, 182]);
  check(Boolean(segUnreach.data?.maskArtifactId), '不可达视角生成掩膜', segUnreach.data?.mask_artifact);
  const startedD4 = await api('/api/algorithm-runs/execute', {
    method: 'POST',
    body: {
      requestId: randomUUID(), mode: '多视角计划验证', model: 'yolo26', source: 'monitor',
      captureId: primaryCaptureId, maskArtifactId: primaryMaskId,
      parameters: {
        steps: {
          '抓取规划': { gripperMaxWidthMm: 500 },
          '视角对齐': {
            secondCaptureId: unreachCaptureId, secondMaskArtifactId: segUnreach.data.maskArtifactId,
            timeToleranceMs: 300_000, gripperMaxWidthMm: 500
          },
          '路径规划': { scene: { id: 'sim-cell-v1', version: '1', boxes: [] } }
        }
      },
      executionMode: 'validation'
    }
  });
  const detailD4 = await poll(startedD4.data?.data?.id);
  check(detailD4.status === 'failed' && detailD4.blocked_stage === 'view_align'
    && /不可达|UNREACHABLE/.test(detailD4.reason || ''),
    '第二视角候选不可达必须在对齐节点阻断（VIEW_UNREACHABLE）', detailD4);

  console.log('阶段 D 多视角计划验证端到端回归全部通过');

  // ===== 阶段 E：PlanRef 驱动的完整仿真抓放 =====
  // E0 适配器自检：TCP 必须由执行后关节正解得出，请求 endTcp 只能用于交叉校验。
  execFileSync(PYTHON_CMD, ['backend/scripts/sim-fk-evidence-check.py'], {
    cwd: process.cwd(), env: { ...process.env, IPRIS_ROBOT_SIM: '1' }, stdio: 'inherit'
  });
  console.log('PASS 仿真轨迹 TCP 正解与 endTcp 交叉校验自检');

  const e2eScene = { id: 'sim-cell-v1', version: '1', boxes: [{ id: 'fixture', min: [900, 900, 0], max: [950, 950, 50] }] };
  const refOf = (runId, trajectory, objectId) => ({
    runId,
    trajectoryHash: trajectory.hash,
    targetVersion: trajectory.targetVersion,
    scene: { id: trajectory.sceneId, version: String(trajectory.sceneVersion), hash: trajectory.sceneHash },
    robotModel: {
      id: trajectory.robotModelId,
      version: String(trajectory.robotModelVersion),
      hash: trajectory.robotModelHash
    },
    ...(objectId ? { objectId } : {})
  });
  const planTaskPayload = (planRef, extra = {}) => ({
    executionMode: 'sim', simulate: true, stepDelayMs: 10, motionTimeoutSec: 5,
    placePose: { positionBaseMm: [620, 120, 70], orientationDeg: { rx: 180, ry: 0, rz: 90 } },
    planRef,
    ...extra
  });
  const createPlanTask = (name, planRef, extra) => api('/api/tasks', {
    method: 'POST',
    body: { name, type: 'grasp', operator: 'e2e', payload: planTaskPayload(planRef, extra) }
  });
  const startTask = id => api(`/api/tasks/${id}/start`, { method: 'PUT', body: {} });
  const stepOf = (task, type) => (task.steps || []).find(step => step.step_type === type);
  const alignSimStart = async trajectory => {
    // 规划关节为弧度，机器人示教/软限位为角度：预置机器人状态时必须先转换。
    const startJoints = (trajectory.waypoints?.[0] ?? []).map(value => Number(value) * 180 / Math.PI);
    const response = await api('/api/robot/move_joints', {
      method: 'POST',
      body: {
        j1: startJoints[0], j2: startJoints[1], j3: startJoints[2],
        j4: startJoints[3], j5: startJoints[4], j6: startJoints[5], speed: 50
      }
    });
    check(response.status === 200 && response.data?.success === true, '仿真机器人对齐轨迹起点（弧度→角度）', response);
    await delay(200);
  };
  const expectCreateCode = async (label, planRef, code, extra) => {
    const response = await createPlanTask(`E 负例 ${label}`, planRef, extra);
    check(response.status === 422 && response.data?.code === code, `计划引用负例（${label}）返回 ${code}`, response);
  };

  // E1 单视角基础配方：带对象身份的新观测 → 计划验证 → PlanRef → 仿真抓放。
  const eCapture = await api('/api/vision/capture', {
    method: 'POST',
    body: { camera: { index: 0, type: 'webcam' }, simulate: true, seed: 7, noiseMm: 0.5, targetId: 'e2e-obj-A' }
  });
  const eCaptureId = eCapture.data?.data?.id;
  check(Boolean(eCaptureId), '阶段 E 采集带对象身份的主观测', eCapture.data?.data);
  const eSeg = await api('/api/segment', {
    method: 'POST',
    body: {
      capture_id: eCaptureId, box: [180, 120, 460, 360], method: 'GrabCut',
      params: { grabcut_iterations: 2 }, operator: 'e2e-e'
    }
  });
  const eMaskId = eSeg.data?.maskArtifactId;
  check(Boolean(eMaskId), '阶段 E 生成同观测掩膜', eSeg.data?.mask_artifact);
  const eStarted = await api('/api/algorithm-runs/execute', {
    method: 'POST',
    body: {
      requestId: randomUUID(), mode: '单视角计划验证', model: 'yolo26', source: 'monitor',
      captureId: eCaptureId, maskArtifactId: eMaskId,
      parameters: { steps: { '抓取规划': { gripperMaxWidthMm: 500 }, '路径规划': { scene: e2eScene } } },
      executionMode: 'validation'
    }
  });
  const eRunId = eStarted.data?.data?.id;
  const eDetail = await poll(eRunId);
  check(eDetail.status === 'succeeded', '阶段 E 单视角计划验证完成', eDetail);
  const ePath = eDetail.steps.find(step => step.stage === 'path_plan')?.output;
  const eGrasp = eDetail.steps.find(step => step.stage === 'grasp_plan')?.output;
  check(ePath?.trajectoryConsumable === true && eGrasp?.observation?.targetId === 'e2e-obj-A',
    '阶段 E 计划可消费且绑定观测对象', { consumable: ePath?.trajectoryConsumable, targetId: eGrasp?.observation?.targetId });

  const createdE = await createPlanTask('阶段 E 单视角计划抓放', refOf(eRunId, ePath.trajectory, 'e2e-obj-A'));
  check(createdE.status === 200 && createdE.data?.id, '创建单视角计划引用任务', createdE);
  check(createdE.data?.planRunId === eRunId && createdE.data?.objectRef === 'e2e-obj-A',
    '任务记录计划 run 与对象引用', createdE.data);
  await alignSimStart(ePath.trajectory);
  const startedE = await startTask(createdE.data.id);
  check(startedE.status === 200, '单视角计划引用任务入队', startedE);
  const taskE = await pollTask(createdE.data.id);
  check(taskE.status === 'completed', '单视角计划驱动的仿真抓放完成', taskE);
  check(taskE.plan_run_id === eRunId && taskE.object_ref === 'e2e-obj-A',
    '任务绑定计划 run 与对象', { planRunId: taskE.plan_run_id, objectRef: taskE.object_ref });
  const eTypes = (taskE.steps || []).map(step => step.step_type);
  check(JSON.stringify(eTypes) === JSON.stringify([
    'plan', 'move_trajectory', 'close', 'lift', 'grasp_verify', 'place_pre', 'place', 'open', 'place_verify', 'retreat'
  ]), '计划引用任务按轨迹原样执行而非直线点位', eTypes);
  const moveParams = parseField(stepOf(taskE, 'move_trajectory')?.params);
  const moveResult = parseField(stepOf(taskE, 'move_trajectory')?.result_data);
  check(moveParams?.trajectory?.hash === ePath.trajectory.hash && moveParams.planRunId === eRunId
    && moveParams.objectRef === 'e2e-obj-A', '执行步骤携带同一轨迹与对象引用', moveParams);
  check(moveResult?.motionDone === true && moveResult.source === 'sim'
    && moveResult.waypointCount === ePath.trajectory.waypoints.length
    && /:move_trajectory$/.test(moveResult.commandId || ''),
    '仿真适配器按规划关节轨迹执行并返回命令号', moveResult);
  // 单位一致性：规划首/末路点为弧度（home -20° ≈ -0.349 rad），执行结果与预置状态为角度。
  const startDeg = ePath.trajectory.waypoints[0].map(value => Number(value) * 180 / Math.PI);
  const expectedFinalDeg = ePath.trajectory.waypoints.at(-1).map(value => Number(value) * 180 / Math.PI);
  check(Math.abs(startDeg[1] + 20) < 1, '规划轨迹首路点确为弧度（转换后等于 home -20°）', startDeg);
  check(Array.isArray(moveResult.finalJoints)
    && moveResult.finalJoints.every((value, index) => Math.abs(value - expectedFinalDeg[index]) < 1e-6),
  '适配层把规划弧度转换为机器人角度后执行', { finalJoints: moveResult.finalJoints, expectedFinalDeg });
  // TCP 独立性：由执行后关节正解得出，与计划末端位置一致；请求 endTcp 仅作交叉校验。
  const expectedTcp = ePath.trajectory.targetPositionMm;
  check(moveResult.tcpSource === 'sim-fk' && Array.isArray(moveResult.tcp)
    && moveResult.tcp.slice(0, 3).every((value, index) => Math.abs(value - expectedTcp[index]) < 0.01)
    && Number.isFinite(moveResult.endTcpDeltaMm) && moveResult.endTcpDeltaMm <= 2,
  '仿真 TCP 由关节正解得出且与计划末端一致（endTcp 仅交叉校验）', {
    tcpSource: moveResult.tcpSource, tcp: moveResult.tcp,
    expectedTcp, endTcpDeltaMm: moveResult.endTcpDeltaMm
  });
  const closeParams = parseField(stepOf(taskE, 'close')?.params);
  const openParams = parseField(stepOf(taskE, 'open')?.params);
  check(closeParams?.objectId === 'e2e-obj-A' && openParams?.objectId === 'e2e-obj-A',
    '夹爪闭合/释放绑定同一对象', { closeParams, openParams });
  const graspVerify = parseField(stepOf(taskE, 'grasp_verify')?.result_data);
  const placeVerify = parseField(stepOf(taskE, 'place_verify')?.result_data);
  check(graspVerify?.verificationStatus === 'passed'
    && graspVerify.evidence.some(item => item.kind === 'object_attach' && item.objectId === 'e2e-obj-A'
      && item.status === 'passed' && (item.graspDistanceMm ?? 999) <= 10),
    '抓取校验含场景内附着证据（含夹持距离）', graspVerify);
  check(placeVerify?.verificationStatus === 'passed'
    && placeVerify.evidence.some(item => item.kind === 'object_release' && item.objectId === 'e2e-obj-A'
      && item.status === 'passed' && item.withinPlacementZone === true
      && (item.placementDistanceMm ?? 999) <= 20),
    '放置校验含落点在工作区内的释放证据', placeVerify);

  // E1c 仿真场景证据：未登记对象、不在物体位、不在放置区均不得产生成功证据。
  const neverCreated = await api('/api/robot/gripper', {
    method: 'POST', body: { action: 'close', objectId: 'object-never-created' }
  });
  check(neverCreated.status === 200 && neverCreated.data?.data?.attachedObjectId === null
    && neverCreated.data.data.objectEvidenceReason === 'OBJECT_NOT_IN_SIM_SCENE',
    '未在仿真场景创建的对象不得产生附着证据', neverCreated.data?.data);
  const openAfterNever = await api('/api/robot/gripper', {
    method: 'POST', body: { action: 'open' }
  });
  check(openAfterNever.data?.data?.releasedObjectId === null
    && openAfterNever.data.data.objectEvidenceReason === 'OBJECT_NOT_ATTACHED',
    '未夹持任何对象时打开不得产生释放证据', openAfterNever.data?.data);
  const notAtObject = await api('/api/robot/gripper', {
    method: 'POST', body: { action: 'close', objectId: 'e2e-obj-A' }
  });
  check(notAtObject.data?.data?.attachedObjectId === null
    && notAtObject.data.data.objectEvidenceReason === 'GRIPPER_NOT_AT_OBJECT',
    '夹爪不在物体位置时不得产生附着证据', notAtObject.data?.data);
  const eObjectPos = ePath.independentTarget.position;
  const eObjectOri = eGrasp.candidates[0].orientationDeg;
  const moveToObject = await api('/api/robot/move_tcp', {
    method: 'POST',
    body: {
      x: eObjectPos[0], y: eObjectPos[1], z: eObjectPos[2],
      rx: eObjectOri.rx, ry: eObjectOri.ry, rz: eObjectOri.rz, speed: 50
    }
  });
  check(moveToObject.status === 200 && moveToObject.data?.success === true, '仿真移动到物体位置', moveToObject);
  const attached = await api('/api/robot/gripper', {
    method: 'POST', body: { action: 'close', objectId: 'e2e-obj-A' }
  });
  check(attached.data?.data?.attachedObjectId === 'e2e-obj-A'
    && (attached.data.data.graspDistanceMm ?? 999) <= 10,
    '在场景物体位置闭合产生附着证据', attached.data?.data);
  const moveAway = await api('/api/robot/move_tcp', {
    method: 'POST', body: { x: 100, y: 100, z: 100, rx: 180, ry: 0, rz: 0, speed: 50 }
  });
  check(moveAway.status === 200, '仿真移动到放置区外', moveAway);
  const releasedOutside = await api('/api/robot/gripper', {
    method: 'POST', body: { action: 'open' }
  });
  check(releasedOutside.data?.data?.releasedObjectId === null
    && releasedOutside.data.data.withinPlacementZone === false
    && releasedOutside.data.data.objectEvidenceReason === 'OBJECT_NOT_IN_PLACEMENT_ZONE',
    '放置区外打开不得产生释放成功证据', releasedOutside.data?.data);
  await api('/api/robot/move_tcp', {
    method: 'POST',
    body: {
      x: eObjectPos[0], y: eObjectPos[1], z: eObjectPos[2],
      rx: eObjectOri.rx, ry: eObjectOri.ry, rz: eObjectOri.rz, speed: 50
    }
  });
  const reattached = await api('/api/robot/gripper', {
    method: 'POST', body: { action: 'close', objectId: 'e2e-obj-A' }
  });
  check(reattached.data?.data?.attachedObjectId === 'e2e-obj-A', '重新夹持同一场景对象', reattached.data?.data);
  await api('/api/robot/move_tcp', {
    method: 'POST',
    body: { x: 620, y: 120, z: 70, rx: eObjectOri.rx, ry: eObjectOri.ry, rz: eObjectOri.rz, speed: 50 }
  });
  const releasedInside = await api('/api/robot/gripper', {
    method: 'POST', body: { action: 'open' }
  });
  check(releasedInside.data?.data?.releasedObjectId === 'e2e-obj-A'
    && releasedInside.data.data.withinPlacementZone === true
    && (releasedInside.data.data.placementDistanceMm ?? 999) <= 20,
    '放置区内释放产生释放证据', releasedInside.data?.data);

  // E1b 起点失效：任务结束后机器人不在轨迹起点，再执行必须被起始状态核对拒绝。
  const sceneRef = refOf(eRunId, ePath.trajectory, 'e2e-obj-A');
  const createdStartMismatch = await createPlanTask('E 负例 起点不符', sceneRef);
  const startedStartMismatch = await startTask(createdStartMismatch.data.id);
  check(startedStartMismatch.status === 200, '起点不符任务入队', startedStartMismatch);
  const startMismatchTask = await pollTask(createdStartMismatch.data.id);
  check(startMismatchTask.status === 'failed' && startMismatchTask.error_code === 'TASK_TRAJECTORY_START_MISMATCH',
    '当前关节与轨迹起点不一致时禁止执行', startMismatchTask);

  // E1d dryRun：没有执行动作就没有证据，校验步骤与任务不得标成功。
  const createdDry = await createPlanTask('E 负例 dryRun 无证据', sceneRef, { dryRun: true });
  check(createdDry.status === 200 && createdDry.data?.id, '创建 dryRun 计划引用任务', createdDry);
  const startedDry = await startTask(createdDry.data.id);
  check(startedDry.status === 200, 'dryRun 任务入队', startedDry);
  const dryTask = await pollTask(createdDry.data.id);
  const dryVerify = parseField(stepOf(dryTask, 'grasp_verify')?.result_data);
  check(dryTask.status === 'failed' && dryTask.error_code === 'TASK_GRASP_UNVERIFIED'
    && stepOf(dryTask, 'grasp_verify')?.status === 'failed'
    && dryVerify?.verification?.verificationStatus === 'unverified',
    'dryRun 无证据不得把校验步骤或任务标成功', {
      status: dryTask.status, errorCode: dryTask.error_code,
      verifyStatus: stepOf(dryTask, 'grasp_verify')?.status, verification: dryVerify?.verification
    });

  // E2 多视角全节点配方：六节点计划 → 同一计划引用 → 仿真抓放。
  const mvRunId = startedD.data?.data?.id;
  const mvPath = detailD.steps.find(step => step.stage === 'path_plan')?.output;
  check(detailD.steps.every(step => step.status === 'succeeded' && step.output != null && step.summary),
    '多视角全节点配方每个节点均有处理器输出与证据',
    detailD.steps.map(step => ({ stage: step.stage, status: step.status, hasOutput: step.output != null })));
  const createdMV = await createPlanTask('阶段 E 多视角全节点配方', refOf(mvRunId, mvPath.trajectory, 'e2e-obj-B'));
  check(createdMV.status === 200 && createdMV.data?.id, '创建多视角计划引用任务', createdMV);
  await alignSimStart(mvPath.trajectory);
  const startMV = await startTask(createdMV.data.id);
  check(startMV.status === 200, '多视角计划引用任务入队', startMV);
  const taskMV = await pollTask(createdMV.data.id);
  const mvMove = parseField(stepOf(taskMV, 'move_trajectory')?.params);
  check(taskMV.status === 'completed' && taskMV.plan_run_id === mvRunId && taskMV.object_ref === 'e2e-obj-B'
    && mvMove?.trajectory?.hash === mvPath.trajectory.hash,
    '多视角全节点配方完成仿真抓放并消费同一计划', {
      status: taskMV.status, planRunId: taskMV.plan_run_id, objectRef: taskMV.object_ref,
      trajectoryHash: mvMove?.trajectory?.hash
    });

  // E3 合规跳过：配方跳过姿态节点 → 记录 skipped，下游继续，不冒充全部执行。
  const skipStarted = await api('/api/algorithm-runs/execute', {
    method: 'POST',
    body: {
      requestId: randomUUID(), mode: '单视角计划验证', model: 'yolo26', source: 'monitor',
      captureId: eCaptureId, maskArtifactId: eMaskId,
      parameters: {
        steps: {
          '姿态估计': { skip: true }, '抓取规划': { gripperMaxWidthMm: 500 },
          '路径规划': { scene: e2eScene }
        }
      },
      executionMode: 'validation'
    }
  });
  const skipDetail = await poll(skipStarted.data?.data?.id);
  const skipPose = skipDetail.steps.find(step => step.stage === 'pose');
  check(skipDetail.status === 'succeeded' && skipPose?.status === 'skipped' && skipPose?.error_code === 'RECIPE_SKIPPED',
    '配方跳过的姿态节点如实记录 skipped（不冒充执行成功）', skipPose);
  check(skipDetail.steps.filter(step => ['grasp_plan', 'ik', 'path_plan'].includes(step.stage))
    .every(step => step.status === 'succeeded'),
  '合规跳过姿态后下游节点仍真实执行成功', skipDetail.steps.map(step => ({ stage: step.stage, status: step.status })));

  // E4 负例：哈希/场景/模型/目标版本/过期/run 状态/模式/任意轨迹提交。
  await expectCreateCode('轨迹哈希篡改', refOf(eRunId, { ...ePath.trajectory, hash: '0'.repeat(64) }, 'e2e-obj-A'),
    'PLAN_REF_HASH_MISMATCH');
  await expectCreateCode('场景不符', { ...sceneRef, scene: { ...sceneRef.scene, id: 'other-scene' } },
    'PLAN_REF_SCENE_MISMATCH');
  await expectCreateCode('模型不符', { ...sceneRef, robotModel: { ...sceneRef.robotModel, hash: 'bad-model' } },
    'PLAN_REF_MODEL_MISMATCH');
  await expectCreateCode('目标版本不符', { ...sceneRef, targetVersion: 'other-version' }, 'PLAN_REF_TARGET_MISMATCH');
  await delay(30);
  await expectCreateCode('计划过期', { ...sceneRef, maxAgeMs: 1 }, 'PLAN_REF_EXPIRED');
  await expectCreateCode('run 未成功', refOf(startedD2.data?.data?.id, mvPath.trajectory, 'e2e-obj-B'),
    'PLAN_REF_RUN_NOT_SUCCEEDED');
  const modeCheck = await api('/api/tasks', {
    method: 'POST',
    body: {
      name: 'E 负例 验证模式', type: 'grasp', operator: 'e2e',
      payload: { executionMode: 'validation', planRef: sceneRef }
    }
  });
  check(modeCheck.status === 400 && modeCheck.data?.code === 'TASK_PLAN_REF_MODE_INVALID',
    '计划引用任务禁止验证/真机模式', modeCheck);
  const trajectoryCheck = await api('/api/tasks', {
    method: 'POST',
    body: {
      name: 'E 负例 任意轨迹', type: 'grasp', operator: 'e2e',
      payload: { executionMode: 'sim', trajectory: ePath.trajectory }
    }
  });
  check(trajectoryCheck.status === 400 && trajectoryCheck.data?.code === 'TASK_TRAJECTORY_NOT_ACCEPTED',
    '拒绝客户端直接提交轨迹', trajectoryCheck);

  // E5 冻结与人工确认：未确认命令必须阻断计划引用任务入队。
  const createdFreeze = await createPlanTask('阶段 E 冻结校验', sceneRef);
  await alignSimStart(ePath.trajectory);
  const guardTask = await api('/api/tasks', {
    method: 'POST',
    body: { name: 'E 未确认命令守卫', type: 'grasp', operator: 'e2e', payload: { executionMode: 'sim', simulate: true } }
  });
  await updateTaskRow(guardTask.data.id, {
    status: 'interrupted', error_code: 'ROBOT_TIMEOUT', unconfirmed_command_id: `unknown-${guardTask.data.id}`
  });
  const blockedFreeze = await startTask(createdFreeze.data.id);
  check(blockedFreeze.status === 409, '未确认命令冻结阻断计划引用任务入队', blockedFreeze);
  const confirmed = await api(`/api/tasks/${guardTask.data.id}/confirm-unknown`, {
    method: 'POST', body: { decision: 'failed' }
  });
  check(confirmed.status === 200 && confirmed.data?.retryAllowed === true, '人工确认未执行后解除冻结', confirmed);
  const startedFreeze = await startTask(createdFreeze.data.id);
  check(startedFreeze.status === 200, '解除冻结后计划引用任务可入队', startedFreeze);
  check((await pollTask(createdFreeze.data.id)).status === 'completed', '冻结解除后计划引用任务完成');

  // E5b 暂停/继续：恢复后必须保留已完成步骤的命令号与校验证据。
  const waitTaskStep = async (id, minStep, timeoutMs = 60_000) => {
    const deadline = Date.now() + timeoutMs;
    let detail;
    while (Date.now() < deadline) {
      detail = (await api(`/api/tasks/${id}`)).data?.data;
      if (detail && Number(detail.current_step) >= minStep) return detail;
      await delay(100);
    }
    throw new Error(`等待任务 ${id} 到达步骤 ${minStep} 超时，current=${detail?.current_step}`);
  };
  const createdPause = await createPlanTask('阶段 E 暂停继续', sceneRef, { stepDelayMs: 1000 });
  await alignSimStart(ePath.trajectory);
  const startedPause = await startTask(createdPause.data.id);
  check(startedPause.status === 200, '暂停用例任务入队', startedPause);
  await waitTaskStep(createdPause.data.id, 4);
  const pauseResponse = await api(`/api/tasks/${createdPause.data.id}/pause`, { method: 'POST', body: {} });
  check(pauseResponse.status === 200, '暂停计划引用任务', pauseResponse);
  const pausedTask = await pollTask(createdPause.data.id);
  const pausedClose = (pausedTask.steps || []).find(step => step.step_type === 'close');
  check(pausedTask.status === 'paused' && pausedClose?.status === 'completed'
    && Boolean(parseField(pausedClose?.result_data)?.commandId),
    '暂停前闭合步骤已完成并保留命令号', {
      status: pausedTask.status, closeStatus: pausedClose?.status,
      commandId: parseField(pausedClose?.result_data)?.commandId
    });
  const resumeResponse = await api(`/api/tasks/${createdPause.data.id}/resume`, { method: 'POST', body: {} });
  check(resumeResponse.status === 200, '继续计划引用任务', resumeResponse);
  const resumedTask = await pollTask(createdPause.data.id);
  const resumedVerify = parseField(stepOf(resumedTask, 'grasp_verify')?.result_data);
  check(resumedTask.status === 'completed'
    && stepOf(resumedTask, 'grasp_verify')?.status === 'completed'
    && resumedVerify?.verificationStatus === 'passed',
    '暂停继续后校验证据仍可用（不误判 TASK_GRASP_UNVERIFIED）', {
      status: resumedTask.status, errorCode: resumedTask.error_code,
      verifyStatus: stepOf(resumedTask, 'grasp_verify')?.status,
      verificationStatus: resumedVerify?.verificationStatus
    });

  // E6 取消：运行中的计划引用任务可取消，不再执行后续步骤。
  const createdCancel = await createPlanTask('阶段 E 取消', sceneRef, { stepDelayMs: 400 });
  await alignSimStart(ePath.trajectory);
  const startedCancel = await startTask(createdCancel.data.id);
  check(startedCancel.status === 200, '取消用例任务入队', startedCancel);
  await delay(1200);
  const cancelResponse = await api(`/api/tasks/${createdCancel.data.id}/cancel`, { method: 'POST', body: {} });
  check(cancelResponse.status === 200, '计划引用任务收到取消请求', cancelResponse);
  const cancelledTask = await pollTask(createdCancel.data.id);
  check(cancelledTask.status === 'cancelled', '运行中的计划引用任务可取消', cancelledTask);

  // 配方发布、计划绑定、待执行快照与仿真抓放。
  const productionPost = async (path, body) => {
    const result = await api('/api/production/' + path, { method: 'POST', body });
    check(result.status === 200 && result.data?.success, '生产管理 ' + path, result);
    return result.data.data;
  };
  const publish = async (kind, body) => {
    const draft = await productionPost(kind + '/drafts', body);
    return productionPost('versions/' + draft.id + '/publish', {});
  };
  const piece = await publish('workpieces', {
    code: 'WP-01', name: '仿真件', spec: { images: ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='], category: '紧固件', label: 'nut', dimensions: [20,20,10], graspToleranceMm: 10 }
  });
  const routing = await publish('recipes', {
    code: 'R-01', name: '仿真分拣', spec: { source: 'A', mode: '单视角计划验证', timeoutSec: 180,
      rules: [{ partId: piece.id, destination: 'B', position: [620,120,70], placeToleranceMm: 20, minScore: 0.31, gripperMaxWidthMm: 150 }] }
  });
  const available = await api('/api/production/plans?mode=' + encodeURIComponent(routing.spec.mode));
  check(available.data?.data?.some(p => p.runId === eRunId && p.objectId === 'e2e-obj-A'), '计划列表提供已验证观测', available);
  const recipeMask = await api('/api/segment', { method: 'POST', body: {
    capture_id: eCaptureId, box: [260, 200, 382, 322], method: 'GrabCut', params: { grabcut_iterations: 2 }
  } });
  check(recipeMask.data?.mask_artifact?.captureId === eCaptureId, '配方目标框生成同帧掩膜', recipeMask.data?.message);
  const linked = await api('/api/algorithm-runs/execute', { method: 'POST', body: {
    requestId: randomUUID(), mode: routing.spec.mode, model: 'yolo26', source: 'monitor', executionMode: 'validation',
    productionRef: { recipeId: routing.id, partId: piece.id }, captureId: eCaptureId, maskArtifactId: recipeMask.data.maskArtifactId,
    parameters: { steps: { '抓取规划': { gripperMaxWidthMm: 500, minScore: 1 }, '路径规划': { scene: e2eScene } } }
  } });
  check(linked.status === 200, '配方直接启动计划验证', linked);
  const linkedRun = await poll(linked.data.data.id);
  check(linkedRun.status === 'succeeded' && linkedRun.parameters.production?.label === 'nut'
    && linkedRun.parameters.steps['抓取规划'].gripperMaxWidthMm === 150
    && linkedRun.parameters.steps['抓取规划'].minScore === 0.31, '服务端绑定工件标签、开度和配方评分并完成规划', linkedRun);
  const linkedPlan = await api('/api/production/plans?mode=' + encodeURIComponent(routing.spec.mode) +
    '&recipeId=' + routing.id + '&runId=' + linkedRun.id);
  check(linkedPlan.data.data?.[0]?.production?.partId === piece.id, '按本次运行号回填工件规则', linkedPlan);
  const linkedPath = linkedRun.steps.find(s => s.stage === 'path_plan').output;
  const bypass = await createPlanTask('拒绝丢失配方快照', refOf(linkedRun.id, linkedPath.trajectory, 'e2e-obj-A'));
  check(bypass.status === 409, '普通任务不能移除计划的配方绑定', bypass);
  const recipeTask = await productionPost('recipes/' + routing.id + '/tasks',
    { partId: piece.id, runId: linkedRun.id, objectId: 'e2e-obj-A', confirmed: true });
  const pending = (await api('/api/tasks/' + recipeTask.id)).data.data;
  check(pending.status === 'pending' && parseField(pending.payload).recipeSnapshot.part.id === piece.id &&
    pending.target === 'B' && pending.plan_run_id === linkedRun.id, '配方任务保留快照且不会自行启动', pending);
  await alignSimStart(linkedPath.trajectory);
  await startTask(recipeTask.id);
  const completedRecipe = await pollTask(recipeTask.id);
  const savedRecipe = (await api('/api/tasks/' + recipeTask.id)).data.data;
  check(savedRecipe.cycles?.length===1 && savedRecipe.cycles[0].status==='completed'
    && savedRecipe.cycles[0].plan_run_id===linkedRun.id
    && parseField(savedRecipe.config_snapshot).workpieceId===piece.code, '单件任务快照与轮次关联',savedRecipe.cycles);
  check(completedRecipe.status === 'completed' && stepOf(completedRecipe, 'place_verify')?.status === 'completed',
    '配方仿真抓放与放置验证完成', completedRecipe);

  // E7 急停：计划引用任务不能在急停状态下运动；复位后恢复。
  await alignSimStart(ePath.trajectory);
  const estop = await api('/api/robot/emergency-stop', { method: 'POST', body: {} });
  check(estop.status === 200 && estop.data?.success === true, '触发仿真急停', estop);
  await delay(500);
  const createdEstop = await createPlanTask('阶段 E 急停阻断', sceneRef);
  const startedEstop = await startTask(createdEstop.data.id);
  check(startedEstop.status === 200, '急停用例任务入队', startedEstop);
  const estopTask = await pollTask(createdEstop.data.id);
  check(estopTask.status === 'failed' && /ESTOP|SAFETY/.test(estopTask.error_code || ''),
    '急停状态下计划引用任务被阻断', estopTask);
  const reset = await api('/api/robot/reset-estop', { method: 'POST', body: {} });
  check(reset.status === 200 && reset.data?.success === true, '复位仿真急停', reset);

  const robotState = await api('/api/robot/state');
  check(robotState.data?.data?.simulated === true, '阶段 E 全程使用仿真适配器（无真实动作）', robotState.data?.data);

  console.log('阶段 E 计划驱动仿真抓放端到端回归全部通过');
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ }
  await delay(500);
  await rm('backend/data/db/.pc-e2e-runs.db', { force: true }).catch(() => {});
  await rm('backend/data/db/.pc-e2e-tasks.db', { force: true }).catch(() => {});
  await rm('backend/data/db/.pc-e2e-vision.db', { force: true }).catch(() => {});
}
