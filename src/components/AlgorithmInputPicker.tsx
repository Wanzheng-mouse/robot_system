import React from 'react';
import { Camera, Image, Upload } from 'lucide-react';
import { channelLabel, type CameraChannel } from '../hooks/algorithmRuns';
import type { useAlgorithmInput } from '../hooks/useAlgorithmInput';

const select = 'rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm font-semibold text-[var(--text)]';

export default function AlgorithmInputPicker({ state, cameras, locked }: {
  state: ReturnType<typeof useAlgorithmInput>;
  cameras: Record<CameraChannel, string | null>;
  locked: boolean;
}) {
  return <section aria-label="算法输入设置" className="shrink-0 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-[var(--text)]">
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
      <h3 className="flex items-center gap-2 text-sm font-bold">{state.choice === 'live' ? <Camera size={16} /> : <Image size={16} />}算法输入</h3>
      <label className="sr-only" htmlFor="algorithm-image-input">算法输入来源</label>
      <select id="algorithm-image-input" className={select} value={state.choice} disabled={locked}
        onChange={e => state.selectChoice(e.target.value as typeof state.choice)}>
        <option value="live">实时相机</option><option value="sample">离线图片 · 内置样例</option><option value="upload">离线图片 · 本地上传</option>
      </select>
      {state.choice === 'live' && <>
        <label className="sr-only" htmlFor="algorithm-camera-channel">算法相机通道</label>
        <select id="algorithm-camera-channel" className={`${select} max-w-full`} value={state.channel} disabled={locked}
          onChange={e => state.setChannel(e.target.value as CameraChannel)}>
          {(['global', 'local'] as const).map(item => <option key={item} value={item}>{channelLabel(item)} · {cameras[item] ?? '未选择'}</option>)}
        </select>
        <p className="text-xs text-[var(--text-muted)]">启动时从指定相机取一帧，不改变视频监控。</p>
      </>}
      {state.choice === 'sample' && state.samples.length > 0 && <>
        <label className="sr-only" htmlFor="algorithm-sample">内置样例</label>
        <select id="algorithm-sample" className={select} value={state.sample?.sampleId ?? ''} disabled={locked}
          onChange={e => state.setSampleId(e.target.value)}>
          {state.samples.map(sample => <option key={sample.sampleId} value={sample.sampleId}>{sample.name}</option>)}
        </select>
      </>}
      {state.choice === 'upload' && <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label
          htmlFor="algorithm-image-upload"
          className={`inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition-colors ${
            locked || !state.ready ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-indigo-100'
          }`}
        >
          <Upload size={14} aria-hidden="true" />
          <span>{state.upload ? '更换图片' : '选择本地图片'}</span>
          <input id="algorithm-image-upload" type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png"
            aria-label="选择本地测试图片"
            className="sr-only"
            disabled={locked || !state.ready} onChange={e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (file) void state.onUpload(file);
            }} />
        </label>
        {state.upload && <button type="button" className="rounded px-2 py-1 text-xs underline" disabled={locked} onClick={state.clearUpload}>移除图片</button>}
        {!state.upload && !state.uploadLoading && <span className="text-xs text-amber-700 dark:text-amber-300">请选择 JPEG / PNG 图片（最多 10 MiB）后启动测试</span>}
      </div>}
      {state.preview && state.picture && !state.previewFailed && <figure className="flex min-w-0 max-w-full items-center gap-2">
        <img src={state.preview} onError={() => state.markPreviewFailed(state.preview)} className="h-11 w-16 shrink-0 rounded-md border border-[var(--border)] bg-slate-900 object-contain" alt="离线算法输入预览" />
        <figcaption className="min-w-0 break-all text-xs text-[var(--text-muted)]">{state.picture.name} · {state.picture.width} × {state.picture.height}</figcaption>
      </figure>}
      {state.choice !== 'live' && <p className="text-xs text-indigo-600 dark:text-indigo-300">仅测试视觉算法，不用于生产任务。</p>}
    </div>
    {locked && <p className="mt-1 text-xs text-[var(--text-muted)]">当前输入已锁定，结束或取消后才能切换。</p>}
    {state.choice !== 'live' && !state.ready && !state.catalogError && <p role="status" className="mt-1 text-xs">正在读取算法输入…</p>}
    {state.choice !== 'live' && state.catalogError && <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-red-700"><span role="alert">{state.catalogError}</span><button type="button" className="underline" onClick={state.retryCatalog}>重试读取输入</button></div>}
    {state.previewFailed && <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-red-700"><span role="alert">{state.choice === 'upload' ? '上传图片无法预览，请重新选择文件。' : '内置样例无法预览，请重试。'}</span>{state.choice === 'sample' && <button type="button" className="underline" onClick={state.retryCatalog}>重试内置样例</button>}</div>}
    {state.choice === 'upload' && state.uploadLoading && <p role="status" className="mt-1 text-xs">正在校验图片…</p>}
    {state.choice === 'upload' && state.uploadError && <p role="alert" className="mt-1 text-xs text-red-700">{state.uploadError}</p>}
  </section>;
}
