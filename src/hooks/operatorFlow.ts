// v0.3 §7.2：算子流前端状态与 API 封装（单一 store 的取数层，不引第三方状态库）。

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
export interface CompileError { code: string; message: string; node?: string; edge?: string; handle?: string }
export interface CompileReport { valid: boolean; errors: CompileError[]; warnings: CompileError[] }
export interface FlowGraphNode { nodeId: string; op: string; impl: string; params: Record<string, unknown>; pos?: { x: number; y: number } }
export interface FlowGraphEdge { edgeId: string; type?: string; from: { nodeId: string; handle: string }; to: { nodeId: string; handle: string } }
export interface FlowGraph { contract?: string; modes?: string[]; nodes: FlowGraphNode[]; edges: FlowGraphEdge[] }
export interface FlowSummary {
  id: string; name: string; version: number; recipeValid: boolean; status?: string;
  createdAt: number; updatedAt: number; report?: CompileReport | null;
}
export interface FlowDetail extends FlowSummary { graph: FlowGraph; recipe: unknown }
export interface FlowRunStep {
  id: number; stage: string; status: string;
  error?: string | null; errorCode?: string | null;
  durationMs?: number | null;
}
export interface FlowRunSnapshot {
  id: string; status: string; current_stage?: string | null; currentStage?: string | null;
  reason?: string | null; error?: string | null; flowId?: string | null; flowVersion?: number | null;
  steps: FlowRunStep[];
}
export interface TestResult {
  runId: string; source: string; status: string;
  step: { id: number; stage: string; status: string; error: string | null; errorCode: string | null; hasImage: boolean } | null;
  metrics: Record<string, unknown> | null;
  durationMs: number;
}
export interface SampleInfo { sampleId: string; name: string; width: number; height: number }

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.success === false) {
    const hint = response.status === 404
      ? '接口不存在（404）：请重启后端（npm run dev:backend）以加载算子流路由'
      : undefined;
    throw new Error(body?.message ?? hint ?? `请求失败（${response.status}）`);
  }
  return (body?.data ?? body) as T;
}

export const fetchCatalog = () => request<CatalogSnapshot>(`${FLOWS_API}/catalog`);
export const fetchFlows = () => request<FlowSummary[]>(FLOWS_API);
export const fetchFlow = (id: string) => request<FlowDetail>(`${FLOWS_API}/${id}`);
export const fetchFlowVersions = (id: string) => request<FlowSummary[]>(`${FLOWS_API}/${id}/versions`);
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
export const runFlow = (id: string, payload: {
  requestId: string; executionMode: string;
  input?: { kind: 'sample'; sampleId: string } | { kind: 'live'; camera: unknown } | { kind: 'upload'; assetId: string };
  captureId?: string; maskArtifactId?: string;
}) => request<{ id: string; status: string; executionMode: string; flowId: string; flowVersion: number }>(
  `${FLOWS_API}/${id}/run`, { method: 'POST', body: JSON.stringify(payload) });
export const testOperator = (id: string, op: string, payload: {
  impl: string; params: Record<string, unknown>;
  input?: { kind: 'sample'; sampleId: string };
  captureId?: string; maskArtifactId?: string;
}) => request<TestResult>(`${FLOWS_API}/${id}/test/${op}`, { method: 'POST', body: JSON.stringify(payload) });
export const fetchSamples = () => request<{ samples: SampleInfo[] }>(`${RUNS_API}/inputs/samples`);
export const stepImageUrl = (runId: string, stepId: number) => `${RUNS_API}/${runId}/steps/${stepId}/image`;
