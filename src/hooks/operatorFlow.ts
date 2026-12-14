// v0.3 §7.2：算子流前端状态与 API 封装（单一取数层，不引第三方状态库）。

export const FLOWS_API = '/api/operator-flows';
export const RUNS_API = '/api/algorithm-runs';

export interface CatalogParam {
  key: string;
  label: string;
  type: 'range' | 'num' | 'select' | 'toggle';
  default: number | string | boolean;
  min?: number; max?: number; step?: number;
  options?: string[];
  source?: string;
}
export interface CatalogImpl { id: string; name: string; params: CatalogParam[] }
export interface CatalogPort { handle: string; type: string; required?: boolean; fromRun?: boolean }
export interface CatalogOperator {
  id: string; label: string; category: 'perception' | 'planning' | 'action';
  phase: number; canvas: boolean; action: boolean; locked: boolean;
  ports: { in: CatalogPort[]; out: CatalogPort[] };
  impls: CatalogImpl[];
}
export interface CatalogSnapshot {
  contract: string;
  modes: string[];
  flowMode: string;
  operators: CatalogOperator[];
}
export interface PresetSceneOption { id: string; version: string; label: string; obstacleCount: number }
export interface RecentCaptureOption {
  id: string; cameraKey: string; simulated: boolean;
  calibrationId: number | null; quality: Record<string, unknown> | null;
  sampledAt: number | null; createdAt?: number;
}
export interface FlowModelDetail {
  name: string;
  box_format: string;
  class_names: string[];
  num_classes: number;
  val_map: number | null;
  is_active: boolean;
}
export interface FlowOptionsSnapshot {
  models: string[];
  modelDetails?: FlowModelDetail[];
  scenes: PresetSceneOption[];
  simCalibrationActive: boolean;
  simCalibrationId: number | null;
  calibrations: { id: number; cameraKey: string; version: number; active: boolean }[];
  recentCaptures: RecentCaptureOption[];
}
export interface CameraDeviceOption {
  index: number; name?: string; label?: string;
  type?: 'webcam' | 'realsense'; serial?: string;
}
export interface UploadedAsset { assetId: string; name: string; width: number; height: number }
export interface CompileError { code: string; message: string; node?: string; edge?: string; handle?: string }
export interface CompileReport { valid: boolean; errors: CompileError[]; warnings: CompileError[] }
export interface FlowGraphNode { nodeId: string; op: string; impl: string; params: Record<string, unknown>; pos?: { x: number; y: number } }
export interface FlowGraphEdge { edgeId: string; type?: string; from: { nodeId: string; handle: string }; to: { nodeId: string; handle: string } }
export interface FlowGraph { contract?: string; modes?: string[]; nodes: FlowGraphNode[]; edges: FlowGraphEdge[] }
export interface FlowSummary {
  id: string; name: string; version: number; recipeValid: boolean; published?: boolean; status?: string;
  createdAt: number; updatedAt: number; report?: CompileReport | null;
}
export interface FlowRecipeStep {
  stage: string;
  impl?: string;
  params?: Record<string, unknown>;
}
export interface FlowRecipe {
  steps?: FlowRecipeStep[];
  modes?: string[];
  runOptions?: Record<string, unknown>;
}
export interface FlowDetail extends FlowSummary { graph: FlowGraph; recipe: FlowRecipe | null }
export interface FlowRunStep {
  id: number; stage: string; attempt?: number; status: string;
  started_at?: number; ended_at?: number | null;
  summary?: string | null;
  error?: string | null; error_code?: string | null; errorCode?: string | null;
  has_image?: boolean;
  effective?: Record<string, unknown> | null;
  output?: unknown;
}
export interface FlowRunSnapshot {
  id: string; status: string; current_stage?: string | null; currentStage?: string | null;
  reason?: string | null; error?: string | null; flowId?: string | null; flowVersion?: number | null;
  capture_id?: string | null;
  steps: FlowRunStep[];
}
export interface TestResult {
  runId: string; source: string; status: string;
  awaitingSelection?: boolean;
  passedStages?: string[];
  step: { id: number; stage: string; status: string; summary?: string | null; error: string | null; errorCode: string | null; hasImage: boolean } | null;
  metrics: Record<string, unknown> | null;
  durationMs: number;
}
export interface SampleInfo { sampleId: string; name: string; width: number; height: number }

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  const text = await response.text();
  let body: { success?: boolean; data?: T; message?: string } | null = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (response.status === 401) {
    window.dispatchEvent(new CustomEvent('ipris:session-expired', {
      detail: body?.message ? `${body.message}（会话已失效，请重新登录）` : '登录会话已失效，请重新登录'
    }));
  }
  if (!response.ok || body?.success === false) {
    const hint = response.status === 404
      ? '接口不存在（404）：请重启后端以加载最新路由'
      : undefined;
    throw new Error(body?.message ?? hint ?? `请求失败（${response.status}）`);
  }
  return (body?.data ?? body) as T;
}

export const fetchCatalog = () => request<CatalogSnapshot>(`${FLOWS_API}/catalog`);
export const fetchFlowOptions = () => request<FlowOptionsSnapshot>(`${FLOWS_API}/options`);
export const triggerSimCapture = () => request<RecentCaptureOption>(`${FLOWS_API}/sim-capture`, { method: 'POST', body: '{}' });
export const fetchFlows = () => request<FlowDetail[]>(FLOWS_API);
export const fetchPublishedFlows = () => request<FlowDetail[]>(`${FLOWS_API}/published`);
export const fetchFlow = (id: string) => request<FlowDetail>(`${FLOWS_API}/${id}`);
export const fetchFlowVersions = (id: string) => request<FlowSummary[]>(`${FLOWS_API}/${id}/versions`);
export const publishFlow = (id: string) => request<FlowDetail>(`${FLOWS_API}/${id}/publish`, { method: 'POST', body: '{}' });
export const unpublishFlow = (id: string) => request<FlowDetail>(`${FLOWS_API}/${id}/unpublish`, { method: 'POST', body: '{}' });
export const saveFlow = (payload: { name: string; graph: FlowGraph }) =>
  request<{ id: string; name: string; version: number; recipeValid: boolean; report: CompileReport }>(FLOWS_API, {
    method: 'POST', body: JSON.stringify(payload)
  });
export const compilePreview = (graph: FlowGraph) =>
  request<{ valid: boolean; report: CompileReport; recipe: unknown }>(`${FLOWS_API}/compile-preview`, {
    method: 'POST', body: JSON.stringify({ graph })
  });
export const compileFlow = (id: string) => request<FlowDetail>(`${FLOWS_API}/${id}/compile`, { method: 'POST' });
export const archiveFlow = (id: string) => request<{ id: string; status: string }>(`${FLOWS_API}/${id}`, { method: 'DELETE' });
export const fetchRunSnapshot = (runId: string) => request<FlowRunSnapshot>(`${RUNS_API}/${runId}`);
export const cancelFlowRun = (runId: string) =>
  request<{ status: string }>(`${RUNS_API}/${runId}/state`, {
    method: 'POST', body: JSON.stringify({ status: 'cancelled', reason: '用户在算子流编辑器中停止运行' })
  });
export async function submitManualSelection(runId: string, selectedIndex: number) {
  await request('/api/select-manual', {
    method: 'POST',
    body: JSON.stringify({ run_id: runId, step_request_id: crypto.randomUUID(), selectedIndex })
  });
  return request<{ id: string; status: string; accepted: boolean }>(`${RUNS_API}/${runId}/continue`, {
    method: 'POST', body: '{}'
  });
}
export async function submitManualTestSelection(runId: string, selectedIndex: number) {
  return request<{ success?: boolean; selected_target?: unknown }>('/api/select-manual', {
    method: 'POST',
    body: JSON.stringify({ run_id: runId, step_request_id: crypto.randomUUID(), selectedIndex })
  });
}
export const runFlow = (id: string, payload: {
  productionRef?: { recipeId: number; partId: number };
  requestId: string; executionMode: string;
  input?: { kind: 'sample'; sampleId: string } | { kind: 'live'; camera: unknown } | { kind: 'upload'; assetId: string };
  camera?: unknown;
  captureId?: string; maskArtifactId?: string;
}) => request<{ id: string; status: string; executionMode: string; flowId: string; flowVersion: number }>(
  `${FLOWS_API}/${id}/run`, { method: 'POST', body: JSON.stringify(payload) });
export const testOperator = (id: string, op: string, payload: {
  impl: string; params: Record<string, unknown>;
  input?: { kind: 'sample'; sampleId: string } | { kind: 'live'; camera: unknown } | { kind: 'upload'; assetId: string };
  camera?: unknown;
  captureId?: string; maskArtifactId?: string;
  runId?: string; planStages?: string[];
}) => request<TestResult>(`${FLOWS_API}/${id}/test/${op}`, { method: 'POST', body: JSON.stringify(payload) });
export const fetchSamples = () => request<{ samples: SampleInfo[] }>(`${RUNS_API}/inputs/samples`);
export async function fetchCameras(): Promise<CameraDeviceOption[]> {
  try {
    const res = await fetch('/api/cameras', { credentials: 'include' });
    const body = await res.json().catch(() => null);
    const list = body?.cameras ?? body?.data?.cameras ?? body?.data ?? [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
export async function uploadFlowImage(file: File): Promise<UploadedAsset> {
  const res = await fetch(`${RUNS_API}/inputs/upload?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': file.type || 'image/png' },
    body: file
  });
  const body = await res.json().catch(() => null);
  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent('ipris:session-expired', {
      detail: '登录会话已失效，请重新登录'
    }));
  }
  if (!res.ok || body?.success === false) throw new Error(body?.message ?? `上传失败（${res.status}）`);
  return (body?.data ?? body) as UploadedAsset;
}
export const stepImageUrl = (runId: string, stepId: number) => `${RUNS_API}/${runId}/steps/${stepId}/image`;
