import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * 统一的 Python 解释器解析
 *
 * 背景：系统里的算法脚本（YOLO / OpenCV / RealSense / SAM）依赖 torch、cv2、ultralytics 等，
 * 而系统默认的 `python` 往往是 Anaconda base 等不含这些依赖的环境。
 * 这里按优先级探测一个可用的解释器：
 *   1) 环境变量 IPRIS_PYTHON / PYTHON_BIN（显式指定，最可靠）
 *   2) 当前已激活的 Conda 环境（CONDA_PREFIX，如 `conda activate sam`）
 *   3) 本机已安装的 conda 环境（sam / yolo26 / yolo）
 *   4) 项目 .venv
 *   5) 裸 `python`（兜底，可能缺依赖）
 */
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const activeCondaEnv = process.env.CONDA_DEFAULT_ENV && process.env.CONDA_DEFAULT_ENV !== 'base';
const condaPrefixPython = activeCondaEnv && process.env.CONDA_PREFIX
  ? path.join(process.env.CONDA_PREFIX, process.platform === 'win32' ? 'python.exe' : 'bin/python')
  : null;

const candidates = process.platform === 'win32'
  ? [
      process.env.IPRIS_PYTHON,
      process.env.PYTHON_BIN,
      condaPrefixPython,
      'D:/Anaconda/envs/sam/python.exe',
      'D:/Anaconda/envs/yolo26/python.exe',
      'D:/Anaconda/envs/yolo/python.exe',
      path.resolve(__dirname, '../../.venv/Scripts/python.exe'),
    ]
  : [
      process.env.IPRIS_PYTHON,
      process.env.PYTHON_BIN,
      condaPrefixPython,
      path.resolve(__dirname, '../../.venv/bin/python'),
    ];

function pick() {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

export const PYTHON_CMD = pick();

console.log(` [Python] 算法脚本解释器: ${PYTHON_CMD}`);
