import React,{useMemo,useState} from 'react';
import type {TrainingBatch} from '../hooks/useTrainingLogic';
import {createPortal} from 'react-dom';
import {useDialogFocus} from '../hooks/useDialogFocus';

export type RoundImage={rel_path:string;debug_file:string;box_count?:number;status?:string};
type Progress={completed_rounds?:RoundImage[][];preview_run?:string;current:number;total:number;
  current_round:number;total_rounds:number;round_size:number;phase:string};

// Pre-upgrade workers expose only the processed count. Reconstruct only full, non-resumed runs.
function legacyRounds(batch:TrainingBatch,p:Progress):RoundImage[][] {
  const size=p.round_size;
  if(!size || !p.total || p.total_rounds!==Math.ceil(p.total/size) ||
    p.current!==Math.min(p.total,(p.current_round-1)*size) && p.current!==p.total) return [];
  const files=batch.images.map(i=>i.subgroup?i.subgroup+'/'+i.name:i.name)
    .filter(s=>!s.startsWith('_')).sort((a,b)=>a.toLowerCase()<b.toLowerCase()?-1:1);
  if(files.length!==p.total) return [];
  const done=p.current===p.total?p.total_rounds:Math.floor(p.current/size);
  return Array.from({length:done},(_,i)=>files.slice(i*size,(i+1)*size).map(rel_path=>({
    rel_path,debug_file:rel_path.replace(/[^a-zA-Z0-9._-]/gu,'_')+'.jpg'
  })));
}

export default function VlmRoundPreview({batch,progress}:{batch:TrainingBatch;progress:Progress}){
  const rounds=useMemo(()=>progress.completed_rounds ?? legacyRounds(batch,progress),[batch,progress]);
  const [chosen,setChosen]=useState<number|null>(null);
  const [index,setIndex]=useState<number|null>(null);
  const [broken,setBroken]=useState('');
  const active=Math.min(chosen ?? rounds.length-1,rounds.length-1);
  const round=rounds[active];
  const item=index===null?null:round?.[index];
  const close=()=>setIndex(null);
  const dialog=useDialogFocus<HTMLDivElement>(!!item,close);
  if(!round?.length)return null;
  const switchRound=(n:number)=>{
    setChosen(n);setBroken('');
    if(index!==null)setIndex(0);
  };
  const navigate=(step:number)=>{
    const next=(index??0)+step;
    if(next>=0 && next<round.length)setIndex(next);
    else if(rounds[active+step]){
      setChosen(active+step);
      setIndex(step>0?0:rounds[active-1].length-1);
    }
  };
  const picker=<select className="ds-select !w-auto !py-1 !text-xs" aria-label="已完成轮次"
    value={active} onChange={e=>switchRound(Number(e.target.value))}>
    {rounds.map((_,i)=><option key={i} value={i}>第 {i+1} 轮</option>)}
  </select>;
  const button='ds-btn ds-btn-secondary ds-btn-sm';
  return <section className="rounded-xl border border-violet-200 bg-white p-3 text-xs">
    <div className="flex items-center gap-2 flex-wrap">
      <strong>已完成 {rounds.length} 轮</strong>{picker}
      <button className={button} disabled={active===0} onClick={()=>switchRound(active-1)}>上一轮</button>
      <button className={button} disabled={active===rounds.length-1} onClick={()=>switchRound(active+1)}>下一轮</button>
      {chosen!==null && <button className="text-violet-700" onClick={()=>setChosen(null)}>跟随最新</button>}
      <button className="ds-btn ds-btn-primary ds-btn-sm" onClick={()=>{setChosen(active);setIndex(0);}}>查看本轮结果</button>
    </div>
    {item && index!==null && createPortal(<div className="fixed inset-0 z-[130] bg-black/70 flex items-center justify-center p-3"
      onClick={e=>{if(e.target===e.currentTarget)close();}}>
      <div role="dialog" aria-modal="true" aria-label="分轮标注结果" ref={dialog}
        className="w-full max-w-3xl rounded-xl bg-white p-4 space-y-3 text-sm max-h-[92vh] overflow-auto"
        onKeyDown={e=>{
          if((e.target as HTMLElement).tagName==='SELECT')return;
          if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();navigate(e.key==='ArrowLeft'?-1:1);}
        }}>
        <div className="flex items-center gap-3 flex-wrap">{picker}
          <span>{index+1} / {round.length}</span>
          <span>{item.status==='failed'?'本图处理失败':item.box_count===0?'未检出目标':item.box_count!=null?item.box_count+' 个框':''}</span>
          <button data-dialog-close className={button+' ml-auto'} onClick={close}>关闭</button>
        </div>
        <p className="truncate" title={item.rel_path}>{item.rel_path}</p>
        <div className="flex items-center justify-center bg-slate-900 rounded-lg h-[52vh]">
          {!item.debug_file || broken===item.rel_path ? <p className="text-white">本图暂无预览
            {item.debug_file && <button className="ml-3 underline" onClick={()=>setBroken('')}>重试</button>}</p> :
            <img key={item.rel_path} className="max-h-full max-w-full object-contain" alt={item.rel_path}
              src={'/api/training/vlm/debug/'+encodeURIComponent(batch.folder)+'/'+encodeURIComponent(item.debug_file)}
              onError={()=>setBroken(item.rel_path)}/>}
        </div>
        <div className="flex items-center justify-center gap-3">
          <button className={button} disabled={!active && !index} onClick={()=>navigate(-1)}>上一张</button>
          <button className={button} disabled={active===rounds.length-1 && index===round.length-1} onClick={()=>navigate(1)}>下一张</button>
        </div>
      </div>
    </div>,document.body)}
  </section>;
}
