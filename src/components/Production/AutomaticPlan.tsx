import React, { useEffect, useState } from 'react';
import { Recipe, message, request, time } from './catalog';
import { useProductionLinks } from './links';

type Observation = {id:string; cameraKey:string; sampledAt:string; targetId?:string};
type Result = {status:string; stage?:string; reason?:string; partId?:number; part?:string; destination?:string;
  confidence?:number; planRef?:{waypointCount:number}};
const stages:Record<string,string> = {detect:'检测',select:'匹配规则',segment:'分割',pose:'位姿估计',
  grasp_plan:'抓取规划',ik:'逆解',path_plan:'路径验证',view_align:'视角对齐',view_match:'视角匹配',pose_refine:'位姿优化'};

export function AutomaticPlan({recipe,canReview}:{recipe:Recipe;canReview:boolean}) {
  const {go}=useProductionLinks();
  const multi=recipe.spec.mode==='多视角计划验证';
  const [captures,setCaptures]=useState<Observation[]>([]);
  const [first,setFirst]=useState('');
  const [second,setSecond]=useState('');
  const [run,setRun]=useState('');
  const [result,setResult]=useState<Result>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  function reset() { setRun(''); setResult(undefined); setError(''); }
  async function refresh() {
    reset(); setBusy(true); setFirst(''); setSecond('');
    try { setCaptures(await request<Observation[]>('/captures')); }
    catch(e) { setCaptures([]); setError(message(e)); }
    finally { setBusy(false); }
  }
  useEffect(()=>{ void refresh(); },[]);
  async function start() {
    reset(); setBusy(true);
    try {
      const data=await request<{runId:string}>('/recipes/'+recipe.id+'/auto-plan',
        {captureId:first,...(multi?{secondCaptureId:second}:{})});
      setRun(data.runId);
    } catch(e) { setError(message(e)); setBusy(false); }
  }
  useEffect(()=>{
    if (!run) return;
    let stopped=false, timer:number;
    async function poll() {
      try {
        const data=await request<Result>('/auto-plans/'+run);
        if (stopped) return;
        setResult(data);
        if (data.status==='running') { timer=window.setTimeout(poll,900); return; }
        if (!data.planRef) setError(data.reason || '验证未通过，请查看本轮溯源');
      } catch(e) { if (!stopped) setError(message(e)); }
      if (!stopped) setBusy(false);
    }
    void poll();
    return ()=>{ stopped=true; window.clearTimeout(timer); };
  },[run]);
  const primary=captures.find(c=>c.id===first);
  const picker=(other:boolean)=><select disabled={busy} className="ds-select min-w-0 !w-full"
    aria-label={other?'第二视角':'主视角'} value={other?second:first} onChange={e=>{
      reset(); setSecond(other?e.target.value:''); if (!other) setFirst(e.target.value);
    }}>
    <option value="">{other?'选择同目标第二视角':'选择已标定 RGB-D 观测'}</option>
    {captures.filter(c=>!other || (c.cameraKey!==primary?.cameraKey && c.targetId && c.targetId===primary?.targetId))
      .map(c=><option key={c.id} value={c.id}>{c.cameraKey} · {time(Date.parse(c.sampledAt))} · {c.id}</option>)}
  </select>;
  return <section className="production-section space-y-2 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>单轮自动验证</strong>
      <button className="ds-btn ds-btn-ghost ds-btn-sm" disabled={busy} onClick={refresh}>刷新观测</button>
    </div>
    <p className="production-muted">{recipe.spec.visualFlow?.name || '内置自动流程 · 置信度优先 · GrabCut'} · 仅规划</p>
    {captures.length ? <>{picker(false)}{multi && picker(true)}</> :
      !busy && !error && <p>暂无有效观测，请先完成标定并采集 RGB-D。</p>}
    <div className="flex flex-wrap items-center gap-2">
      <button className="ds-btn ds-btn-primary ds-btn-sm" disabled={busy || !first || (multi && !second)} onClick={start}>
        {busy && first ? (stages[result?.stage || ''] || '验证')+'中…' : '自动识别并规划'}
      </button>
      {canReview && result?.planRef && <button className="ds-btn ds-btn-secondary ds-btn-sm"
        onClick={()=>go({tab:'recipes',id:recipe.id,partId:result.partId,runId:run})}>带入任务确认</button>}
      {run && <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={()=>go({tab:'trace',runId:run})}>本轮溯源</button>}
    </div>
    <div role="status" className="break-words">
      {result?.part && <p>{result.part} → {result.destination} · 置信度 {((result.confidence || 0)*100).toFixed(1)}%</p>}
      {result?.planRef && <p>计划已验证 · {result.planRef.waypointCount} 个路径点</p>}
    </div>
    {error && <p role="alert" className="text-rose-600 break-words">{error}</p>}
  </section>;
}
