import { RunError, TRACE_RULE_VERSION } from '../db/algorithmRunModel.js';

export const isAlgorithmRunId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

export function tagAlgorithmLog(req, data) {
  req.algorithmMetric = data.metric;
  req.algorithmImage = data.img_base64;
  // Keep diagnostic text, but keep evidence blobs in the trace store only.
  if (!req.body.run_id) return { ...data, mode: undefined, img_base64: undefined,
    event_data: { ...data.event_data, diagnostic_step: data.mode, trace_source: 'untracked' } };
  return { ...data, img_base64: undefined, event_data: { ...data.event_data,
    algorithm_run_id: req.body.run_id, algorithm_trace_version: TRACE_RULE_VERSION } };
}

export async function listAlgorithmHistory(runs, { from, to, mode, status, cursor, limit }) {
  let boundary;
  if (cursor !== undefined) {
    const [time, id, extra] = typeof cursor === 'string' ? cursor.split(':') : [];
    if (!/^\d{1,15}$/.test(time ?? '') || !isAlgorithmRunId(id) || extra !== undefined) throw new RunError(400, '分页已失效，请刷新列表');
    boundary = { time: +time, id };
  }
  const page = await runs.list({ from, to, mode, status, cursor: boundary, limit });
  return { ruleVersion: TRACE_RULE_VERSION, ...page, rows: page.rows.map(row => ({ kind: 'run', ...row })) };
}
