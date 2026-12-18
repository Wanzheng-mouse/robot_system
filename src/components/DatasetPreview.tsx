import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {MergedDatasetMeta} from '../hooks/useTrainingLogic';

type Item={file:string;source:string;missing?:boolean;invalid?:number;boxes:{id:number;points:number[]}[]};
type Preview={meta:MergedDatasetMeta;items:Item[]};
const color=(id:number)=>['#00d9fa','#ffb020','#f472b6','#87eb68','#b69aff'][id%5];

export default function DatasetPreview({name,close}:{name:string;close:()=>void}){
  const modal=useRef<HTMLDialogElement>(null);
  const [data,setData]=useState<Preview>();
  const [error,setError]=useState('');
  const [source,setSource]=useState('');
  const [category,setCategory]=useState('');
  const [index,setIndex]=useState(0);
  const [show,setShow]=useState(true);
  const [broken,setBroken]=useState('');
  const [retry,setRetry]=useState(0);
  const url='/api/training/datasets/'+encodeURIComponent(name)+'/preview';
  React.useLayoutEffect(()=>{
    const dialog=modal.current!;
    const trigger=document.activeElement;
    dialog.showModal();
    return ()=>{ dialog.close(); if(trigger instanceof HTMLElement) trigger.focus({preventScroll:true}); };
  },[]);
  useEffect(()=>{
    const abort=new AbortController();
    setError('');
    fetch(url,{signal:abort.signal}).then(async res=>{
      const body=await res.json();
      if(!res.ok || !body.items) throw Error(body.error || '无法读取数据集');
      if(!abort.signal.aborted) setData(body);
    }).catch(e=>{if(!abort.signal.aborted)setError(e.message);});
    return ()=>abort.abort();
  },[url,retry]);
  const items=data?.items.filter(i=>(!source || i.source===source) &&
    (!category || (category==='empty'?!i.boxes.length:i.boxes.some(b=>b.id===Number(category))))) ?? [];
  const current=items[index];
  const count=data?.items.reduce((n,i)=>n+i.boxes.length,0);
  const move=(step:number)=>setIndex(i=>Math.max(0,Math.min(items.length-1,i+step)));
  return createPortal(<dialog ref={modal} aria-labelledby="dataset-heading"
    onCancel={e=>{e.preventDefault();close();}}
    onKeyDown={e=>{
      if((e.target as HTMLElement).closest('select,input'))return;
      if(e.key==='ArrowLeft')move(-1);
      if(e.key==='ArrowRight')move(1);
    }}
    className="m-auto w-[min(960px,94vw)] max-h-[92vh] rounded-2xl p-0 bg-white text-slate-800 shadow-xl backdrop:bg-slate-950/50 text-sm overflow-y-auto">
    <header className="sticky top-0 z-10 bg-white border-b px-4 py-3 flex items-center gap-3">
      <h2 id="dataset-heading" className="font-bold truncate flex-1">合成数据集 · {name}</h2>
      <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={close}>关闭</button>
    </header>
    <div className="p-4 space-y-3">
      {error ? <p role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>重试</button></p> : !data ? '正在读取图片和标注…' : <>
        <div className="flex flex-wrap items-center gap-3">
          <strong>{data.items.length} 张图 · {count} 个框 · {data.meta.box_format.toUpperCase()}</strong>
          {data.meta.class_names.map((label,id)=><span key={id} className="break-all">
            <i className="inline-block w-3 h-3 rounded-sm mr-1" style={{background:color(id)}}/>
            {label} {data.meta.class_counts?.[label] ?? 0}
          </span>)}
        </div>
        {(data.meta.total_images!==data.items.length || data.meta.total_boxes!==count) &&
          <p role="alert">实际文件与合成记录不一致，原记录为 {data.meta.total_images} 图、{data.meta.total_boxes} 框。</p>}
        <div className="flex flex-wrap gap-2 items-center">
          <select aria-label="来源批次" className="ds-select !w-auto max-w-full" value={source} onChange={e=>{setSource(e.target.value);setIndex(0);}}>
            <option value="">全部来源</option>
            {data.meta.source_batches.map(s=><option key={s}>{s}</option>)}
          </select>
          <select aria-label="标注类别" className="ds-select !w-auto max-w-full" value={category} onChange={e=>{setCategory(e.target.value);setIndex(0);}}>
            <option value="">全部类别</option>
            {data.meta.class_names.map((s,id)=><option key={id} value={id}>{s}</option>)}
            <option value="empty">无有效标注</option>
          </select>
          <label className="flex gap-1 items-center"><input type="checkbox" checked={show} onChange={e=>setShow(e.target.checked)}/>显示标注框</label>
        </div>
        {!current ? <p>没有符合条件的图片</p> : <>
          <div className="flex items-center justify-center bg-slate-900 rounded-xl min-h-40 overflow-hidden">
            {broken===current.file ? <p role="alert" className="text-white">图片无法加载</p> :
              <div className="relative max-w-full">
                <img key={current.file} src={url+'/image/'+encodeURIComponent(current.file)} alt={current.file}
                  onError={()=>setBroken(current.file)} className="block max-h-[45vh] max-w-full w-auto"/>
                {show && <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-label="标注框">
                  {current.boxes.map((b,i)=><polygon key={i} points={b.points.join(' ')} fill="none" stroke={color(b.id)}
                    strokeWidth="2" vectorEffect="non-scaling-stroke"><title>{data.meta.class_names[b.id]}</title></polygon>)}
                </svg>}
              </div>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={()=>move(-1)} disabled={!index}>上一张</button>
            <span>{index+1} / {items.length}</span>
            <button className="ds-btn ds-btn-secondary ds-btn-sm" onClick={()=>move(1)} disabled={index===items.length-1}>下一张</button>
            <span>{current.boxes.length} 个框 {current.missing?'· 缺少标注文件':current.invalid?'· 无效标注 '+current.invalid:''}</span>
          </div>
          <select className="ds-select w-full min-w-0" aria-label="图片文件" value={index} onChange={e=>setIndex(Number(e.target.value))}>
            {items.map((item,i)=><option key={item.file} value={i}>{item.file}</option>)}
          </select>
        </>}
      </>}
    </div>
  </dialog>,document.body);
}
