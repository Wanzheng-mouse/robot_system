import React, { useEffect, useRef, useState } from 'react';
import { fetchPublishedFlows, type FlowDetail } from '../../hooks/operatorFlow';
import { Plus, Save, Trash2 } from 'lucide-react';
import { Entry, Kind, Part, Rule, reference, scenes } from './catalog';

function Field({ title, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { title: string }) {
  return <label><span className="ds-label">{title}</span>
    <input className="ds-input" required maxLength={60} {...props} /></label>;
}
function Triple({ label, names, values, min = 0.01 }: { label: string; names: string[]; values?: number[]; min?: number }) {
  return <fieldset className="min-w-0">
    <legend className="ds-label">{label} (mm)</legend>
    <div className="grid grid-cols-3 gap-2">{names.map((axis, i) =>
      <input key={axis} type="number" step="any" min={min} max={10000} required className="ds-input"
        name={axis} aria-label={label + axis} placeholder={axis} defaultValue={values?.[i]} />)}</div>
  </fieldset>;
}
import { ImageGallery } from './ImageGallery';

const size = ['长', '宽', '高'];
const axes = ['X', 'Y', 'Z'];
const tolerance = { type: 'number', min: 0.01, max: 100, step: 'any' };

export default function VersionEditor({ kind, original, base, parts, busy, save, cancel, seed }: {
  seed?: number;
  kind: Kind; original?: Entry; base?: Entry; parts: Part[]; busy: boolean;
  save: (data: object) => void; cancel: () => void;
}) {
  const part = original?.kind === 'workpieces' ? original.spec : undefined;
  const [images,setImages] = useState<string[]>(part?.images ?? []);
  const [processing,setProcessing] = useState(false);
  const recipe = original?.kind === 'recipes' ? original.spec : undefined;
  const [flows, setFlows] = useState<FlowDetail[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [lookupError, setLookupError] = useState('');
  const [flowKey, setFlowKey] = useState(recipe?.visualFlow ? recipe.visualFlow.id + '@' + recipe.visualFlow.version : '');
  const [label, setLabel] = useState(part?.label || '');
  useEffect(() => {
    if (kind === 'workpieces') {
      fetch('/api/models/active-summary').then(res => res.json()).then(res => {
        const names = res.data?.detection?.class_names;
        if (Array.isArray(names)) setClasses(names.filter(v => typeof v === 'string'));
      }).catch(() => setLookupError('未能读取模型类别，可手动填写标签。'));
    } else {
      fetchPublishedFlows().then(rows => setFlows(rows.filter(flow => {
        const stages = flow.recipe?.steps?.map(s => s.stage) || [];
        return stages.includes('detect') && stages.includes('select') &&
          stages.every(s => ['detect','select','segment'].includes(s)) && flow.recipe?.runOptions?.selectionMode !== 'manual' &&
          (!flow.recipe?.modes || flow.recipe.modes.includes('validation'));
      }))).catch(() => setLookupError('未能读取已发布视觉算子流，请刷新后重试。'));
    }
  }, [kind]);
  const visual = flows.find(f => f.id + '@' + f.version === flowKey);
  const available = parts.filter(p => p.status === 'published');
  const [lines, setLines] = useState<{ key: number; rule?: Rule }[]>(
    () => recipe?.rules.map((rule, key) => ({ key, rule })) || [{ key: 0 }]);
  const next = useRef(lines.length);
  const name = kind === 'recipes' ? '配方' : '工件';
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (processing) return;
    const data = new FormData(event.currentTarget);
    const get = (key: string) => String(data.get(key) || '').trim();
    const num = (key: string) => Number(get(key));
    const spec = kind === 'workpieces' ? {
      images, category: get('category'), label: get('label'), dimensions: size.map(num), material: get('material'),
      grasp: get('grasp'), graspToleranceMm: num('graspToleranceMm')
    } : {
      source: get('source'), mode: get('mode'), timeoutSec: num('timeoutSec'), sceneType:get('sceneType'), scene:get('scene'),
      visualFlow: visual ? { id:visual.id, version:visual.version } : undefined,
      rules: lines.map((_, i) => ({
        partId: Number(data.getAll('partId')[i]), destination: data.getAll('destination')[i],
        minScore: data.getAll('minScore')[i] === '' ? undefined : Number(data.getAll('minScore')[i]),
        gripperMaxWidthMm: Number(data.getAll('gripperMaxWidthMm')[i]),
        position: axes.map(axis => Number(data.getAll(axis)[i])), placeToleranceMm: Number(data.getAll('placeToleranceMm')[i])
      }))
    };
    save({ code: get('code'), name: get('name'), notes: get('notes'), baseId: base?.id, baseStatus: base?.status, spec });
  }
  return <form onSubmit={submit} onKeyDown={e => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing && !busy) { e.stopPropagation(); cancel(); }
  }}>
    <fieldset disabled={busy} className="ds-card p-5 space-y-5 min-w-0">
      <div className="production-grid">
        <Field title={name + '编码'} name="code" maxLength={32} autoFocus={!base} readOnly={!!base}
          placeholder={kind === 'recipes' ? '如 SORT-01' : '如 WP-001'} defaultValue={base?.code}
          pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]*" />
        <Field title={name + '名称'} name="name" autoFocus={!!base} defaultValue={original?.name} />
      </div>
      {kind === 'workpieces' && <ImageGallery images={images} change={setImages} processing={processing} setProcessing={setProcessing} />}
      {kind === 'workpieces' ? <div className="production-grid">
        <Field title="工件分类" name="category" placeholder="如 紧固件" defaultValue={part?.category} />
        <div>
          <Field title="识别标签" name="label" list="production-model-labels" placeholder="选择或输入标签"
            value={label} onChange={e => setLabel(e.target.value)} />
          <datalist id="production-model-labels">{classes.map((c,i) => <option key={i} value={c}/>)}</datalist>
          {!!classes.length && label && !classes.some(c => c.toLowerCase() === label.trim().toLowerCase()) &&
            <p className="production-muted">当前模型未包含此标签</p>}
        </div>
        <Triple label="外形尺寸" names={size} values={part?.dimensions} />
        <Field title="材质（选填）" name="material" required={false} defaultValue={part?.material} />
        <Field title="抓取容差 (mm)" name="graspToleranceMm" {...tolerance} defaultValue={part ? (part.graspToleranceMm ?? '') : 10} />
        <Field title="抓取要求（选填）" name="grasp" required={false} maxLength={240} defaultValue={part?.grasp} />
      </div> : <>
        <div className="production-grid">
          <Field title="取料区" name="source" placeholder="如 料箱 A" defaultValue={recipe?.source} />
          <label><span className="ds-label">任务场景</span><select name="sceneType" className="ds-select" defaultValue={recipe?.sceneType || 'complex'}>
            <option value="complex">复杂场景 · 无序混装</option><option value="simple">简单场景</option>
          </select></label>
          <label><span className="ds-label">计划类型</span><select className="ds-select" name="mode" defaultValue={recipe?.mode}>
            <option>单视角计划验证</option><option>多视角计划验证</option>
          </select></label>
          <Field title="单次超时 (秒)" name="timeoutSec" type="number" min={1} max={3600} defaultValue={recipe?.timeoutSec ?? 180} />
          <label><span className="ds-label">仿真规划场景</span>
            <select className="ds-select" name="scene" defaultValue={recipe?.scene || 'empty_workspace'}>
              {Object.entries(scenes).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
            </select></label>
        </div>
        <label className="block">
          <span className="ds-label">已发布视觉算子流（选填）</span>
          <select className="ds-select" value={flowKey} onChange={e => setFlowKey(e.target.value)}>
            <option value="">仅验证 RGB-D 抓取计划</option>
            {flowKey && !visual && <option value={flowKey} disabled>原版本不可用，请重新选择</option>}
            {flows.map(f => <option key={f.id} value={f.id + '@' + f.version}>{f.name} · v{f.version} · {String(f.recipe?.runOptions?.model || 'yolo26')}</option>)}
          </select>
          <span className="production-muted">视觉测试按工件标签筛选。支持自动检测、选择及可选分割，抓取计划另用已标定的 RGB-D 观测。</span>
        </label>
        <div><h3 className="font-bold">分拣规则</h3><p className="production-muted">每个识别标签仅使用一次。放置点按基座坐标系 X、Y、Z 填写。</p></div>
        {lines.map(({ key, rule }, i) => {
          const previous = parts.find(p => p.id === rule?.partId);
          const stale = previous && previous.status !== 'published';
          return <fieldset key={key} className="production-section space-y-3 min-w-0">
            <div className="flex items-center justify-between">
              <strong>规则 {i + 1}</strong>
              <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" disabled={lines.length < 2}
                onClick={() => setLines(lines.filter(line => line.key !== key))}><Trash2 size={14}/>移除</button>
            </div>
            {stale && <p className="text-[var(--warning)]">{reference(previous)} 已失效，请重新选择工件。</p>}
            <div className="production-grid">
              <label><span className="ds-label">工件</span>
                <select className="ds-select" name="partId" required defaultValue={stale ? '' : rule?.partId ?? (i === 0 ? seed : '') ?? ''}>
                  <option value="">选择已发布工件</option>
                  {available.map(p => <option value={p.id} key={p.id}>{reference(p)} · {p.spec.label}</option>)}
                </select></label>
              <Field title="目标区" name="destination" placeholder="如 料盒 B" defaultValue={rule?.destination} />
              <Triple label="放置坐标" names={axes} values={rule?.position} min={-10000} />
              <Field title="放置容差 (mm)" name="placeToleranceMm" {...tolerance} defaultValue={rule?.placeToleranceMm ?? 20} />
              <Field title="仿真夹爪最大开度 (mm)" name="gripperMaxWidthMm" type="number" min={20} max={150} step="any"
                defaultValue={rule?.gripperMaxWidthMm ?? 80} />
              <Field title="最低抓取评分（选填，0～1）" name="minScore" type="number" min={0} max={1} step="any"
                placeholder="沿用算法节点参数" defaultValue={rule?.minScore} required={false} />
            </div>
          </fieldset>;
        })}
        <button type="button" className="ds-btn ds-btn-secondary ds-btn-sm"
          disabled={lines.length >= Math.min(available.length, 50)}
          onClick={() => setLines([...lines, { key: next.current++ }])}><Plus size={15}/>添加规则</button>
      </>}
      <label className="block"><span className="ds-label">备注（选填）</span>
        <textarea className="ds-input" name="notes" maxLength={500} rows={2} defaultValue={original?.notes} /></label>
      <div className="flex gap-3 flex-wrap items-center">
        <button className="ds-btn ds-btn-primary" disabled={processing || (kind === 'workpieces' && !images.length) || (!!flowKey && !visual)}><Save size={16}/>保存草稿</button>
        <button className="ds-btn ds-btn-secondary" type="button" onClick={cancel}>取消</button>
        {kind === 'recipes' && <span className="production-muted">保存为 v{(base?.version ?? 0) + 1}</span>}
      </div>
      {lookupError && <p role="alert">{lookupError}</p>}
    </fieldset>
  </form>;
}
