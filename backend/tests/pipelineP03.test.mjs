import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import { assertSafetyGate, SAFETY_ERRORS } from '../services/safetyGate.js';
import { verifyMotion, VERIFICATION_STATUSES } from '../services/motionVerification.js';
import { RobotService } from '../services/robotService.js';

const simState = { connected: true, simulated: true, estop: false, motionDone: true };
const motionResult = { success: true, message: 'sim motion done' };

test('P0.3 SafetyGate 拒绝验证/真机模式，仿真模式在急停或断连时拒绝', async () => {
  await assert.rejects(assertSafetyGate({ mode: 'validation', state: simState }),
    error => error.code === 'SAFETY_VALIDATION_BLOCK');
  await assert.rejects(assertSafetyGate({ mode: 'real', state: simState }),
    error => error.code === 'SAFETY_REAL_NOT_APPROVED');
  await assert.rejects(assertSafetyGate({ mode: 'sim', state: { ...simState, estop: true } }),
    error => error.code === 'ROBOT_ESTOPPED');
  await assert.rejects(assertSafetyGate({ mode: 'sim', state: { ...simState, connected: false } }),
    error => error.code === 'ROBOT_DISCONNECTED');
  const allowed = await assertSafetyGate({
    mode: 'sim', state: simState, pose: [500, 0, 70, 180, 0, 0], requirePose: true
  });
  assert.equal(allowed.simulated, true);
  assert.ok(SAFETY_ERRORS.includes('SAFETY_REAL_NOT_APPROVED'));
});

test('P0.3 三态校验要求命令、运动完成与夹爪证据同时存在', () => {
  const sim = verifyMotion({
    stage: 'grasp_verify', commandResult: motionResult,
    evidence: { gripperResult: { success: true, gripper: 'close', position: 50 } },
    state: simState, mode: 'sim', commandId: 'cmd-1'
  });
  assert.equal(sim.verificationStatus, 'passed');
  assert.ok(sim.evidence.some(item => item.source === 'sim' && item.kind === 'gripper'));

  const place = verifyMotion({
    stage: 'place_verify', commandResult: motionResult,
    evidence: { gripperResult: { success: true, gripper: 'open', position: 0 } },
    state: simState, mode: 'sim', commandId: 'cmd-2'
  });
  assert.equal(place.verificationStatus, 'passed');

  const noResult = verifyMotion({
    stage: 'grasp_verify', commandResult: null,
    evidence: { gripperResult: { success: true, gripper: 'close' } },
    state: { ...simState, motionDone: false }, mode: 'sim'
  });
  assert.equal(noResult.verificationStatus, 'unverified');
  assert.equal(noResult.reason, 'missing_command_result');

  const noMotion = verifyMotion({
    stage: 'grasp_verify', commandResult: motionResult,
    evidence: { gripperResult: { success: true, gripper: 'close' } },
    state: { ...simState, motionDone: false }, mode: 'sim'
  });
  assert.equal(noMotion.verificationStatus, 'unverified');
  assert.equal(noMotion.reason, 'motion_not_confirmed');

  const noGripper = verifyMotion({
    stage: 'grasp_verify', commandResult: motionResult,
    evidence: {}, state: simState, mode: 'sim'
  });
  assert.equal(noGripper.verificationStatus, 'unverified');
  assert.equal(noGripper.reason, 'gripper_state_not_confirmed');

  const real = verifyMotion({
    stage: 'place_verify', commandResult: motionResult,
    evidence: { gripperResult: { success: true, gripper: 'open' } },
    state: { connected: true, simulated: false, estop: false, motionDone: true }, mode: 'real'
  });
  assert.equal(real.verificationStatus, 'unverified');
  assert.ok(real.evidence.some(item => item.source === 'gripper' && item.status === 'unavailable'));

  const noSuccess = verifyMotion({
    stage: 'grasp_verify', commandResult: {},
    evidence: { gripperResult: { gripper: 'close' } }, state: simState, mode: 'sim'
  });
  assert.equal(noSuccess.verificationStatus, 'failed');
  assert.equal(noSuccess.reason, 'command_failed');

  const noGripperSuccess = verifyMotion({
    stage: 'grasp_verify', commandResult: motionResult,
    evidence: { gripperResult: { gripper: 'close' } }, state: simState, mode: 'sim'
  });
  assert.equal(noGripperSuccess.verificationStatus, 'unverified');

  const wrongCommand = verifyMotion({
    stage: 'grasp_verify', commandResult: { ...motionResult, commandId: 'other' },
    evidence: { gripperResult: { success: true, gripper: 'close', commandId: 'other' } },
    state: simState, mode: 'sim',
    expectedCommandIds: { motion: 'expected-motion', gripper: 'expected-gripper' }
  });
  assert.equal(wrongCommand.verificationStatus, 'unverified');
  assert.equal(wrongCommand.reason, 'command_id_mismatch');

  const failed = verifyMotion({
    stage: 'grasp_verify', commandResult: { error: 'ROBOT_TIMEOUT' }, state: simState, mode: 'sim'
  });
  assert.equal(failed.verificationStatus, 'failed');
  assert.ok(VERIFICATION_STATUSES.includes('unverified'));
});

test('P0.3 同一 commandId 不重复下发，成功结果可复用', async t => {
  const service = new RobotService();
  const sent = [];
  service.proc = {
    killed: false,
    stdin: { write(line) { sent.push(JSON.parse(line)); return true; } }
  };
  service.ready = true;
  service.stopping = false;
  service.lastState = simState;
  service.lastStateSampleAt = new Date().toISOString();
  t.after(() => { if (service.inFlight?.timer) clearTimeout(service.inFlight.timer); });

  const first = service.execute('move_tcp', { pose: [1, 2, 3, 0, 0, 0] }, {
    executionMode: 'sim', commandId: 'dedupe-1', timeoutMs: 5000
  });
  assert.equal(sent.length, 1);
  service.handleLine(JSON.stringify({
    type: 'response', id: sent[0].id, ok: true, data: { motionDone: true }
  }));
  const firstResult = await first;
  const second = await service.execute('move_tcp', { pose: [9, 9, 9, 0, 0, 0] }, {
    executionMode: 'sim', commandId: 'dedupe-1', timeoutMs: 5000
  });
  assert.deepEqual(second, firstResult);
  assert.equal(sent.length, 1);
  assert.equal(service.getCommandStatus('dedupe-1').status, 'succeeded');
});

test('P0.3 超时命令保持 unknown，重复请求只拒绝不重发', async t => {
  const service = new RobotService();
  const sent = [];
  service.proc = {
    killed: false,
    stdin: { write(line) { sent.push(JSON.parse(line)); return true; } }
  };
  service.ready = true;
  service.stopping = false;
  service.lastState = simState;
  service.lastStateSampleAt = new Date().toISOString();
  t.after(() => { if (service.inFlight?.timer) clearTimeout(service.inFlight.timer); });

  const first = service.execute('move_tcp', { pose: [1, 2, 3, 0, 0, 0] }, {
    executionMode: 'sim', commandId: 'unknown-1', timeoutMs: 10
  });
  await assert.rejects(first, error => error.code === 'ROBOT_TIMEOUT');
  assert.equal(service.getCommandStatus('unknown-1').status, 'unknown');
  assert.equal(service.queueFrozen, true);
  await assert.rejects(service.execute('move_tcp', { pose: [9, 9, 9, 0, 0, 0] }, {
    executionMode: 'sim', commandId: 'unknown-1', timeoutMs: 10
  }), error => error.code === 'ROBOT_UNCONFIRMED');
  await assert.rejects(service.execute('move_tcp', { pose: [9, 9, 9, 0, 0, 0] }, {
    executionMode: 'sim', commandId: 'other-after-freeze', timeoutMs: 10
  }), error => error.code === 'ROBOT_QUEUE_FROZEN');
  assert.equal(sent.filter(item => item.action === 'move_tcp').length, 1);
  const safety = service.execute('cancel', {}, { commandId: 'cancel-after-freeze', timeoutMs: 10 });
  await assert.rejects(safety, error => error.code === 'ROBOT_TIMEOUT');
  assert.ok(sent.some(item => item.action === 'cancel'));
  const stats = service.commandStats();
  assert.equal(stats.sentCommands, sent.length);
  assert.ok(stats.sentByAction.move_tcp >= 1);
  assert.ok(stats.sentByAction.cancel >= 1);
  assert.equal(service.confirmCommand('unknown-1', 'failed'), true);
  assert.equal(service.getCommandStatus('unknown-1').status, 'confirmed_failed');
  // cancel 命令自身超时也需人工确认，确认前队列保持冻结。
  assert.equal(service.queueFrozen, true);
  assert.equal(service.confirmCommand('cancel-after-freeze', 'failed'), true);
  // 进程内确认不会自行解冻，必须由路由按持久化状态统一决定。
  assert.equal(service.queueFrozen, true);
});

test('P0.3 守护进程退出把在途命令标为 unknown 并冻结运动队列', async t => {
  const service = new RobotService();
  const proc = new EventEmitter();
  const sent = [];
  proc.killed = false;
  proc.stdin = { write(line) { sent.push(JSON.parse(line)); return true; } };
  service.proc = proc;
  service.ready = true;
  service.stopping = false;
  service.lastState = simState;
  service.lastStateSampleAt = new Date().toISOString();
  t.after(() => { if (service.inFlight?.timer) clearTimeout(service.inFlight.timer); });

  const first = service.execute('move_tcp', { pose: [1, 2, 3, 0, 0, 0] }, {
    executionMode: 'sim', commandId: 'daemon-exit-1', timeoutMs: 5000
  });
  assert.equal(sent.length, 1);
  service.stopping = true;
  service.handleDaemonClose(1);
  // 单独验证冻结语义：恢复就绪状态但保持未知命令与冻结标志。
  service.ready = true;
  service.stopping = false;
  service.proc = proc;
  await assert.rejects(first, error => error.code === 'ROBOT_UNCONFIRMED');
  assert.equal(service.getCommandStatus('daemon-exit-1').status, 'unknown');
  assert.equal(service.queueFrozen, true);
  await assert.rejects(service.execute('move_tcp', { pose: [4, 5, 6, 0, 0, 0] }, {
    executionMode: 'sim', commandId: 'daemon-exit-2', timeoutMs: 5000
  }), error => error.code === 'ROBOT_QUEUE_FROZEN');
  assert.equal(sent.filter(item => item.action === 'move_tcp').length, 1);
});
