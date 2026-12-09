import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity, AlertCircle, CheckCircle2, ClipboardCheck, Copy,
  Download, HeartPulse, Loader2, RefreshCw, ShieldAlert,
  Stethoscope, XCircle
} from 'lucide-react';
import { RoleType } from '../types';

type CheckStatus = 'ok' | 'warn' | 'error';

interface CheckItem {
  key: string;
  label: string;
  status: CheckStatus;
  detail: string;
  remedy?: string;
}

interface CheckResult {
  overall: CheckStatus;
  checkedAt: string;
  deep: boolean;
  items: CheckItem[];
}

interface SystemMaintenanceViewProps {
  userRole: RoleType;
}

const STATUS_META: Record<CheckStatus, {
  label: string;
  color: string;
  bg: string;
  border: string;
  icon: React.ElementType;
}> = {
  ok: {
    label: '正常',
    color: 'var(--success)',
    bg: 'var(--success-bg)',
    border: 'var(--success-border)',
    icon: CheckCircle2
  },
  warn: {
    label: '警告',
    color: 'var(--warning)',
    bg: 'var(--warning-bg)',
    border: 'var(--warning-border)',
    icon: AlertCircle
  },
  error: {
    label: '异常',
    color: 'var(--danger)',
    bg: 'var(--danger-bg)',
    border: 'var(--danger-border)',
    icon: XCircle
  }
};

const formatTime = (iso: string) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return iso;
  }
};

const SystemMaintenanceView: React.FC<SystemMaintenanceViewProps> = ({ userRole }) => {
  const canRun = userRole === 'admin' || userRole === 'engineer';
  const [result, setResult] = useState<CheckResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [deepRunning, setDeepRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | CheckStatus>('all');

  const runCheck = async (deep: boolean) => {
    if (!canRun || loading) return;
    setLoading(true);
    setDeepRunning(deep);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/system/self-check${deep ? '?deep=1' : ''}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '自检失败');
      setResult(json.data);
      setFilter('all');
      setNotice(deep ? '深度自检完成（含相机枚举）' : '浅检完成');
    } catch (err: any) {
      setError(err.message || '自检请求失败');
    } finally {
      setLoading(false);
      setDeepRunning(false);
    }
  };

  useEffect(() => {
    if (!canRun) return;
    const timer = setTimeout(() => runCheck(false), 800);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRun]);

  const counts = useMemo(() => {
    const items = result?.items || [];
    return {
      ok: items.filter((item) => item.status === 'ok').length,
      warn: items.filter((item) => item.status === 'warn').length,
      error: items.filter((item) => item.status === 'error').length
    };
  }, [result]);

  const groups = useMemo(() => {
    const items = result?.items || [];
    const order: CheckStatus[] = filter === 'all' ? ['error', 'warn', 'ok'] : [filter];
    return order
      .map((status) => ({ status, items: items.filter((item) => item.status === status) }))
      .filter((group) => group.items.length > 0);
  }, [result, filter]);

  const reportJson = useMemo(() => (result ? JSON.stringify(result, null, 2) : ''), [result]);

  const handleCopy = async () => {
    if (!reportJson) return;
    try {
      await navigator.clipboard.writeText(reportJson);
      setNotice('诊断报告已复制到剪贴板');
    } catch {
      setError('复制失败，请使用下载报告');
    }
  };

  const handleDownload = () => {
    if (!reportJson || !result) return;
    const blob = new Blob([reportJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ipris-self-check-${result.checkedAt.replace(/[:.]/g, '-')}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const overall = result?.overall;
  const overallMeta = overall ? STATUS_META[overall] : null;

  return (
    <div className="ds-page space-y-5">
      <section className="relative overflow-hidden rounded-[32px] bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-white p-7 sm:p-8">
        <div className="absolute -right-16 -top-20 w-72 h-72 rounded-full bg-indigo-500/20 blur-3xl pointer-events-none" />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.28em] text-indigo-300/80">
              <HeartPulse size={14} /> System Health
            </div>
            <h2 className="mt-3 text-3xl font-black tracking-tight">系统维护与自检</h2>
            <p className="mt-2 text-sm text-slate-300 max-w-2xl">
              一键检查后端、数据库、Python 依赖、GPU、相机、机械臂、磁盘、标定与配置。
              深度自检会实际枚举相机，可能短暂占用设备。
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3 text-xs font-bold text-slate-300">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/10">
                <Activity size={12} /> 上次检查 {result ? formatTime(result.checkedAt) : '尚未执行'}
              </span>
              {result?.deep && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/15 border border-amber-300/20 text-amber-200">
                  深度自检
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col items-stretch gap-2 shrink-0">
            {overallMeta && (
              <div
                className="flex items-center gap-3 px-4 py-3 rounded-2xl border"
                style={{ background: overallMeta.bg, borderColor: overallMeta.border, color: overallMeta.color }}
              >
                <overallMeta.icon size={20} />
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest opacity-70">Overall</p>
                  <p className="text-lg font-black leading-none mt-1">{overallMeta.label}</p>
                </div>
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                onClick={() => runCheck(false)}
                disabled={!canRun || loading}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white text-slate-900 text-xs font-black hover:bg-slate-100 transition-all disabled:opacity-50"
              >
                {loading && !deepRunning ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                一键体检
              </button>
              <button
                onClick={() => runCheck(true)}
                disabled={!canRun || loading}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-500 text-white text-xs font-black hover:bg-indigo-400 transition-all disabled:opacity-50"
              >
                {loading && deepRunning ? <Loader2 size={14} className="animate-spin" /> : <Stethoscope size={14} />}
                深度自检
              </button>
            </div>
          </div>
        </div>

        <div className="relative grid grid-cols-2 sm:grid-cols-4 gap-3 mt-7">
          {[
            { label: '检查项', value: result?.items.length || 0, icon: ClipboardCheck, color: '#A5B4FC' },
            { label: '正常', value: counts.ok, icon: CheckCircle2, color: '#6EE7B7' },
            { label: '警告', value: counts.warn, icon: AlertCircle, color: '#FCD34D' },
            { label: '异常', value: counts.error, icon: XCircle, color: '#FDA4AF' }
          ].map((card) => (
            <div key={card.label} className="rounded-2xl bg-white/[0.06] border border-white/10 p-4">
              <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-slate-300">
                <card.icon size={13} style={{ color: card.color }} /> {card.label}
              </div>
              <p className="mt-2 text-2xl font-black leading-none" style={{ color: card.color }}>
                {card.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      {(error || notice) && (
        <div
          className="rounded-2xl px-4 py-3 flex items-center gap-3 text-sm font-bold"
          style={{
            background: error ? 'var(--danger-bg)' : 'var(--success-bg)',
            border: `1px solid ${error ? 'var(--danger-border)' : 'var(--success-border)'}`,
            color: error ? 'var(--danger)' : 'var(--success)'
          }}
        >
          {error ? <XCircle size={16} /> : <CheckCircle2 size={16} />}
          <span>{error || notice}</span>
          <button
            onClick={() => { setError(null); setNotice(null); }}
            className="ml-auto text-xs font-black opacity-60 hover:opacity-100"
          >
            关闭
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {([
          { key: 'all', label: '全部' },
          { key: 'error', label: `异常 ${counts.error}` },
          { key: 'warn', label: `警告 ${counts.warn}` },
          { key: 'ok', label: `正常 ${counts.ok}` }
        ] as const).map((tab) => (
          <button
            key={tab.key}
            onClick={() => setFilter(tab.key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-black border transition-all ${
              filter === tab.key
                ? 'bg-white text-slate-800 border-slate-200 shadow-sm'
                : 'bg-transparent text-slate-400 border-transparent hover:bg-white/70'
            }`}
          >
            {tab.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={handleCopy}
            disabled={!result}
            className="ds-btn ds-btn-secondary ds-btn-sm"
          >
            <Copy size={13} /> 复制报告
          </button>
          <button
            onClick={handleDownload}
            disabled={!result}
            className="ds-btn ds-btn-secondary ds-btn-sm"
          >
            <Download size={13} /> 下载 JSON
          </button>
        </div>
      </div>

      {loading && !result ? (
        <div className="ds-card p-12 ds-empty">
          <Loader2 size={26} className="animate-spin" />
          <span className="ds-empty-title">正在执行系统自检…</span>
          <span className="ds-empty-desc">首次检查会加载 Python 依赖，可能需要数秒</span>
        </div>
      ) : !result ? (
        <div className="ds-card p-12 ds-empty">
          <ShieldAlert size={26} />
          <span className="ds-empty-title">{canRun ? '尚未执行自检' : '当前角色无系统自检权限'}</span>
          {canRun && <span className="ds-empty-desc">点击「一键体检」开始检查</span>}
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => {
            const meta = STATUS_META[group.status];
            const GroupIcon = meta.icon;
            return (
              <motion.section
                key={group.status}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="ds-card p-5 sm:p-6"
              >
                <div className="flex items-center gap-2 mb-4">
                  <GroupIcon size={16} style={{ color: meta.color }} />
                  <h3 className="text-sm font-black text-slate-800">{meta.label}</h3>
                  <span className="text-[11px] font-bold text-slate-400">{group.items.length} 项</span>
                </div>
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                  {group.items.map((entry) => {
                    const entryMeta = STATUS_META[entry.status];
                    const EntryIcon = entryMeta.icon;
                    return (
                      <div
                        key={entry.key}
                        className="rounded-2xl border p-4 flex items-start gap-3"
                        style={{ background: 'var(--surface)', borderColor: 'var(--border)', borderInlineStart: `3px solid ${entryMeta.color}` }}
                      >
                        <div
                          className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-white/70"
                          style={{ color: entryMeta.color }}
                        >
                          <EntryIcon size={17} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-black text-slate-800">{entry.label}</p>
                            <span className="text-[10px] font-mono font-bold text-slate-400">{entry.key}</span>
                          </div>
                          <p className="text-xs text-slate-600 font-medium mt-1 break-words">{entry.detail}</p>
                          {entry.remedy && (
                            <p className="text-sm font-semibold mt-2 text-[var(--text)]">
                              建议：{entry.remedy}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.section>
            );
          })}
        </div>
      )}

      {reportJson && (
        <details className="ds-card p-4">
          <summary className="cursor-pointer font-semibold">查看自检报告</summary>
          <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{reportJson}</pre>
        </details>
      )}
    </div>
  );
};

export default SystemMaintenanceView;
