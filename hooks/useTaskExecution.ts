/**
 * useTaskExecution - 流水线步骤回写 Hook
 *
 * 用于将 MonitorView 的 12 步算法流水线执行明细写入 tasks.db 的 task_steps 表。
 * 即使不绑定 currentTaskId 也可以使用（纯失败），不影响主流程。
 *
 * 使用范式：
 *   const exec = useTaskExecution(currentTask?.id);
 *
 *   const stepId = await exec.start('detect', 1, 'detection:abc');
 *   try {
 *     const result = await runDetect();
 *     await exec.success(stepId, result);
 *     await exec.updateTaskProgress((1 / 12) * 100);
 *   } catch (err) {
 *     await exec.fail(stepId, err.message);
 *     await exec.taskFail(`detect 步骤失败: ${err.message}`);
 *   }
 *
 * 注意：所有调用都 fail-safe。即使 taskId 为 null 或后端报错，也不会抛出。
 */

import { useCallback } from 'react';

interface UseTaskExecutionReturn {
  /** 报告步骤开始。返回 stepId（失败返回 null） */
  start: (stepName: string, stepOrder: number, pid?: string) => Promise<number | null>;
  /** 更新步骤进度（0-100） */
  progress: (stepId: number, progress: number) => Promise<void>;
  /** 标记步骤完成 */
  success: (stepId: number, resultPayload?: object) => Promise<void>;
  /** 标记步骤失败 */
  fail: (stepId: number, errorMsg: string) => Promise<void>;
  /** 更新整个任务的 progress 字段（不改变 status） */
  updateTaskProgress: (progress: number) => Promise<void>;
  /** 标记整个任务完成 */
  taskComplete: (resultPayload?: object) => Promise<void>;
  /** 标记整个任务失败 */
  taskFail: (errorMsg: string) => Promise<void>;
  /** 当前是否绑定了任务 */
  isBound: boolean;
}

/**
 * 简化版的 step API（不需要外部维护 stepId）
 * 用法：
 *   const step = exec.begin('detect', 1);
 *   try { ... await step.succeed(result); } catch (e) { await step.fail(e.message); }
 */
export interface StepHandle {
  stepId: number;
  succeed: (resultPayload?: object) => Promise<void>;
  fail: (errorMsg: string) => Promise<void>;
  updateProgress: (progress: number) => Promise<void>;
}

export default function useTaskExecution(taskId: number | null | undefined): UseTaskExecutionReturn & {
  begin: (stepName: string, stepOrder: number, pid?: string) => Promise<StepHandle | null>;
} {
  const isBound = typeof taskId === 'number' && taskId > 0;

  const start = useCallback(async (
    stepName: string,
    stepOrder: number,
    pid?: string
  ): Promise<number | null> => {
    if (!isBound || !taskId) return null;
    try {
      const res = await fetch(`/api/tasks/${taskId}/steps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step_name: stepName, step_order: stepOrder, pid })
      });
      const data = await res.json();
      if (data.success) return data.id;
      console.warn('[useTaskExecution] start 失败:', data.code, data.message);
      return null;
    } catch (err) {
      console.warn('[useTaskExecution] start 异常:', err);
      return null;
    }
  }, [taskId, isBound]);

  const progress = useCallback(async (stepId: number, p: number): Promise<void> => {
    if (!isBound || !taskId || !stepId) return;
    try {
      await fetch(`/api/tasks/${taskId}/steps/${stepId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ progress: p })
      });
    } catch (err) {
      console.warn('[useTaskExecution] progress 异常:', err);
    }
  }, [taskId, isBound]);

  const success = useCallback(async (
    stepId: number,
    resultPayload?: object
  ): Promise<void> => {
    if (!isBound || !taskId || !stepId) return;
    try {
      await fetch(`/api/tasks/${taskId}/steps/${stepId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'completed',
          progress: 100,
          result: resultPayload ? JSON.stringify(resultPayload).slice(0, 200) : '',
          result_payload: resultPayload || {}
        })
      });
    } catch (err) {
      console.warn('[useTaskExecution] success 异常:', err);
    }
  }, [taskId, isBound]);

  const fail = useCallback(async (stepId: number, errorMsg: string): Promise<void> => {
    if (!isBound || !taskId || !stepId) return;
    try {
      await fetch(`/api/tasks/${taskId}/steps/${stepId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'failed', error_msg: errorMsg })
      });
    } catch (err) {
      console.warn('[useTaskExecution] fail 异常:', err);
    }
  }, [taskId, isBound]);

  const updateTaskProgress = useCallback(async (p: number): Promise<void> => {
    if (!isBound || !taskId) return;
    try {
      await fetch(`/api/tasks/${taskId}/progress`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ progress: Math.max(0, Math.min(100, p)) })
      });
    } catch (err) {
      console.warn('[useTaskExecution] updateTaskProgress 异常:', err);
    }
  }, [taskId, isBound]);

  const taskComplete = useCallback(async (resultPayload?: object): Promise<void> => {
    if (!isBound || !taskId) return;
    try {
      await fetch(`/api/tasks/${taskId}/complete`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(resultPayload ? { result_payload: resultPayload } : {})
      });
    } catch (err) {
      console.warn('[useTaskExecution] taskComplete 异常:', err);
    }
  }, [taskId, isBound]);

  const taskFail = useCallback(async (errorMsg: string): Promise<void> => {
    if (!isBound || !taskId) return;
    try {
      await fetch(`/api/tasks/${taskId}/fail`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error_msg: errorMsg })
      });
    } catch (err) {
      console.warn('[useTaskExecution] taskFail 异常:', err);
    }
  }, [taskId, isBound]);

  // 高阶 API：自动管理 stepId
  const begin = useCallback(async (
    stepName: string,
    stepOrder: number,
    pid?: string
  ): Promise<StepHandle | null> => {
    const stepId = await start(stepName, stepOrder, pid);
    if (!stepId) return null;
    return {
      stepId,
      succeed: (resultPayload?: object) => success(stepId, resultPayload),
      fail: (errorMsg: string) => fail(stepId, errorMsg),
      updateProgress: (p: number) => progress(stepId, p)
    };
  }, [start, success, fail, progress]);

  return {
    start,
    progress,
    success,
    fail,
    updateTaskProgress,
    taskComplete,
    taskFail,
    isBound,
    begin
  };
}