const LABELS: Record<string, string> = {
  目标数量: '目标数量', 模型: '模型', 耗时: '耗时', 图像: '图像来源',
  选中目标类别: '选中目标类别', 检测模型: '检测模型', 选择模式: '选择模式', 选择策略: '选择策略',
  手动选中: '手动选中', 选中目标: '选中目标', Mask面积: '掩膜面积', 掩膜面积: '掩膜面积',
  分割方法: '分割方法', 置信度: '置信度'
};

export type DisplayMetric = {
  kind: 'metric'; label: string; value: string; atomic: boolean; progress?: number;
} | { kind: 'note'; value: string };

export function parseAlgorithmMetrics(raw: string): DisplayMetric[] {
  const text = raw.trim();
  const entries = text.split(/\s*\|\s*/u).filter(Boolean).map<DisplayMetric>(part => {
    const source = part.trim();
    const separator = source.search(/[:：]/u);
    const key = separator < 0 ? '' : source.slice(0, separator).trim();
    if (!Object.hasOwn(LABELS, key)) return { kind: 'note', value: source };
    const rawValue = source.slice(separator + 1).trim() || '—';
    // Keep numeric values and units together, but do not make arbitrary user/model labels unbreakable.
    const amount = rawValue.match(/^([+-]?\d{1,12}(?:\.\d{1,6})?)\s*(px²|px2|px|ms|s|%|个)?$/iu);
    const value = amount?.[2] && amount[2] !== '%' ? `${amount[1]}\u00a0${amount[2]}` : amount?.[2] === '%' ? `${amount[1]}%` : rawValue;
    const confidence = key === '置信度' && amount?.[2] === '%' ? Number(amount[1]) : NaN;
    return {
      kind: 'metric', label: LABELS[key], value,
      atomic: (!!amount && value.length <= 16) || /^(?:YOLO\d{1,3}|XNet|SAM\d?|GrabCut)$/iu.test(rawValue),
      ...(confidence >= 0 && confidence <= 100 ? { progress: confidence } : {})
    };
  }).filter(item => item.value.length > 0);
  return entries.some(item => item.kind === 'metric') ? entries : text ? [{ kind: 'note', value: text }] : [];
}
