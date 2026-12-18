import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity, AlertCircle, CheckCircle2, ClipboardCheck, Copy,
  Download, HardDrive, HeartPulse, Loader2, RefreshCw, Save, ShieldAlert,
  Stethoscope, Trash2, XCircle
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

interface CachePolicy {
  autoCleanEnabled: boolean;
  debugCacheDays: number;
  vlmResumeCacheDays: number;
  artifactRetentionDays: number;
  tmpRetentionDays: number;
  maxArtifactMb: number;
}

interface CacheCategoryStat {
  key: string;
  label: string;
  description: string;
  ttlDays: number;
  policyField: keyof CachePolicy;
  totalBytes: number;
  fileCount: number;
  expiredBytes: number;
  expiredCount: number;
}

interface CacheUsageData {
  policy: CachePolicy;
  totalBytes: number;
  totalFiles: number;
  expiredBytes: number;
  expiredFiles: number;
  categories: CacheCategoryStat[];
  protectedAssets: string[];
  lastCleanup: { ranAt: string; deletedFiles: number; freedBytes: number } | null;
}

const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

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
  const isAdmin = userRole === 'admin';
  const [result, setResult] = useState<CheckResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [deepRunning, setDeepRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | CheckStatus>('all');

  // 缓存生命周期管理状态
  const [cacheData, setCacheData] = useState<CacheUsageData | null>(null);
  const [policyDraft, setPolicyDraft] = useState<CachePolicy | null>(null);
  const [cacheLoading, setCacheLoading] = useState(false);
  const [cacheSaving, setCacheSaving] = useState(false);
  const [cacheCleaning, setCacheCleaning] = useState(false);

  const fetchCacheUsage = async () => {
    if (!canRun) return;
    setCacheLoading(true);
    try {
      const res = await fetch('/api/system/cache');
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '读取缓存统计失败');
      setCacheData(json.data);
      setPolicyDraft(json.data.policy);
    } catch (err: any) {
      setError(err.message || '读取缓存统计失败');
    } finally {
      setCacheLoading(false);
    }
  };

  const handleSaveCachePolicy = async () => {
    if (!isAdmin || !policyDraft || cacheSaving) return;
    setCacheSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/system/cache/policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(policyDraft)
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '保存缓存策略失败');
      setCacheData(json.data);
      setPolicyDraft(json.data.policy);
      setNotice('缓存保留策略已保存并生效');
    } catch (err: any) {
      setError(err.message || '保存缓存策略失败');
    } finally {
      setCacheSaving(false);
    }
  };

  const handleRunCacheCleanup = async (categories?: string[]) => {
    if (!canRun || cacheCleaning) return;
    setCacheCleaning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/system/cache/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categories })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '清理过期缓存失败');
      setCacheData(json.data);
      setPolicyDraft(json.data.policy);
      const r = json.result;
      setNotice(
        r.deletedFiles > 0
          ? `已清理 ${r.deletedFiles} 个过期缓存文件，释放 ${formatBytes(r.freedBytes)}`
          : '当前没有超过保留期限的过期缓存文件'
      );
    } catch (err: any) {
      setError(err.message || '清理过期缓存失败');
    } finally {
      setCacheCleaning(false);
    }
  };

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
    void fetchCacheUsage();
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

      {/* 存储与缓存生命周期管理 */}
      {canRun && (
        <section className="ds-card p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <HardDrive size={18} />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-800">存储与缓存生命周期管理</h3>
                <p className="text-xs text-slate-500">
                  分级设定临时缓存保留天数，每日自动清理过期文件（跳过运行中任务，永不删除原始图像与已注册模型）
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void fetchCacheUsage()}
                disabled={cacheLoading}
                className="ds-btn ds-btn-secondary ds-btn-sm"
              >
                <RefreshCw size={13} className={cacheLoading ? 'animate-spin' : ''} /> 刷新统计
              </button>
              {isAdmin && policyDraft && (
                <button
                  type="button"
                  onClick={() => void handleSaveCachePolicy()}
                  disabled={cacheSaving}
                  className="ds-btn ds-btn-secondary ds-btn-sm"
                >
                  {cacheSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} 保存策略
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleRunCacheCleanup()}
                disabled={cacheCleaning || !cacheData}
                className="ds-btn ds-btn-primary ds-btn-sm"
              >
                {cacheCleaning ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />} 立即清理过期缓存
              </button>
            </div>
          </div>

          {cacheData && policyDraft ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5">
                  <div className="text-[11px] font-semibold text-slate-500">当前缓存总占用</div>
                  <div className="text-base font-black text-slate-800 mt-0.5">
                    {formatBytes(cacheData.totalBytes)}
                    <span className="text-xs font-medium text-slate-400 ml-1.5">({cacheData.totalFiles} 个文件)</span>
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/50 px-3.5 py-2.5">
                  <div className="text-[11px] font-semibold text-amber-700">当前可回收过期缓存</div>
                  <div className="text-base font-black text-amber-800 mt-0.5">
                    {formatBytes(cacheData.expiredBytes)}
                    <span className="text-xs font-medium text-amber-600 ml-1.5">({cacheData.expiredFiles} 个文件)</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold text-slate-500">自动定时清理</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {cacheData.lastCleanup ? `上次：${formatTime(cacheData.lastCleanup.ranAt)}` : '启动及每日巡检'}
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={policyDraft.autoCleanEnabled}
                      disabled={!isAdmin}
                      onChange={e => setPolicyDraft(prev => prev ? { ...prev, autoCleanEnabled: e.target.checked } : prev)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>{policyDraft.autoCleanEnabled ? '已启用' : '已关闭'}</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {cacheData.categories.map(cat => (
                  <div
                    key={cat.key}
                    className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 flex flex-col gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-slate-800">{cat.label}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">{cat.description}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-xs font-bold text-slate-800">{formatBytes(cat.totalBytes)}</div>
                        <div className="text-[10px] text-slate-400">
                          {cat.fileCount} 文件 · 过期 {cat.expiredCount}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                        <span>保留天数：</span>
                        <input
                          type="number"
                          min={1}
                          max={365}
                          disabled={!isAdmin}
                          value={Number(policyDraft[cat.policyField] ?? cat.ttlDays)}
                          onChange={e => {
                            const v = Math.max(1, Math.min(365, parseInt(e.target.value, 10) || 1));
                            setPolicyDraft(prev => prev ? { ...prev, [cat.policyField]: v } : prev);
                          }}
                          className="w-16 px-2 py-0.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-center font-mono disabled:opacity-60"
                        />
                        <span>天</span>
                      </label>
                      {cat.key === 'artifacts' && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                          <span>空间上限：</span>
                          <input
                            type="number"
                            min={64}
                            max={10240}
                            step={64}
                            disabled={!isAdmin}
                            value={policyDraft.maxArtifactMb}
                            onChange={e => {
                              const v = Math.max(64, Math.min(10240, parseInt(e.target.value, 10) || 64));
                              setPolicyDraft(prev => prev ? { ...prev, maxArtifactMb: v } : prev);
                            }}
                            className="w-20 px-2 py-0.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-center font-mono disabled:opacity-60"
                          />
                          <span>MB</span>
                        </label>
                      )}
                      {cat.expiredCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleRunCacheCleanup([cat.key])}
                          disabled={cacheCleaning}
                          className="text-[11px] font-semibold text-indigo-600 hover:underline disabled:opacity-40"
                        >
                          仅清此类过期 ({formatBytes(cat.expiredBytes)})
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <p className="text-[11px] text-slate-400">
                受保护资产（永不自动删除）：{cacheData.protectedAssets.join('、')}。
              </p>
            </>
          ) : (
            <div className="py-6 text-center text-xs text-slate-400">
              {cacheLoading ? '正在扫描缓存占用…' : '暂无缓存统计数据'}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export default SystemMaintenanceView;
