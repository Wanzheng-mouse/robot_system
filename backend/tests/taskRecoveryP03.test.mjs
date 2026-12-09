import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = await mkdtemp(path.join(tmpdir(), 'ipris-p03-recovery-'));
process.env.IPRIS_TASK_DB = path.join(root, 'tasks.db');
const taskModel = await import('../db/taskModel.js');
const { TaskEngine } = await import('../services/taskEngine.js');
const { robotService } = await import('../services/robotService.js');

after(async () => {
  await taskModel.closeTaskDb();
  await rm(root, { recursive: true, force: true });
});

test('P0.3 后端重启保留已发送命令的未知状态并阻断恢复', async () => {
  await taskModel.init();
  const created = await taskModel.createTask({
    name: 'recovery', type: 'grasp', operator: 'test', payload: { executionMode: 'sim' }
  });
  await taskModel.updateTaskFields(created.id, {
    status: 'running', unconfirmed_command_id: 'sent-before-restart'
  });
  await taskModel.createStep(created.id, {
    name: 'move', order: 1, type: 'move_tcp', params: {}, attempt: 1
  });
  await taskModel.updateStep(1, { status: 'running' });

  assert.equal(await taskModel.hasUnconfirmedCommands(), true);
  const recovered = await taskModel.recoverInterrupted();
  assert.equal(recovered.length, 1);
  const task = await taskModel.getTaskById(created.id);
  assert.equal(task.status, 'interrupted');
  assert.equal(task.error_code, 'ROBOT_UNCONFIRMED');
  assert.equal(task.unconfirmed_command_id, 'sent-before-restart');
  assert.equal(task.steps[0].status, 'unknown');

  await taskModel.completeStepAndClearCommand(created.id, 1, { success: true }, 12);
  const cleared = await taskModel.getTaskById(created.id);
  assert.equal(cleared.unconfirmed_command_id, '');
  assert.equal(cleared.steps[0].status, 'completed');
  assert.equal(await taskModel.hasUnconfirmedCommands(), false);
});

for (const failAt of ['step', 'task', 'commit']) {
  test(`P0.3 事务在 ${failAt} 失败时回滚并保留命令保护`, async () => {
    const created = await taskModel.createTask({
      name: `failure-${failAt}`, type: 'grasp', operator: 'test', payload: {}
    });
    const step = await taskModel.createStep(created.id, {
      name: 'move', order: 1, type: 'move_tcp', params: {}, attempt: 1
    });
    await taskModel.updateStep(step.id, { status: 'running' });
    await taskModel.updateTaskFields(created.id, {
      status: 'running', unconfirmed_command_id: `cmd-${failAt}`
    });

    await assert.rejects(taskModel.completeStepAndClearCommand(
      created.id, step.id, { success: true }, 1,
      { commandId: `cmd-${failAt}`, failAt }
    ), err => {
      assert.equal(err.code, 'TASK_STEP_COMMIT_FAILED');
      if (failAt === 'commit') assert.equal(err.originalCode, 'SQLITE_BUSY');
      return true;
    });

    const task = await taskModel.getTaskById(created.id);
    assert.equal(task.steps[0].status, 'running');
    assert.equal(task.unconfirmed_command_id, `cmd-${failAt}`);
    assert.equal(await taskModel.hasUnconfirmedCommands(), true);
  });
}

test('P0.3 安全状态读取失败时冻结队列且不启动调度', async () => {
  robotService.queueFrozen = false;
  const engine = new TaskEngine();
  await engine.init(undefined, {
    recoverInterrupted: async () => [],
    hasUnconfirmedCommands: async () => { throw new Error('db unavailable'); }
  });
  assert.equal(engine.running, false);
  assert.equal(engine.timer, null);
  assert.equal(robotService.queueFrozen, true);
  robotService.queueFrozen = false;
});

test('P0.3 完整任务路径中完成写库失败仍保留命令保护并冻结队列', async () => {
  robotService.queueFrozen = false;
  const created = await taskModel.createTask({
    name: 'commit-failure-path', type: 'grasp', operator: 'test',
    payload: {
      executionMode: 'sim',
      graspPose: { positionBaseMm: [500, 0, 70], orientationDeg: { rx: 180, ry: 0, rz: 0 } }
    }
  });
  const engine = new TaskEngine({
    executeStep: async () => ({ success: true }),
    completeStepCommand: async () => {
      const cause = new Error('database is locked');
      cause.code = 'SQLITE_BUSY';
      const err = new Error('任务步骤完成事务失败，命令结果未知');
      err.code = 'TASK_STEP_COMMIT_FAILED';
      err.cause = cause;
      err.originalCode = cause.code;
      throw err;
    }
  });
  const task = await taskModel.getTaskById(created.id);
  await engine.runTask(task, 'sim');

  const finalTask = await taskModel.getTaskById(created.id);
  assert.equal(finalTask.status, 'interrupted');
  assert.equal(finalTask.error_code, 'TASK_STEP_COMMIT_FAILED');
  assert.ok(finalTask.unconfirmed_command_id.includes('pre_grasp'));
  assert.equal(robotService.queueFrozen, true);
  robotService.queueFrozen = false;
});
