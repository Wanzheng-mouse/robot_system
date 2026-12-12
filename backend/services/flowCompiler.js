// v0.3 §4：图 → 执行配方编译器（纯函数，无副作用）。
// 一期范围：线性拓扑 + 可选输入 skipIf；join 与 replan 在二三期实现（此处显式拒绝）。
// 错误码固定集合，前端画布与编译终判共用同一份报告。

import { FLOW_CONTRACT, FLOW_MODES, getOperator, implOf, isRunnableInFlow } from './operatorCatalog.js';

export const RECIPE_CONTRACT = 'execution-recipe/v0';

export const FLOW_ERRORS = Object.freeze({
  UNKNOWN_OP: 'UNKNOWN_OP',
  UNKNOWN_IMPL: 'UNKNOWN_IMPL',
  PHASE_LOCKED: 'PHASE_LOCKED',
  ACTION_NOT_ALLOWED: 'ACTION_NOT_ALLOWED',
  UNKNOWN_PARAM: 'UNKNOWN_PARAM',
  PARAM_OUT_OF_RANGE: 'PARAM_OUT_OF_RANGE',
  DUPLICATE_STAGE: 'DUPLICATE_STAGE',
  UNKNOWN_NODE: 'UNKNOWN_NODE',
  UNKNOWN_HANDLE: 'UNKNOWN_HANDLE',
  PORT_TYPE_MISMATCH: 'PORT_TYPE_MISMATCH',
  INPUT_CONFLICT: 'INPUT_CONFLICT',
  REQUIRED_INPUT_MISSING: 'REQUIRED_INPUT_MISSING',
  CYCLE_DETECTED: 'CYCLE_DETECTED',
  REPLAN_OVERFLOW: 'REPLAN_OVERFLOW',
  MODE_NOT_ALLOWED: 'MODE_NOT_ALLOWED',
  NO_STEPS: 'NO_STEPS',
  INVALID_GRAPH: 'INVALID_GRAPH'
});

const err = (code, message, extra = {}) => ({ code, message, ...extra });

function paramError(op, implId, param, value, context = {}) {
  const where = { op, impl: implId, param: param.key };
  if (param.type === 'range' || param.type === 'num') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return err(FLOW_ERRORS.PARAM_OUT_OF_RANGE, `「${op}」参数 ${param.key} 必须是数值`, where);
    }
    if (value < param.min || value > param.max) {
      return err(FLOW_ERRORS.PARAM_OUT_OF_RANGE, `「${op}」参数 ${param.key}=${value} 超出范围 [${param.min}, ${param.max}]`, where);
    }
    return null;
  }
  if (param.type === 'select') {
    const allowed = param.source === 'models' && Array.isArray(context.allowedModels) && context.allowedModels.length > 0
      ? context.allowedModels
      : param.options;
    if (!allowed.includes(value)) {
      return err(FLOW_ERRORS.PARAM_OUT_OF_RANGE, `「${op}」参数 ${param.key}=${String(value)} 不在可选项中`, where);
    }
    return null;
  }
  if (param.type === 'toggle' && typeof value !== 'boolean') {
    return err(FLOW_ERRORS.PARAM_OUT_OF_RANGE, `「${op}」参数 ${param.key} 必须是布尔值`, where);
  }
  return null;
}

// 合并默认值并校验用户参数：未知 key 拒绝（防"同名字段碰巧匹配"）。
function resolveParams(opId, implDef, raw, context = {}) {
  const errors = [];
  const params = {};
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const declared = new Map(implDef.params.map(param => [param.key, param]));
  for (const key of Object.keys(input)) {
    if (!declared.has(key)) errors.push(err(FLOW_ERRORS.UNKNOWN_PARAM, `「${opId}」存在未声明的参数 ${key}`, { op: opId, param: key }));
  }
  for (const param of implDef.params) {
    const value = Object.hasOwn(input, param.key) ? input[param.key] : param.default;
    const problem = paramError(opId, implDef.id, param, value, context);
    if (problem) errors.push(problem);
    else params[param.key] = value;
  }
  return { params, errors };
}

/**
 * 单算子测试用：校验并合并某算子实现的参数（与编译共用同一份规则）。
 */
export function validateParams(opId, implId, raw, context = {}) {
  const op = getOperator(opId);
  if (!op) return { params: null, errors: [err(FLOW_ERRORS.UNKNOWN_OP, `未知算子 ${String(opId)}`)] };
  if (!isRunnableInFlow(op.id)) return { params: null, errors: [err(FLOW_ERRORS.PHASE_LOCKED, `「${op.label}」尚未开放编排`)] };
  const implDef = implOf(op.id, implId);
  if (!implDef) return { params: null, errors: [err(FLOW_ERRORS.UNKNOWN_IMPL, `「${op.label}」不存在算法实现 ${String(implId)}`)] };
  const { params, errors } = resolveParams(op.id, implDef, raw, context);
  return { params: errors.length ? null : params, errors };
}

/**
 * 单算子测试用：取实现的运行级选项（分割方法 / 选择模式 / 检测模型）。
 */
export function implRunOptions(opId, implId, params) {
  const implDef = implOf(opId, implId);
  if (!implDef) return {};
  const options = {};
  if (implDef.segmentMethod) options.segmentMethod = implDef.segmentMethod;
  if (implDef.selectionMode) options.selectionMode = implDef.selectionMode;
  if (implDef.runModel && params?.model) options.model = params.model;
  return options;
}

/**
 * 编译算子图。
 * @param {{ nodes?: any[], edges?: any[], modes?: string[] }} graph
 * @returns {{ valid: boolean, recipe: object|null, report: { valid: boolean, errors: object[], warnings: object[] } }}
 */
export function compileGraph(graph, context = {}) {
  const errors = [];
  const warnings = [];
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : null;
  const edges = Array.isArray(graph?.edges) ? graph.edges : null;
  if (!nodes || !edges) {
    return {
      valid: false,
      recipe: null,
      report: { valid: false, errors: [err(FLOW_ERRORS.INVALID_GRAPH, '算子图结构无效：缺少 nodes 或 edges 数组')], warnings }
    };
  }

  // 1. 模式白名单：real 在此层即拒绝（12 号安全边界）。
  const modes = Array.isArray(graph?.modes) ? graph.modes : ['validation'];
  for (const mode of modes) {
    if (!FLOW_MODES.includes(mode)) {
      errors.push(err(FLOW_ERRORS.MODE_NOT_ALLOWED, `执行模式 ${String(mode)} 不被允许（仅 validation / sim）`, { mode }));
    }
  }

  // 2. 节点校验
  const nodeById = new Map();
  const seenStages = new Set();
  const resolved = new Map();
  for (const node of nodes) {
    const nodeId = node?.nodeId;
    if (typeof nodeId !== 'string' || !nodeId || nodeById.has(nodeId)) {
      errors.push(err(FLOW_ERRORS.INVALID_GRAPH, `节点编号无效或重复：${String(nodeId)}`, { node: nodeId }));
      continue;
    }
    nodeById.set(nodeId, node);
    const op = getOperator(node.op);
    if (!op) {
      errors.push(err(FLOW_ERRORS.UNKNOWN_OP, `未知算子 ${String(node.op)}`, { node: nodeId }));
      continue;
    }
    if (op.action) {
      errors.push(err(FLOW_ERRORS.ACTION_NOT_ALLOWED, `「${op.label}」属于真机动作类算子，不进入画布流程`, { node: nodeId }));
      continue;
    }
    if (!isRunnableInFlow(op.id)) {
      errors.push(err(FLOW_ERRORS.PHASE_LOCKED, `「${op.label}」尚未开放编排（三期能力）`, { node: nodeId }));
      continue;
    }
    const implDef = implOf(op.id, node.impl);
    if (!implDef) {
      errors.push(err(FLOW_ERRORS.UNKNOWN_IMPL, `「${op.label}」不存在算法实现 ${String(node.impl)}`, { node: nodeId }));
      continue;
    }
    if (seenStages.has(op.id)) {
      errors.push(err(FLOW_ERRORS.DUPLICATE_STAGE, `算子「${op.label}」在一条流程中只能出现一次`, { node: nodeId }));
      continue;
    }
    seenStages.add(op.id);
    const { params, errors: paramErrors } = resolveParams(op.id, implDef, node.params, context);
    errors.push(...paramErrors.map(item => ({ ...item, node: nodeId })));
    resolved.set(nodeId, { node, op, implDef, params });
  }

  // 3. 节点级环检测（先于端口校验：环必须得到明确报错，不被端口错误掩盖）
  {
    const adj = new Map([...resolved.keys()].map(nodeId => [nodeId, []]));
    const indeg = new Map([...resolved.keys()].map(nodeId => [nodeId, 0]));
    for (const edge of edges) {
      const fromId = edge?.from?.nodeId;
      const toId = edge?.to?.nodeId;
      if (resolved.has(fromId) && resolved.has(toId)) {
        adj.get(fromId).push(toId);
        indeg.set(toId, indeg.get(toId) + 1);
      }
    }
    const queue = [...resolved.keys()].filter(nodeId => indeg.get(nodeId) === 0);
    let visited = 0;
    while (queue.length) {
      const nodeId = queue.shift();
      visited += 1;
      for (const next of adj.get(nodeId)) {
        indeg.set(next, indeg.get(next) - 1);
        if (indeg.get(next) === 0) queue.push(next);
      }
    }
    if (visited !== resolved.size) {
      errors.push(err(FLOW_ERRORS.CYCLE_DETECTED, '算子图存在环路，无法确定执行顺序'));
    }
  }

  // 4. 边校验
  const incoming = new Map(); // nodeId -> Map(handle -> edge)
  const outgoing = new Map(); // nodeId -> edge[]
  const validEdges = [];
  for (const edge of edges) {
    const edgeId = edge?.edgeId;
    const fromId = edge?.from?.nodeId;
    const toId = edge?.to?.nodeId;
    if (!nodeById.has(fromId) || !nodeById.has(toId)) {
      errors.push(err(FLOW_ERRORS.UNKNOWN_NODE, `连线 ${String(edgeId)} 引用了不存在的节点`, { edge: edgeId }));
      continue;
    }
    if (edge?.type === 'replan') {
      errors.push(err(FLOW_ERRORS.REPLAN_OVERFLOW, '一期不支持重规划边（replan），请在后续阶段使用', { edge: edgeId }));
      continue;
    }
    const from = resolved.get(fromId);
    const to = resolved.get(toId);
    if (!from || !to) continue; // 节点本身已报错，边不重复报
    const outPort = (from.op.ports.out || []).find(port => port.handle === edge.from.handle);
    const inPort = (to.op.ports.in || []).find(port => port.handle === edge.to.handle);
    if (!outPort || !inPort) {
      errors.push(err(FLOW_ERRORS.UNKNOWN_HANDLE, `连线 ${String(edgeId)} 的端口不存在（${edge.from.handle} → ${edge.to.handle}）`, { edge: edgeId }));
      continue;
    }
    if (outPort.type !== inPort.type) {
      errors.push(err(FLOW_ERRORS.PORT_TYPE_MISMATCH, `连线 ${String(edgeId)} 类型不匹配：${outPort.type} → ${inPort.type}`, { edge: edgeId }));
      continue;
    }
    if (!incoming.has(toId)) incoming.set(toId, new Map());
    const slot = incoming.get(toId);
    if (slot.has(edge.to.handle)) {
      errors.push(err(FLOW_ERRORS.INPUT_CONFLICT, `「${to.op.label}」输入 ${edge.to.handle} 只能连接一条来源`, { edge: edgeId }));
      continue;
    }
    slot.set(edge.to.handle, edge);
    if (!outgoing.has(fromId)) outgoing.set(fromId, []);
    outgoing.get(fromId).push(edge);
    validEdges.push(edge);
  }

  // 4. 必需输入检查（fromRun 端口由运行输入自动满足，不要求连线）
  for (const [nodeId, entry] of resolved) {
    for (const port of entry.op.ports.in || []) {
      if (!port.required || port.fromRun) continue;
      if (!incoming.get(nodeId)?.has(port.handle)) {
        errors.push(err(FLOW_ERRORS.REQUIRED_INPUT_MISSING,
          `「${entry.op.label}」缺少必需输入 ${port.handle}（${port.type}），未连线`,
          { node: nodeId, handle: port.handle }));
      }
    }
  }

  // 5. 环检测 + 拓扑排序（Kahn，稳定按节点声明顺序）
  const order = [];
  if (!errors.some(item => [FLOW_ERRORS.UNKNOWN_OP, FLOW_ERRORS.UNKNOWN_IMPL, FLOW_ERRORS.PHASE_LOCKED,
    FLOW_ERRORS.ACTION_NOT_ALLOWED, FLOW_ERRORS.DUPLICATE_STAGE, FLOW_ERRORS.INVALID_GRAPH].includes(item.code))) {
    const indegree = new Map();
    const adjacency = new Map();
    for (const nodeId of resolved.keys()) { indegree.set(nodeId, 0); adjacency.set(nodeId, []); }
    for (const edge of validEdges) {
      indegree.set(edge.to.nodeId, indegree.get(edge.to.nodeId) + 1);
      adjacency.get(edge.from.nodeId).push(edge.to.nodeId);
    }
    const queue = [...resolved.keys()].filter(nodeId => indegree.get(nodeId) === 0);
    while (queue.length) {
      const nodeId = queue.shift();
      order.push(nodeId);
      for (const next of adjacency.get(nodeId)) {
        indegree.set(next, indegree.get(next) - 1);
        if (indegree.get(next) === 0) queue.push(next);
      }
    }
    if (order.length !== resolved.size) {
      errors.push(err(FLOW_ERRORS.CYCLE_DETECTED, '算子图存在环路，无法确定执行顺序'));
    }
  }

  // 6. 生成配方（二期：线性步骤 + 可选输入 skipIf + 显式 joins 前置）
  if (errors.length) {
    return { valid: false, recipe: null, report: { valid: false, errors, warnings } };
  }
  if (order.length === 0) {
    return { valid: false, recipe: null, report: { valid: false, errors: [err(FLOW_ERRORS.NO_STEPS, '流程为空：至少需要一个算子')], warnings } };
  }
  const stepIdByNode = new Map(order.map((nodeId, index) => [nodeId, `s${index + 1}`]));
  const stepOrder = new Map(order.map((nodeId, index) => [nodeId, index]));
  const steps = order.map((nodeId, index) => {
    const { op, implDef, params } = resolved.get(nodeId);
    const missingOptional = (op.ports.in || [])
      .filter(port => !port.required && !port.fromRun && !incoming.get(nodeId)?.has(port.handle))
      .map(port => port.handle);
    if (missingOptional.length) {
      warnings.push({ code: 'OPTIONAL_SKIPPED', node: nodeId, handles: missingOptional,
        message: `「${op.label}」可选输入未连接，运行将记为跳过：${missingOptional.join(', ')}` });
    }
    const upstreamNodes = [...new Set([...(incoming.get(nodeId)?.values() ?? [])].map(edge => edge.from.nodeId))];
    upstreamNodes.sort((a, b) => (stepOrder.get(a) ?? 0) - (stepOrder.get(b) ?? 0));
    const joins = upstreamNodes.map(fromId => stepIdByNode.get(fromId)).filter(Boolean);
    return {
      stepId: stepIdByNode.get(nodeId),
      nodeId,
      stage: op.id,
      impl: implDef.id,
      params,
      skipIf: missingOptional.length ? { reason: 'optional-input-missing', handles: missingOptional } : null,
      joins
    };
  });

  // 运行级选项（impl 元数据）：分割方法、选择模式、检测模型。
  const runOptions = {};
  const segment = steps.find(step => step.stage === 'segment');
  if (segment) runOptions.segmentMethod = implOf('segment', segment.impl).segmentMethod ?? null;
  const selectStep = steps.find(step => step.stage === 'select');
  if (selectStep) runOptions.selectionMode = implOf('select', selectStep.impl).selectionMode ?? 'auto';
  const detectStep = steps.find(step => step.stage === 'detect');
  if (detectStep) runOptions.model = steps.find(step => step.stage === 'detect').params.model ?? 'yolo26';

  return {
    valid: true,
    recipe: {
      recipeContract: RECIPE_CONTRACT,
      graphContract: FLOW_CONTRACT,
      modes,
      steps,
      runOptions,
      replan: null
    },
    report: { valid: true, errors: [], warnings }
  };
}
