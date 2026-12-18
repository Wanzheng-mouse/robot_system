import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Entry, Part, Recipe, Rule, message, reference, request, time } from './catalog';
import { useProductionLinks, type RunBinding } from './links';

interface Plan { runId: string; objectId: string; captureId?: string; hasTarget: boolean; endedAt: number; scene: { id: string }; production?: RunBinding }

export function RecipeTask({ delegated, recipe, parts, initialRun, initialPart, onCreated }: {
  delegated?: boolean;
  onCreated?: (id: number) => void;
  recipe: Recipe; parts: Part[]; initialRun?: string; initialPart?: number;
}) {
  const { go } = useProductionLinks();
  const [plans, setPlans] = useState<Plan[]>();
  const [run, setRun] = useState('');
  const [partId, setPartId] = useState(initialPart ?? 0);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [task, setTask] = useState<number>();
  const plan = plans?.find(p => p.runId === run);
  const part = parts.find(p => p.id === partId);
  const rule = recipe.spec.rules.find(r => r.partId === partId);
  const choices = plans?.filter(p => p.production?.recipeId === recipe.id && p.scene.id === recipe.spec.scene &&
    (!partId || p.production.partId === partId));
  async function load(exact?: string) {
    setBusy(true); setError(''); setRun(''); setConfirmed(false); setPlans(undefined);
    try {
      const query = new URLSearchParams({ mode: recipe.spec.mode, recipeId: String(recipe.id) });
      if (exact) query.set('runId', exact);
      const rows = await request<Plan[]>('/plans?' + query);
      setPlans(rows);
      const match = rows.find(p => p.runId === exact);
      if (match && (!initialPart || match.production?.partId === initialPart)) {
        setRun(match.runId); setPartId(match.production?.partId ?? initialPart ?? 0);
      } else if (exact) setError('来源计划已过期、不可消费或与当前规则不匹配，请重新验证。');
    }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  useEffect(() => { if (initialRun) void load(initialRun); }, [initialRun]);
  async function create() {
    if (!confirmed || !plan || !part || busy) return;
    setBusy(true); setError(''); setTask(undefined);
    try {
      const result = await request<{ id: number }>('/recipes/' + recipe.id + '/tasks',
        { runId: run, objectId: plan.objectId, partId, confirmed });
      setTask(result.id); setRun('');
      onCreated?.(result.id);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); setConfirmed(false); }
  }
  return <fieldset disabled={busy} className="production-section space-y-3 min-w-0">
    <div className="flex flex-wrap justify-between gap-2 items-center">
      <h3 className="font-bold">单件仿真任务</h3>
      <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => load()}>
        <RefreshCw size={14} className={busy ? 'animate-spin' : ''}/>{plans ? '刷新计划' : '选择验证计划'}</button>
    </div>
    <p className="production-muted">使用近 30 分钟的{recipe.spec.mode}结果。人工核对工件后创建待执行任务，启动前会再次校验计划。</p>
    <label className="block"><span className="ds-label">工件与去向</span>
      <select className="ds-select" value={partId} onChange={e => {
        setPartId(Number(e.target.value)); setConfirmed(false); setTask(undefined);
        setRun('');
      }}>
        <option value={0}>请选择规则</option>
        {recipe.spec.rules.map(r => {
          const p = parts.find(item => item.id === r.partId);
          return p && <option key={p.id} value={p.id}>{reference(p)} → {r.destination}</option>;
        })}
      </select></label>
    {part && rule && <div className="flex gap-2 flex-wrap items-center">
      <span>{recipe.spec.source} → {rule.destination} · [{rule.position.join(', ')}] mm</span>
      {!delegated && <button type="button" className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => go({tab:'monitor', binding:{ recipe, part }})}>去验证此规则</button>}
    </div>}
    {choices?.length === 0 && <p role="status">暂无可用计划。请由管理员或工程师完成{recipe.spec.mode}。</p>}
    {!!choices?.length && <>
      <label className="block"><span className="ds-label">验证计划</span>
        <select className="ds-select" value={run} onChange={e => {
          const bound = choices.find(p => p.runId === e.target.value)?.production;
          if (bound) setPartId(bound.partId);
          setRun(e.target.value); setConfirmed(false); setTask(undefined);
        }}>
          <option value="">请选择计划</option>
          {choices.map(p => <option key={p.runId} value={p.runId}>{p.production?.partName} · {time(p.endedAt)} · {p.objectId} · {p.runId}</option>)}
        </select></label>
      {plan && <p>{plan.hasTarget ? '观测目标 ' + plan.objectId : '无独立目标编号，按计划标识仿真对象'} · 采集 {plan.captureId || '—'} · 场景 {plan.scene.id} · 运行 {plan.runId}</p>}
      {plan && <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => go({tab:'trace', runId:plan.runId})}>核对计划溯源 →</button>}
      {plan && part && <label className="flex gap-2 items-center"><input type="checkbox" checked={confirmed}
        onChange={e => setConfirmed(e.target.checked)} />已核对目标 {plan.objectId} 对应 {part.name}（{part.spec.label}）</label>}
      <button disabled={!confirmed || busy} className="ds-btn ds-btn-primary ds-btn-sm" onClick={create}>创建待执行仿真任务</button>
    </>}
    {error && <p role="alert" className="text-[var(--danger)]">{error}</p>}
    {task && <div role="status">仿真任务 #{task} 已创建，尚未启动。
      <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => onCreated ? onCreated(task) : go({tab:'task', taskId:task})}>查看任务管理 →</button></div>}
  </fieldset>;
}

export function TaskRecipeSnapshot({ payload }: { payload: string }) {
  const { go } = useProductionLinks();
  let snapshot: { recipe: Recipe; part: Part; rule: Rule; confirmedBy: string };
  let runId: string;
  try {
    const data = JSON.parse(payload);
    snapshot = data.recipeSnapshot;
    runId = data.planRef?.runId;
  } catch { return null; }
  if (!snapshot?.recipe?.spec || !snapshot.part?.spec || !Array.isArray(snapshot.rule?.position)) return null;
  const { recipe, part, rule } = snapshot;
  return <section className="production-section text-sm break-all space-y-1">
    <h4 className="font-bold">工艺配方快照 · 仿真</h4>
    <p>{reference(recipe)} · {recipe.spec.mode} · 超时 {recipe.spec.timeoutSec} 秒</p>
    <p>{reference(part)}（{part.spec.label}） · {recipe.spec.source} → {rule.destination}</p>
    <p>放置点 [{rule.position.join(', ')}] mm · 抓取 / 放置容差 {part.spec.graspToleranceMm} / {rule.placeToleranceMm} mm</p>
    <p>运行 {runId} · 核对人 {snapshot.confirmedBy}</p>
    <div className="flex flex-wrap gap-2">
      <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => go({tab:'recipes',id:recipe.id,partId:part.id})}>查看配方版本</button>
      <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => go({tab:'workpieces',id:part.id})}>查看工件档案</button>
      {runId && <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={() => go({tab:'trace',runId})}>查看计划溯源</button>}
    </div>
  </section>;
}

export function TaskRecipePicker({ delegated, onOpenRecipes, onCreated }: { delegated?:boolean; onOpenRecipes: () => void; onCreated: (id:number) => void }) {
  const [rows, setRows] = useState<Entry[]>();
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => { request<Entry[]>('').then(setRows).catch(e => setError(message(e))); }, []);
  const recipes = rows?.filter((r): r is Recipe => r.kind === 'recipes' && r.status === 'published' && (!delegated || !!r.spec.allowOperator));
  const recipe = recipes?.find(r => r.id === selected);
  return <div className="space-y-3 text-sm break-words">
    <label className="block"><span className="ds-label">从工艺配方创建仿真任务</span>
      <select className="ds-select min-w-0" value={selected} onChange={e => setSelected(Number(e.target.value))}>
        <option value={0}>{error || (!rows ? '正在加载…' : recipes?.length ? '选择已发布配方' : '暂无已发布配方')}</option>
        {recipes?.map(r => <option value={r.id} key={r.id}>{reference(r)}</option>)}
      </select>
    </label>
    {recipe && <RecipeTask delegated={delegated} key={recipe.id} recipe={recipe} onCreated={onCreated} parts={rows!.filter((r): r is Part => r.kind === 'workpieces')}/>}
    <button className="ds-btn ds-btn-ghost ds-btn-sm" type="button" onClick={onOpenRecipes}>管理工艺配方 →</button>
  </div>;
}
