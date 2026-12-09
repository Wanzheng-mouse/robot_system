import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertCircle, Camera, CheckCircle2, Crosshair, Download,
  Layers, Loader2, Play, RefreshCw, RotateCcw, ShieldCheck, Trash2,
  XCircle, Zap
} from 'lucide-react';
import type { RoleType } from '../types';

interface CalibrationCenterProps {
  userRole: RoleType;
  userName: string;
}

const api = async (path: string, options: RequestInit = {}) => {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const json = await res.json().catch(() => ({ success: false, message: '响应解析失败' }));
  if (!res.ok || json.success === false) {
    throw new Error(json.message || `请求失败 (HTTP ${res.status})`);
  }
  return json;
};

const fmt = (value: any, digits = 3) => {
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(digits) : '—';
};

type Pixel = { u: number; v: number };

function pixelInPreview(rect: DOMRect, width: number, height: number, x: number, y: number): Pixel | null {
  if (!width || !height || !rect.width || !rect.height) return null;
  const scale = Math.min(rect.width / width, rect.height / height);
  const u = Math.floor((x - rect.left - (rect.width - width * scale) / 2) / scale);
  const v = Math.floor((y - rect.top - (rect.height - height * scale) / 2) / scale);
  return u >= 0 && v >= 0 && u < width && v < height ? { u, v } : null;
}

function DepthPreview({ frameUrl, onPick }: { frameUrl: string; onPick: (pixel: Pixel) => void }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const load = async () => {
      try {
        const response = await fetch(frameUrl, { signal: controller.signal });
        if (!response.ok || !response.headers.get('Content-Type')?.startsWith('image/png')) throw new Error('深度帧不可用');
        const image = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(image);
        setSrc(objectUrl);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };
    void load();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [frameUrl]);

  if (failed) return <p role="status" className="text-sm text-[var(--text-muted)]">无法预览深度帧，可手动输入像素坐标。</p>;
  if (!src) return <p role="status" className="text-sm text-[var(--text-muted)]">正在读取深度帧…</p>;
  return (
    <figure className="space-y-2">
      <img
        src={src}
        alt="当前抓取的深度图"
        className="block w-full h-52 rounded-xl object-contain bg-slate-950 cursor-crosshair"
        onError={() => setFailed(true)}
        onClick={event => {
          const image = event.currentTarget;
          const point = pixelInPreview(image.getBoundingClientRect(), image.naturalWidth, image.naturalHeight, event.clientX, event.clientY);
          if (point) onPick(point);
        }}
      />
      <figcaption className="text-sm text-[var(--text-muted)]">点击图像选取像素，也可在下方手动输入。</figcaption>
    </figure>
  );
}

const SECTION_ACCENTS: Record<string, { tile: string; icon: string }> = {
  indigo: { tile: 'bg-indigo-50', icon: 'text-indigo-600' },
  emerald: { tile: 'bg-emerald-50', icon: 'text-emerald-600' },
  sky: { tile: 'bg-sky-50', icon: 'text-sky-600' },
  violet: { tile: 'bg-violet-50', icon: 'text-violet-600' },
  rose: { tile: 'bg-rose-50', icon: 'text-rose-600' },
  slate: { tile: 'bg-slate-100', icon: 'text-slate-600' }
};

const SectionHeader: React.FC<{
  step: string;
  title: string;
  subtitle: string;
  icon: React.ElementType;
  accent?: keyof typeof SECTION_ACCENTS;
  right?: React.ReactNode;
}> = ({ step, title, subtitle, icon: Icon, accent = 'indigo', right }) => {
  const style = SECTION_ACCENTS[accent];
  return (
    <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
      <div className={`w-10 h-10 rounded-2xl ${style.tile} flex items-center justify-center shrink-0`}>
        <Icon size={18} className={style.icon} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-slate-100 text-slate-400 tracking-wider">
            {step}
          </span>
          <h4 className="text-base font-black text-slate-800 tracking-tight truncate">{title}</h4>
        </div>
        <p className="text-[10px] text-slate-400 font-bold uppercase tracking-[0.18em] truncate mt-0.5">
          {subtitle}
        </p>
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  );
};

const CalibrationCenter: React.FC<CalibrationCenterProps> = ({ userRole, userName }) => {
  const canWrite = userRole === 'admin' || userRole === 'engineer';

  const [configInfo, setConfigInfo] = useState<any>(null);
  const [cameras, setCameras] = useState<any[]>([]);
  const [selectedCameraKey, setSelectedCameraKey] = useState('sim-camera-0');
  const [rigType, setRigType] = useState<'eye_to_hand' | 'eye_in_hand'>('eye_to_hand');
  const [intrinsics, setIntrinsics] = useState({ fx: 600, fy: 600, cx: 320, cy: 240 });
  const [session, setSession] = useState<any>(null);
  const [solveResult, setSolveResult] = useState<any>(null);
  const [versions, setVersions] = useState<any[]>([]);
  const [active, setActive] = useState<any>(null);
  const [selfTest, setSelfTest] = useState<any>(null);
  const [depth, setDepth] = useState<any>(null);
  const [coordPixel, setCoordPixel] = useState({ u: '', v: '' });
  const [coordResult, setCoordResult] = useState<any>(null);
  const [planeResult, setPlaneResult] = useState<any>(null);
  const [coordSelfTest, setCoordSelfTest] = useState<any>(null);
  const [graspResult, setGraspResult] = useState<any>(null);
  const [simCount, setSimCount] = useState(20);
  const [simSeed, setSimSeed] = useState(42);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setBusy('load');
    setError(null);
    try {
      const [cfg, cams] = await Promise.all([
        api('/api/calibration/config'),
        api('/api/cameras').catch(() => ({ success: true, cameras: [] }))
      ]);
      setConfigInfo(cfg);
      setCameras(cams.cameras || []);
      setVersions(cfg.versions || []);
      setActive((cfg.active || [])[0] || null);
      if (cfg.defaults?.intrinsics) {
        const d = cfg.defaults.intrinsics;
        setIntrinsics({ fx: d.fx, fy: d.fy, cx: d.cx, cy: d.cy });
      }
    } catch (err: any) {
      setError(err.message || '加载标定信息失败');
    } finally {
      setBusy('');
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const cameraOptions = useMemo(() => {
    const real = cameras.map((cam) => ({
      key: cam.type === 'realsense' && cam.info?.serial
        ? `realsense-${cam.info.serial}`
        : `webcam-${cam.index}`,
      label: `${cam.name || `相机 ${cam.index}`}${cam.type === 'realsense' ? ' (RealSense)' : ''}`,
      type: cam.type,
      camera: cam
    }));
    return [
      { key: 'sim-camera-0', label: '仿真相机（无硬件）', type: 'sim', camera: null },
      ...real
    ];
  }, [cameras]);

  const selectedCamera = cameraOptions.find((c) => c.key === selectedCameraKey) || cameraOptions[0];
  const realCameras = cameraOptions.filter((c) => c.type !== 'sim');

  const refreshSession = async (sessionId: number) => {
    const res = await api(`/api/calibration/sessions/${sessionId}`);
    setSession(res.data);
  };

  const handleCreateSession = async () => {
    if (!canWrite) return;
    setBusy('create');
    setError(null);
    try {
      const res = await api('/api/calibration/sessions', {
        method: 'POST',
        body: JSON.stringify({
          cameraKey: selectedCamera.key,
          rigType,
          intrinsics: { ...intrinsics, width: 640, height: 480, D: [] },
          boardParams: configInfo?.defaults?.board,
          note: ''
        })
      });
      setSession(res.data);
      setSolveResult(null);
      setNotice(`标定会话 #${res.data.id} 已创建`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleSimulateSamples = async () => {
    if (!canWrite || !session) return;
    setBusy('simulate');
    setError(null);
    try {
      const res = await api(`/api/calibration/sessions/${session.id}/simulate-samples`, {
        method: 'POST',
        body: JSON.stringify({ count: simCount, seed: simSeed, noiseT: 0.5, noiseR: 0.2 })
      });
      setSession((prev: any) => ({ ...prev, samples: res.data.samples }));
      setNotice(`已生成 ${res.data.inserted} 个仿真样本`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleCaptureRealSample = async () => {
    if (!canWrite || !session) return;
    if (!selectedCamera || selectedCamera.type === 'sim') {
      setError('当前选择的是仿真相机，请选择真实相机或在下方使用仿真采集');
      return;
    }
    setBusy('capture');
    setError(null);
    try {
      const cam = selectedCamera.camera;
      await api(`/api/calibration/sessions/${session.id}/samples`, {
        method: 'POST',
        body: JSON.stringify({
          camera: {
            index: cam.index,
            type: cam.type,
            serial: cam.info?.serial
          }
        })
      });
      await refreshSession(session.id);
      setNotice('已采集 1 个真实样本');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleDeleteSample = async (sampleId: number) => {
    if (!canWrite || !session) return;
    setBusy('delete');
    setError(null);
    try {
      await api(`/api/calibration/sessions/${session.id}/samples/${sampleId}`, { method: 'DELETE' });
      setSession((prev: any) => ({
        ...prev,
        samples: (prev.samples || []).filter((s: any) => s.id !== sampleId)
      }));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleSolve = async () => {
    if (!canWrite || !session) return;
    setBusy('solve');
    setError(null);
    try {
      const res = await api(`/api/calibration/sessions/${session.id}/solve`, {
        method: 'POST',
        body: JSON.stringify({ method: 'PARK', refine: true })
      });
      setSolveResult(res.data);
      // 重新拉取版本列表，确保版本条目带正确的 id / is_active
      await loadAll();
      setNotice(res.data.metrics?.passed ? '标定求解通过，可以激活' : '标定求解完成，但未通过精度门槛');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleActivate = async (calibrationId: number) => {
    if (!canWrite) return;
    setBusy('activate');
    setError(null);
    try {
      await api(`/api/calibration/calibrations/${calibrationId}/activate`, { method: 'POST' });
      setNotice(`标定版本 #${calibrationId} 已激活`);
      await loadAll();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleSelfTest = async () => {
    setBusy('selftest');
    setError(null);
    try {
      const res = await api('/api/calibration/selftest', {
        method: 'POST',
        body: JSON.stringify({ rigType, count: 20, seed: simSeed })
      });
      setSelfTest(res);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleDepthCapture = async (simulate: boolean) => {
    setBusy(simulate ? 'depth-sim' : 'depth-real');
    setError(null);
    try {
      const body: any = simulate
        ? { simulate: true, seed: simSeed }
        : {
            camera: {
              index: selectedCamera.camera?.index,
              type: 'realsense',
              serial: selectedCamera.camera?.info?.serial
            }
          };
      const res = await api('/api/vision/capture', { method: 'POST', body: JSON.stringify(body) });
      setDepth(res.data);
      setCoordPixel({ u: '', v: '' });
      setCoordResult(null);
      setPlaneResult(null);
      setCoordSelfTest(null);
      setGraspResult(null);
      setNotice(`${simulate ? '仿真' : '真实'}彩色+深度抓帧完成`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleTransform = async () => {
    if (!depth) {
      setError('请先完成深度抓帧');
      return;
    }
    const u = Number(coordPixel.u);
    const v = Number(coordPixel.v);
    const { width, height } = depth.intrinsics ?? {};
    if (!coordPixel.u.trim() || !coordPixel.v.trim() || !Number.isInteger(u) || !Number.isInteger(v)
      || u < 0 || v < 0 || (width > 0 && u >= width) || (height > 0 && v >= height)) {
      setError('请输入当前深度帧范围内的整数像素坐标');
      return;
    }
    setCoordResult(null);
    setBusy('coord');
    setError(null);
    try {
      const res = await api('/api/vision/transform', {
        method: 'POST',
        body: JSON.stringify({ captureId: depth.id, pixel: [u, v] })
      });
      setCoordResult(res.data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handlePlaneFit = async () => {
    if (!depth) {
      setError('请先完成深度抓帧');
      return;
    }
    setBusy('plane');
    setError(null);
    try {
      const res = await api('/api/vision/plane/fit', {
        method: 'POST',
        body: JSON.stringify({ captureId: depth.id })
      });
      setPlaneResult(res.data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleCoordSelfTest = async () => {
    setBusy('coord-selftest');
    setError(null);
    try {
      const cameraKey = depth?.cameraKey || selectedCamera?.key;
      const res = await api(`/api/vision/transform/self-test?cameraKey=${encodeURIComponent(cameraKey || '')}`);
      setCoordSelfTest(res.data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const handleGraspPlan = async () => {
    if (!depth) {
      setError('请先完成深度抓帧');
      return;
    }
    setBusy('grasp');
    setError(null);
    try {
      const res = await api('/api/grasp/plan', {
        method: 'POST',
        body: JSON.stringify({ captureId: depth.id })
      });
      setGraspResult(res.data);
    } catch (err: any) {
      setError(err.message);
      setGraspResult(null);
    } finally {
      setBusy('');
    }
  };

  const samples = session?.samples || [];

  return (
    <div className="ds-page space-y-6">
      {/* 顶部 Hero */}
      <div className="relative overflow-hidden rounded-[2.5rem] border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-8 text-white shadow-2xl shadow-indigo-950/30">
        <div className="absolute -top-28 -right-20 h-72 w-72 rounded-full bg-indigo-500/20 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-20 h-64 w-64 rounded-full bg-violet-500/10 blur-3xl pointer-events-none" />

        <div className="relative flex flex-wrap items-start justify-between gap-6">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/10 text-[10px] font-black uppercase tracking-[0.3em] text-indigo-200">
              <Crosshair size={12} /> Vision Closed-Loop
            </div>
            <h2 className="mt-4 text-3xl font-black tracking-tight">标定中心</h2>
            <p className="mt-2 text-sm text-slate-400 leading-relaxed">
              从手眼标定、深度抓帧到坐标变换与抓取位姿，一站式完成视觉—机器人闭环配置。
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs font-bold">
              {active ? (
                <>
                  <span className="px-3 py-1.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/20">
                    激活：{active.camera_key} · v{active.version}
                  </span>
                  <span className="px-3 py-1.5 rounded-full bg-white/5 text-slate-300 border border-white/10">
                    平移 RMS {fmt(active.metrics?.translationRmsMm, 2)} mm
                  </span>
                  <span className="px-3 py-1.5 rounded-full bg-white/5 text-slate-300 border border-white/10">
                    旋转 RMS {fmt(active.metrics?.rotationRmsDeg, 2)}°
                  </span>
                </>
              ) : (
                <span className="px-3 py-1.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-400/20">
                  尚未激活标定
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={loadAll}
              disabled={busy === 'load'}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 border border-white/10 text-slate-200 text-xs font-black hover:bg-white/15 transition-all disabled:opacity-60"
            >
              <RefreshCw size={14} className={busy === 'load' ? 'animate-spin' : ''} /> 刷新
            </button>
            <button
              onClick={handleSelfTest}
              disabled={busy === 'selftest'}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-500 text-white text-xs font-black hover:bg-indigo-400 shadow-lg shadow-indigo-500/30 transition-all disabled:opacity-60"
            >
              {busy === 'selftest' ? <Loader2 size={14} className="animate-spin" /> : <Zap size={14} />}
              数学自检
            </button>
          </div>
        </div>

        <div className="relative mt-8 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {[
            {
              id: 'calib-capture',
              step: '01',
              title: '设备与采集',
              subtitle: 'Camera & Samples',
              done: Boolean(session && samples.length > 0),
              started: Boolean(session),
              hint: session ? `${samples.length} 个样本` : '创建会话'
            },
            {
              id: 'calib-solve',
              step: '02',
              title: '求解与激活',
              subtitle: 'Solve & Activate',
              done: Boolean(active),
              started: Boolean(solveResult),
              hint: active ? `已激活 v${active.version}` : solveResult ? '待激活' : '等待求解'
            },
            {
              id: 'calib-depth',
              step: '03',
              title: '深度抓帧',
              subtitle: 'Depth Frame',
              done: Boolean(depth),
              started: Boolean(depth),
              hint: depth ? '已抓帧' : '未抓帧'
            },
            {
              id: 'calib-transform',
              step: '04',
              title: '坐标变换',
              subtitle: 'Coordinate Transform',
              done: Boolean(coordResult),
              started: Boolean(depth),
              hint: coordResult ? '已计算坐标' : '待验证'
            },
            {
              id: 'calib-grasp',
              step: '05',
              title: '抓取位姿',
              subtitle: 'Grasp Pose',
              done: Boolean(graspResult),
              started: Boolean(depth),
              hint: graspResult ? '已生成候选' : '未规划'
            },
            {
              id: 'calib-selftest',
              step: '06',
              title: '数学自检',
              subtitle: 'Self-check',
              done: selfTest?.passed === true,
              started: Boolean(selfTest),
              hint: selfTest ? '查看自检结果' : '待自检'
            }
          ].map((wizard) => (
            <button
              key={wizard.step}
              type="button"
              onClick={() => {
                const section = document.getElementById(wizard.id);
                section?.focus({ preventScroll: true });
                section?.scrollIntoView({ block: 'start' });
              }}
              className={`rounded-2xl border px-4 py-3 text-left transition-all hover:bg-white/10 ${
                wizard.done
                  ? 'bg-emerald-500/10 border-emerald-400/30'
                  : wizard.started
                    ? 'bg-white/10 border-indigo-400/30'
                    : 'bg-white/5 border-white/10'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className={`text-[10px] font-black ${wizard.done ? 'text-emerald-300' : 'text-indigo-300'}`}>{wizard.step}</span>
                <span className="text-xs font-black text-white">{wizard.title}</span>
                {wizard.done && <CheckCircle2 size={12} className="ml-auto text-emerald-300" />}
              </div>
              <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-slate-500 mt-1">{wizard.subtitle}</p>
              <p className={`text-[10px] font-bold mt-1 ${wizard.done ? 'text-emerald-300/80' : 'text-slate-400'}`}>{wizard.hint}</p>
            </button>
          ))}
        </div>

        <p className="relative mt-4 text-[11px] text-slate-500 font-medium">
          无硬件：选择「仿真相机」→ 创建会话 → 生成仿真样本 → 求解激活 → 仿真深度抓帧 → 坐标/抓取验证。
        </p>
      </div>

      {error && (
        <div className="p-4 rounded-2xl flex items-center gap-3 bg-rose-50 border border-rose-200 text-rose-700">
          <AlertCircle size={16} className="shrink-0" />
          <span className="text-sm font-medium">{error}</span>
          <button onClick={() => setError(null)} className="ml-auto text-rose-400 hover:text-rose-600"><XCircle size={15} /></button>
        </div>
      )}
      {notice && (
        <div className="p-4 rounded-2xl flex items-center gap-3 bg-emerald-50 border border-emerald-200 text-emerald-700">
          <CheckCircle2 size={16} className="shrink-0" />
          <span className="text-sm font-medium">{notice}</span>
          <button onClick={() => setNotice(null)} className="ml-auto text-emerald-400 hover:text-emerald-600"><XCircle size={15} /></button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* 会话与采集 */}
        <section id="calib-capture" tabIndex={-1} className="ds-card p-7 space-y-5 scroll-mt-24">
          <SectionHeader
            step="01"
            title="会话与样本采集"
            subtitle="Camera · Calibration Session"
            icon={Camera}
            accent="indigo"
            right={session && (
              <span className="text-[10px] font-black text-slate-400 bg-slate-50 border border-slate-100 rounded-full px-2.5 py-1">
                #{session.id} · {session.status}
              </span>
            )}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5">
              <span className="text-xs font-bold text-slate-400 uppercase">相机</span>
              <select
                value={selectedCameraKey}
                onChange={(e) => setSelectedCameraKey(e.target.value)}
                disabled={!canWrite}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-700 disabled:opacity-60"
              >
                {cameraOptions.map((cam) => (
                  <option key={cam.key} value={cam.key}>{cam.label}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-bold text-slate-400 uppercase">配置类型</span>
              <select
                value={rigType}
                onChange={(e) => setRigType(e.target.value as any)}
                disabled={!canWrite}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-slate-700 disabled:opacity-60"
              >
                <option value="eye_to_hand">Eye-to-Hand（相机固定）</option>
                <option value="eye_in_hand">Eye-in-Hand（相机装末端）</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-4 gap-3">
            {(['fx', 'fy', 'cx', 'cy'] as const).map((key) => (
              <label key={key} className="space-y-1">
                <span className="text-[10px] font-black text-slate-400 uppercase">{key}</span>
                <input
                  type="number"
                  value={intrinsics[key]}
                  disabled={!canWrite}
                  onChange={(e) => setIntrinsics((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
                  className="w-full px-2 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 disabled:opacity-60"
                />
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleCreateSession}
              disabled={!canWrite || busy === 'create'}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-black hover:bg-indigo-700 disabled:opacity-60"
            >
              {busy === 'create' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} 创建会话
            </button>
            <span className="text-xs text-slate-400">当前相机：{selectedCamera?.label}</span>
          </div>

          {session && (
            <>
              <div className="flex flex-wrap items-center gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-100">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-500">
                  仿真样本数
                  <input
                    type="number" min={1} max={100} value={simCount}
                    onChange={(e) => setSimCount(Number(e.target.value))}
                    className="w-16 px-2 py-1 rounded-lg border border-slate-200 text-xs font-bold"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs font-bold text-slate-500">
                  种子
                  <input
                    type="number" value={simSeed}
                    onChange={(e) => setSimSeed(Number(e.target.value))}
                    className="w-16 px-2 py-1 rounded-lg border border-slate-200 text-xs font-bold"
                  />
                </label>
                <button
                  onClick={handleSimulateSamples}
                  disabled={!canWrite || busy === 'simulate'}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-violet-600 text-white text-xs font-black hover:bg-violet-700 disabled:opacity-60"
                >
                  {busy === 'simulate' ? <Loader2 size={13} className="animate-spin" /> : <Layers size={13} />} 生成仿真样本
                </button>
                <button
                  onClick={handleCaptureRealSample}
                  disabled={!canWrite || busy === 'capture' || !realCameras.length}
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-black hover:bg-slate-50 disabled:opacity-50"
                >
                  {busy === 'capture' ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />} 采集真实样本
                </button>
              </div>

              <div className="text-xs text-slate-500 font-bold">
                已采集 {samples.length} 个样本（推荐 12+，至少 6）
              </div>

              <div className="max-h-60 overflow-y-auto rounded-2xl border border-slate-100 divide-y divide-slate-100">
                {samples.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400">暂无样本</div>
                ) : samples.map((sample: any) => (
                  <div key={sample.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center font-black">{sample.seq}</span>
                      <div className="min-w-0">
                        <p className="font-bold text-slate-600 truncate">
                          机器人 Z {fmt(sample.robot_pose?.[2]?.[3], 1)}mm · 板 Z {fmt(sample.board_pose?.[2]?.[3], 1)}mm
                        </p>
                        <p className="text-slate-400">
                          {sample.quality?.synthetic ? '仿真样本' : `重投影 ${fmt(sample.quality?.reprojRms, 2)}px · 角点 ${sample.quality?.cornerCount ?? '—'}`}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => handleDeleteSample(sample.id)}
                      disabled={!canWrite || busy === 'delete'}
                      className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-50 disabled:opacity-50"
                      title="删除样本"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        {/* 求解与激活 */}
        <section id="calib-solve" tabIndex={-1} className="ds-card p-7 space-y-5 scroll-mt-24">
          <SectionHeader
            step="02"
            title="求解与激活"
            subtitle="Hand-Eye Solve · Activation"
            icon={Crosshair}
            accent="emerald"
            right={(
              <button
                onClick={handleSolve}
                disabled={!canWrite || !session || busy === 'solve'}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black hover:bg-emerald-700 shadow-lg shadow-emerald-600/20 disabled:opacity-50"
              >
                {busy === 'solve' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} 求解外参
              </button>
            )}
          />

          {solveResult ? (
            <div className="space-y-4">
              <div className={`p-4 rounded-2xl border ${solveResult.metrics?.passed ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
                <div className="flex items-center gap-2 font-black text-sm">
                  {solveResult.metrics?.passed ? <CheckCircle2 size={16} className="text-emerald-600" /> : <AlertCircle size={16} className="text-amber-600" />}
                  <span className={solveResult.metrics?.passed ? 'text-emerald-700' : 'text-amber-700'}>
                    {solveResult.metrics?.passed ? '精度通过' : '未通过精度门槛'}
                  </span>
                  <span className="ml-auto text-xs text-slate-500">版本 v{solveResult.version}</span>
                </div>
                <div className="grid grid-cols-2 gap-3 mt-3 text-xs">
                  <div className="p-2.5 rounded-xl bg-white/70">
                    <span className="text-slate-400 font-bold">平移 RMS</span>
                    <p className="text-slate-700 font-black">{fmt(solveResult.metrics?.translationRmsMm, 3)} mm</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white/70">
                    <span className="text-slate-400 font-bold">旋转 RMS</span>
                    <p className="text-slate-700 font-black">{fmt(solveResult.metrics?.rotationRmsDeg, 3)} °</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white/70">
                    <span className="text-slate-400 font-bold">平移最大残差</span>
                    <p className="text-slate-700 font-black">{fmt(solveResult.metrics?.translationMaxMm, 3)} mm</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white/70">
                    <span className="text-slate-400 font-bold">旋转最大残差</span>
                    <p className="text-slate-700 font-black">{fmt(solveResult.metrics?.rotationMaxDeg, 3)} °</p>
                  </div>
                </div>
                {solveResult.metrics?.passed && (
                  <button
                    onClick={() => handleActivate(solveResult.calibrationId)}
                    disabled={!canWrite || busy === 'activate'}
                    className="mt-3 w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-black hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {busy === 'activate' ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />} 激活该标定
                  </button>
                )}
              </div>
              <pre className="text-[10px] leading-relaxed bg-slate-900 text-slate-300 rounded-2xl p-4 overflow-auto max-h-40">
{JSON.stringify(solveResult.extrinsics, null, 2)}
              </pre>
            </div>
          ) : (
            <div className="p-8 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-center text-xs text-slate-400">
              先采集样本，再点击「求解外参」
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-slate-400 uppercase tracking-wider">版本历史</span>
              <span className="text-xs text-slate-400">最近 {versions.length} 条</span>
            </div>
            {versions.length === 0 ? (
              <div className="text-xs text-slate-400">暂无版本</div>
            ) : versions.slice(0, 6).map((v: any) => (
              <div key={v.id} className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-100 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-black text-slate-600">v{v.version}</span>
                  <span className="text-slate-400">{v.camera_key || session?.camera_key}</span>
                  {v.is_active && <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-600 font-black">激活</span>}
                  <span className={`px-2 py-0.5 rounded-full font-black ${v.metrics?.passed ? 'bg-indigo-50 text-indigo-600' : 'bg-amber-50 text-amber-600'}`}>
                    {v.metrics?.passed ? '通过' : '未通过'}
                  </span>
                </div>
                {!v.is_active && v.metrics?.passed && (
                  <button
                    onClick={() => handleActivate(v.id)}
                    disabled={!canWrite || busy === 'activate'}
                    className="text-indigo-600 font-black hover:text-indigo-800 disabled:opacity-50"
                  >
                    激活
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 深度抓帧 A2 */}
        <section id="calib-depth" tabIndex={-1} className="ds-card p-7 space-y-5 scroll-mt-24">
          <SectionHeader
            step="03"
            title="深度抓帧与质量"
            subtitle="Depth Capture · Quality"
            icon={Activity}
            accent="sky"
          />
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => handleDepthCapture(true)}
              disabled={Boolean(busy)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 text-white text-xs font-black hover:bg-sky-700 disabled:opacity-60"
            >
              {busy === 'depth-sim' ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />} 仿真深度抓帧
            </button>
            <button
              onClick={() => handleDepthCapture(false)}
              disabled={Boolean(busy) || !realCameras.some((c) => c.type === 'realsense')}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-black hover:bg-slate-50 disabled:opacity-50"
            >
              {busy === 'depth-real' ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />} 真实 RealSense 抓帧
            </button>
          </div>

          {depth ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50">
                  <span className="text-slate-400 font-bold">有效像素</span>
                  <p className="text-slate-700 font-black">{fmt((depth.quality?.validRatio ?? 0) * 100, 1)}%</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50">
                  <span className="text-slate-400 font-bold">深度噪声</span>
                  <p className="text-slate-700 font-black">{fmt(depth.quality?.noiseMm, 2)} mm</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50">
                  <span className="text-slate-400 font-bold">中值深度</span>
                  <p className="text-slate-700 font-black">{fmt(depth.quality?.medianMm, 1)} mm</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50">
                  <span className="text-slate-400 font-bold">来源</span>
                  <p className="text-slate-700 font-black">{depth.simulated ? '仿真' : 'RealSense'}</p>
                </div>
              </div>
              <div className="text-[10px] text-slate-400 font-mono">
                captureId: {depth.id} · fx {fmt(depth.intrinsics?.fx, 1)} · fy {fmt(depth.intrinsics?.fy, 1)} · cx {fmt(depth.intrinsics?.cx, 1)} · cy {fmt(depth.intrinsics?.cy, 1)}
              </div>
              <div className="flex gap-2">
                <a
                  href={`/api/vision/depth/frame/${depth.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 text-slate-600 text-xs font-black hover:bg-slate-200"
                >
                  <Download size={13} /> 下载深度帧（16-bit PNG）
                </a>
                <span className="text-xs text-slate-400 self-center">同一 captureId 可用于检测/分割</span>
              </div>
            </div>
          ) : (
            <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-400 text-center">
              尚无深度抓帧。无硬件时点击「仿真深度抓帧」即可看到质量指标。
            </div>
          )}
        </section>

        {/* A3 坐标变换 */}
        <section id="calib-transform" tabIndex={-1} className="ds-card p-4 sm:p-7 space-y-5 scroll-mt-24">
          <SectionHeader
            step="04"
            title="坐标变换"
            subtitle="Pixel → Camera → Base"
            icon={Crosshair}
            accent="violet"
          />
          <p className="text-xs text-slate-500 leading-relaxed">
            使用当前激活标定把像素 + 深度变换到机器人基座；可做工作平面拟合与变换自检。
          </p>
          {depth && (
            <DepthPreview
              key={depth.id}
              frameUrl={`/api/vision/depth/frame/${encodeURIComponent(depth.id)}`}
              onPick={({ u, v }) => setCoordPixel({ u: String(u), v: String(v) })}
            />
          )}
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="text-sm font-semibold">像素 u</span>
              <input
                type="number"
                value={coordPixel.u}
                min={0}
                max={depth?.intrinsics?.width ? depth.intrinsics.width - 1 : undefined}
                step={1}
                onChange={(e) => setCoordPixel((prev) => ({ ...prev, u: e.target.value }))}
                className="ds-input-compact w-24 font-mono tabular-nums"
              />
            </label>
            <label className="space-y-1">
              <span className="text-sm font-semibold">像素 v</span>
              <input
                type="number"
                value={coordPixel.v}
                min={0}
                max={depth?.intrinsics?.height ? depth.intrinsics.height - 1 : undefined}
                step={1}
                onChange={(e) => setCoordPixel((prev) => ({ ...prev, v: e.target.value }))}
                className="ds-input-compact w-24 font-mono tabular-nums"
              />
            </label>
            <button
              onClick={handleTransform}
              disabled={!depth || Boolean(busy)}
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-black hover:bg-indigo-700 disabled:opacity-50"
            >
              {busy === 'coord' ? <Loader2 size={13} className="animate-spin" /> : <Crosshair size={13} />} 像素→基座
            </button>
            <button
              onClick={handlePlaneFit}
              disabled={!depth || busy === 'plane'}
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-600 text-white text-xs font-black hover:bg-sky-700 disabled:opacity-50"
            >
              {busy === 'plane' ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />} 平面拟合
            </button>
            <button
              onClick={handleCoordSelfTest}
              disabled={busy === 'coord-selftest'}
              className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-black hover:bg-slate-50 disabled:opacity-50"
            >
              {busy === 'coord-selftest' ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />} 变换自检
            </button>
          </div>

          {coordResult && (
            <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-100 text-xs space-y-1">
              <div className="font-black text-indigo-700">
                像素 ({fmt(coordResult.pixel?.[0], 0)}, {fmt(coordResult.pixel?.[1], 0)}) · 深度 {fmt(coordResult.depthMm, 1)} mm
              </div>
              <div className="text-slate-600 font-mono">
                相机: [{coordResult.pointCamMm?.map((v: number, i: number) => `${['X', 'Y', 'Z'][i]} ${fmt(v, 1)}`).join(' · ')}] mm
              </div>
              <div className="text-indigo-700 font-mono font-black">
                基座: [{coordResult.pointBaseMm?.map((v: number, i: number) => `${['X', 'Y', 'Z'][i]} ${fmt(v, 1)}`).join(' · ')}] mm
              </div>
              {coordResult.calibration && (
                <div className="text-slate-400">
                  标定 v{coordResult.calibration.version} · {coordResult.calibration.rigType}
                </div>
              )}
            </div>
          )}

          {planeResult && (
            <div className="p-4 rounded-2xl bg-sky-50 border border-sky-100 text-xs space-y-1">
              <div className="font-black text-sky-700">
                工作平面：Z {fmt(planeResult.planeZ, 2)} mm · 内点 {fmt((planeResult.inlierRatio || 0) * 100, 1)}% ·
                RMS {fmt(planeResult.rmsMm, 2)} mm
              </div>
              <div className="text-slate-500 font-mono">
                法向 [{planeResult.normal?.map((v: number) => fmt(v, 3)).join(', ')}]
              </div>
            </div>
          )}

          {coordSelfTest && (
            <div className={`p-3 rounded-xl text-xs font-bold ${coordSelfTest.passed ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
              变换自检 {coordSelfTest.passed ? '通过' : '未通过'} · 最大点误差 {fmt(coordSelfTest.maxPointErrorMm, 6)} mm ·
              最大像素误差 {fmt(coordSelfTest.maxPixelError, 6)} px
            </div>
          )}
        </section>

        {/* A4 抓取位姿 */}
        <section id="calib-grasp" tabIndex={-1} className="ds-card p-7 space-y-5 scroll-mt-24">
          <SectionHeader
            step="05"
            title="抓取位姿"
            subtitle="Grasp Pose · Candidates"
            icon={Layers}
            accent="rose"
          />
          <p className="text-xs text-slate-500 leading-relaxed">
            从当前深度生成候选抓取位姿。无掩码时自动按深度分割（仿真演示）；真实场景可传入目标分割掩码。
          </p>
          <button
            onClick={handleGraspPlan}
            disabled={!depth || busy === 'grasp'}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-black hover:bg-rose-700 disabled:opacity-50"
          >
            {busy === 'grasp' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} 规划抓取位姿
          </button>

          {graspResult?.candidates?.length ? (() => {
            const cand = graspResult.candidates[0];
            return (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-100 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-black text-rose-700">评分 {fmt(cand.score, 3)}</span>
                  <span className="text-slate-400">掩码来源：{graspResult.maskSource === 'provided' ? '分割掩码' : '深度自动'}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 rounded-lg bg-white/70">
                    <span className="text-slate-400 font-bold">抓取位置</span>
                    <p className="text-slate-700 font-mono font-black">
                      [{cand.positionBaseMm?.map((v: number) => fmt(v, 1)).join(', ')}] mm
                    </p>
                  </div>
                  <div className="p-2 rounded-lg bg-white/70">
                    <span className="text-slate-400 font-bold">夹爪宽度</span>
                    <p className="text-slate-700 font-black">{fmt(cand.graspWidthMm, 1)} mm</p>
                  </div>
                  <div className="p-2 rounded-lg bg-white/70">
                    <span className="text-slate-400 font-bold">姿态 RPY</span>
                    <p className="text-slate-700 font-mono font-black">
                      {fmt(cand.orientationDeg?.rx, 1)}°, {fmt(cand.orientationDeg?.ry, 1)}°, {fmt(cand.orientationDeg?.rz, 1)}°
                    </p>
                  </div>
                  <div className="p-2 rounded-lg bg-white/70">
                    <span className="text-slate-400 font-bold">预抓取 / 撤退 Z</span>
                    <p className="text-slate-700 font-mono font-black">
                      {fmt(cand.preGraspPose?.positionBaseMm?.[2], 1)} / {fmt(cand.retreatPose?.positionBaseMm?.[2], 1)} mm
                    </p>
                  </div>
                </div>
              </div>
            );
          })() : graspResult ? (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-700 font-bold">
              未生成候选：{graspResult.message || '请检查掩码/工作空间/夹爪宽度'}
            </div>
          ) : (
            <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-400 text-center">
              点击「规划抓取位姿」生成候选
            </div>
          )}
        </section>

        {/* 数学自检 */}
        <section id="calib-selftest" tabIndex={-1} className="ds-card p-4 sm:p-7 space-y-5 scroll-mt-24">
          <SectionHeader
            step="06"
            title="数学自检"
            subtitle="Synthetic Ground Truth"
            icon={ShieldCheck}
            accent="slate"
          />
          <p className="text-xs text-slate-500 leading-relaxed">
            用已知真值生成合成样本并求解，验证外参方向与精度。该结果与真实硬件无关，可随时运行。
          </p>
          {selfTest ? (
            <div className={`p-4 rounded-2xl border ${selfTest.selftest?.passed ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'}`}>
              <div className="flex items-center gap-2 font-black text-sm">
                {selfTest.selftest?.passed
                  ? <CheckCircle2 size={16} className="text-emerald-600" />
                  : <AlertCircle size={16} className="text-rose-600" />}
                <span className={selfTest.selftest?.passed ? 'text-emerald-700' : 'text-rose-700'}>
                  {selfTest.selftest?.passed ? '自检通过' : '自检未通过'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 mt-3 text-xs">
                <div className="p-2.5 rounded-xl bg-white/70">
                  <span className="text-slate-400 font-bold">平移误差</span>
                  <p className="text-slate-700 font-black">{fmt(selfTest.selftest?.error?.translationErrorMm, 3)} mm</p>
                </div>
                <div className="p-2.5 rounded-xl bg-white/70">
                  <span className="text-slate-400 font-bold">旋转误差</span>
                  <p className="text-slate-700 font-black">{fmt(selfTest.selftest?.error?.rotationErrorDeg, 3)} °</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-400 text-center">
              点击右上角「数学自检」运行
            </div>
          )}
          {configInfo?.defaults?.board && (
            <div className="text-[10px] text-slate-400 font-mono">
              标定板：{configInfo.defaults.board.type} · {configInfo.defaults.board.dictionary} ·
              {configInfo.defaults.board.squaresX}×{configInfo.defaults.board.squaresY} ·
              方格 {configInfo.defaults.board.squareLength}mm · 标记 {configInfo.defaults.board.markerLength}mm
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default CalibrationCenter;
