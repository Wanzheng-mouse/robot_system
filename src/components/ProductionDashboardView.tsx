import React, { useState, useEffect, useCallback } from 'react';
import {
  BarChart3, RefreshCw, Download, Search, Plus, Trash2, RotateCcw,
  Package, Layers, Clock, CheckCircle2, AlertTriangle, ArrowRight,
  Upload, Loader2, XCircle
} from 'lucide-react';
import { RoleType } from '../types';

interface ProductionDashboardViewProps {
  userRole: RoleType;
  onOpenTaskManager: () => void;
  onOpenTrace?: (runId: string) => void;
}

interface OeeData {
  days: number;
  summary: {
    total: number;
    completed: number;
    failed: number;
    cancelled: number;
    active: number;
    yieldRate: number;
    availabilityRate: number;
    performanceRate: number;
    oee: number;
    avgCycleSec: number;
  };
  daily: { date: string; total: number; completed: number; failed: number }[];
  topFailures: { reason: string; count: number }[];
}

interface TraceItem {
  taskId: number;
  name: string;
  status: string;
  target: string;
  objectRef: string | null;
  planRunId: string | null;
  flowId: string | null;
  model: string;
  operator: string;
  executionMode: string;
  sceneType: string;
  runMode: string;
  loopCount: number;
  durationSec: number | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

interface ZoneBin {
  id: number;
  code: string;
  name: string;
  zone_type: 'pick' | 'place' | 'ng';
  capacity: number;
  current_count: number;
  overflow_threshold: number;
  fill_percent: number;
  status: 'normal' | 'warning' | 'full';
  note?: string;
}

type SubTab = 'oee' | 'trace' | 'batch' | 'zones';

const STATUS_BADGE: Record<string, string> = {
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  failed: 'bg-rose-50 text-rose-700 border-rose-200',
  running: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  queued: 'bg-amber-50 text-amber-700 border-amber-200',
  cancelled: 'bg-slate-100 text-slate-600 border-slate-200'
};

const ProductionDashboardView: React.FC<ProductionDashboardViewProps> = ({
  userRole,
  onOpenTaskManager,
  onOpenTrace
}) => {
  const canEdit = userRole === 'admin' || userRole === 'engineer';
  const isAdmin = userRole === 'admin';

  const [subTab, setSubTab] = useState<SubTab>('oee');
  const [days, setDays] = useState<1 | 7 | 30>(7);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // C7 OEE
  const [oeeData, setOeeData] = useState<OeeData | null>(null);
  const [oeeLoading, setOeeLoading] = useState(false);

  // C8 单件追溯
  const [traceItems, setTraceItems] = useState<TraceItem[]>([]);
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceKeyword, setTraceKeyword] = useState('');
  const [traceStatus, setTraceStatus] = useState('');

  // C5 批量排程
  const [batchText, setBatchText] = useState(
    '工位A_简单抓取_01,ZONE_A,high,1\n工位A_混装循环_02,ZONE_A,normal,3\n工位B_备选抓取_03,ZONE_B,low,1'
  );
  const [batchScene, setBatchScene] = useState<'simple' | 'complex'>('simple');
  const [batchSubmitting, setBatchSubmitting] = useState(false);

  // C9 区域料框
  const [zones, setZones] = useState<ZoneBin[]>([]);
  const [zonesLoading, setZonesLoading] = useState(false);
  const [zoneBusyId, setZoneBusyId] = useState<number | null>(null);
  const [newZoneCode, setNewZoneCode] = useState('');
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneType, setNewZoneType] = useState<'pick' | 'place' | 'ng'>('place');
  const [newZoneCapacity, setNewZoneCapacity] = useState(20);

  const fetchOee = useCallback(async (targetDays = days) => {
    setOeeLoading(true);
    try {
      const res = await fetch(`/api/dashboard/oee?days=${targetDays}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '读取 OEE 失败');
      setOeeData(json.data);
    } catch (e: any) {
      setError(e?.message || '读取 OEE 失败');
    } finally {
      setOeeLoading(false);
    }
  }, [days]);

  const fetchTrace = useCallback(async () => {
    setTraceLoading(true);
    try {
      const qs = new URLSearchParams();
      if (traceKeyword.trim()) qs.set('keyword', traceKeyword.trim());
      if (traceStatus) qs.set('status', traceStatus);
      const res = await fetch(`/api/dashboard/trace?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '读取追溯档案失败');
      setTraceItems(json.data || []);
    } catch (e: any) {
      setError(e?.message || '读取追溯档案失败');
    } finally {
      setTraceLoading(false);
    }
  }, [traceKeyword, traceStatus]);

  const fetchZones = useCallback(async () => {
    setZonesLoading(true);
    try {
      const res = await fetch('/api/dashboard/zones');
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '读取料框库存失败');
      setZones(json.data || []);
    } catch (e: any) {
      setError(e?.message || '读取料框库存失败');
    } finally {
      setZonesLoading(false);
    }
  }, []);

  useEffect(() => { void fetchOee(days); }, [days, fetchOee]);
  useEffect(() => { if (subTab === 'trace') void fetchTrace(); }, [subTab, fetchTrace]);
  useEffect(() => { if (subTab === 'zones') void fetchZones(); }, [subTab, fetchZones]);

  const exportTraceCsv = () => {
    const header = ['任务ID', '任务名称', '状态', '目标区域', '模型', '操作员', '模式', '场景', '耗时(s)', '创建时间'];
    const lines = traceItems.map(it => [
      it.taskId,
      `"${String(it.name || '').replace(/"/g, '""')}"`,
      it.status,
      it.target,
      it.model,
      it.operator,
      it.executionMode,
      it.sceneType,
      it.durationSec ?? '',
      it.createdAt
    ].join(','));
    const csv = '\uFEFF' + [header.join(','), ...lines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ipris_piece_trace_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBatchImport = async () => {
    if (!canEdit || batchSubmitting) return;
    setError(null);
    setNotice(null);
    const rows = batchText
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean)
      .map((line, idx) => {
        const [name, target, priority, loopStr] = line.split(/[,，\t]/).map(s => s.trim());
        return {
          name: name || `批量订单 #${idx + 1}`,
          target: target || 'ZONE_A',
          priority: ['high', 'normal', 'low'].includes(priority) ? priority : 'normal',
          loop_count: Math.max(1, parseInt(loopStr || '1', 10) || 1),
          scene_type: batchScene
        };
      });
    if (rows.length === 0) {
      setError('请至少输入 1 行订单数据');
      return;
    }
    setBatchSubmitting(true);
    try {
      const res = await fetch('/api/dashboard/batch-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orders: rows })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '批量导入失败');
      setNotice(json.message || `已导入 ${json.createdCount} 条排程任务`);
      void fetchOee(days);
    } catch (e: any) {
      setError(e?.message || '批量导入失败');
    } finally {
      setBatchSubmitting(false);
    }
  };

  const handleZonePatch = async (id: number, patch: Record<string, unknown>) => {
    if (!canEdit) return;
    setZoneBusyId(id);
    setError(null);
    try {
      const res = await fetch(`/api/dashboard/zones/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '更新料框失败');
      setZones(prev => prev.map(z => (z.id === id ? json.data : z)));
    } catch (e: any) {
      setError(e?.message || '更新料框失败');
    } finally {
      setZoneBusyId(null);
    }
  };

  const handleCreateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !newZoneCode.trim() || !newZoneName.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/dashboard/zones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: newZoneCode.trim(),
          name: newZoneName.trim(),
          zone_type: newZoneType,
          capacity: newZoneCapacity
        })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '新增料框失败');
      setNewZoneCode('');
      setNewZoneName('');
      setNotice(json.message || '已新增区域料框');
      await fetchZones();
    } catch (err: any) {
      setError(err?.message || '新增料框失败');
    }
  };

  const handleDeleteZone = async (id: number) => {
    if (!isAdmin) return;
    setZoneBusyId(id);
    try {
      const res = await fetch(`/api/dashboard/zones/${id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || '删除失败');
      setZones(prev => prev.filter(z => z.id !== id));
    } catch (e: any) {
      setError(e?.message || '删除料框失败');
    } finally {
      setZoneBusyId(null);
    }
  };

  const maxDailyTotal = Math.max(1, ...(oeeData?.daily || []).map(d => d.total));

  return (
    <div className="space-y-4 min-w-0">
      {/* 顶部子页签与全局操作 */}
      <div className="ds-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { key: 'oee', label: 'OEE 与产量看板', icon: BarChart3 },
            { key: 'trace', label: '单件追溯档案', icon: Layers },
            { key: 'batch', label: '批量订单排程', icon: Upload },
            { key: 'zones', label: '料框与区域库存', icon: Package }
          ] as const).map(item => {
            const Icon = item.icon;
            const active = subTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => { setSubTab(item.key); setError(null); setNotice(null); }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70'
                }`}
              >
                <Icon size={13} />
                {item.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenTaskManager}
          className="ds-btn ds-btn-secondary ds-btn-sm"
        >
          前往任务管理 <ArrowRight size={13} />
        </button>
      </div>

      {(error || notice) && (
        <div
          className={`rounded-xl px-4 py-2.5 flex items-center gap-2 text-xs font-bold border ${
            error
              ? 'bg-rose-50 border-rose-200 text-rose-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-700'
          }`}
        >
          {error ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
          <span>{error || notice}</span>
          <button
            type="button"
            onClick={() => { setError(null); setNotice(null); }}
            className="ml-auto text-[11px] opacity-70 hover:opacity-100"
          >
            关闭
          </button>
        </div>
      )}

      {/* ==================== 1. OEE 与产量看板 (C7) ==================== */}
      {subTab === 'oee' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {([1, 7, 30] as const).map(d => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold border ${
                    days === d
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                      : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'
                  }`}
                >
                  {d === 1 ? '今日' : `近 ${d} 天`}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void fetchOee(days)}
              disabled={oeeLoading}
              className="ds-btn ds-btn-secondary ds-btn-xs"
            >
              <RefreshCw size={12} className={oeeLoading ? 'animate-spin' : ''} /> 刷新统计
            </button>
          </div>

          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <div className="ds-card p-4">
              <div className="text-xs font-semibold text-slate-500">综合 OEE</div>
              <div className="text-2xl font-black text-indigo-600 mt-1">{oeeData?.summary.oee ?? 0}%</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                可用 {oeeData?.summary.availabilityRate ?? 100}% · 性能 {oeeData?.summary.performanceRate ?? 100}%
              </div>
            </div>
            <div className="ds-card p-4">
              <div className="text-xs font-semibold text-slate-500">累计完成产量</div>
              <div className="text-2xl font-black text-emerald-600 mt-1">{oeeData?.summary.completed ?? 0}</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                总任务 {oeeData?.summary.total ?? 0} · 进行中 {oeeData?.summary.active ?? 0}
              </div>
            </div>
            <div className="ds-card p-4">
              <div className="text-xs font-semibold text-slate-500">任务良率</div>
              <div className="text-2xl font-black text-slate-800 mt-1">{oeeData?.summary.yieldRate ?? 100}%</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                失败 {oeeData?.summary.failed ?? 0} · 取消 {oeeData?.summary.cancelled ?? 0}
              </div>
            </div>
            <div className="ds-card p-4">
              <div className="text-xs font-semibold text-slate-500 flex items-center gap-1"><Clock size={12} /> 平均节拍</div>
              <div className="text-2xl font-black text-amber-600 mt-1">
                {oeeData?.summary.avgCycleSec ? `${oeeData.summary.avgCycleSec}s` : '—'}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">基于已完成任务实际耗时</div>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4">
            <div className="ds-card p-4 space-y-3">
              <h3 className="text-xs font-black text-slate-800">每日产量趋势（完成 / 失败）</h3>
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {(oeeData?.daily || []).map(row => (
                  <div key={row.date} className="flex items-center gap-2.5 text-xs">
                    <span className="w-20 shrink-0 font-mono text-[11px] text-slate-500">{row.date.slice(5)}</span>
                    <div className="flex-1 h-4 rounded-full bg-slate-100 overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500 transition-all"
                        style={{ width: `${(row.completed / maxDailyTotal) * 100}%` }}
                        title={`完成 ${row.completed}`}
                      />
                      <div
                        className="h-full bg-rose-400 transition-all"
                        style={{ width: `${(row.failed / maxDailyTotal) * 100}%` }}
                        title={`失败 ${row.failed}`}
                      />
                    </div>
                    <span className="w-20 shrink-0 text-right font-mono text-[11px] text-slate-600">
                      {row.completed}/{row.total}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="ds-card p-4 space-y-3">
              <h3 className="text-xs font-black text-slate-800">停机与失败原因 Top 分布</h3>
              {oeeData?.topFailures?.length ? (
                <div className="space-y-2">
                  {oeeData.topFailures.map((f, idx) => (
                    <div key={idx} className="flex items-center justify-between gap-2 rounded-lg border border-rose-100 bg-rose-50/40 px-3 py-2 text-xs">
                      <span className="truncate text-slate-700 font-medium">{f.reason}</span>
                      <span className="shrink-0 font-mono font-bold text-rose-600">{f.count} 次</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-10 text-center text-xs text-slate-400">当前时间窗内无失败/异常停机记录</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== 2. 单件追溯档案 (C8) ==================== */}
      {subTab === 'trace' && (
        <div className="ds-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={traceKeyword}
                  onChange={e => setTraceKeyword(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') void fetchTrace(); }}
                  placeholder="搜索任务/区域/模型/操作员..."
                  className="pl-7 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg w-52 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>
              <select
                value={traceStatus}
                onChange={e => setTraceStatus(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="">全部状态</option>
                <option value="completed">已完成</option>
                <option value="failed">失败</option>
                <option value="running">运行中</option>
                <option value="queued">排队中</option>
              </select>
              <button type="button" onClick={() => void fetchTrace()} className="ds-btn ds-btn-secondary ds-btn-xs">
                <RefreshCw size={12} className={traceLoading ? 'animate-spin' : ''} /> 查询
              </button>
            </div>
            <button
              type="button"
              onClick={exportTraceCsv}
              disabled={traceItems.length === 0}
              className="ds-btn ds-btn-primary ds-btn-xs disabled:opacity-40"
            >
              <Download size={12} /> 导出单件追溯 CSV ({traceItems.length})
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2">任务 #</th>
                  <th className="px-3 py-2">任务名称</th>
                  <th className="px-3 py-2">目标/料框</th>
                  <th className="px-3 py-2">关联模型</th>
                  <th className="px-3 py-2">操作员</th>
                  <th className="px-3 py-2">耗时</th>
                  <th className="px-3 py-2">状态</th>
                  <th className="px-3 py-2">算法溯源</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {traceItems.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-400">暂无单件追溯记录</td>
                  </tr>
                ) : traceItems.map(it => (
                  <tr key={it.taskId} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2 font-mono font-bold text-slate-700">#{it.taskId}</td>
                    <td className="px-3 py-2 font-semibold text-slate-800 max-w-[200px] truncate">{it.name}</td>
                    <td className="px-3 py-2 text-slate-600">{it.target}</td>
                    <td className="px-3 py-2 font-mono text-[11px] text-indigo-700">{it.model}</td>
                    <td className="px-3 py-2 text-slate-600">{it.operator}</td>
                    <td className="px-3 py-2 font-mono text-slate-500">{it.durationSec != null ? `${it.durationSec}s` : '—'}</td>
                    <td className="px-3 py-2">
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${STATUS_BADGE[it.status] || 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                        {it.status}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {it.planRunId && onOpenTrace ? (
                        <button
                          type="button"
                          onClick={() => onOpenTrace(it.planRunId!)}
                          className="text-indigo-600 hover:underline font-mono text-[11px]"
                        >
                          查看溯源
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== 3. 批量订单排程 (C5) ==================== */}
      {subTab === 'batch' && (
        <div className="ds-card p-5 space-y-4">
          <div>
            <h3 className="text-sm font-black text-slate-800">批量生产订单导入与排程</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              每行一条订单，按逗号分隔：<code className="font-mono bg-slate-100 px-1 rounded">任务名称,目标料框,优先级(high/normal/low),循环次数</code>。默认以安全仿真模式进入后端任务队列。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-bold text-slate-700">抓取场景：</span>
            {(['simple', 'complex'] as const).map(s => (
              <button
                key={s}
                type="button"
                onClick={() => setBatchScene(s)}
                className={`px-3 py-1 rounded-lg border font-bold ${
                  batchScene === s
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                    : 'bg-white border-slate-200 text-slate-500'
                }`}
              >
                {s === 'simple' ? '简单场景' : '复杂混装场景'}
              </button>
            ))}
          </div>
          <textarea
            rows={7}
            value={batchText}
            onChange={e => setBatchText(e.target.value)}
            disabled={!canEdit || batchSubmitting}
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3 font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-200"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">
              {canEdit ? '单次最多支持导入 50 条排程订单' : '当前角色仅可查看，需管理员或工程师权限执行批量排程'}
            </span>
            <button
              type="button"
              onClick={() => void handleBatchImport()}
              disabled={!canEdit || batchSubmitting}
              className="ds-btn ds-btn-primary ds-btn-sm disabled:opacity-40"
            >
              {batchSubmitting ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
              一键导入任务队列
            </button>
          </div>
        </div>
      )}

      {/* ==================== 4. 料框与区域库存管理 (C9) ==================== */}
      {subTab === 'zones' && (
        <div className="space-y-4">
          {canEdit && (
            <form onSubmit={e => void handleCreateZone(e)} className="ds-card p-4 flex flex-wrap items-end gap-2.5 text-xs">
              <div>
                <label className="block font-bold text-slate-600 mb-1">区域编码</label>
                <input
                  type="text"
                  value={newZoneCode}
                  onChange={e => setNewZoneCode(e.target.value)}
                  placeholder="如 ZONE_C"
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg w-32 bg-white"
                />
              </div>
              <div className="flex-1 min-w-[160px]">
                <label className="block font-bold text-slate-600 mb-1">料框名称</label>
                <input
                  type="text"
                  value={newZoneName}
                  onChange={e => setNewZoneName(e.target.value)}
                  placeholder="如 放料区 C（大件）"
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">类型</label>
                <select
                  value={newZoneType}
                  onChange={e => setNewZoneType(e.target.value as 'pick' | 'place' | 'ng')}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="place">放料区</option>
                  <option value="pick">取料区</option>
                  <option value="ng">异常区 (NG)</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-600 mb-1">容量上限</label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={newZoneCapacity}
                  onChange={e => setNewZoneCapacity(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-lg w-24 bg-white font-mono"
                />
              </div>
              <button type="submit" disabled={!newZoneCode.trim() || !newZoneName.trim()} className="ds-btn ds-btn-primary ds-btn-sm disabled:opacity-40">
                <Plus size={13} /> 新增料框
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {zonesLoading && zones.length === 0 ? (
              <div className="col-span-full py-10 text-center text-xs text-slate-400">正在加载区域料框库存…</div>
            ) : zones.map(z => {
              const barColor = z.status === 'full' ? 'bg-rose-500' : z.status === 'warning' ? 'bg-amber-500' : 'bg-emerald-500';
              const badge = z.status === 'full'
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : z.status === 'warning'
                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200';
              const badgeText = z.status === 'full' ? '已满溢' : z.status === 'warning' ? '临近满溢' : '正常';
              return (
                <div key={z.id} className="ds-card p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-black text-indigo-700">{z.code}</span>
                        <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-bold ${badge}`}>
                          {z.status !== 'normal' && <AlertTriangle size={9} className="inline mr-0.5" />}
                          {badgeText}
                        </span>
                      </div>
                      <div className="text-sm font-bold text-slate-800 truncate mt-0.5">{z.name}</div>
                    </div>
                    <span className="text-[11px] font-mono font-bold text-slate-600 shrink-0">
                      {z.current_count} / {z.capacity}
                    </span>
                  </div>

                  <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${z.fill_percent}%` }} />
                  </div>

                  {canEdit && (
                    <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-slate-100">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={zoneBusyId === z.id || z.current_count <= 0}
                          onClick={() => void handleZonePatch(z.id, { delta: -1 })}
                          className="px-2 py-1 rounded-lg border border-slate-200 text-xs font-bold hover:bg-slate-100 disabled:opacity-40"
                        >
                          -1
                        </button>
                        <button
                          type="button"
                          disabled={zoneBusyId === z.id}
                          onClick={() => void handleZonePatch(z.id, { delta: 1 })}
                          className="px-2 py-1 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-bold hover:bg-indigo-100 disabled:opacity-40"
                        >
                          +1
                        </button>
                        <button
                          type="button"
                          disabled={zoneBusyId === z.id || z.current_count === 0}
                          onClick={() => void handleZonePatch(z.id, { reset: true })}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                        >
                          <RotateCcw size={11} /> 清零
                        </button>
                      </div>
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={zoneBusyId === z.id}
                          onClick={() => void handleDeleteZone(z.id)}
                          aria-label={`删除料框 ${z.code}`}
                          className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 disabled:opacity-40"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default ProductionDashboardView;
