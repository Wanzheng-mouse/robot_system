interface Version {
  id: number;
  name: string;
  code: string;
  version: number;
  status: 'draft' | 'published' | 'archived' | 'superseded';
  notes: string;
  createdAt: number;
  author: string;
  publishedAt?: number;
  publishedBy?: string;
  archivedAt?: number;
  archivedBy?: string;
}
export interface Part extends Version {
  workpieceId?: string;
  models?: {modelId:number;modelName:string;label:string;classId:number;active:boolean}[];
  kind: 'workpieces';
  spec: {
    images?: string[];
    category: string;
    material: string;
    label: string;
    dimensions: number[];
    grasp: string;
    graspToleranceMm: number | null;
    trainingSource?: { label: string; classId: number; modelIds: number[]; sessionIds: number[] };
  };
}
export interface Rule {
  gripperMaxWidthMm: number;
  minScore?: number;
  partId: number;
  destination: string;
  position: number[];
  placeToleranceMm: number;
}
export interface Recipe extends Version {
  kind: 'recipes';
  spec: {
    allowOperator?: boolean;
    sceneType?: 'simple' | 'complex';
    scene: 'empty_workspace' | 'single_obstacle' | 'side_barrier';
    visualFlow?: { id: string; version: number; name: string; model: string };
    mode: string;
    source: string;
    timeoutSec: number;
    rules: Rule[];
  };
}
export type Entry = Part | Recipe;
export const scenes = { empty_workspace:'空工作区', single_obstacle:'中央低矮障碍', side_barrier:'侧方料框隔板' };
export type Kind = Entry['kind'];
export const statuses = { draft: '草稿', published: '已发布', superseded: '历史版本', archived: '已归档' };
export const reference = (entry: Entry) => entry.code + (entry.kind === 'recipes' ? ' · v' + entry.version : '') + ' ' + entry.name;
export const time = (ms: number) => new Date(ms).toLocaleString('zh-CN', { hour12: false });
export const message = (e: unknown) => e instanceof Error ? e.message : '请求失败，请刷新重试';

export async function request<T>(path: string, body?: object): Promise<T> {
  const res = await fetch('/api/production' + path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : {});
  const result = await res.json().catch(() => null);
  if (!res.ok || !result?.success) throw new Error(result?.message || result?.error ||
    (res.status === 404 ? '后端缺少工件与配方接口，请更新并重启服务' : '服务不可用，请刷新后重试'));
  return result.data;
}
