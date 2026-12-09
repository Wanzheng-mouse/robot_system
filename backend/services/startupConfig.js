// v0.2.1 P0.1 第 7 步：启动配置校验。
// 只校验会影响执行安全的显式配置；权重缺失仅告警，避免阻断开发与离线验收。

import fs from 'node:fs';
import { EXECUTION_MODES } from './stageRegistry.js';
import { resolveWeightPaths } from './weightPaths.js';

export function validateStartupConfig(env = process.env) {
  const warnings = [];
  const errors = [];

  const requested = env.IPRIS_EXECUTION_MODE;
  if (requested && !EXECUTION_MODES.includes(requested)) {
    errors.push(`IPRIS_EXECUTION_MODE 无效：${requested}`);
  }
  if (requested === 'real' && env.IPRIS_ROBOT_SIM === '1') {
    errors.push('真机执行模式与 IPRIS_ROBOT_SIM=1 冲突');
  }
  if (env.IPRIS_SIM === '1' && env.NODE_ENV === 'production') {
    warnings.push('生产环境不应开启 IPRIS_SIM');
  }

  const weights = resolveWeightPaths(env);
  for (const [name, file] of Object.entries(weights)) {
    if (!fs.existsSync(file)) warnings.push(`${name} 权重文件不存在：${file}`);
  }

  return { ok: errors.length === 0, errors, warnings, weights };
}

export function reportStartupConfig(report) {
  for (const error of report.errors) console.error('[启动配置]', error);
  for (const warning of report.warnings) console.warn('[启动配置]', warning);
  if (report.ok) console.log(`[启动配置] 校验通过（执行模式=${process.env.IPRIS_EXECUTION_MODE ?? '未指定'}）`);
}
