// v0.3 §2：算子目录 —— 设计时编排的单一事实来源。
// 只引用 stageRegistry 的稳定 ID 与 I/O 声明，不导入任何业务服务（对齐 stageRegistry 原则）。
// 参数默认值逐项对齐算法模块真实默认值，实施时以代码为准复核。

import { STAGES, STAGE_LABELS, getStage } from './stageRegistry.js';

// 算子流运行使用的独立 mode 常量。RUN_PLANS 的键集被既有测试断言锁定，不在此新增模式键。
export const FLOW_MODE = '算子流';
export const FLOW_CONTRACT = 'operator-graph/v0';
export const FLOW_MODES = Object.freeze(['validation', 'sim']);

const range = (key, label, min, max, step, def) => ({ key, label, type: 'range', min, max, step, default: def });
const num = (key, label, min, max, step, def) => ({ key, label, type: 'num', min, max, step, default: def });
const select = (key, label, options, def, source) => ({ key, label, type: 'select', options, default: def, ...(source ? { source } : {}) });
const toggle = (key, label, def) => ({ key, label, type: 'toggle', default: def });

const impl = (id, name, params, extra = {}) => ({ id, name, params, ...extra });

// phase: 1=一期可编排；3=三期开放（目录可见但锁定）；action=真机动作类，不入画布。
export const OPERATOR_CATALOG = Object.freeze([
  {
    id: 'detect', label: STAGE_LABELS.detect, category: 'perception', phase: 1, canvas: true,
    ports: {
      in: [{ handle: 'image', type: 'RGBFrame', required: true, fromRun: true }],
      out: [{ handle: 'boxes', type: 'Detections' }]
    },
    impls: [
      impl('yolo', 'YOLO 检测', [
        select('model', '模型', ['yolo26', 'OARS-net'], 'yolo26', 'models'),
        range('conf', '置信度 conf', 0, 1, 0.05, 0.25),
        range('iou', 'NMS IoU', 0, 1, 0.05, 0.45),
        num('max_det', '最大目标数 max_det', 1, 300, 1, 300),
        select('imgsz', '输入尺寸 imgsz', ['640', '960', '1280'], '640')
      ], { runModel: true })
    ]
  },
  {
    id: 'select', label: STAGE_LABELS.select, category: 'perception', phase: 1, canvas: true,
    ports: {
      in: [{ handle: 'boxes', type: 'Detections', required: true }],
      out: [{ handle: 'target', type: 'Target' }]
    },
    impls: [
      impl('auto', '自动选择', [
        select('strategy', '选择策略', ['gray_centroid', 'center', 'largest', 'confidence', 'top_clear', 'nearest_origin'], 'confidence'),
        range('min_confidence', '最低置信度', 0, 1, 0.05, 0.4),
        toggle('show_other_boxes', '显示其他检测框', true),
        toggle('show_target_index', '显示目标编号', true)
      ]),
      impl('manual', '人工选择', [
        num('min_confidence', '最低置信度', 0, 1, 0.05, 0),
        toggle('show_other_boxes', '显示其他检测框', true),
        toggle('show_target_index', '显示目标编号', true)
      ], { selectionMode: 'manual' })
    ]
  },
  {
    id: 'segment', label: STAGE_LABELS.segment, category: 'perception', phase: 1, canvas: true,
    ports: {
      in: [
        { handle: 'image', type: 'RGBFrame', required: true, fromRun: true },
        { handle: 'target', type: 'Target', required: true }
      ],
      out: [{ handle: 'mask', type: 'Mask' }]
    },
    impls: [
      impl('sam', 'SAM', [range('sam_threshold', 'sam_threshold', 0, 1, 0.05, 0.5)], { segmentMethod: 'SAM' }),
      impl('grabcut', 'GrabCut', [num('grabcut_iterations', 'grabcut 迭代次数', 1, 20, 1, 5)], { segmentMethod: 'GrabCut' })
    ]
  },
  {
    id: 'grasp_plan', label: STAGE_LABELS.grasp_plan, category: 'planning', phase: 1, canvas: true,
    ports: {
      in: [
        { handle: 'depth', type: 'DepthCapture', required: true, fromRun: true },
        { handle: 'mask', type: 'Mask', required: true, fromRun: true },
        { handle: 'pose', type: 'ObjectPose', required: false }
      ],
      out: [{ handle: 'candidates', type: 'GraspCandidate[]' }]
    },
    impls: [
      impl('cand', '候选点生成', [
        range('gripperMinWidthMm', '夹爪最小宽度 mm', 5, 50, 1, 10),
        range('gripperMaxWidthMm', '夹爪最大宽度 mm', 20, 150, 5, 80),
        range('edgeMarginMm', '边缘安全边距 mm', 0, 30, 1, 5),
        range('approachDistanceMm', '接近距离 mm', 20, 300, 10, 80),
        range('retreatDistanceMm', '退避距离 mm', 50, 500, 10, 100),
        num('graspZOffsetMm', '抓取 Z 偏移 mm', -100, 100, 1, 0),
        range('minScore', '最小评分 minScore', 0, 1, 0.05, 0.3),
        num('maxCandidates', '候选数量 maxCandidates', 1, 10, 1, 5),
        num('minAreaPx', '最小目标面积 px', 100, 10000, 100, 800),
        toggle('topDown', '仅顶视抓取 topDown', true)
      ])
    ]
  },
  {
    id: 'pose', label: STAGE_LABELS.pose, category: 'perception', phase: 3, canvas: true,
    ports: {
      in: [
        { handle: 'cloud', type: 'PointCloud', required: false, fromRun: false },
        { handle: 'mask', type: 'Mask', required: false }
      ],
      out: [{ handle: 'pose', type: 'ObjectPose' }]
    },
    impls: [
      impl('fit', '平面拟合', [range('tol', '对齐容差 mm', 0.1, 5, 0.1, 0.5)]),
      impl('hcalib', '手眼解算', [
        select('calib', '标定文件', ['calib_v1.json', 'calib_v2.json'], 'calib_v1.json', 'calibrations'),
        select('method', '方法', ['Tsai-Lenz', 'Park-Martin'], 'Tsai-Lenz')
      ])
    ]
  },
  {
    id: 'ik', label: STAGE_LABELS.ik, category: 'planning', phase: 1, canvas: true,
    ports: {
      in: [{ handle: 'cands', type: 'GraspCandidate[]', required: true }],
      out: [{ handle: 'joints', type: 'JointSolution' }]
    },
    impls: [
      impl('jac', 'Jacobian 迭代', [
        num('maxit', '最大迭代', 20, 500, 10, 320),
        range('eps', '位置容差 mm', 0.05, 5, 0.05, 1.0),
        select('seed', '初始姿态', ['home', 'low_elbow', 'high_elbow'], 'home')
      ])
    ]
  },
  {
    id: 'path_plan', label: STAGE_LABELS.path_plan, category: 'planning', phase: 1, canvas: true,
    ports: {
      in: [{ handle: 'joints', type: 'JointSolution', required: true }],
      out: [{ handle: 'traj', type: 'Trajectory' }]
    },
    impls: [
      impl('interp', '插值+碰撞检查', [
        num('samples', '采样数 samples', 8, 96, 4, 24),
        range('ptol', '位置容差 mm', 0.5, 10, 0.5, 2),
        range('otol', '姿态容差 °', 0.5, 10, 0.5, 2),
        select('scene', '规划场景', ['empty_workspace', 'single_obstacle', 'side_barrier'], 'empty_workspace', 'scenes')
      ])
    ]
  },
  {
    id: 'view_align', label: STAGE_LABELS.view_align, category: 'perception', phase: 3, canvas: true,
    ports: {
      in: [{ handle: 'mask', type: 'Mask', required: false }],
      out: [{ handle: 'viewPlan', type: 'ViewPlan' }]
    },
    impls: [impl('align', '视角对齐', [range('tol', '对齐容差 mm', 0.1, 5, 0.1, 0.5)])]
  },
  {
    id: 'view_match', label: STAGE_LABELS.view_match, category: 'perception', phase: 3, canvas: true,
    ports: {
      in: [{ handle: 'viewPlan', type: 'ViewPlan', required: true }],
      out: [{ handle: 'viewMatch', type: 'ViewMatch' }]
    },
    impls: [impl('match', '视角匹配', [range('sim', '匹配相似度', 0.1, 1, 0.05, 0.6)])]
  },
  {
    id: 'pose_refine', label: STAGE_LABELS.pose_refine, category: 'planning', phase: 3, canvas: true,
    ports: {
      in: [
        { handle: 'candidates', type: 'GraspCandidate[]', required: true },
        { handle: 'viewMatch', type: 'ViewMatch', required: false }
      ],
      out: [{ handle: 'candidates', type: 'GraspCandidate[]' }]
    },
    impls: [impl('refine', '位姿微调', [
      range('tol', '微调容差 mm', 0.1, 5, 0.1, 0.5),
      num('replanBudget', '重规划上限 replanBudget', 0, 5, 1, 1)
    ])]
  },
  // 真机动作类：仅目录展示，不入画布、不参与编译（12 号安全边界）。
  {
    id: 'grasp', label: STAGE_LABELS.grasp, category: 'action', phase: 0, canvas: false,
    action: true, ports: { in: [{ handle: 'planRef', type: 'PlanRef', required: true }], out: [] }, impls: []
  },
  {
    id: 'place', label: STAGE_LABELS.place, category: 'action', phase: 0, canvas: false,
    action: true, ports: { in: [{ handle: 'planRef', type: 'PlanRef', required: true }], out: [] }, impls: []
  }
]);

const BY_ID = new Map(OPERATOR_CATALOG.map(op => [op.id, op]));

export function getOperator(id) {
  return BY_ID.get(id) ?? null;
}

// M1 + M4(三期) 均可编排：canvas=true 且 phase 为 1 或 3；动作类算子（phase=0, canvas=false）严禁入画布。
export function canvasOperators() {
  return OPERATOR_CATALOG.filter(op => op.canvas);
}

export function isRunnableInFlow(id) {
  const op = getOperator(id);
  return Boolean(op && op.canvas && (op.phase === 1 || op.phase === 3) && getStage(id));
}

export function implOf(opId, implId) {
  const op = getOperator(opId);
  return op?.impls.find(item => item.id === implId) ?? null;
}

export function defaultParams(opId, implId) {
  const implDef = implOf(opId, implId);
  if (!implDef) return null;
  return Object.fromEntries(implDef.params.map(param => [param.key, param.default]));
}

// 客户端目录快照：不含内部标记（runModel/segmentMethod/selectionMode）。
export function catalogSnapshot() {
  return {
    contract: FLOW_CONTRACT,
    modes: FLOW_MODES,
    flowMode: FLOW_MODE,
    operators: OPERATOR_CATALOG.map(op => ({
      id: op.id,
      label: op.label,
      category: op.category,
      phase: op.phase,
      canvas: op.canvas,
      action: Boolean(op.action),
      locked: !(op.phase === 1 || op.phase === 3),
      ports: op.ports,
      impls: op.impls.map(item => ({
        id: item.id,
        name: item.name,
        params: item.params.map(param => ({
          key: param.key,
          label: param.label,
          type: param.type,
          default: param.default,
          ...(param.min !== undefined ? { min: param.min, max: param.max, step: param.step } : {}),
          ...(param.options ? { options: param.options } : {}),
          ...(param.source ? { source: param.source } : {})
        }))
      }))
    }))
  };
}

// 供一致性测试：目录中的可编排算子必须都能在 stageRegistry 找到对应节点。
export function catalogStageIds() {
  return canvasOperators().filter(op => op.phase === 1 || op.phase === 3).map(op => op.id);
}

export function knownStages() {
  return Object.keys(STAGES);
}
