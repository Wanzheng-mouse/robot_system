import React, { useState, useCallback } from 'react';
import {
  Wifi, WifiOff, Activity, RotateCcw, Crosshair, ShieldAlert,
  Loader2, CheckCircle2, XCircle, Radio
} from 'lucide-react';
import { RoleType } from '../types';
import { useRobotSafety } from '../hooks/useRobotSafety';

interface RobotConnectionPanelProps {
  role: RoleType;
  ip: string;
}

/**
 * 机械臂连接面板（参数配置 · 机器人分组）
 * - 只读实时状态：复用 useRobotSafety 的 /ws/robot 订阅（事件驱动，非轮询）
 * - 主动操作：测试连接（不触发动作）/ 重连·应用 IP（写回配置并重启守护；未改 IP=纯重连，改了 IP=应用新 IP）
 * - 权限：canControl = admin/engineer（与后端 canControl 一致），operator 只读
 */
const RobotConnectionPanel: React.FC<RobotConnectionPanelProps> = ({ role, ip }) => {
  const { connected, estop, state, wsConnected } = useRobotSafety();
  const canControl = role === 'admin' || role === 'engineer';

  const [busy, setBusy] = useState<'diagnose' | 'apply' | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);

  const runAction = useCallback(async (kind: 'diagnose' | 'apply') => {
    if (!canControl || busy) return;
    setBusy(kind);
    setNotice(null);
    // apply：把表单 IP 写回配置(有变才升版本)并重启守护 → 未改 IP=纯重连，改了 IP=应用新 IP
    const url = kind === 'apply' ? '/api/robot/connect' : '/api/robot/diagnose';
    const body = kind === 'apply' ? JSON.stringify({ ip }) : undefined;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(30000)
      });

      // 仅解析 JSON 响应；后端未加载该路由/网关回退到 HTML 时给出可读提示，避免 JSON 解析异常
      const text = await res.text();
      let json: { connected?: boolean; message?: string } | null = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }

      if (!res.ok || json === null) {
        // res.ok 为 false 或响应不是 JSON（如 404 回退 index.html）
        const reason = res.status === 404
          ? '后端未提供该接口，请重启后端服务（新路由需要重新加载）'
          : `请求失败（HTTP ${res.status}）`;
        setNotice({ ok: false, message: reason });
        return;
      }

      setNotice({
        ok: Boolean(json.connected),
        message: json.message || (json.connected ? '连接成功' : '连接未成功')
      });
    } catch (err: any) {
      setNotice({
        ok: false,
        message: err?.name === 'TimeoutError' ? '请求超时，请检查机械臂网络与后端服务' : (err?.message || '请求失败')
      });
    } finally {
      setBusy(null);
    }
  }, [canControl, busy, ip]);

  const simulated = Boolean(state?.simulated);
  // 连接状态徽标：急停 > 离线 > 在线
  const statusTone = estop
    ? { label: '急停中', icon: ShieldAlert, color: 'text-rose-600 bg-rose-50 border-rose-200', dot: 'bg-rose-500' }
    : (connected === false || connected === null)
      ? { label: connected === null ? '未知' : '离线', icon: WifiOff, color: 'text-slate-500 bg-slate-50 border-slate-200', dot: connected === null ? 'bg-slate-400' : 'bg-slate-400' }
      : { label: '在线', icon: Wifi, color: 'text-emerald-700 bg-emerald-50 border-emerald-200', dot: 'bg-emerald-500' };
  const StatusIcon = statusTone.icon;

  const statusLabel = (label: string, value: React.ReactNode) => (
    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-100">
      <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">{label}</span>
      <span className="text-sm font-bold text-slate-700">{value}</span>
    </div>
  );

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
      {/* 标题 + 状态徽标 */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-600 flex items-center justify-center">
            <Radio size={16} />
          </div>
          <div>
            <p className="text-sm font-black text-slate-800">机械臂连接</p>
            <p className="text-[11px] text-slate-400">实时状态 · 测试连接 / 重连 / 应用 IP</p>
          </div>
        </div>
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-black ${statusTone.color}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${statusTone.dot} ${estop || connected ? 'animate-pulse' : ''}`} />
          <StatusIcon size={13} /> {statusTone.label}
        </span>
      </div>

      {/* 实时状态网格（4 格：连接 / 急停 / 模式 / 实时通道） */}
      <div className="grid grid-cols-2 gap-2">
        {statusLabel('连接', <span className={connected ? 'text-emerald-600' : 'text-slate-500'}>{connected ? '已连接' : '未连接'}</span>)}
        {statusLabel('急停', estop ? <span className="text-rose-600">触发中</span> : <span className="text-slate-400">正常</span>)}
        {statusLabel('模式', simulated ? <span className="text-indigo-600">仿真</span> : <span className="text-slate-500">真实</span>)}
        {statusLabel('实时通道', wsConnected
          ? <span className="text-emerald-600">已订阅</span>
          : <span className="text-slate-400">未连接</span>)}
      </div>

      {!canControl && (
        <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-600 flex items-center gap-1.5">
          <ShieldAlert size={13} /> 只读 · 连接操作仅管理员 / 工程师可执行
        </div>
      )}

      {/* 主动操作 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => runAction('diagnose')}
          disabled={!canControl || busy !== null}
          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-black hover:bg-slate-50 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {busy === 'diagnose' ? <Loader2 size={13} className="animate-spin" /> : <Crosshair size={14} />}
          测试连接
        </button>
        <button
          type="button"
          onClick={() => runAction('apply')}
          disabled={!canControl || busy !== null}
          className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-black hover:bg-indigo-700 shadow-sm shadow-indigo-600/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {busy === 'apply' ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={14} />}
          重连 / 应用 IP
        </button>
      </div>

      {/* 操作结果反馈 */}
      {notice && (
        <div className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold ${notice.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-600 border border-rose-200'}`}>
          {notice.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          <span className="min-w-0 break-all">{notice.message}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ml-auto shrink-0 text-xs font-black text-slate-400 hover:text-slate-600"
            aria-label="清除提示"
          >
            ✕
          </button>
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-slate-400 flex items-start gap-1.5">
        <Activity size={12} className="mt-0.5 shrink-0" />
        「测试连接」仅验证链路、不驱动机械臂；「重连 / 应用 IP」会重启常驻服务，请确认现场安全、急停可用。
      </p>
    </div>
  );
};

export default RobotConnectionPanel;
