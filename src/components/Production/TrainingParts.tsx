import React, { useEffect, useState } from 'react';
import type { TrainingBatch } from '../../hooks/useTrainingLogic';
import { Part, request, Entry, message } from './catalog';

export type Choice = {part: Part; images: string[]};
export const binding = (choices: Choice[]) => choices.map(({part,images}) => ({id:part.id,label:part.spec.label,images}));
export const labels = (choices: Choice[]) => choices.map(c=>c.part.spec.label).join(', ');

// Keep reference-image choices across status polls, but never carry them to another batch.
export function useBatchTargets(batch: TrainingBatch | null) {
  const key = JSON.stringify([batch?.folder,batch?.targetParts?.map(p=>p.id),batch?.missingTargets]);
  const [state,setState] = useState<{key:string; choices:Choice[]}>();
  const choices = state?.key===key ? state.choices :
    (batch?.missingTargets ? [] : (batch?.targetParts ?? []).map(part=>({part,images:[] as string[]})));
  useEffect(()=>{ setState(prev=>prev?.key===key ? prev : undefined); },[key]);
  return [choices,(next:Choice[])=>setState({key,choices:next})] as const;
}

export function BatchTargets({batch,saved}:{batch:TrainingBatch;saved:(message:string)=>Promise<void>}) {
  const grouped=!!batch.classGroups?.length;
  const [rows,setRows]=useState<Part[]>([]);
  const [ids,setIds]=useState(()=>batch.targetParts?.map(p=>p.id) ?? []);
  const [extra,setExtra]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  useEffect(()=>{
    request<Entry[]>('').then(items=>setRows(items.filter((p):p is Part=>
      p.kind==='workpieces' && p.status==='published'))).catch(e=>setError(message(e))).finally(()=>setLoading(false));
  },[]);
  const selected=ids.map(id=>rows.find(p=>p.id===id)).filter((p):p is Part=>!!p);
  const original=batch.targetParts ?? [];
  const canSplit=grouped || (ids.length===1 && !batch.missingTargets &&
    (!original.length || (original.length===1 && original[0].id===ids[0])));
  async function submit(files?:FileList) {
    setError(''); setBusy(true);
    try {
      let response:Response;
      if (files) {
        const data=new FormData();
        for(const file of Array.from(files)) data.append('images',file);
        const params=new URLSearchParams({targetFolder:batch.folder,partId:extra});
        if(!grouped) params.set('basePartId',String(ids[0]));
        response=await fetch('/api/training/upload-class?'+params,{method:'POST',body:data});
      } else {
        response=await fetch('/api/training/batch-targets/'+encodeURIComponent(batch.folder),{
          method:'PUT',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({workpieces:selected.map(p=>({id:p.id,label:p.spec.label}))})
        });
      }
      const result=await response.json();
      if(!response.ok || !result.success) throw new Error(result.error || result.message || '保存失败');
      await saved(result.message || (selected.length ? '已保存 '+selected.length+' 个目标类别' : '已清空目标类别'));
    } catch(e) {setError(message(e));}
    finally {setBusy(false);}
  }
  return <fieldset disabled={loading || busy} className="min-w-0 px-2.5 py-2 border-t border-indigo-100 space-y-2 text-xs">
    {!grouped && <>
      <div className="flex justify-between text-indigo-700 font-semibold">
        <span>已发布工件 · 可多选</span><span>已选 {selected.length}</span>
      </div>
      {loading ? <p>读取中…</p> : !rows.length && !error && <p>请先在工件库发布工件</p>}
      <div className="max-h-40 overflow-y-auto space-y-1">
        {rows.map(p=>{
          const checked=ids.includes(p.id);
          return <label key={p.id} className={'flex items-center gap-2 rounded-lg px-2 py-2 cursor-pointer break-all '+(checked?'bg-indigo-100 text-indigo-800':'bg-white')}>
            <input type="checkbox" checked={checked} className="accent-indigo-600 shrink-0"
              disabled={!checked && selected.some(s=>s.spec.label.toLowerCase()===p.spec.label.toLowerCase())}
              onChange={()=>{setExtra('');setIds(checked?ids.filter(id=>id!==p.id):[...ids,p.id]);}}/>
            {p.name} · {p.spec.label}
          </label>;
        })}
      </div>
      {(batch.missingTargets || (!loading && ids.length!==selected.length)) && <p role="alert">部分工件已失效，请核对后保存。</p>}
      <button type="button" className="ds-btn ds-btn-primary ds-btn-sm w-full"
        disabled={!!error && !rows.length || (!selected.length && !original.length && !batch.missingTargets)}
        onClick={()=>submit()}>{busy?'保存中…':!selected.length && (original.length || batch.missingTargets)?'清空类别':'保存类别'}</button>
    </>}
    <details open={grouped || undefined}>
      <summary className="cursor-pointer text-indigo-700">追加单类图片（可选）</summary>
      {!canSplit ? <p className="pt-2">仅单类别原图可拆分子组。混合图片直接保存类别即可。</p> : <div className="space-y-2 pt-2">
        {!grouped && <p>仅适用于原图全部属于同一类别的批次。</p>}
        <select aria-label="追加图片所属工件" className="ds-select min-w-0 w-full !p-2 !text-xs"
          value={extra} onChange={e=>setExtra(e.target.value)}>
          <option value="">选择已发布工件</option>
          {rows.filter(p=>grouped || !ids.includes(p.id)).map(p=><option key={p.id} value={p.id}>{p.name} · {p.spec.label}</option>)}
        </select>
        <input type="file" aria-label="选图上传" className="w-full text-xs" accept="image/jpeg,image/png,image/bmp,image/webp"
          multiple disabled={!extra} onChange={e=>{if(e.target.files?.length) void submit(e.target.files);e.target.value='';}}/>
      </div>}
    </details>
    {error && <p role="alert" className="text-rose-600 break-words">{error}</p>}
  </fieldset>;
}

export function TrainingParts({value, change, disabled, references, training, mosaic, setMosaic}: {
  value: Choice[]; change: (v:Choice[])=>void; disabled:boolean; references?:boolean; mosaic?:boolean; setMosaic?:(on:boolean)=>void; training?:boolean
}) {
  const [rows,setRows] = useState<Part[]>([]);
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(false);
  const count = value.reduce((n,c)=>n+c.images.length,0);
  async function load() {
    setLoading(true); setError('');
    try {
      const items = await request<Entry[]>('');
      setRows(items.filter((p):p is Part=>p.kind==='workpieces' && p.status==='published'));
    } catch(err) {setError(message(err));}
    finally {setLoading(false);}
  }
  useEffect(()=>{void load();},[]);
  return <fieldset className="min-w-0 space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 text-xs" disabled={disabled}>
    <div className="flex flex-wrap gap-2 items-center">
      <strong>工件库</strong>
      <select aria-label="从工件库选择目标" className="ds-select min-w-0 flex-1 !w-auto !p-2 !text-xs" value="" disabled={loading}
        onChange={event=>{
          const part=rows.find(p=>p.id===Number(event.target.value));
          if(part) change([...value,{part,images:[]}]);
        }}>
        <option value="" disabled>{loading?'读取中…':!rows.length?'请先发布工件':value.length?'添加目标…':'选择已发布工件'}</option>
        {rows.map(p=><option key={p.id} value={p.id} disabled={value.some(c=>c.part.spec.label.toLowerCase()===p.spec.label.toLowerCase())}>
          {p.name} · {p.spec.label}
        </option>)}
      </select>
      <button type="button" disabled={loading} onClick={load}>刷新</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {references && !!value.length && setMosaic && <div className="flex flex-wrap gap-2 items-center">
      <label className="flex items-center gap-2 font-semibold text-indigo-700">
        <input type="checkbox" checked={!!mosaic} disabled={count>4} className="accent-indigo-600"
          onChange={e=>setMosaic(e.target.checked)}/>拼接参考图
      </label>
      <span>{count}/{mosaic?16:4} 张{mosaic && count>0?' → 1 张参考图':''}</span>
      {!!count && <button type="button" className="ml-auto text-indigo-700"
        onClick={()=>change(value.map(c=>({...c,images:[]})))}>清空选择</button>}
    </div>}
    {value.map(({part,images},i)=><div key={part.id} className="space-y-1">
      <div className="flex gap-2 flex-wrap items-center">
        <span className="font-semibold break-all">{part.name} · {part.spec.label}</span>
        <button type="button" aria-label={'移除'+part.name} className="text-indigo-700" onClick={()=>change(value.filter(c=>c.part.id!==part.id))}>移除</button>
      </div>
      {references && <div className="flex gap-2 flex-wrap">
        {part.spec.images?.map((hash,index)=>{
          const checked=images.includes(hash);
          return <button key={hash} type="button" aria-pressed={checked} aria-label={part.name+'参考图 '+(index+1)}
            disabled={!checked && (count>=(mosaic?16:4) || value.some(c=>c.images.includes(hash)))}
            className={'relative rounded-lg overflow-hidden border-2 disabled:opacity-50 '+(checked?'border-indigo-600':'border-transparent')}
            onClick={()=>change(value.map((c,j)=>i===j?{part,images:checked?images.filter(h=>h!==hash):[...images,hash]}:c))}>
            <img className="w-16 h-12 object-contain" src={'/api/production/images/'+hash} alt="" />
            {checked && <span className="absolute top-0 right-0 bg-indigo-600 text-white px-1">✓</span>}
          </button>;
        })}
        {!part.spec.images?.length && <span>暂无参考图</span>}
      </div>}
    </div>)}
    {training && !!value.length && <p>只训练所选工件的同名 YOLO 标注，按当前模型匹配框类型。</p>}
    {references && !!value.length && <p>{mosaic && count>1 && <span className="block mb-1 text-indigo-700">拼图预览 · 每轮最多标注 4 张</span>}
      {mosaic && count>1 && <span className="grid gap-1 mb-2 max-w-sm" style={{gridTemplateColumns:'repeat('+Math.ceil(Math.sqrt(count))+', minmax(0,1fr))'}}>
        {value.flatMap(c=>c.images.map(hash=>({hash,label:c.part.spec.label}))).map(({hash,label},i)=>
          <span key={hash} className="bg-white rounded overflow-hidden">
            <img className="w-full aspect-square object-contain" src={'/api/production/images/'+hash} alt={label}/>
            <span className="block text-center break-all">{i+1} · {label}</span>
          </span>)}
      </span>}
      {count>4?'取消部分选择至 4 张以内可关闭拼接。 ':''}所选示意图将随每轮发送给模型，仅作参考。</p>}
  </fieldset>;
}
