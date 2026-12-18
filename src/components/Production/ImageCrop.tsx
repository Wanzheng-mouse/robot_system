import React, { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type Region = { x: number; y: number; w: number; h: number };
const full = { x: 0, y: 0, w: 1, h: 1 };
const clamp = (v: number, max = 1) => Math.max(0, Math.min(max, v));
const move = (r: Region, dx: number, dy: number) =>
  ({ ...r, x: clamp(r.x + dx, 1 - r.w), y: clamp(r.y + dy, 1 - r.h) });

export function ImageCrop({ source, cancel, apply }: {
  source: File | string;
  cancel: () => void;
  apply: (image: HTMLImageElement, region: Region) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: Region; moving: boolean }>();
  const [box, setBox] = useState(full);
  const [size, setSize] = useState([0, 0]);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const trigger = document.activeElement;
    const el = dialog.current!;
    const url = typeof source === 'string' ? source : URL.createObjectURL(source);
    image.current!.src = url;
    el.showModal();
    return () => {
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
      if (typeof source !== 'string') URL.revokeObjectURL(url);
    };
  }, [source]);

  function point(e: React.PointerEvent) {
    const rect = image.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - rect.left) / rect.width), y: clamp((e.clientY - rect.top) / rect.height) };
  }
  function start(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || !size[0] || drag.current) return;
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    const handle = (e.target as HTMLElement).dataset.corner;
    const moving = (e.target as HTMLElement).dataset.move !== undefined && (box.w < 1 || box.h < 1);
    const origin = handle ? {
      x: box.x + (handle.includes('l') ? box.w : 0),
      y: box.y + (handle.includes('t') ? box.h : 0),
    } : point(e);
    drag.current = { id: e.pointerId, ...origin, moving, start: box };
  }
  function update(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const { x, y } = point(e);
    const w = Math.abs(x - d.x), h = Math.abs(y - d.y);
    if (d.moving) setBox(move(d.start, x - d.x, y - d.y));
    else if (w * size[0] >= 1 && h * size[1] >= 1)
      setBox({ x: Math.min(d.x, x), y: Math.min(d.y, y), w, h });
  }
  const pixels = {
    x: Math.round(box.x * size[0]), y: Math.round(box.y * size[1]),
    w: Math.round(box.w * size[0]), h: Math.round(box.h * size[1]),
  };
  pixels.w = Math.min(size[0] - pixels.x, pixels.w);
  pixels.h = Math.min(size[1] - pixels.y, pixels.h);
  return createPortal(<dialog ref={dialog} aria-label="裁剪示意图" onCancel={cancel}
    onKeyDown={e => e.stopPropagation()}
    className="m-auto rounded-2xl bg-white shadow-2xl backdrop:bg-slate-950/60"
    style={{ width: 'min(92vw, 860px)', maxHeight: '94dvh', padding: 18 }}>
    <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
      <strong>裁剪示意图</strong>
      <span className="text-xs text-slate-500">拖动框选 · 拖动四角调整 · 方向键移动 · Shift + 方向键缩放</span>
    </div>
    <div className="flex items-center justify-center overflow-hidden rounded-xl bg-slate-900">
      <div className="relative touch-none select-none cursor-crosshair focus-visible:outline-indigo-400"
        tabIndex={0} aria-label="裁剪区域，按住 Shift 和方向键调整大小"
        onPointerDown={start} onPointerMove={update}
        onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) drag.current = undefined; }}
        onKeyDown={e => {
          const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
          const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
          if (!dx && !dy) return;
          e.preventDefault();
          setBox(r => e.shiftKey ? { ...r,
            w: Math.min(1 - r.x, Math.max(.01, r.w + dx * .01)),
            h: Math.min(1 - r.y, Math.max(.01, r.h + dy * .01)),
          } : move(r, dx * .01, dy * .01));
        }}>
        <img ref={image} alt="待裁剪示意图" draggable={false} className="block pointer-events-none bg-white"
          style={{ maxHeight: 'min(61dvh, 600px)', maxWidth: '100%', width: 'auto' }}
          onLoad={e => setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])}
          onError={() => setError('图片读取失败，请重新选择图片')} />
        {!!size[0] && <div data-move="" className="absolute overflow-hidden"
          style={{ left: box.x * 100 + '%', top: box.y * 100 + '%', width: box.w * 100 + '%', height: box.h * 100 + '%',
            cursor: box.w === 1 && box.h === 1 ? 'crosshair' : 'move',
            boxShadow: '0 0 0 2000px #020617a8, inset 0 0 0 2px white' }}>
          <div className="absolute border border-white/60 pointer-events-none" style={{ inset: '33.333% 0' }} />
          <div className="absolute border border-white/60 pointer-events-none" style={{ inset: '0 33.333%' }} />
        </div>}
        {!!size[0] && ['tl','tr','bl','br'].map(c => <span key={c} data-corner={c}
          className="absolute grid place-items-center w-6 h-6 -translate-x-1/2 -translate-y-1/2"
          style={{ left: (box.x + (c.includes('r') ? box.w : 0)) * 100 + '%',
            top: (box.y + (c.includes('b') ? box.h : 0)) * 100 + '%',
            cursor: c === 'tl' || c === 'br' ? 'nwse-resize' : 'nesw-resize' }}>
          <span className="w-3 h-3 rounded-sm bg-indigo-500 border-2 border-white pointer-events-none" />
        </span>)}
      </div>
    </div>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    <div className="flex gap-2 items-center flex-wrap mt-3">
      <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => setBox(full)}>重置</button>
      <span className="text-xs text-slate-500 mr-auto">{pixels.w} × {pixels.h} px</span>
      <button type="button" className="ds-btn ds-btn-secondary" onClick={cancel}>取消</button>
      <button type="button" className="ds-btn ds-btn-primary" disabled={!pixels.w || !pixels.h || (pixels.w === size[0] && pixels.h === size[1])}
        onClick={() => {
          try { apply(image.current!, pixels); }
          catch (e) { setError((e as Error).message); }
        }}>应用裁剪</button>
    </div>
  </dialog>, document.body);
}
