import { useCallback, useState } from 'react';
import {
  ALGORITHM_SCHEMAS,
  type AllModuleParams,
  type ModuleParams,
  getDefaultParams,
  loadStoredParams,
  saveStoredParams
} from '../../config/algorithmParams';
import type { TaskMode } from './useMonitorLogic';

/**
 * 算法节点参数的读取 / 保存 / 重置
 *
 * 存储结构: { [moduleId]: { [fieldKey]: value } }
 * getParams 总是返回「默认值 + 已保存值」的合并结果，某个节点从未配置过也能直接使用。
 */
export const useAlgorithmParams = () => {
  const [stored, setStored] = useState<AllModuleParams>(() => loadStoredParams());

  const getParams = useCallback((moduleId: TaskMode): ModuleParams => {
    return {
      ...getDefaultParams(moduleId),
      ...(stored[moduleId] || {})
    };
  }, [stored]);

  const updateParams = useCallback((moduleId: TaskMode, values: ModuleParams) => {
    setStored(prev => {
      const next: AllModuleParams = {
        ...prev,
        [moduleId]: {
          ...getDefaultParams(moduleId),
          ...(prev[moduleId] || {}),
          ...values
        }
      };
      saveStoredParams(next);
      return next;
    });
  }, []);

  const resetParams = useCallback((moduleId: TaskMode): ModuleParams => {
    const defaults = getDefaultParams(moduleId);
    setStored(prev => {
      const next: AllModuleParams = { ...prev };
      next[moduleId] = defaults;
      saveStoredParams(next);
      return next;
    });
    return defaults;
  }, []);

  const getExecutionParams = useCallback(() => ({
    '目标检测': getParams('目标检测'),
    '目标选择': getParams('目标选择'),
    '目标分割': getParams('目标分割')
  }), [getParams]);

  const hasSchema = useCallback((moduleId: TaskMode) => Boolean(ALGORITHM_SCHEMAS[moduleId]), []);

  return {
    stored,
    getParams,
    updateParams,
    resetParams,
    getExecutionParams,
    hasSchema
  };
};
