import React, { useRef, useState } from 'react';

import { Crop } from 'lucide-react';
import { ImageCrop, type Region } from './ImageCrop';

const src = (id: string) => id.startsWith('data:image/') ? id : '/api/production/images/' + id;

async function photo(file: File) {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024)
    throw Error('请选择 10 MB 以内的 JPG、PNG 或 WebP 图片');
  const bitmap = await createImageBitmap(file);
  try {
    return encode(bitmap, { x: 0, y: 0, w: bitmap.width, h: bitmap.height });
  } finally { bitmap.close(); }
}

function encode(bitmap: CanvasImageSource, { x, y, w, h }: Region) {
    const scale = Math.min(1, 1600 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,x,y,w,h,0,0,canvas.width,canvas.height);
    const data = canvas.toDataURL('image/jpeg', 0.88);
    if (!data.startsWith('data:image/jpeg') || data.length > 4200000) throw Error('图片过大，请缩小后重试');
    return data;
}

interface Props {
  images: string[];
  change?: (next: string[]) => void;
  processing?: boolean;
  setProcessing?: (value: boolean) => void;
}

export function ImageGallery({ images, change, processing, setProcessing }: Props) {
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const [cropping, setCropping] = useState(false);
  const originals = useRef(new Map<string, File>());
  const picker = useRef<HTMLInputElement>(null);
  const current = images.includes(selected) ? selected : images[0];
  const index = images.indexOf(current);
  const rest = images.filter(id => id !== current);
  async function add(files: File[]) {
    if (!files.length || processing || !change) return;
    if (images.length + files.length > 5) return setError('最多 5 张，还可添加 ' + (5 - images.length) + ' 张');
    setProcessing?.(true); setError('');
    try {
      const list = images.slice();
      for (const file of files) {
        const data = await photo(file);
        if (list.includes(data)) throw Error('请勿重复添加同一张示意图');
        list.push(data);
      }
      files.forEach((file, i) => originals.current.set(list[images.length + i], file));
      change(list);
      select(list[images.length]);
    } catch (e) { setError(e instanceof DOMException ? '图片无法读取，请更换文件' : (e as Error).message); }
    finally { setProcessing?.(false); }
  }
  if (!change && current) return <div className="wp-photo">
    <a target="_blank" rel="noopener noreferrer" title="查看大图" href={src(current)}>
      <img src={src(current)} alt={'工件示意图 ' + (index+1)} />
    </a>
    {images.length > 1 && <div>{images.map((id,i) => <button key={i} type="button"
      aria-label={'查看示意图 ' + (i+1)} aria-pressed={i === index} onClick={() => select(id)}>
      <img src={src(id)} alt="" /></button>)}</div>}
  </div>;
  return <fieldset disabled={processing} className="production-section min-w-0 space-y-3">
    <div className="flex items-center justify-between flex-wrap gap-2">
      <strong>工件示意图 · {images.length} / 5</strong>
      {change && <>
        <input hidden type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="选择工件示意图" ref={picker}
          onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void add(files); }} />
        <button type="button" className="ds-btn ds-btn-secondary ds-btn-sm" disabled={images.length >= 5}
          onClick={() => picker.current?.click()}>{processing ? '正在处理…' : '添加图片'}</button>
      </>}
    </div>
    {change && <p className="production-muted">1–5 张 · JPG / PNG / WebP · ≤10 MB/张</p>}
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {current && <>
      <img className="w-full h-48 object-contain bg-white rounded-xl" src={src(current)} alt={'工件示意图 ' + (index + 1)} />
      <div className="flex gap-2 flex-wrap">
        {images.map((id,i) => <button key={i} type="button" aria-label={'查看示意图 ' + (i + 1)}
          aria-pressed={i === index} onClick={() => select(id)}
          className={'rounded-lg overflow-hidden border-2 bg-white ' + (i === index ? 'border-indigo-500' : 'border-transparent')}>
          <img className="w-14 h-14 object-contain" src={src(id)} alt="" />
        </button>)}
      </div>
      <div className="flex gap-2 items-center flex-wrap text-xs">
        <span>{index === 0 ? '封面' : '示意图 ' + (index + 1)} · {index + 1} / {images.length}</span>
        {change ? <>
          <button type="button" className="ds-btn ds-btn-secondary ds-btn-sm"
            onClick={() => { setError(''); setCropping(true); }}><Crop size={14}/>裁剪</button>
          {cropping && <ImageCrop source={originals.current.get(current) ?? src(current)}
            cancel={() => setCropping(false)}
            apply={(image, region) => {
              const data = encode(image, region);
              if (rest.includes(data)) throw Error('裁剪结果与已有示意图重复');
              originals.current.delete(current);
              change(images.map((id, i) => i === index ? data : id));
              select(data);
              setCropping(false);
            }} />}
          {index > 0 && <button type="button" className="ds-btn ds-btn-secondary ds-btn-sm"
            onClick={() => change([current,...rest])}>设为封面</button>}
          <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => {
            originals.current.delete(current);
            setError(''); select(rest[Math.min(index, rest.length - 1)] ?? ''); change(rest);
          }}>移除图片</button>
        </> : <a className="text-indigo-600" target="_blank" rel="noopener noreferrer" href={src(current)}>查看大图 ↗</a>}
      </div>
    </>}
  </fieldset>;
}
