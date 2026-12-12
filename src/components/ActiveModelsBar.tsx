import React, { useEffect, useState, useCallback } from 'react';
import { Crosshair, Circle, AlertTriangle, ExternalLink, RefreshCw, Tag } from 'lucide-react';
import type { Model } from '../hooks/useModelManagement';

interface ActiveModelsBarProps {
  onOpenModelManagement?: () => void;
  compact?: boolean;
  className?: string;
}

interface ActiveSummary {
  detection: Model | null;
  segment: Model | null;
}

function formatName(name?: string): string {
  return String(name || '').replace(/XNet/gi, 'OARS-net');
}

function formatMap(val?: number | null): string | null {
  if (val == null || !Number.isFinite(Number(val))) return null;
  const n = Number(val);
  return `${(n <= 1.0001 ? n * 100 : n).toFixed(1)}%`;
}

const ActiveModelsBar: React.FC<ActiveModelsBarProps> = ({
  onOpenModelManagement,
  compact = false,
  className = ''
}) => {
  const [summary, setSummary] = useState<ActiveSummary | null>(null);
  const [loading, setLoading] = useState(false);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/models/active-summary');
      if (!res.ok) return;
      const json = await res.json().catch(() => null);
      if (json?.success && json.data) {
        setSummary(json.data);
      }
    } catch {
      // 忽略网络瞬断，避免阻塞监控或任务主视图
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const det = summary?.detection ?? null;
  const seg = summary?.segment ?? null;

  const renderPill = (
    label: string,
    model: Model | null,
    accent: 'indigo' | 'emerald'
  ) => {
    const isMissing = model?.file_exists === false;
    const isInvalid = model?.is_valid === 0;
    const mapStr = formatMap(model?.val_map);
    const classes = Array.isArray(model?.class_names) ? model.class_names : [];

    return (
      <div
        className={`flex flex-wrap items-center gap-1.5 rounded-xl border px-2.5 py-1.5 min-w-0 max-w-full ${
          isMissing || isInvalid
            ? 'bg-rose-50/80 border-rose-200 text-rose-800'
            : accent === 'indigo'
              ? 'bg-indigo-50/70 border-indigo-200/80 text-indigo-900'
              : 'bg-emerald-50/70 border-emerald-200/80 text-emerald-900'
        }`}
      >
        <span className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
          accent === 'indigo' ? 'text-indigo-700' : 'text-emerald-700'
        }`}>
          {accent === 'indigo' ? <Crosshair size={12} /> : <Circle size={12} />}
          {label}
        </span>

        <span
          className="text-xs font-bold truncate max-w-[190px] sm:max-w-[230px]"
          title={model ? `${formatName(model.name)} (${model.file_path || ''})` : '未激活（使用默认内置权重）'}
        >
          {model ? formatName(model.name) : '默认内置权重'}
        </span>

        {model?.box_format && (
          <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-white/80 text-slate-700 border border-slate-200 shrink-0">
            {model.box_format}
          </span>
        )}

        {mapStr && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/80 text-emerald-700 border border-emerald-200 shrink-0">
            mAP {mapStr}
          </span>
        )}

        {!compact && accent === 'indigo' && model && (
          classes.length > 0 ? (
            <span
              className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-white/90 text-indigo-800 border border-indigo-200 max-w-[260px] truncate"
              title={`可检测目标类别 (${classes.length} 类)：${classes.map((c, i) => `${i}:${c}`).join(', ')}`}
            >
              <Tag size={10} className="shrink-0 text-indigo-500" />
              <span className="truncate">
                可检测({classes.length}类): {classes.slice(0, 4).join('、')}{classes.length > 4 ? ` +${classes.length - 4}` : ''}
              </span>
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 shrink-0"
              title="尚未识别类别列表，请前往「模型管理」点击「读取权重类别」"
            >
              未解析类别
            </span>
          )
        )}

        {(isMissing || isInvalid) && (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-700 bg-white px-1.5 py-0.5 rounded border border-rose-300 shrink-0">
            <AlertTriangle size={10} />
            {isMissing ? '文件缺失' : '校验未通过'}
          </span>
        )}
      </div>
    );
  };

  return (
    <div
      className={`shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/90 bg-white/90 px-3 py-2 shadow-xs min-w-0 ${className}`}
      data-testid="active-models-bar"
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
        {renderPill('生效检测', det, 'indigo')}
        {renderPill('生效分割', seg, 'emerald')}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => void loadSummary()}
          disabled={loading}
          title="刷新当前生效模型状态"
          className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-700 transition-colors"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
        </button>
        {onOpenModelManagement && (
          <button
            type="button"
            onClick={onOpenModelManagement}
            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition-colors"
          >
            <ExternalLink size={12} />
            切换模型
          </button>
        )}
      </div>
    </div>
  );
};

export default ActiveModelsBar;
