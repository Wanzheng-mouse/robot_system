// v0.2.1 §二.2/§二.3：节点定义与处理器注册的唯一来源。
// Run Plan 描述业务流程，Registry 描述节点自身；本模块不导入任何业务服务，避免循环依赖。

export const CONTRACT_VERSION = 1;

export const EXECUTION_MODES = Object.freeze(['validation', 'sim', 'real']);
export const STAGE_STATUSES = Object.freeze([
  'pending', 'running', 'succeeded', 'failed', 'skipped', 'blocked', 'cancelled', 'unknown'
]);

const define = (id, label, options = {}) => Object.freeze({
  id,
  label,
  aliases: Object.freeze(options.aliases ?? []),
  contractVersion: CONTRACT_VERSION,
  implemented: options.implemented ?? true,
  required: options.required ?? true,
  // 配方显式声明时可合规跳过（记录 skipped + 原因），仅用于可选节点。
  skippable: options.skippable ?? false,
  availability: options.availability ?? 'always',
  supportedModes: Object.freeze(options.supportedModes ?? ['validation', 'sim']),
  input: Object.freeze(options.input ?? []),
  output: Object.freeze(options.output ?? [])
});

// 12 个业务节点的能力目录。只有已接处理器的节点可进入算法运行计划；
// 未接入节点仍保留稳定 ID 与原因，供监控抽屉和服务端能力接口使用。
export const STAGES = Object.freeze({
  detect: define('detect', '目标检测', { input: ['captureId'], output: ['results', 'capture_id'] }),
  select: define('select', '目标选择', { input: ['detections'], output: ['selected_target'] }),
  segment: define('segment', '目标分割', { input: ['box'], output: ['mask_area', 'mask'] }),
  pose: define('pose', '姿态估计', {
    implemented: true, required: false, skippable: true, availability: 'plan-only',
    input: ['captureId', 'maskArtifactId'], output: ['positionBaseMm', 'orientationDeg', 'degreesOfFreedom']
  }),
  ik: define('ik', '求逆解', {
    implemented: true, required: false, availability: 'plan-only', input: ['graspCandidate'], output: ['jointSolution']
  }),
  view_align: define('view_align', '视角对齐', {
    implemented: true, required: false, availability: 'plan-only',
    input: ['observationId', 'secondCaptureId'], output: ['viewPlan', 'secondCandidate']
  }),
  view_match: define('view_match', '视角匹配', {
    implemented: true, required: false, availability: 'plan-only',
    input: ['observations'], output: ['viewMatch']
  }),
  path_plan: define('path_plan', '路径规划', {
    implemented: true, required: false, availability: 'plan-only',
    input: ['jointSolution', 'sceneVersion'], output: ['trajectory']
  }),
  grasp_plan: define('grasp_plan', '抓取规划', {
    aliases: ['抓取点选择'], availability: 'depth-calibration',
    input: ['captureId', 'maskArtifactId'],
    output: ['candidates', 'maskArtifactId', 'algorithmVersion', 'observation']
  }),
  pose_refine: define('pose_refine', '位姿微调', {
    implemented: true, required: false, availability: 'plan-only',
    input: ['graspCandidate', 'viewMatch'], output: ['graspCandidate']
  }),
  grasp: define('grasp', '抓取', {
    implemented: true, required: false, availability: 'task-engine', input: ['planRef'], output: ['graspEvidence']
  }),
  place: define('place', '放置', {
    implemented: true, required: false, availability: 'task-engine', input: ['planRef', 'placePose'], output: ['placeEvidence']
  })
});

export const STAGE_LABELS = Object.freeze(Object.fromEntries(
  Object.values(STAGES).map(stage => [stage.id, stage.label])
));

// 业务流程只引用节点 ID；兼容既有中文模式键与历史 run 记录。
export const RUN_PLANS = Object.freeze({
  '目标检测': Object.freeze(['detect']),
  '目标选择': Object.freeze(['detect', 'select']),
  '目标分割': Object.freeze(['detect', 'select', 'segment']),
  '全流程自动': Object.freeze(['detect', 'select', 'segment']),
  '抓取规划': Object.freeze(['grasp_plan']),
  '单视角计划验证': Object.freeze(['pose', 'grasp_plan', 'ik', 'path_plan']),
  '多视角计划验证': Object.freeze(['grasp_plan', 'view_align', 'view_match', 'pose_refine', 'ik', 'path_plan'])
});

// 仅改变用户可见名称，外部模式键与历史记录保持原值。
export const PLAN_LABELS = Object.freeze({
  '目标检测': '目标检测',
  '目标选择': '目标选择',
  '目标分割': '目标分割',
  '全流程自动': '视觉三步',
  '抓取规划': 'RGB-D 抓取规划',
  '单视角计划验证': '单视角计划验证',
  '多视角计划验证': '多视角计划验证'
});

const handlers = new Map();

export function registerStageHandler(stage, handler) {
  if (!Object.hasOwn(STAGES, stage)) throw new Error(`未知 stage: ${stage}`);
  if (typeof handler !== 'function') throw new Error(`stage ${stage} 的处理器无效`);
  handlers.set(stage, handler);
}

export function getStage(stage) {
  return STAGES[stage] ?? null;
}

export function getStageHandler(stage) {
  return handlers.get(stage) ?? null;
}

export function stageIds() {
  return Object.keys(STAGES);
}

export function planForMode(mode) {
  return RUN_PLANS[mode] ?? null;
}

// 供一致性测试使用：Registry、RUN_PLANS、前端节点集合的差集检查。
export function referencedStageIds() {
  return [...new Set(Object.values(RUN_PLANS).flat())];
}

export function capabilities() {
  return {
    contractVersion: CONTRACT_VERSION,
    stages: Object.values(STAGES).map(stage => ({ ...stage, hasHandler: handlers.has(stage.id) })),
    labels: STAGE_LABELS,
    plans: RUN_PLANS,
    planLabels: PLAN_LABELS,
    executionModes: EXECUTION_MODES
  };
}
