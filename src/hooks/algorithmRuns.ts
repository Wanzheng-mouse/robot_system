export const RUNS_API = '/api/algorithm-runs';
export const TRACE_RULE_VERSION = 2;
export const RUN_MODES = ['目标检测', '目标选择', '目标分割', '全流程自动', '抓取规划', '单视角计划验证', '多视角计划验证'] as const;
export const RUN_MODE_LABELS: Record<typeof RUN_MODES[number], string> = {
  '目标检测': '目标检测',
  '目标选择': '目标选择',
  '目标分割': '目标分割',
  '全流程自动': '视觉三步',
  '抓取规划': 'RGB-D 抓取规划',
  '单视角计划验证': '单视角计划验证',
  '多视角计划验证': '多视角计划验证'
};
export const STATUS_LABELS = {
  running: '运行中', awaiting_selection: '等待人工选择', cancelling: '终止确认中',
  succeeded: '成功', skipped: '已跳过', failed: '失败', cancelled: '已取消', interrupted: '已中断',
  blocked: '已阻断', unknown: '结果未知'
};
export const STAGE_LABELS = {
  detect: '目标检测', select: '目标选择', segment: '目标分割', pose: '姿态估计',
  ik: '求逆解', view_align: '视角对齐', view_match: '视角匹配', path_plan: '路径规划',
  grasp_plan: '抓取规划', pose_refine: '位姿微调', grasp: '抓取', place: '放置'
};
export type RunStatus = keyof typeof STATUS_LABELS;
export type RunStage = keyof typeof STAGE_LABELS;
export const TASK_STAGE_IDS: Record<string, RunStage> = {
  '目标检测': 'detect',
  '目标选择': 'select',
  '目标分割': 'segment',
  '姿态估计': 'pose',
  '求逆解': 'ik',
  '视角对齐': 'view_align',
  '视角匹配': 'view_match',
  '路径规划': 'path_plan',
  '抓取点选择': 'grasp_plan',
  '位姿微调': 'pose_refine',
  '抓取': 'grasp',
  '放置': 'place'
};
export interface StageCapability {
  id?: RunStage;
  stage?: RunStage;
  label?: string;
  aliases?: string[];
  implemented: boolean;
  available?: boolean;
  hasHandler?: boolean;
  reason?: string | null;
}
export interface CapabilitiesResponse {
  stages: StageCapability[];
  availability: StageCapability[];
  planLabels?: Record<string, string>;
}
export type CameraChannel = 'global' | 'local';
export interface CameraPayload { index: number; type: 'webcam' | 'realsense'; serial?: string; stream?: 'color' | 'depth'; }
export type AlgorithmInput = { kind: 'live'; camera: CameraPayload; channel?: CameraChannel }
  | { kind: 'sample'; sampleId: string }
  | { kind: 'upload'; assetId: string };
export interface InputPicture { name: string; width: number; height: number; sha256: string; }
export type RecordedImageInput = { kind: 'live'; channel: CameraChannel | null }
  | ({ kind: 'sample'; sampleId: string } & InputPicture)
  | ({ kind: 'upload'; uploadedAt: number } & InputPicture);
export interface RunSummary {
  id: string; mode: typeof RUN_MODES[number]; status: RunStatus; operator: string; execution_mode?: 'validation' | 'sim' | 'real';
  model: string; source: 'monitor' | 'task-monitor'; started_at: number; ended_at: number | null;
  camera: { type: string; index: number; serial?: string } | null; reason: string | null;
  image_input?: RecordedImageInput | null;
  plan: RunStage[]; completed_steps: number; issue_stage: RunStage | null; blocked_stage: RunStage | null; rule_version: number;
}
export interface RunStep {
  id: number; stage: RunStage; attempt: number; status: 'running' | 'succeeded' | 'skipped' | 'failed' | 'interrupted' | 'blocked' | 'unknown';
  started_at: number; ended_at: number | null; summary: string | null; error: string | null; error_code?: string | null; has_image: boolean;
  effective: Record<string, string | number | boolean> | null; output?: unknown;
}
export interface RunDetail extends RunSummary {
  steps: RunStep[]; parameters: Record<string, unknown> & { production?: import('../components/Production/links').RunBinding }; capture_id?: string | null;
  flowId?: string | null; flowVersion?: number | null; recipe?: unknown;
}
export interface RunPage<T> { rows: T[]; next: string | null; }
export interface TracePage extends RunPage<RunSummary> { ruleVersion: number; }
export const traceUpgradeMessage = '当前后端还未启用新版溯源。请在设备空闲时按维护流程更新后端，再刷新。';

export class RunsApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export interface InputHealth { status?: string; features?: { algorithmInputVersion?: number | null }; }

export async function explainInputCatalogError(error: unknown, probeHealth: () => Promise<InputHealth>) {
  if (error instanceof RunsApiError && error.status === 401) return '登录会话已失效，请重新登录后再读取算法输入。';
  if (error instanceof RunsApiError && error.status === 403) return '当前账号无权使用离线算法输入，请联系管理员。';
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return '算法输入请求超时：当前后端未响应。请在设备空闲时检查当前后端服务，再重试。';
  }
  let health: InputHealth | null;
  try { health = await probeHealth(); } catch { health = null; }
  if (health?.status !== 'online') return '无法连接当前后端。请检查服务是否启动、前端代理是否指向实际后端端口。';
  if (health.features?.algorithmInputVersion !== 1) {
    return '当前连接的后端不支持离线图像输入。请在设备空闲时用新版代码重启当前后端，再重新登录。';
  }
  if (error instanceof RunsApiError) return `后端支持离线输入，但样例目录请求失败（HTTP ${error.status}）。请重试或检查后端日志。`;
  return '后端已启用离线输入，但返回的样例目录不可用。请重试或检查后端日志。';
}
export const channelLabel = (channel: CameraChannel) => channel === 'global' ? '全局相机' : '局部相机';
export function runInputLabel(run: Pick<RunSummary, 'camera' | 'image_input'>) {
  const input = run.image_input;
  if (input?.kind === 'sample') return `离线样例 · ${input.name}`;
  if (input?.kind === 'upload') return `离线上传 · ${input.name}`;
  if (run.camera) return `实时${input?.kind === 'live' && input.channel ? channelLabel(input.channel) : '相机'} · ${run.camera.type} #${run.camera.index}`;
  return '旧记录 · 未标注输入';
}

export async function runsApi<T>(path = '', init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${RUNS_API}${path}`, { signal: AbortSignal.timeout(12000), ...init });
  const result = await response.json().catch(() => null);
  if (path.startsWith('/history?') && (response.status === 404 || (response.status === 400 && result?.message === '执行编号无效'))) {
    throw new RunsApiError(traceUpgradeMessage, response.status);
  }
  if (response.status === 404 && !result?.message) {
    throw new RunsApiError('当前连接的后端未提供溯源接口。请确认前端代理指向新版后端，重新登录后再试。', response.status);
  }
  if (!response.ok || !result?.success) throw new RunsApiError(result?.message || `溯源服务暂不可用（HTTP ${response.status}）`, response.status);
  return result.data;
}
export const runsPost = <T,>(path: string, data: object) => runsApi<T>(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
});
export const runImage = (runId: string, stepId: number) => `${RUNS_API}/${runId}/steps/${stepId}/image`;

// getRandomValues also works when a commissioning browser uses the robot's plain HTTP LAN address.
export function requestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const runDay = (time: number) => {
  const parts = Object.fromEntries(dayFormatter.formatToParts(time).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
export const runTime = (time: number) => timeFormatter.format(time);
export const runDateTime = (time: number) => `${runDay(time)} ${runTime(time)}`;
export const runDuration = (start: number, end: number | null) => end === null ? '—' : `${(Math.max(0, end - start) / 1000).toFixed(1)} 秒`;
