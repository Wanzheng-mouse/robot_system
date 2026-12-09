// 同一 run 只允许一个后台编排实例；模式上下文来自数据库中已固化的 execution_mode。
// 人工续跑在首次编排结束后可重新启动，但重复 /continue 仍会被这里拦住。

import { beginRunMode, endRunMode } from './executionMode.js';
import { executePlan } from './pipelineEngine.js';

const inFlight = new Map();

export function activeOrchestrations() {
  return [...inFlight.keys()];
}

export function startRunOnce({ algorithmRuns, tracedStep, runId, persistedMode, owner, user, selectionMode, segmentMethod }) {
  if (inFlight.has(runId)) return { started: false, runId };

  // 编排中的 model 从 run 详情读取，不信任客户端第二次提交的参数。
  const task = (async () => {
    beginRunMode(runId, persistedMode);
    try {
      return await executePlan({
        algorithmRuns, tracedStep, runId, owner, user,
        selectionMode, segmentMethod
      });
    } finally {
      endRunMode(runId);
    }
  })();
  inFlight.set(runId, task);
  const release = () => { if (inFlight.get(runId) === task) inFlight.delete(runId); };
  task.then(release, release);
  return { started: true, runId, task };
}
