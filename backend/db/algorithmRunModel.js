import { randomUUID } from 'node:crypto';
import { RUN_PLANS, STAGE_STATUSES } from '../services/stageRegistry.js';

export const TRACE_RULE_VERSION = 2;
// v0.2.1 §二.3：RUN_PLANS 由 Stage Registry 唯一定义，此处仅兼容历史导入路径。
export { RUN_PLANS };
export const RUN_STATUSES = ['running', 'awaiting_selection', 'cancelling', 'succeeded', 'failed', 'cancelled', 'interrupted'];
const OPEN = ['running', 'awaiting_selection', 'cancelling'];
const IDLE_MS = 20 * 60_000;

export class RunError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function beijingDateRange(from, to) {
  const valid = (day) => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
  if ((from !== undefined && !valid(from)) || (to !== undefined && !valid(to)) || (from && to && from > to)) {
    throw new RunError(400, '日期范围无效');
  }
  return [from ? Date.parse(`${from}T00:00:00+08:00`) : null, to ? Date.parse(`${to}T00:00:00+08:00`) + 86_400_000 : null];
}

export function decodeEvidence(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 14_000_000) return null;
  const match = /^(?:data:image\/(?:jpeg|png|webp);base64,)?([a-z0-9+/=\r\n]+)$/i.exec(raw);
  if (!match) return null;
  const bytes = Buffer.from(match[1], 'base64');
  let mime;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) mime = 'image/jpeg';
  else if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) mime = 'image/png';
  else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') mime = 'image/webp';
  return mime ? { mime, bytes } : null;
}

const SUMMARY = 'id, mode, status, operator, source, model, camera, started_at, ended_at, reason, rule_version, plan_json, blocked_stage, image_input_json, execution_mode, flow_id, flow_version';
const stageCandidates = (results, parameters) => {
  const min = Math.min(1, Math.max(0, Number(parameters.steps?.['目标选择']?.min_confidence) || 0));
  const routing = parameters.production?.automatic?.rules;
  const label = parameters.production?.label?.trim().toLowerCase();
  return (Array.isArray(results) ? results : []).filter(item => Number(item?.confidence ?? 1) >= min
    && (!routing || (Number.isFinite(item?.confidence) && item.confidence<=1 &&
      routing.some(r=>r.classId===item.class && r.label===item.label)))
    && (!label || String(item?.label ?? '').trim().toLowerCase() === label));
};
export { stageCandidates };
export const selectedRegion = target => [target?.coords, target?.polygon].find(value => Array.isArray(value) && value.length);

export function createAlgorithmRunModel(db, now = Date.now) {
  const query = (method, sql, args = []) => new Promise((resolve, reject) => {
    db[method](sql, args, function (error, value) {
      if (error) reject(error);
      else resolve(method === 'run' ? { id: this.lastID, changes: this.changes } : value);
    });
  });
  const get = (sql, args) => query('get', sql, args);
  const all = (sql, args) => query('all', sql, args);
  const run = (sql, args) => query('run', sql, args);
  let ready;
  const init = () => ready ??= new Promise((resolve, reject) => db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS algorithm_runs (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, request_id TEXT NOT NULL, operator TEXT NOT NULL,
      mode TEXT NOT NULL, status TEXT NOT NULL, source TEXT NOT NULL, model TEXT NOT NULL,
      camera TEXT, parameters TEXT NOT NULL, capture_id TEXT, started_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, ended_at INTEGER, reason TEXT, stop_as TEXT,
      UNIQUE(owner, request_id)
    );
    CREATE INDEX IF NOT EXISTS idx_alg_run_time ON algorithm_runs(started_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_alg_run_status ON algorithm_runs(status, updated_at);
    CREATE TABLE IF NOT EXISTS algorithm_run_steps (
      id INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES algorithm_runs(id), stage TEXT NOT NULL,
      attempt INTEGER NOT NULL, request_id TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER,
      status TEXT NOT NULL, summary TEXT, error TEXT, error_code TEXT, effective TEXT, output_json TEXT,
      UNIQUE(run_id, request_id), UNIQUE(run_id, stage, attempt)
    );
    CREATE TABLE IF NOT EXISTS algorithm_run_evidence (
      step_id INTEGER PRIMARY KEY REFERENCES algorithm_run_steps(id), mime TEXT NOT NULL, bytes BLOB NOT NULL
    );
  `, error => error ? reject(error) : resolve())).then(async () => {
    // Existing rows receive version 1; initialization never purges data.
    await run('BEGIN IMMEDIATE');
    try {
      const columns = new Set((await all('PRAGMA table_info(algorithm_runs)')).map(row => row.name));
      if (!columns.has('rule_version')) await run('ALTER TABLE algorithm_runs ADD COLUMN rule_version INTEGER NOT NULL DEFAULT 1');
      if (!columns.has('plan_json')) await run('ALTER TABLE algorithm_runs ADD COLUMN plan_json TEXT');
      if (!columns.has('blocked_stage')) await run('ALTER TABLE algorithm_runs ADD COLUMN blocked_stage TEXT');
      if (!columns.has('image_input_json')) await run('ALTER TABLE algorithm_runs ADD COLUMN image_input_json TEXT');
      if (!columns.has('execution_mode')) await run("ALTER TABLE algorithm_runs ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'validation'");
      // 旧单节点接口允许同 run 重试；新后端编排需要失败即终态。此列区分两者。
      if (!columns.has('orchestrated')) await run('ALTER TABLE algorithm_runs ADD COLUMN orchestrated INTEGER NOT NULL DEFAULT 0');
      // v0.3 算子流：run 绑定 flow 版本，recipe 快照固化（配方不覆盖 plan_json 的兼容形状）。
      if (!columns.has('flow_id')) await run('ALTER TABLE algorithm_runs ADD COLUMN flow_id TEXT');
      if (!columns.has('flow_version')) await run('ALTER TABLE algorithm_runs ADD COLUMN flow_version INTEGER');
      if (!columns.has('recipe_json')) await run('ALTER TABLE algorithm_runs ADD COLUMN recipe_json TEXT');
      const stepColumns = new Set((await all('PRAGMA table_info(algorithm_run_steps)')).map(row => row.name));
      if (!stepColumns.has('error_code')) await run('ALTER TABLE algorithm_run_steps ADD COLUMN error_code TEXT');
      await run('CREATE INDEX IF NOT EXISTS idx_alg_run_rule_time ON algorithm_runs(rule_version, started_at DESC, id DESC)');
      await run('COMMIT');
    } catch (error) { await run('ROLLBACK'); throw error; }
  }).catch(error => { ready = undefined; throw error; });

  // One connection/queue for authoritative state transitions; reads can't see half-written evidence/state.
  let tail = Promise.resolve();
  const locked = (operation) => {
    const result = tail.then(async () => { await init(); return operation(); });
    tail = result.catch(() => {});
    return result;
  };
  const transaction = (operation) => locked(async () => {
    await run('BEGIN IMMEDIATE');
    try { const value = await operation(); await run('COMMIT'); return value; }
    catch (error) { await run('ROLLBACK'); throw error; }
  });

  const owned = async (id, owner) => {
    const row = await get('SELECT * FROM algorithm_runs WHERE id = ? AND owner = ? AND rule_version = ?', [id, owner, TRACE_RULE_VERSION]);
    if (!row) throw new RunError(404, '执行记录不存在');
    return row;
  };
  const summary = ({ camera, plan_json, image_input_json, ...row }, steps) => {
    const plan = JSON.parse(plan_json);
    const latestByStage = new Map(steps.map(step => [step.stage, step]));
    const completed = plan.filter(stage => latestByStage.get(stage)?.status === 'succeeded').length;
    const failedStage = plan.find(stage => ['failed', 'interrupted'].includes(latestByStage.get(stage)?.status)) ?? null;
    const lockedInput = JSON.parse(image_input_json ?? 'null');
    const imageInput = lockedInput ? { ...lockedInput, assetId: undefined } : null;
    return { ...row, flowId: row.flow_id ?? null, flowVersion: row.flow_version ?? null,
      camera: JSON.parse(camera ?? 'null'), image_input: imageInput, plan, completed_steps: completed,
      issue_stage: row.blocked_stage ?? failedStage };
  };
  const finalize = (id, status, reason = null, stage = null) => run(
    'UPDATE algorithm_runs SET status = ?, reason = ?, ended_at = ?, updated_at = ?, blocked_stage = COALESCE(?, blocked_stage) WHERE id = ?',
    [status, reason, now(), now(), stage, id]);
  const latest = (id, stage) => get('SELECT status FROM algorithm_run_steps WHERE run_id = ? AND stage = ? ORDER BY attempt DESC LIMIT 1', [id, stage]);

  const sweep = (restart = false) => transaction(async () => {
    const time = now();
    if (restart) {
      await run("UPDATE algorithm_run_steps SET status = 'interrupted', error = '服务重启', ended_at = ? WHERE status = 'running'", [time]);
    }
    await run(`UPDATE algorithm_runs SET status = 'interrupted', reason = ?, ended_at = ?, updated_at = ?
      WHERE status IN ('running', 'awaiting_selection', 'cancelling') ${restart ? '' : `AND updated_at < ? AND NOT EXISTS (
        SELECT 1 FROM algorithm_run_steps WHERE run_id = algorithm_runs.id AND status = 'running')`}`,
    [restart ? '服务重启' : '执行长时间未继续', time, time, ...(restart ? [] : [time - IDLE_MS])]);
  });

  return {
    init, sweep,
    start: (owner, operator, data) => transaction(async () => {
      const time = now();
      // v0.3：算子流运行使用独立 plan（来自编译配方），不新增 RUN_PLANS 模式键。
      const isFlow = typeof data.flowId === 'string' && data.flowId.length > 0;
      let plan;
      if (isFlow) {
        if (typeof data.mode !== 'string' || !data.mode) throw new RunError(400, '执行模式无效');
        if (!Array.isArray(data.planStages) || data.planStages.length === 0
          || data.planStages.some(stage => typeof stage !== 'string' || !stage)
          || new Set(data.planStages).size !== data.planStages.length) {
          throw new RunError(400, '算子流执行计划无效');
        }
        if (!Number.isInteger(data.flowVersion) || data.flowVersion < 1) throw new RunError(400, '算子流版本无效');
        plan = data.planStages;
      } else {
        if (!Object.hasOwn(RUN_PLANS, data.mode)) throw new RunError(400, '执行模式无效');
        plan = RUN_PLANS[data.mode];
        if (data.production?.automatic && plan.includes('grasp_plan')) plan=['detect','select','segment',...plan];
      }
      // Only a server-resolved rule may label a run, including on legacy and flow entry points.
      const parameters = { ...data.parameters, production: data.production };
      await run(`INSERT INTO algorithm_runs (id, owner, request_id, operator, mode, status, source, model, camera, parameters, capture_id, started_at, updated_at, rule_version, plan_json, image_input_json, execution_mode, orchestrated, flow_id, flow_version, recipe_json)
        VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner, request_id) DO NOTHING`,
        [randomUUID(), owner, data.requestId, operator, data.mode, data.source, data.model, JSON.stringify(data.camera ?? null), JSON.stringify(parameters), data.captureId ?? null, time, time,
        TRACE_RULE_VERSION, JSON.stringify(plan), JSON.stringify(data.imageInput ?? null), data.executionMode ?? 'validation', data.orchestrated ? 1 : 0,
        isFlow ? data.flowId : null, isFlow ? data.flowVersion : null,
        isFlow && data.recipe ? JSON.stringify(data.recipe) : null]);
      const result = await get('SELECT id, status, started_at, rule_version FROM algorithm_runs WHERE owner = ? AND request_id = ?', [owner, data.requestId]);
      if (result.rule_version !== TRACE_RULE_VERSION) throw new RunError(409, '这次请求属于旧版执行，请重新发起');
      return result;
    }),
    beginStep: (id, owner, stage, requestId, manual, internal = false) => transaction(async () => {
      const row = await owned(id, owner);
      if (JSON.parse(row.parameters).production?.automatic && !internal)
        throw new RunError(409,'自动验证不接受外部步骤');
      const stages = JSON.parse(row.plan_json);
      const index = stages.indexOf(stage);
      if (index < 0) throw new RunError(409, '该步骤不属于本次执行');
      if (await get('SELECT id FROM algorithm_run_steps WHERE run_id = ? AND request_id = ?', [id, requestId])) {
        throw new RunError(409, '该步骤请求已受理，请查看执行详情');
      }
      if (!['running', 'awaiting_selection'].includes(row.status)
        || (row.status === 'awaiting_selection' && !manual)
        || (manual && row.status !== 'awaiting_selection')) throw new RunError(409, '当前执行状态不能启动该步骤');
      if (await get("SELECT id FROM algorithm_run_steps WHERE run_id = ? AND status = 'running'", [id])) {
        throw new RunError(409, '本次执行仍有步骤在运行');
      }
      const previous = await all('SELECT stage, status, attempt FROM algorithm_run_steps WHERE run_id = ? ORDER BY id', [id]);
      // 合规跳过的前置步骤（skipped）视为已完成，但不会产生可被下游误用的输出。
      const prerequisiteDone = ['succeeded', 'skipped'];
      for (const prerequisite of stages.slice(0, index)) {
        if (!prerequisiteDone.includes(previous.filter(step => step.stage === prerequisite).at(-1)?.status)) {
          throw new RunError(409, '前置步骤尚未完成');
        }
      }
      if (previous.some(step => stages.indexOf(step.stage) > index) || previous.filter(step => step.stage === stage).at(-1)?.status === 'succeeded') {
        throw new RunError(409, '步骤已完成或执行已进入下一步');
      }
      const time = now();
      const attempt = previous.filter(step => step.stage === stage).length + 1;
      const step = await run(`INSERT INTO algorithm_run_steps (run_id, stage, attempt, request_id, started_at, status)
        VALUES (?, ?, ?, ?, ?, 'running')`, [id, stage, attempt, requestId, time]);
      await run("UPDATE algorithm_runs SET status = 'running', updated_at = ? WHERE id = ?", [time, id]);
      const input = index > 0 ? await get(`SELECT output_json FROM algorithm_run_steps WHERE run_id = ? AND stage = ?
        ORDER BY attempt DESC LIMIT 1`, [id, stages[index - 1]]) : null;
      return { stepId: step.id, captureId: row.capture_id, camera: JSON.parse(row.camera ?? 'null'), model: row.model,
        imageInput: JSON.parse(row.image_input_json ?? 'null'),
        parameters: JSON.parse(row.parameters), input: JSON.parse(input?.output_json ?? 'null') };
    }),
    // 配方显式跳过的可选节点：落一条 skipped 步骤并记录原因，绝不伪装成成功执行。
    skipStage: (id, owner, stage, reason) => transaction(async () => {
      const row = await owned(id, owner);
      const stages = JSON.parse(row.plan_json);
      const index = stages.indexOf(stage);
      if (index < 0) throw new RunError(409, '该步骤不属于本次执行');
      if (!['running', 'awaiting_selection'].includes(row.status)) throw new RunError(409, '当前执行状态不能跳过步骤');
      if (await get("SELECT id FROM algorithm_run_steps WHERE run_id = ? AND status = 'running'", [id])) {
        throw new RunError(409, '本次执行仍有步骤在运行');
      }
      const previous = await all('SELECT stage, status, attempt FROM algorithm_run_steps WHERE run_id = ? ORDER BY id', [id]);
      const prerequisiteDone = ['succeeded', 'skipped'];
      for (const prerequisite of stages.slice(0, index)) {
        if (!prerequisiteDone.includes(previous.filter(step => step.stage === prerequisite).at(-1)?.status)) {
          throw new RunError(409, '前置步骤尚未完成');
        }
      }
      if (previous.filter(step => step.stage === stage).at(-1)?.status === 'succeeded') {
        throw new RunError(409, '步骤已完成');
      }
      if (previous.some(step => stages.indexOf(step.stage) > index)) throw new RunError(409, '执行已进入后续步骤');
      const time = now();
      const attempt = previous.filter(step => step.stage === stage).length + 1;
      const inserted = await run(`INSERT INTO algorithm_run_steps
        (run_id, stage, attempt, request_id, started_at, ended_at, status, error, error_code)
        VALUES (?, ?, ?, ?, ?, ?, 'skipped', ?, 'RECIPE_SKIPPED')`,
      [id, stage, attempt, `skip:${stage}:${attempt}`, time, time, String(reason ?? '配方声明跳过').slice(0, 500)]);
      await run('UPDATE algorithm_runs SET updated_at = ? WHERE id = ?', [time, id]);
      if (stages.at(-1) === stage) await finalize(id, 'succeeded');
      return { stepId: inserted.id, stage, status: 'skipped' };
    }),
    finishStep: (id, stepId, outcome) => transaction(async () => {
      const step = await get("SELECT stage FROM algorithm_run_steps WHERE id = ? AND run_id = ? AND status = 'running'", [stepId, id]);
      if (!step) return;
      const time = now();
      const status = STAGE_STATUSES.includes(outcome.status)
        ? outcome.status : (outcome.ok ? 'succeeded' : 'failed');
      await run(`UPDATE algorithm_run_steps SET status = ?, ended_at = ?, summary = ?, error = ?, error_code = ?, effective = ?, output_json = ? WHERE id = ?`,
        [status, time, outcome.summary ?? null, outcome.error ?? null, outcome.errorCode ?? null,
          JSON.stringify(outcome.effective ?? null), JSON.stringify(outcome.output ?? null), stepId]);
      const evidence = decodeEvidence(outcome.image);
      if (evidence) await run('INSERT INTO algorithm_run_evidence (step_id, mime, bytes) VALUES (?, ?, ?)', [stepId, evidence.mime, evidence.bytes]);
      const row = await get('SELECT status, stop_as, reason, plan_json, parameters, orchestrated FROM algorithm_runs WHERE id = ?', [id]);
      const plan = JSON.parse(row.plan_json);
      if (outcome.ok && outcome.autoPatch && row.status==='running') {
        const parameters=JSON.parse(row.parameters);
        if (!parameters.production?.automatic) throw new RunError(409,'运行未绑定自动验证');
        await run('UPDATE algorithm_runs SET parameters=? WHERE id=?',
          [JSON.stringify({...parameters,...outcome.autoPatch}),id]);
      }
      if (outcome.ok && step.stage === 'detect') {
        await run('UPDATE algorithm_runs SET capture_id = ? WHERE id = ?', [outcome.captureId ?? null, id]);
      }
      await run('UPDATE algorithm_runs SET updated_at = ? WHERE id = ?', [time, id]);
      if (row.status === 'cancelling') await finalize(id, row.stop_as, row.reason);
      else if (status === 'blocked' || status === 'unknown') {
        await finalize(id, status === 'blocked' ? 'failed' : 'interrupted',
          outcome.error ?? (status === 'blocked' ? '前置条件不满足' : '无法确认执行结果'), step.stage);
      } else if (row.status === 'running' && (status === 'failed' || !outcome.ok) && row.orchestrated) {
        // 新编排失败即终态；旧单节点接口保留同 run 重试能力。
        await finalize(id, 'failed', outcome.error ?? '步骤执行失败', step.stage);
      } else if (row.status === 'running' && outcome.ok && status === 'succeeded') {
        // A successful algorithm call does not imply that its result can feed the next step.
        if (step.stage === 'detect' && plan.includes('select') && Array.isArray(outcome.output)
          && !stageCandidates(outcome.output, JSON.parse(row.parameters)).length) {
          const label = JSON.parse(row.parameters).production?.label;
          const reason = JSON.parse(row.parameters).production?.automatic ? (outcome.output.length ? '没有符合配方类别及置信度的目标' : '没有检测到目标，请核对模型与观测') : label ? '没有满足置信度要求且标签为「' + label + '」的工件，已停止选择'
            : outcome.output.length ? '检测已完成，但没有满足置信度要求的候选，未执行目标选择' : '检测已完成，但目标数量为 0，未执行目标选择';
          await finalize(id, 'failed', reason, 'select');
        } else if (step.stage === 'select' && plan.includes('segment') && outcome.output !== undefined
          && !selectedRegion(outcome.output)) {
          await finalize(id, 'failed', '选择结果缺少有效目标区域，未执行目标分割', 'segment');
        } else if (plan.at(-1) === step.stage) await finalize(id, 'succeeded');
      }
    }),
    transition: (id, owner, status, reason, stage) => transaction(async () => {
      const row = await owned(id, owner);
      const plan = JSON.parse(row.plan_json);
      const blockedStage = ['failed', 'interrupted'].includes(status) && plan.includes(stage) ? stage : null;
      if (!OPEN.includes(row.status) || row.status === 'cancelling') return { id, status: row.status };
      const active = await get("SELECT id FROM algorithm_run_steps WHERE run_id = ? AND status = 'running'", [id]);
      if (status === 'awaiting_selection') {
        if (JSON.parse(row.parameters).production?.automatic || active || !plan.includes('select') || (await latest(id, 'detect'))?.status !== 'succeeded'
          || (await latest(id, 'select'))?.status === 'succeeded') throw new RunError(409, '当前执行不能等待选点');
        await run('UPDATE algorithm_runs SET status = ?, updated_at = ? WHERE id = ?', [status, now(), id]);
      } else if (['cancelled', 'failed', 'interrupted'].includes(status)) {
        if (active) {
          await run("UPDATE algorithm_runs SET status = 'cancelling', stop_as = ?, reason = ?, blocked_stage = ?, updated_at = ? WHERE id = ?", [status, reason, blockedStage, now(), id]);
          return { id, status: 'cancelling' };
        }
        await finalize(id, status, reason, blockedStage);
      } else throw new RunError(400, '执行状态无效');
      return { id, status };
    }),
    // 仅允许算子流编辑器的 flow-test 隔离会话做链式接力单步测试/重测，绝不影响正式运行记录。
    prepareFlowTestStep: (id, owner, stage, { parametersPatch, captureId, model } = {}) => transaction(async () => {
      const row = await owned(id, owner);
      if (row.source !== 'flow-test') throw new RunError(409, '仅允许在算子测试会话中接力执行单步测试');
      if (await get("SELECT id FROM algorithm_run_steps WHERE run_id = ? AND status = 'running'", [id])) {
        throw new RunError(409, '当前测试会话仍有步骤在运行');
      }
      const plan = JSON.parse(row.plan_json || '[]');
      let index = plan.indexOf(stage);
      if (index < 0) {
        plan.push(stage);
        index = plan.length - 1;
      }
      const stagesToReset = plan.slice(index);
      if (stagesToReset.length) {
        const placeholders = stagesToReset.map(() => '?').join(',');
        await run(`DELETE FROM algorithm_run_evidence WHERE step_id IN (
          SELECT id FROM algorithm_run_steps WHERE run_id = ? AND stage IN (${placeholders})
        )`, [id, ...stagesToReset]);
        await run(`DELETE FROM algorithm_run_steps WHERE run_id = ? AND stage IN (${placeholders})`, [id, ...stagesToReset]);
      }
      const existingParams = JSON.parse(row.parameters || '{}');
      const mergedSteps = { ...(existingParams.steps ?? {}), ...(parametersPatch?.steps ?? {}) };
      const { steps: _ignored, ...restPatch } = parametersPatch ?? {};
      const nextParams = { ...existingParams, ...restPatch, steps: mergedSteps };
      const nextCaptureId = captureId !== undefined ? captureId : row.capture_id;
      const nextModel = model ?? row.model;
      await run(`UPDATE algorithm_runs
        SET status = 'running', ended_at = NULL, reason = NULL, blocked_stage = NULL,
            plan_json = ?, parameters = ?, capture_id = ?, model = ?, updated_at = ?
        WHERE id = ?`,
      [JSON.stringify(plan), JSON.stringify(nextParams), nextCaptureId ?? null, nextModel, now(), id]);
      return { id, plan };
    }),
    list: ({ from, to, status, mode, cursor, before, limit }) => locked(async () => {
      const [start, end] = beijingDateRange(from, to);
      const where = ['rule_version = ?', "source <> 'flow-test'"], args = [TRACE_RULE_VERSION];
      if (start !== null) { where.push('started_at >= ?'); args.push(start); }
      if (end !== null) { where.push('started_at < ?'); args.push(end); }
      if (before !== undefined) { where.push('started_at < ?'); args.push(before); }
      if (status) { where.push('status = ?'); args.push(status); }
      if (mode) { where.push('mode = ?'); args.push(mode); }
      if (cursor) { where.push('(started_at < ? OR (started_at = ? AND id < ?))'); args.push(cursor.time, cursor.time, cursor.id); }
      const rows = await all(`SELECT ${SUMMARY} FROM algorithm_runs ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY started_at DESC, id DESC LIMIT ?`, [...args, limit + 1]);
      const last = rows[limit - 1];
      const page = rows.slice(0, limit);
      const steps = page.length ? await all(`SELECT run_id, stage, status FROM algorithm_run_steps
        WHERE run_id IN (${page.map(() => '?').join(',')}) ORDER BY attempt`, page.map(row => row.id)) : [];
      return { rows: page.map(row => summary(row, steps.filter(step => step.run_id === row.id))), next: rows.length > limit ? `${last.started_at}:${last.id}` : null };
    }),
    detail: (id) => locked(async () => {
      const row = await get(`SELECT ${SUMMARY}, parameters, capture_id, owner, recipe_json FROM algorithm_runs WHERE id = ? AND rule_version = ?`, [id, TRACE_RULE_VERSION]);
      if (!row) return null;
      const steps = await all(`SELECT s.id, s.stage, s.attempt, s.started_at, s.ended_at, s.status, s.summary, s.error, s.error_code, s.effective, s.output_json,
        EXISTS(SELECT 1 FROM algorithm_run_evidence e WHERE e.step_id = s.id) AS has_image
        FROM algorithm_run_steps s WHERE s.run_id = ? ORDER BY s.id`, [id]);
      return { ...summary(row, steps), recipe: JSON.parse(row.recipe_json ?? 'null'), parameters: JSON.parse(row.parameters),
        steps: steps.map(step => ({ ...step, effective: JSON.parse(step.effective ?? 'null'), output: JSON.parse(step.output_json ?? 'null') })) };
    }),
    evidence: (id, stepId) => locked(() => get(`SELECT e.mime, e.bytes FROM algorithm_run_evidence e
      JOIN algorithm_run_steps s ON s.id = e.step_id JOIN algorithm_runs r ON r.id = s.run_id
      WHERE s.run_id = ? AND s.id = ? AND r.rule_version = ?`, [id, stepId, TRACE_RULE_VERSION]))
  };
}
