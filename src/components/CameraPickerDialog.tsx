import React, { useId } from 'react';
import { createPortal } from 'react-dom';
import { Check, RefreshCw, VideoOff, Webcam, X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';

export interface CameraSelection {
  index: number;
  type: 'webcam' | 'realsense';
  serial?: string;
}

export interface CameraDevice extends CameraSelection {
  label: string;
}

export function matchesCamera(camera: CameraDevice, selection: CameraSelection) {
  if (selection.index < 0 || camera.type !== selection.type) return false;
  if (selection.type === 'realsense' && selection.serial) return camera.serial === selection.serial;
  return camera.index === selection.index;
}

interface CameraPickerDialogProps {
  host: HTMLDivElement;
  channel: 'global' | 'local';
  cameras: CameraDevice[];
  selected: CameraSelection;
  detecting: boolean;
  detectionFailed: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onSelect: (camera: CameraDevice) => void;
  onDisconnect: () => void;
}

const CameraPickerDialog: React.FC<CameraPickerDialogProps> = ({
  host, channel, cameras, selected, detecting, detectionFailed, onClose, onRefresh, onSelect, onDisconnect,
}) => {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useDialogFocus<HTMLElement>(true, onClose, false);
  const isGlobal = channel === 'global';
  const channelName = isGlobal ? '全局相机' : '局部相机';
  const current = cameras.find(camera => matchesCamera(camera, selected));

  return createPortal(
    <div className="absolute inset-0 z-overlay-drawer flex items-center justify-center overflow-hidden p-3 sm:p-6">
      <div className="absolute inset-0 bg-slate-950/50" onClick={onClose} aria-hidden="true" />
      <section
        ref={dialogRef}
        role="dialog"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="ds-floating-surface relative flex min-h-0 max-h-[min(42rem,100%)] w-full max-w-lg flex-col overflow-hidden"
      >
        <div className="flex shrink-0 items-start gap-3 border-b border-[var(--border)] px-4 py-4 sm:px-5">
          <span
            className="grid size-10 shrink-0 place-items-center rounded-xl text-white"
            style={{ backgroundColor: isGlobal ? 'var(--camera-global)' : 'var(--camera-local)' }}
            aria-hidden="true"
          >
            <Webcam size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-bold">选择{channelName}</h2>
            <p id={descriptionId} className="mt-1 text-sm text-[var(--text-muted)]">选择后将更新该路预览。</p>
          </div>
          <button
            type="button"
            data-dialog-close
            onClick={onClose}
            aria-label="关闭相机选择"
            className="grid size-11 shrink-0 place-items-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-hover)]"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
          <p role="status" className="text-sm font-medium text-[var(--text-secondary)]">
            {detecting ? '正在扫描相机…' : detectionFailed ? '后端相机枚举失败' : `检测到 ${cameras.length} 台相机`}
          </p>
          <button
            type="button"
            onClick={() => { if (!detecting) onRefresh(); }}
            aria-disabled={detecting}
            className="ds-btn ds-btn-secondary flex min-h-11 items-center gap-2 px-3 text-sm aria-disabled:opacity-50"
          >
            <RefreshCw size={15} className={detecting ? 'animate-spin' : undefined} aria-hidden="true" />
            刷新设备
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-5" aria-busy={detecting}>
          {cameras.length > 0 ? (
            <ul className="m-0 list-none space-y-2 p-0">
              {cameras.map(camera => {
                const active = matchesCamera(camera, selected);
                const missingSerial = camera.type === 'realsense' && !camera.serial;
                return (
                  <li key={`${camera.type}:${camera.index}:${camera.serial ?? ''}`}>
                    <button
                      type="button"
                      onClick={() => onSelect(camera)}
                      disabled={missingSerial}
                      aria-pressed={active}
                      className={`flex min-h-12 w-full items-center gap-3 rounded-xl border p-3 text-left disabled:opacity-50 ${
                        active
                          ? 'border-[var(--primary-border)] bg-[var(--primary-bg)]'
                          : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <Webcam size={18} className="shrink-0 text-[var(--primary)]" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-semibold">{camera.label}</span>
                        <span className="block break-words text-xs text-[var(--text-muted)]">
                          {camera.type === 'realsense'
                            ? `RealSense · ${camera.serial || '缺少设备序列号'}`
                            : `普通相机 · 设备 ${camera.index}`}
                        </span>
                      </span>
                      {active && (
                        <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-[var(--primary)]">
                          <Check size={15} aria-hidden="true" /> 当前
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 text-sm text-[var(--text-muted)]">
              {detecting ? '正在读取设备列表。'
                : detectionFailed ? '请检查后端连接，再刷新设备。'
                : '未检测到相机。请连接设备后刷新。'}
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-4 py-3 sm:px-5">
          <p className="min-w-0 flex-1 break-words text-sm text-[var(--text-muted)]">
            当前：{current?.label ?? (selected.index >= 0 ? `设备 ${selected.index}` : '未选择')}
          </p>
          <button
            type="button"
            onClick={onDisconnect}
            disabled={selected.index < 0}
            className="ds-btn ds-btn-secondary flex min-h-11 shrink-0 items-center gap-2 px-3 text-sm disabled:opacity-50"
          >
            <VideoOff size={15} aria-hidden="true" /> 断开此路预览
          </button>
        </div>
      </section>
    </div>,
    host
  );
};

export default CameraPickerDialog;
