// 启动检查与推理路由共用同一套权重路径解析，避免“检查 A、实际用 B”。

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ALGORITHM_ROOT = path.resolve(__dirname, '../../algorithm');

export function resolveWeightPaths(env = process.env) {
  const yolo = env.IPRIS_WEIGHT_YOLO || path.join(ALGORITHM_ROOT, 'weights/YOLO/best.pt');
  return {
    YOLO: yolo,
    XNET: env.IPRIS_WEIGHT_XNET || yolo,
    SAM: env.IPRIS_WEIGHT_SAM || path.join(ALGORITHM_ROOT, 'weights/SAM/sam3.pt')
  };
}

export function resolveRuntimeWeight({ envKey, databasePath, fallbackPath }) {
  const configured = envKey ? process.env[envKey] : null;
  if (configured) return configured;
  if (databasePath) return databasePath;
  return fallbackPath;
}

// 环境变量优先：显式配置时不读取数据库模型状态，避免失效模型阻断推理。
export async function resolveWeightForStage({ envKey, fallbackPath, lookup }) {
  if (process.env[envKey]) return { path: process.env[envKey], error: null };
  const result = await lookup();
  if (result?.error) return { error: result.error, path: null };
  return {
    path: resolveRuntimeWeight({ envKey, databasePath: result?.path, fallbackPath }),
    error: null
  };
}
