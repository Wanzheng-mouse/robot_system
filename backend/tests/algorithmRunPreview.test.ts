import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewMetrics, runPreviewSteps, shortPreview } from '../../src/hooks/algorithmRunPreview';
import type { RunDetail, RunStep } from '../../src/hooks/algorithmRuns';

const step = (stage: RunStep['stage'], id: number, overrides: Partial<RunStep> = {}): RunStep => ({
  stage, id, attempt: 1, status: 'succeeded', started_at: 0, ended_at: 1000,
  has_image: true, summary: null, error: null, effective: null, ...overrides
});
const detail = (overrides: Partial<RunDetail> = {}): RunDetail => ({
  id: 'current-run', operator: 'operator', source: 'monitor', mode: '全流程自动', status: 'succeeded',
  started_at: 0, ended_at: 3000, model: 'YOLO26', camera: null, reason: null, plan: ['detect','select','segment'],
  completed_steps: 3, issue_stage: null, blocked_stage: null, rule_version: 2, parameters: {},
  steps: [step('detect', 1), step('select', 2), step('segment', 3)], ...overrides
});

test('uses the stored execution plan and latest attempt only, even when steps arrive out of order', () => {
  const run = detail({ plan: ['detect'], steps: [step('detect', 4, { attempt: 2 }), step('detect', 1), step('segment', 3)] });
  const steps = runPreviewSteps(run);
  assert.deepEqual(steps.map(s => s.stage), ['detect']);
  assert.equal(steps[0].imageUrl, '/api/algorithm-runs/current-run/steps/4/image');
});

test('exposes planned steps in process order, with independent status and evidence', () => {
  const active = detail({ status: 'running', steps: [step('detect', 1), step('select', 2, { status: 'running' })] });
  const cards = runPreviewSteps(active);
  assert.deepEqual(cards.map(card => [card.stage, card.statusLabel]), [
    ['detect', '成功'], ['select', '运行中'], ['segment', '未执行']
  ]);
  assert.equal(cards[0].imageUrl, '/api/algorithm-runs/current-run/steps/1/image');
  assert.equal(cards[2].imageUrl, undefined);
});

test('distinguishes a blocked, unstarted stage from one that failed and has an actual attempt', () => {
  const blocked = detail({ status: 'failed', steps: [step('detect', 1)], issue_stage: 'select', reason: '没有满足置信度要求的目标' });
  const steps = runPreviewSteps(blocked);
  const selected = steps.find(s => s.blocked);
  assert.equal(selected?.statusLabel, '未执行 · 阻断');
  assert.equal(selected?.error, blocked.reason);
  assert.equal(selected?.imageUrl, undefined);
  assert.equal(steps[2].statusLabel, '未执行');

  const failed = detail({ status: 'failed', steps: [step('detect', 1), step('select', 2, { status: 'failed', error: 'SDK 错误' })] });
  const recorded = runPreviewSteps(failed).find(s => s.stage === 'select');
  assert.equal(recorded?.statusLabel, '失败');
  assert.equal(recorded?.error, 'SDK 错误');
});

test('shows at most two key metrics per step; long notes and model identifiers belong to details', () => {
  const run = detail({ plan: ['segment'], steps: [step('segment', 3, {
    summary: '分割方法: SAM | Mask面积: 3215 px | 耗时: 17.29s | 模型: YOLO26'
  })] });
  assert.deepEqual(previewMetrics(runPreviewSteps(run)[0]), [
    { label: '掩膜面积', value: '3215\u00a0px' }, { label: '耗时', value: '17.29\u00a0s' }
  ]);
  assert.equal(shortPreview('第一行\n第二行'), '第一行 第二行');
  assert.equal(shortPreview('失败原因非常长', 5), '失败原因…');
});
