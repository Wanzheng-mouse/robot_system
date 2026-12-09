import type { TaskMode } from '../src/hooks/useMonitorLogic';

/**
 * 算法节点参数体系
 *
 * 每个节点一套 schema：
 *   - implemented: 后端算法是否已接入（未接入时参数仅保存，不生效）
 *   - fields: 可在参数窗口中编辑的字段
 * 新增节点参数时只需在这里登记，参数窗口会自动渲染。
 */

export type ParamValue = number | string | boolean;

export interface ParamOption {
  label: string;
  value: string;
}

export interface ParamField {
  key: string;
  label: string;
  type: 'number' | 'select' | 'boolean';
  defaultValue: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: ParamOption[];
  hint?: string;
}

export interface AlgorithmModuleSchema {
  title: string;
  subtitle: string;
  implemented: boolean;
  description: string;
  fields: ParamField[];
}

export const ALGORITHM_SCHEMAS: Record<TaskMode, AlgorithmModuleSchema> = {
  '抓取规划': {
    title: '抓取规划',
    subtitle: 'GRASP_PLANNING',
    implemented: true,
    description: '在检测结果上完成分割与抓取位姿候选生成，只输出候选位姿，不触发机器人运动。',
    fields: []
  },
  '全流程自动': {
    title: '视觉三步',
    subtitle: 'FULL_LIFECYCLE_AUTOMATION',
    implemented: true,
    description: '按顺序串行调用「目标检测 → 目标选择 → 目标分割」，使用三个节点各自的当前参数。',
    fields: []
  },
  '单视角计划验证': {
    title: '单视角计划验证',
    subtitle: 'SINGLE_VIEW_PLAN_VALIDATION',
    implemented: true,
    description: '读取已锁定 RGB-D 观测与掩膜，依次计算姿态、抓取候选、逆解和受检轨迹；只展示结果，不入队执行。',
    fields: []
  },
  '多视角计划验证': {
    title: '多视角计划验证',
    subtitle: 'MULTI_VIEW_PLAN_VALIDATION',
    implemented: true,
    description: '读取主、第二两份预录 RGB-D 观测，依次计算抓取候选、双视角对齐、几何匹配、有界微调、逆解与受检轨迹；只展示结果，不入队执行，旧逆解/轨迹在微调后须重算。',
    fields: []
  },
  '目标检测': {
    title: '目标检测',
    subtitle: 'DETECTION',
    implemented: true,
    description: 'YOLO-OBB 检测参数，直接作用于 /api/detect。',
    fields: [
      {
        key: 'model',
        label: '检测模型',
        type: 'select',
        defaultValue: 'yolo26',
        options: [
          { label: 'yolo26（轻量实时）', value: 'yolo26' },
          { label: 'XNet（高精度）', value: 'XNet' }
        ],
        hint: '与抽屉中的模型选择器同步'
      },
      { key: 'conf', label: '置信度阈值', type: 'number', defaultValue: 0.25, min: 0, max: 1, step: 0.01, hint: '低于该置信度的检测框会被丢弃' },
      { key: 'iou', label: 'NMS IoU 阈值', type: 'number', defaultValue: 0.45, min: 0, max: 1, step: 0.01, hint: '越小越抑制重叠框' },
      { key: 'max_det', label: '最大目标数', type: 'number', defaultValue: 300, min: 1, max: 1000, step: 1, unit: '个' },
      {
        key: 'imgsz',
        label: '推理尺寸',
        type: 'select',
        defaultValue: '640',
        options: [
          { label: '320（最快）', value: '320' },
          { label: '480', value: '480' },
          { label: '640（推荐）', value: '640' },
          { label: '960', value: '960' },
          { label: '1280（最精细）', value: '1280' }
        ]
      }
    ]
  },
  '目标选择': {
    title: '目标选择',
    subtitle: 'SELECTION',
    implemented: true,
    description: '从检测结果中挑选抓取目标，支持多种选择策略。',
    fields: [
      {
        key: 'mode',
        label: '选择方式',
        type: 'select',
        defaultValue: 'auto',
        options: [
          { label: '全自动选择', value: 'auto' },
          { label: '手动点击选择', value: 'manual' }
        ],
        hint: '与抽屉中的选择模式同步'
      },
      {
        key: 'strategy',
        label: '自动选择策略',
        type: 'select',
        defaultValue: 'gray_centroid',
        options: [
          { label: '灰度重心离群（默认）', value: 'gray_centroid' },
          { label: '最靠近画面中心', value: 'center' },
          { label: '最大目标优先', value: 'largest' },
          { label: '最高置信度优先', value: 'confidence' }
        ]
      },
      { key: 'min_confidence', label: '最低置信度', type: 'number', defaultValue: 0, min: 0, max: 1, step: 0.01, hint: '低于该置信度的候选目标不参与选择' }
    ]
  },
  '目标分割': {
    title: '目标分割',
    subtitle: 'SEGMENTATION',
    implemented: true,
    description: '对选中目标做像素级分割，支持 SAM 与 GrabCut。',
    fields: [
      {
        key: 'method',
        label: '分割方法',
        type: 'select',
        defaultValue: 'SAM',
        options: [
          { label: 'SAM（高精度）', value: 'SAM' },
          { label: 'GrabCut（速度快）', value: 'GrabCut' }
        ],
        hint: '与抽屉中的分割方法选择器同步'
      },
      { key: 'sam_threshold', label: 'SAM 掩码阈值', type: 'number', defaultValue: 0.5, min: 0, max: 1, step: 0.01, hint: '仅 SAM 方法生效' },
      { key: 'grabcut_iterations', label: 'GrabCut 迭代次数', type: 'number', defaultValue: 5, min: 1, max: 20, step: 1, unit: '次', hint: '次数越高越精细，但更慢' }
    ]
  },
  '姿态估计': {
    title: '姿态估计',
    subtitle: 'POSE_ESTIMATION',
    implemented: false,
    description: '计算目标 6-DOF 位姿。后端算法尚未接入，参数会保存并在接入后生效。',
    fields: [
      {
        key: 'method',
        label: '求解方法',
        type: 'select',
        defaultValue: 'PnP',
        options: [
          { label: 'PnP（基于特征点）', value: 'PnP' },
          { label: 'ICP（点云配准）', value: 'ICP' }
        ]
      },
      { key: 'min_confidence', label: '最低置信度', type: 'number', defaultValue: 0.5, min: 0, max: 1, step: 0.01 },
      { key: 'ransac_iterations', label: 'RANSAC 迭代次数', type: 'number', defaultValue: 1000, min: 10, max: 10000, step: 10, unit: '次' }
    ]
  },
  '求逆解': {
    title: '求逆解',
    subtitle: 'IK_SOLVER',
    implemented: false,
    description: '将目标位姿转换为关节角度。后端算法尚未接入，参数会保存并在接入后生效。',
    fields: [
      {
        key: 'solver',
        label: '求解器',
        type: 'select',
        defaultValue: 'analytic',
        options: [
          { label: '解析解（快）', value: 'analytic' },
          { label: '数值解（稳）', value: 'numeric' }
        ]
      },
      { key: 'max_iterations', label: '最大迭代次数', type: 'number', defaultValue: 100, min: 10, max: 1000, step: 10, unit: '次' },
      { key: 'tolerance', label: '收敛容差', type: 'number', defaultValue: 0.001, min: 0.0001, max: 0.1, step: 0.0001, unit: 'rad' }
    ]
  },
  '视角对齐': {
    title: '视角对齐',
    subtitle: 'ALIGNMENT',
    implemented: false,
    description: '调整末端执行器视角。后端算法尚未接入，参数会保存并在接入后生效。',
    fields: [
      { key: 'tolerance_mm', label: '对齐容差', type: 'number', defaultValue: 1, min: 0.1, max: 20, step: 0.1, unit: 'mm' },
      { key: 'max_steps', label: '最大调整步数', type: 'number', defaultValue: 5, min: 1, max: 20, step: 1, unit: '步' }
    ]
  },
  '视角匹配': {
    title: '视角匹配',
    subtitle: 'MATCHING',
    implemented: false,
    description: '校准视觉误差。后端算法尚未接入，参数会保存并在接入后生效。',
    fields: [
      { key: 'match_threshold', label: '匹配阈值', type: 'number', defaultValue: 0.7, min: 0, max: 1, step: 0.01 },
      { key: 'max_features', label: '最大特征点数', type: 'number', defaultValue: 500, min: 50, max: 5000, step: 50, unit: '个' }
    ]
  },
  '路径规划': {
    title: '路径规划',
    subtitle: 'PLANNING',
    implemented: false,
    description: '生成无碰撞轨迹。后端算法尚未接入，参数会保存并在接入后生效。',
    fields: [
      {
        key: 'planner',
        label: '规划器',
        type: 'select',
        defaultValue: 'RRT*',
        options: [
          { label: 'RRT*', value: 'RRT*' },
          { label: 'PRM', value: 'PRM' }
        ]
      },
      { key: 'step_size_mm', label: '步长', type: 'number', defaultValue: 10, min: 1, max: 100, step: 1, unit: 'mm' },
      { key: 'max_iterations', label: '最大迭代次数', type: 'number', defaultValue: 10000, min: 100, max: 100000, step: 100, unit: '次' }
    ]
  },
  '抓取点选择': {
    title: '抓取规划',
    subtitle: 'GRASP_POINT',
    implemented: false,
    description: '确定闭合受力点。后端算法尚未接入，参数会保存并在接入后生效。',
    fields: [
      { key: 'grasp_width_mm', label: '抓取宽度', type: 'number', defaultValue: 50, min: 0, max: 200, step: 1, unit: 'mm' },
      { key: 'approach_angle_deg', label: '接近角度', type: 'number', defaultValue: 0, min: -180, max: 180, step: 1, unit: '°' }
    ]
  },
  '位姿微调': {
    title: '位姿微调',
    subtitle: 'FINE_TUNING',
    implemented: false,
    description: '基于反馈补偿位姿。后端算法尚未接入，参数会保存并在接入后生效。',
    fields: [
      { key: 'position_tolerance_mm', label: '位置容差', type: 'number', defaultValue: 0.5, min: 0.1, max: 10, step: 0.1, unit: 'mm' },
      { key: 'rotation_tolerance_deg', label: '角度容差', type: 'number', defaultValue: 0.5, min: 0.1, max: 10, step: 0.1, unit: '°' },
      { key: 'max_corrections', label: '最大修正次数', type: 'number', defaultValue: 3, min: 1, max: 20, step: 1, unit: '次' }
    ]
  },
  '抓取': {
    title: '抓取',
    subtitle: 'GRASP',
    implemented: false,
    description: '执行夹爪闭合。后端机器人接口已具备（/api/robot/grasp），流程接入后生效。',
    fields: [
      { key: 'gripper_position', label: '夹爪位置', type: 'number', defaultValue: 50, min: 0, max: 100, step: 1, unit: '%' },
      { key: 'speed', label: '运动速度', type: 'number', defaultValue: 30, min: 1, max: 100, step: 1, unit: '%' }
    ]
  },
  '放置': {
    title: '放置',
    subtitle: 'PLACE',
    implemented: false,
    description: '执行放置动作。后端机器人接口已具备（/api/robot/place），流程接入后生效。',
    fields: [
      { key: 'place_height_mm', label: '放置高度', type: 'number', defaultValue: 20, min: 0, max: 200, step: 1, unit: 'mm' },
      { key: 'speed', label: '运动速度', type: 'number', defaultValue: 30, min: 1, max: 100, step: 1, unit: '%' }
    ]
  }
};

export type ModuleParams = Record<string, ParamValue>;
export type AllModuleParams = Record<string, ModuleParams>;

const STORAGE_KEY = 'ipris.algorithm.params.v1';

export function getDefaultParams(moduleId: TaskMode): ModuleParams {
  const schema = ALGORITHM_SCHEMAS[moduleId];
  if (!schema) return {};
  return schema.fields.reduce<ModuleParams>((acc, field) => {
    acc[field.key] = field.defaultValue;
    return acc;
  }, {});
}

export function loadStoredParams(): AllModuleParams {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as AllModuleParams;
  } catch {
    return {};
  }
}

export function saveStoredParams(params: AllModuleParams): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
  } catch {
    /* ignore */
  }
}

/** 按 schema 约束修正字段值（供参数窗口保存与后端兜底共用） */
export function coerceFieldValue(field: ParamField, value: ParamValue): ParamValue {
  if (field.type === 'number') {
    const isEmpty = typeof value === 'string' && value.trim() === '';
    let num = isEmpty ? NaN : Number(value);
    if (!Number.isFinite(num)) num = Number(field.defaultValue);
    if (typeof field.min === 'number') num = Math.max(field.min, num);
    if (typeof field.max === 'number') num = Math.min(field.max, num);
    return num;
  }
  if (field.type === 'boolean') {
    return Boolean(value);
  }
  // select: 确保是合法选项
  const allowed = field.options?.map(option => option.value);
  return allowed && allowed.length > 0 && !allowed.includes(String(value))
    ? String(field.defaultValue)
    : String(value);
}
