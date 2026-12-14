import React, { useEffect, useState } from 'react';
import { Part, request, Entry, message } from './catalog';

export type Choice = {part: Part; images: string[]};
export const binding = (choices: Choice[]) => choices.map(({part,images}) => ({id:part.id,label:part.spec.label,images}));
export const labels = (choices: Choice[]) => choices.map(c=>c.part.spec.label).join(', ');

export function ClassPicker({title, value, change, exclude, disabled}: {
  title:string; value:string; change:(id:string)=>void; exclude?:string; disabled:boolean
}) {
  const [rows,setRows] = useState<Part[]>([]);
  const [hint,setHint] = useState('正在读取工件…');
  useEffect(()=>{
    request<Entry[]>('').then(items=>{
      const published=items.filter((p):p is Part=>p.kind==='workpieces' && p.status==='published');
      setRows(published);
      setHint(published.length ? title : '请先在工件库发布工件');
    }).catch(err=>setHint(message(err)));
  },[title]);
  return <select aria-label={title} disabled={disabled || !rows.length} className="ds-select min-w-0 w-full !p-2 !text-xs" value={value} onChange={e=>change(e.target.value)}>
    <option value="">{hint}</option>
    {rows.map(p=><option key={p.id} disabled={String(p.id)===exclude} value={p.id}>{p.name} · {p.spec.label}</option>)}
  </select>;
}

export function TrainingParts({value, change, disabled, references, training}: {
  value: Choice[]; change: (v:Choice[])=>void; disabled:boolean; references?:boolean; training?:boolean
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
    {value.map(({part,images},i)=><div key={part.id} className="space-y-1">
      <div className="flex gap-2 flex-wrap items-center">
        <span className="font-semibold break-all">{part.name} · {part.spec.label}</span>
        <button type="button" aria-label={'移除'+part.name} className="text-indigo-700" onClick={()=>change(value.filter(c=>c.part.id!==part.id))}>移除</button>
      </div>
      {references && <div className="flex gap-2 flex-wrap">
        {part.spec.images?.map((hash,index)=>{
          const checked=images.includes(hash);
          return <button key={hash} type="button" aria-pressed={checked} aria-label={part.name+'参考图 '+(index+1)}
            disabled={!checked && (count>=4 || value.some(c=>c.images.includes(hash)))}
            className={'relative rounded-lg overflow-hidden border-2 disabled:opacity-50 '+(checked?'border-indigo-600':'border-transparent')}
            onClick={()=>change(value.map((c,j)=>i===j?{part,images:checked?images.filter(h=>h!==hash):[...images,hash]}:c))}>
            <img className="w-16 h-12 object-cover" src={'/api/production/images/'+hash} alt="" />
            {checked && <span className="absolute top-0 right-0 bg-indigo-600 text-white px-1">✓</span>}
          </button>;
        })}
        {!part.spec.images?.length && <span>暂无参考图</span>}
      </div>}
    </div>)}
    {training && !!value.length && <p>只训练所选工件的同名 YOLO 标注，按当前模型匹配框类型。</p>}
    {references && !!value.length && <p>勾选参考图（{count}/4）。开始标注后，所选图片将随每轮发送给配置的模型服务。</p>}
  </fieldset>;
}
