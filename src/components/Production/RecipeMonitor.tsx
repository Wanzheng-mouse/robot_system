import React, { useEffect, useRef, useState } from 'react';
import { Entry, message, reference, request, time } from './catalog';
import { Binding, useProductionLinks } from './links';
import type { GraspCaptureMeta, TaskMode } from '../../hooks/useMonitorLogic';

type Obs = { id: string; cameraKey: string; sampledAt: string; calibrationId: number; targetId?: string };
export function RecipeMonitor({ binding, busy, mode, change, setMode, primary, secondary, load, drawer, calibration, runId, onRun, canRun, mask, secondMask, onMask }: {
  mask: string; secondMask: string; onMask: (second: boolean, value: string) => void;
  onRun: () => void; canRun: boolean;
  binding?: Binding; busy: boolean; mode: TaskMode; change: (b?: Binding) => void;
  setMode: (mode: TaskMode) => void; primary?: GraspCaptureMeta | null; secondary?: GraspCaptureMeta | null;
  load: (id: string, second: boolean) => Promise<boolean>; drawer: () => void; calibration?: () => void; runId?: string;
}) {
  const { go } = useProductionLinks();
  const [rows, setRows] = useState<Entry[]>([]);
  const [captures, setCaptures] = useState<Obs[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [captureError, setCaptureError] = useState('');
  const boxes = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];
  const [previews, setPreviews] = useState<Record<string, { mask: string; src: string }>>({});
  const recipe = binding?.recipe;
  const part = binding?.part;
  const rule = recipe?.spec.rules.find(r => r.partId === part?.id);
  const vision = mode === '全流程自动';
  const multi = recipe?.spec.mode === '多视角计划验证';
  const key = binding ? binding.recipe.id + '/' + binding.part.id : '';
  const options: Binding[] = [];
  for (const r of rows) {
    if (r.kind !== 'recipes' || r.status !== 'published') continue;
    for (const line of r.spec.rules) {
      const p = rows.find(item => item.id === line.partId);
      if (p?.kind === 'workpieces') options.push({ recipe:r, part:p });
    }
  }
  function refresh() {
    setError('');
    request<Entry[]>('').then(setRows).catch(e => setError(message(e)));
    request<Obs[]>('/captures').then(setCaptures).catch(e => setCaptureError(message(e)));
  }
  useEffect(refresh, []);
  async function choose(second: boolean, id?: string) {
    setLoading(true); setCaptureError('');
    try {
      if (!id) {
        const response = await fetch('/api/vision/capture', {
          method:'POST', headers:{ 'Content-Type':'application/json' },
          body:JSON.stringify({ simulate:true, camera:{ index:0, type:'webcam' } })
        });
        const result = await response.json();
        if (!result.success || !result.data?.id) throw new Error(result.message || '生成仿真观测失败');
        id = result.data.id;
        refresh();
      }
      if (!await load(id!, second)) throw new Error('无法锁定该观测，请刷新后重新选择');
    } catch (e) { setCaptureError(message(e)); }
    finally { setLoading(false); }
  }
  async function segment(id: string, second: boolean, rect: string) {
    setLoading(true); setCaptureError(''); onMask(second, '');
    try {
      const box = rect.trim().split(/[,，\s]+/).map(Number);
      if (box.length !== 4 || box.some(x => !Number.isInteger(x) || x < 0) || box[2] <= box[0] || box[3] <= box[1])
        throw new Error('请按左、上、右、下输入目标框的四个像素坐标');
      const response = await fetch('/api/segment', {
        method:'POST', headers:{ 'Content-Type':'application/json' },
        body:JSON.stringify({ capture_id:id, box, method:'GrabCut', params:{ grabcut_iterations:2 } })
      });
      const result = await response.json();
      if (!response.ok || !result.maskArtifactId || result.mask_artifact?.captureId !== id)
        throw new Error(result.message || '未生成同帧掩膜，请检查目标框或重新选择观测');
      onMask(second, result.maskArtifactId);
      if (result.visual_summary?.startsWith('data:image/')) {
        setPreviews(prev => ({ ...prev, [second ? 'second' : 'primary']: { mask:result.maskArtifactId, src:result.visual_summary } }));
      }
    } catch (e) { setCaptureError(message(e)); }
    finally { setLoading(false); }
  }
  function observation(second: boolean) {
    const current = second ? secondary : primary;
    const preview = previews[second ? 'second' : 'primary'];
    const box = boxes[second ? 1 : 0];
    const name = second ? '第二视角' : '主视角';
    return <div className="flex min-w-0 items-center flex-wrap gap-2">
      <select aria-label={name + '观测'} className="ds-select !w-auto min-w-0 max-w-full flex-1 !p-2 !text-xs" value={current?.id || ''}
        onChange={e => void choose(second, e.target.value)}>
        <option disabled value="">{name} · 选择已标定 RGB-D 观测</option>
        {current && !captures.some(c => c.id === current.id) && <option value={current.id}>{name} · {current.id}</option>}
        {captures.filter(c => !second || c.id !== primary?.id).map(c => <option key={c.id} value={c.id}>
          {name} · {time(Date.parse(c.sampledAt))} · {c.cameraKey} · 标定 #{c.calibrationId} · {c.id}
        </option>)}
      </select>
      {!second && <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => void choose(false)}>生成仿真主视角</button>}
      {current && <div key={current.id} className="w-full flex flex-wrap items-center gap-2">
        <label>目标框（左上、右下 px）
          <input ref={box} className="ds-input !w-40 !p-2 !text-xs" aria-label={name+'目标框'} defaultValue={current.simulated && !second ? '260,200,382,322' : ''} placeholder="左,上,右,下"
            onChange={() => onMask(second, '')} />
        </label>
        <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => {
          void segment(current.id, second, box.current?.value || '');
        }}>分割{name}目标</button>
        <input aria-label={name+'掩膜'} className="ds-input min-w-0 !w-auto flex-1 !p-2 !text-xs" placeholder="分割或粘贴同帧掩膜 ID"
          value={second ? secondMask : mask} onChange={e => onMask(second, e.target.value)} />
        {preview && preview.mask === (second ? secondMask : mask) &&
          <img src={preview.src} alt={name+'分割结果'} className="max-w-full w-52 rounded-lg" />}
      </div>}
      {current && !current.calibrationId && <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={calibration}>缺少标定，前往标定中心 →</button>}
    </div>;
  }
  return <fieldset disabled={busy || loading} className="ds-card p-3 space-y-2 min-w-0 shrink-0 text-xs break-words">
    <div className="flex flex-wrap items-center gap-2">
      <strong>工艺配方</strong>
      <select aria-label="配方与工件规则" className="ds-select min-w-0 max-w-full flex-1 !w-auto !p-2 !text-xs" value={key}
        onChange={e => change(options.find(b => b.recipe.id + '/' + b.part.id === e.target.value))}>
        <option value="">独立算法测试</option>
        {recipe && part && !options.some(b => b.recipe.id === recipe.id && b.part.id === part.id) &&
          <option value={key}>{reference(recipe)} · {reference(part)}</option>}
        {options.map(b => <option key={b.recipe.id + '/' + b.part.id} value={b.recipe.id + '/' + b.part.id}>
          {reference(b.recipe)} · {reference(b.part)}
        </option>)}
      </select>
      <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={refresh}>刷新</button>
      <button className="ds-btn ds-btn-ghost ds-btn-sm"
        onClick={() => go({ tab:'recipes', id:recipe?.id, partId:part?.id, runId })}>{recipe ? '返回配方' : '管理配方'} →</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {recipe && part && rule && <>
      <div className="flex flex-wrap items-center gap-2">
        <span>{recipe.spec.source} → {rule.destination} · 标签 {part.spec.label} · 仿真开度上限 {rule.gripperMaxWidthMm ?? 80} mm · 最低抓取评分 {rule.minScore ?? '沿用节点'}</span>
        {recipe.spec.visualFlow && <button className={'ds-btn ds-btn-sm ' + (vision ? 'ds-btn-primary' : 'ds-btn-secondary')} onClick={() => setMode('全流程自动')}>按标签测试视觉 · {recipe.spec.visualFlow.name} v{recipe.spec.visualFlow.version}</button>}
        <button className={'ds-btn ds-btn-sm ' + (mode === recipe.spec.mode ? 'ds-btn-primary' : 'ds-btn-secondary')}
          onClick={() => setMode(recipe.spec.mode as TaskMode)}>{recipe.spec.mode}</button>
      </div>
      {vision ? <p>检测后只选择符合标签和置信度的候选。视觉测试不会把离线图片用作抓取观测。</p> :
        mode !== recipe.spec.mode ? <p role="alert">此节点不在配方验证范围内。请选择上方验证方式或切换为独立测试。</p> : <>
          {observation(false)}
          {multi && observation(true)}
          <p>每个视角需已标定的 RGB-D 观测和同帧掩膜。请核对工件身份。{multi && '第二视角请选择另一已标定机位对同一目标的观测。'}<button className="text-[var(--primary)] font-bold" onClick={drawer}>手动输入观测 →</button></p>
          {loading && <p role="status">正在处理观测，请稍候…</p>}
          {captureError && <p role="alert">{captureError}</p>}
        </>}
      <button className="ds-btn ds-btn-primary ds-btn-sm" disabled={!canRun} onClick={onRun}>{vision ? '运行配方视觉流' : '验证配方计划'}</button>
      {runId && <button className="ds-btn ds-btn-primary ds-btn-sm"
        onClick={() => go({tab:'recipes', id:recipe.id, partId:part.id, runId})}>带本次计划返回配方 →</button>}
    </>}
  </fieldset>;
}
