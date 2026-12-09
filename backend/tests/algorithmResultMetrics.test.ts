import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAlgorithmMetrics } from '../../config/algorithmResultMetrics';

test('algorithm card examples keep short model names and numbers with units', () => {
  assert.deepEqual(parseAlgorithmMetrics('检测模型: YOLO26 | Mask面积：3215 px | 耗时: 17.29s | 分割方法: SAM'), [
    { kind: 'metric', label: '检测模型', value: 'YOLO26', atomic: true },
    { kind: 'metric', label: '掩膜面积', value: '3215\u00a0px', atomic: true },
    { kind: 'metric', label: '耗时', value: '17.29\u00a0s', atomic: true },
    { kind: 'metric', label: '分割方法', value: 'SAM', atomic: true }
  ]);
});

test('legacy summaries retain unknown notes, zero values and extra colons', () => {
  const legacy = '工具：错误 A | SDK: 错误 B\n更多说明';
  assert.deepEqual(parseAlgorithmMetrics(legacy), [{ kind: 'note', value: legacy }]);
  assert.deepEqual(parseAlgorithmMetrics('目标数量: 0 | 输出说明 | 模型: custom:model_v1'), [
    { kind: 'metric', label: '目标数量', value: '0', atomic: true },
    { kind: 'note', value: '输出说明' },
    { kind: 'metric', label: '模型', value: 'custom:model_v1', atomic: false }
  ]);
  assert.deepEqual(parseAlgorithmMetrics('  '), []);
});

test('only confidence percentages between 0 and 100 get a progress bar', () => {
  assert.deepEqual(parseAlgorithmMetrics('置信度: 0% | 置信度: 110% | 模型: 80%'), [
    { kind: 'metric', label: '置信度', value: '0%', atomic: true, progress: 0 },
    { kind: 'metric', label: '置信度', value: '110%', atomic: true },
    { kind: 'metric', label: '模型', value: '80%', atomic: true }
  ]);
});
