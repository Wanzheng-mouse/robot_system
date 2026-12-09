
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Upload, Play, Square, Trash2, RefreshCw, Image, FileJson,
  Layers, Activity, CheckCircle2, XCircle, AlertCircle, Loader2,
  X, FolderOpen, TrendingUp, Clock, Target, HardDrive, Zap,
  ChevronLeft, ChevronRight, Star, ShieldCheck, Database,
  Brain, ToggleLeft, ToggleRight, Cpu, Settings, Save,
  RotateCcw, AlertTriangle, PlusCircle, SlidersHorizontal,
  ShieldCheck as ShieldCheckIcon, Cog, FileCheck, CheckCircle,
  Trash, Check, Crosshair, Circle, User, Key, Bell, Download
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { RoleType, SystemMode, ConfigSubKey } from '../types';
import useModelManagement, { Model } from '../hooks/useModelManagement';
import { useTrainingLogic, TrainingSession, TrainedModel } from '../hooks/useTrainingLogic';
import AlgorithmTrainingPanel from './AlgorithmTrainingPanel';
import TemplateBuilder from './TemplateBuilder';
import CalibrationCenter from './CalibrationCenter';
import RobotConnectionPanel from './RobotConnectionPanel';
import { useDialogFocus } from '../hooks/useDialogFocus';

interface ConfigViewProps {
  userRole: RoleType;
  userName: string;
  systemMode: SystemMode;
  activeConfigSub: ConfigSubKey;
  onConfigSubChange: (sub: ConfigSubKey) => void;
}

interface AppConfig {
  robot: {
    ip: string;
    maxSpeedLevel: number;
    gripForceN: number;
    motionTimeoutSec: number;
  };
  safety: {
    collisionSensitivity: number;
    emergencyStopEnabled: boolean;
    softLimitEnabled: boolean;
    jointLimitDeg: number;
    workspaceXMin: number;
    workspaceXMax: number;
    workspaceYMin: number;
    workspaceYMax: number;
    workspaceZMin: number;
    workspaceZMax: number;
    watchdogSec: number;
    disconnectPolicy: string;
    collisionAction: string;
  };
  comm: {
    logLevel: string;
    wsHeartbeatSec: number;
  };
}

function visibleConfig({ robot, safety, comm }: AppConfig): AppConfig {
  return { robot, safety, comm };
}

async function readConfigMutation(res: Response, fallback: string) {
  const body = await res.json().catch(() => null);
  if (res.status === 404 || (res.ok && !body)) {
    throw new Error('当前后端未提供新版参数配置接口，请按维护流程更新后重试。');
  }
  if (!res.ok || !body?.success) {
    throw new Error(body?.message || `${fallback}（HTTP ${res.status}）`);
  }
  return body;
}

interface ConfigMeta {
  version: number;
  updated_at: string;
  updated_by: string;
}

interface ConfigHistoryItem {
  id: number;
  version: number;
  comment: string;
  operator: string;
  created_at: string;
}

type ParamGroupKey = 'robot' | 'safety' | 'comm' | 'history';

interface ParamGroupMeta {
  key: ParamGroupKey;
  label: string;
  desc: string;
  count: string;
  icon: React.ElementType;
  color: string;
  bg: string;
}

const CONFIG_SECTION_LABELS: Record<string, string> = {
  robot: '机器人',
  safety: '安全',
  comm: '通信与日志'
};

const CONFIG_FIELD_LABELS: Record<string, string> = {
  'robot.ip': '机械臂 IP',
  'robot.maxSpeedLevel': '最大运行速度',
  'robot.gripForceN': '夹爪闭合力矩',
  'robot.motionTimeoutSec': '运动超时',
  'safety.collisionSensitivity': '碰撞感应灵敏度',
  'safety.emergencyStopEnabled': '启用后端急停',
  'safety.softLimitEnabled': '启用软限位',
  'safety.jointLimitDeg': '关节软限位',
  'safety.workspaceXMin': '工作空间 X 最小',
  'safety.workspaceXMax': '工作空间 X 最大',
  'safety.workspaceYMin': '工作空间 Y 最小',
  'safety.workspaceYMax': '工作空间 Y 最大',
  'safety.workspaceZMin': '工作空间 Z 最小',
  'safety.workspaceZMax': '工作空间 Z 最大',
  'safety.watchdogSec': '状态看门狗',
  'safety.disconnectPolicy': '断连策略',
  'safety.collisionAction': '碰撞动作',
  'comm.logLevel': '日志级别',
  'comm.wsHeartbeatSec': 'WS 心跳间隔'
};

const CONFIG_SCHEMA_SECTIONS: Record<string, string[]> = {
  robot: ['ip', 'maxSpeedLevel', 'gripForceN', 'motionTimeoutSec'],
  safety: [
    'collisionSensitivity', 'emergencyStopEnabled', 'softLimitEnabled', 'jointLimitDeg',
    'workspaceXMin', 'workspaceXMax', 'workspaceYMin', 'workspaceYMax', 'workspaceZMin', 'workspaceZMax',
    'watchdogSec', 'disconnectPolicy', 'collisionAction'
  ],
  comm: ['logLevel', 'wsHeartbeatSec']
};

const PARAM_GROUPS: ParamGroupMeta[] = [
  {
    key: 'robot',
    label: '机器人',
    desc: '连接地址、运行速度、夹爪与运动超时',
    count: '4 项',
    icon: Zap,
    color: 'var(--warning)',
    bg: 'var(--warning-bg)'
  },
  {
    key: 'safety',
    label: '安全',
    desc: '急停、软限位、工作空间与故障策略',
    count: '13 项',
    icon: ShieldCheck,
    color: 'var(--success)',
    bg: 'var(--success-bg)'
  },
  {
    key: 'comm',
    label: '通信与日志',
    desc: '日志级别与 WebSocket 心跳',
    count: '2 项',
    icon: Bell,
    color: 'var(--accent)',
    bg: 'var(--accent-bg)'
  },
  {
    key: 'history',
    label: '版本历史',
    desc: '可将机器人、安全、通信与日志恢复到历史版本',
    count: '最近 10 次',
    icon: Database,
    color: 'var(--text-muted)',
    bg: 'var(--surface)'
  }
];

const ConfigView: React.FC<ConfigViewProps> = ({ userRole, userName, systemMode, activeConfigSub, onConfigSubChange }) => {
  const isAdmin = userRole === 'admin';

  const subTabs: { key: ConfigSubKey; label: string; icon: React.ElementType }[] = [
    { key: 'param', label: '参数配置', icon: SlidersHorizontal },
    { key: 'calibration', label: '标定中心', icon: Crosshair },
    { key: 'model', label: '模型管理', icon: Layers },
    { key: 'algorithm', label: '模型训练', icon: Cpu },
    { key: 'template', label: '模板库', icon: Target }
  ];

  const {
    detectionModels,
    segmentModels,
    fetchAllModels,
    fetchActiveModel,
    uploadModel,
    removeModel,
    activateModel,
    deactivateModel
  } = useModelManagement();

  // 训练模块逻辑 - 合并入算法配置
  const {
    imageList, isLoadingImages, fetchImages,
    uploadImages, uploadAnnotations, deleteImages, clearAllImages,
    sessions, sessionTotal, sessionTotalPages, isLoadingSessions,
    fetchSessions, sessionStats, fetchSessionStats,
    trainedModels, fetchTrainedModels, activateModel: activateTrainedModel, deactivateModel: deactivateTrainedModel, removeModel: removeTrainedModel,
    downloadWeights,
    epochs, setEpochs, batchSize, setBatchSize, model, setModel,
    isTraining: isTrainingState, trainingProgress, lastTrainingResult,
    startTraining: doStartTraining, stopTraining, subscribeToProgress, unsubscribe, resetTraining,
    error: trainingErrorFromHook, clearError: clearTrainingError,
    visualizationImages, fetchTrainingVisualizations, getVisualizationImageUrl
  } = useTrainingLogic(userName);

  const [activeDetection, setActiveDetection] = useState<Model | null>(null);
  const [activeSegment, setActiveSegment] = useState<Model | null>(null);

  // ===== 系统配置中心（服务端持久化） =====
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configMeta, setConfigMeta] = useState<ConfigMeta>({ version: 0, updated_at: '', updated_by: '' });
  const [configDefaults, setConfigDefaults] = useState<AppConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [configDirty, setConfigDirty] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configNotice, setConfigNotice] = useState<string | null>(null);
  const [configHistory, setConfigHistory] = useState<ConfigHistoryItem[]>([]);
  const [activeParamGroup, setActiveParamGroup] = useState<ParamGroupKey>('robot');
  const [configBaseline, setConfigBaseline] = useState<AppConfig | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [pendingSave, setPendingSave] = useState(false);
  const closeConfigDiff = () => { if (!configSaving) setShowDiff(false); };
  const closePendingSave = () => { if (!configSaving) setPendingSave(false); };
  const configDiffRef = useDialogFocus<HTMLDivElement>(showDiff, closeConfigDiff);
  const pendingSaveRef = useDialogFocus<HTMLDivElement>(pendingSave, closePendingSave);

  const [uploadingType, setUploadingType] = useState<'detection' | 'segment' | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const detectionInputRef = useRef<HTMLInputElement>(null);
  const segmentInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchAllModels();
    fetchActiveModel('detection').then(setActiveDetection);
    fetchActiveModel('segment').then(setActiveSegment);
  }, [fetchAllModels, fetchActiveModel]);

  // ===== 配置中心：加载 / 保存 / 回滚 =====
  const fetchConfig = useCallback(async () => {
    setConfigLoading(true);
    setConfigError(null);
    try {
      const res = await fetch('/api/config');
      const json = await res.json();
      if (!json.success) throw new Error(json.message || '加载配置失败');
      const current = visibleConfig(json.data);
      setConfig(current);
      setConfigBaseline(current);
      setConfigDefaults(visibleConfig(json.defaults));
      setConfigMeta({
        version: json.version,
        updated_at: json.updated_at,
        updated_by: json.updated_by
      });
      setConfigDirty(false);
    } catch (err: any) {
      setConfigError(err.message || '加载配置失败');
    } finally {
      setConfigLoading(false);
    }
  }, []);

  const fetchConfigHistory = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await fetch('/api/config/history?limit=10');
      const json = await res.json();
      if (json.success) setConfigHistory(json.data || []);
    } catch {
      /* 历史读取失败不影响主流程 */
    }
  }, [isAdmin]);

  useEffect(() => {
    fetchConfig();
    fetchConfigHistory();
  }, [fetchConfig, fetchConfigHistory]);

  // 只读角色不展示“版本历史”分组
  useEffect(() => {
    if (!isAdmin && activeParamGroup === 'history') {
      setActiveParamGroup('robot');
    }
  }, [isAdmin, activeParamGroup]);

  const updateConfigField = (section: keyof AppConfig, key: string, value: any) => {
    setConfig(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        [section]: {
          ...(prev[section] as any),
          [key]: value
        }
      } as AppConfig;
    });
    setConfigDirty(true);
    setConfigNotice(null);
  };

  const commitConfigSave = async () => {
    if (!isAdmin || !config || configSaving) return;
    setConfigSaving(true);
    setConfigError(null);
    setConfigNotice(null);
    try {
      const res = await fetch('/api/config/visible', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: config })
      });
      const json = await readConfigMutation(res, '保存配置失败');
      const saved = visibleConfig(json.data);
      setConfig(saved);
      setConfigBaseline(saved);
      setConfigMeta({
        version: json.version,
        updated_at: json.updated_at,
        updated_by: json.updated_by
      });
      setConfigDirty(false);
      setPendingSave(false);
      setShowDiff(false);
      setConfigNotice(`配置已保存并应用（v${json.version}）`);
      fetchConfigHistory();
    } catch (err: any) {
      setConfigError(err.message || '保存配置失败');
    } finally {
      setConfigSaving(false);
    }
  };

  const configDiff = useMemo(() => {
    if (!config || !configBaseline) return [] as { section: string; key: string; label: string; before: any; after: any }[];
    const changes: { section: string; key: string; label: string; before: any; after: any }[] = [];
    for (const section of Object.keys(CONFIG_SCHEMA_SECTIONS)) {
      const beforeSection = (configBaseline as any)[section] || {};
      const afterSection = (config as any)[section] || {};
      for (const key of CONFIG_SCHEMA_SECTIONS[section]) {
        if (JSON.stringify(beforeSection[key]) === JSON.stringify(afterSection[key])) continue;
        const path = `${section}.${key}`;
        changes.push({
          section,
          key,
          label: CONFIG_FIELD_LABELS[path] || path,
          before: beforeSection[key],
          after: afterSection[key]
        });
      }
    }
    return changes;
  }, [config, configBaseline]);

  const dangerChanges = useMemo(
    () => configDiff.filter((entry) => entry.section === 'safety'
      || (entry.section === 'robot' && ['maxSpeedLevel', 'gripForceN', 'motionTimeoutSec'].includes(entry.key))),
    [configDiff]
  );

  const requestSaveConfig = () => {
    if (!isAdmin || !config || configSaving || configDiff.length === 0) return;
    if (dangerChanges.length > 0) {
      setShowDiff(false);
      setPendingSave(true);
      return;
    }
    void commitConfigSave();
  };

  const handleDiscardChanges = () => {
    if (!configBaseline) return;
    setConfig(configBaseline);
    setConfigDirty(false);
    setConfigNotice('已放弃未保存的修改');
  };

  const handleResetConfig = () => {
    if (!isAdmin || !configDefaults) return;
    setConfig(configDefaults);
    setConfigDirty(true);
    setConfigNotice('已载入机器人、安全、通信与日志的默认值，点击「保存并应用」后生效。');
  };

  const cfgDisabled = !isAdmin || configSaving;

  const renderConfigField = (
    section: keyof AppConfig,
    key: string,
    label: string,
    opts: {
      type?: 'number' | 'text' | 'select' | 'boolean' | 'range';
      options?: { label: string; value: string | number }[];
      min?: number;
      max?: number;
      step?: number;
      unit?: string;
      hint?: string;
    } = {}
  ) => {
    if (!config) return null;
    const value = (config[section] as any)[key];
    const inputClass =
      'ds-input w-full min-w-0 px-3.5 py-2.5 text-sm font-semibold ' +
      'focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60 disabled:cursor-not-allowed transition-all';

    return (
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 py-3 border-b border-[var(--border)] last:border-b-0">
        <div className="min-w-0 sm:w-[45%]">
          <label className="text-sm font-semibold text-slate-600 flex items-center gap-1.5">
            {label}
            {opts.unit && <span className="text-[11px] text-slate-400">({opts.unit})</span>}
          </label>
          {opts.hint && <p className="text-[11px] text-slate-400 font-medium mt-0.5 leading-relaxed">{opts.hint}</p>}
        </div>

        <div className="min-w-0 sm:flex-1">
          {opts.type === 'select' ? (
            <select
              className={inputClass}
              value={String(value)}
              disabled={cfgDisabled}
              onChange={e => {
                const matched = opts.options?.find(o => String(o.value) === e.target.value);
                updateConfigField(section, key, matched ? matched.value : e.target.value);
              }}
            >
              {opts.options?.map(o => (
                <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
              ))}
            </select>
          ) : opts.type === 'boolean' ? (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={cfgDisabled}
                aria-pressed={Boolean(value)}
                onClick={() => updateConfigField(section, key, !value)}
                className={`relative w-12 h-7 rounded-full border transition-all disabled:opacity-60 disabled:cursor-not-allowed ${
                  value
                    ? 'bg-emerald-500 border-emerald-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]'
                    : 'bg-slate-200 border-slate-200'
                }`}
              >
                <span className={`absolute top-0.5 w-6 h-6 rounded-full bg-white shadow-md transition-all duration-300 ${
                  value ? 'left-[22px]' : 'left-0.5'
                }`} />
              </button>
            </div>
          ) : opts.type === 'range' ? (
            <div className="px-3.5 py-2.5 bg-[var(--surface)] border border-[var(--border)] rounded-xl flex items-center gap-3">
              <input
                type="range"
                min={opts.min}
                max={opts.max}
                step={opts.step}
                value={Number(value)}
                disabled={cfgDisabled}
                onChange={e => updateConfigField(section, key, Number(e.target.value))}
                className="flex-1 accent-indigo-600 h-1.5 rounded-lg appearance-none cursor-pointer disabled:opacity-60"
              />
              <span className="text-sm font-bold text-indigo-600 mono min-w-[4ch] text-right">{value}{opts.unit}</span>
            </div>
          ) : (
            <input
              type={opts.type === 'text' ? 'text' : 'number'}
              min={opts.min}
              max={opts.max}
              step={opts.step}
              value={String(value ?? '')}
              disabled={cfgDisabled}
              onChange={e => updateConfigField(
                section,
                key,
                opts.type === 'text' ? e.target.value : Number(e.target.value)
              )}
              className={inputClass}
            />
          )}
        </div>
      </div>
    );
  };

  const handleRollbackConfig = async (version: number) => {
    if (!isAdmin) return;
    if (!window.confirm(`确认将机器人、安全、通信与日志配置回滚到 v${version}？视觉默认值和本浏览器的算法节点参数不变。`)) return;
    setConfigSaving(true);
    setConfigError(null);
    setConfigNotice(null);
    try {
      const res = await fetch('/api/config/visible/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version })
      });
      const json = await readConfigMutation(res, '回滚失败');
      const saved = visibleConfig(json.data);
      setConfig(saved);
      setConfigBaseline(saved);
      setConfigMeta({
        version: json.version,
        updated_at: json.updated_at,
        updated_by: json.updated_by
      });
      setConfigDirty(false);
      setConfigNotice(`可见配置已回滚到 v${version}，当前版本 v${json.version}；视觉默认值未改动。`);
      fetchConfigHistory();
    } catch (err: any) {
      setConfigError(err.message || '回滚失败');
    } finally {
      setConfigSaving(false);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  };

  const handleUpload = useCallback(async (file: File, type: 'detection' | 'segment') => {
    setUploadingType(type);
    setUploadProgress(0);
    setUploadError(null);
    setUploadSuccess(null);

    let progress = 0;
    const interval = setInterval(() => {
      progress += Math.random() * 15 + 5;
      if (progress >= 90) {
        clearInterval(interval);
      }
      setUploadProgress(Math.min(progress, 89));
    }, 150);

    try {
      await uploadModel(file, type, file.name.replace(/\.[^.]+$/, ''), userName);
      clearInterval(interval);
      setUploadProgress(100);
      setUploadSuccess(`上传成功: ${file.name}`);
      // 刷新激活模型
      const active = await fetchActiveModel(type);
      if (type === 'detection') setActiveDetection(active);
      else setActiveSegment(active);
      setTimeout(() => {
        setUploadSuccess(null);
        setUploadProgress(0);
        setUploadingType(null);
      }, 2000);
    } catch (err: any) {
      clearInterval(interval);
      setUploadError(err.message || '上传失败');
      setUploadingType(null);
      setUploadProgress(0);
    }
  }, [uploadModel, fetchActiveModel, userName]);

  const handleDetectionFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = '.' + file.name.split('.').pop()?.toLowerCase();
    if (!['.pt', '.pth', '.onnx', '.engine', '.bin'].includes(ext)) {
      setUploadError('不支持的文件格式');
      return;
    }
    handleUpload(file, 'detection');
    if (detectionInputRef.current) detectionInputRef.current.value = '';
  };

  const handleSegmentFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = '.' + file.name.split('.').pop()?.toLowerCase();
    if (!['.pt', '.pth', '.onnx', '.engine', '.bin'].includes(ext)) {
      setUploadError('不支持的文件格式');
      return;
    }
    handleUpload(file, 'segment');
    if (segmentInputRef.current) segmentInputRef.current.value = '';
  };

  const handleDelete = async (model: Model) => {
    if (!window.confirm(`确认删除模型 "${model.name}" 吗？此操作不可恢复。`)) return;
    setDeletingId(model.id);
    try {
      await removeModel(model.id, userName, userRole);
      await fetchAllModels();
      // 如果删除的是激活模型，刷新激活状态
      if (model.is_active) {
        const active = await fetchActiveModel(model.type);
        if (model.type === 'detection') setActiveDetection(active);
        else setActiveSegment(active);
      }
    } catch (err: any) {
      alert(err.message || '删除失败');
    } finally {
      setDeletingId(null);
    }
  };

  const handleActivate = async (model: Model) => {
    try {
      await activateModel(model.id, model.type, userName, userRole);
      await fetchAllModels();
      const active = await fetchActiveModel(model.type);
      if (model.type === 'detection') setActiveDetection(active);
      else setActiveSegment(active);
    } catch (err: any) {
      alert(err.message || '激活失败');
    }
  };

  const handleDeactivate = async (model: Model) => {
    try {
      await deactivateModel(model.id, model.type, userName, userRole);
      await fetchAllModels();
      const active = await fetchActiveModel(model.type);
      if (model.type === 'detection') setActiveDetection(active);
      else setActiveSegment(active);
    } catch (err: any) {
      alert(err.message || '取消激活失败');
    }
  };

  // --- 渲染模型列表项 ---
  const renderModelItem = (model: Model, isActive: boolean) => (
    <div
      key={model.id}
      className={`flex items-center justify-between p-3 rounded-xl border transition-all ${
        isActive ? 'bg-indigo-50 border-indigo-200' : 'bg-slate-50 border-slate-200 hover:border-slate-300'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${isActive ? 'bg-indigo-600' : 'bg-slate-300'}`}>
          <Database size={14} className={isActive ? 'text-white' : 'text-slate-500'} />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-sm font-bold text-slate-700 truncate">{model.name}</p>
            {isActive && (
              <span className="text-xs font-semibold bg-indigo-600 text-white px-1.5 py-0.5 rounded-full shrink-0">使用中</span>
            )}
          </div>
          <p className="text-xs text-slate-400 truncate">
            {model.file_path ? (
              <span title={model.file_path}>{model.file_path.split('/').pop()}</span>
            ) : '无路径文件'} {model.file_size ? `· ${formatFileSize(model.file_size)}` : ''}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0 ml-2">
        {isAdmin && (
          <>
            {!isActive && (
              <button
                onClick={() => handleActivate(model)}
                className="p-1.5 hover:bg-indigo-100 rounded-lg transition-colors text-indigo-500" title="激活使用"
              >
                <Check size={14} />
              </button>
            )}
            {isActive && (
              <button
                onClick={() => handleDeactivate(model)}
                className="p-1.5 hover:bg-amber-100 rounded-lg transition-colors text-amber-400 hover:text-amber-600"
                title="取消激活"
              >
                <X size={14} />
              </button>
            )}
            <button
              onClick={() => handleDelete(model)}
              disabled={deletingId === model.id}
              className="p-1.5 hover:bg-rose-100 rounded-lg transition-colors text-rose-400 hover:text-rose-600"
              title={isActive ? '当前激活模型，先切换其他模型后再删除' : '删除模型'}
            >
              {deletingId === model.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            </button>
          </>
        )}
      </div>
    </div>
  );

  // --- 渲染上传卡片 ---
  const renderUploadSection = (
    title: string,
    type: 'detection' | 'segment',
    models: Model[],
    activeModel: Model | null,
    inputRef: React.RefObject<HTMLInputElement | null>,
    onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void,
    accentColor: 'indigo' | 'emerald'
  ) => {
    const color = accentColor === 'indigo' ? {
      border: 'var(--primary-border)',
      bg: 'var(--primary-bg)',
      text: 'var(--primary)',
      progress: 'var(--primary)',
      iconBg: 'var(--primary-bg)',
      badge: 'var(--primary-bg)'
    } : {
      border: 'var(--success-border)',
      bg: 'var(--success-bg)',
      text: 'var(--success)',
      progress: 'var(--success)',
      iconBg: 'var(--success-bg)',
      badge: 'var(--success-bg)'
    };
    const isUploading = uploadingType === type;

    return (
      <div className="space-y-5">
        {/* 模块标题 */}
        <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
          {type === 'detection' ? (
            <div className="w-8 h-8 bg-indigo-100 rounded-lg flex items-center justify-center">
              <Crosshair size={16} className="text-indigo-600" />
            </div>
          ) : (
            <div className="w-8 h-8 bg-emerald-100 rounded-lg flex items-center justify-center">
              <Circle size={16} className="text-emerald-600" />
            </div>
          )}
          <h4 className={`text-sm font-bold ${accentColor === 'indigo' ? 'text-indigo-700' : 'text-emerald-700'}`}>
            {title}
          </h4>
        </div>

        {/* 当前激活 */}
        {activeModel && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">当前使用</p>
            {renderModelItem(activeModel, true)}
          </div>
        )}

        {/* 模型列表 */}
        {models.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                {isAdmin ? '所有模型' : '其他模型'}
              </p>
              <button
                onClick={() => fetchAllModels()}
                className="p-1 hover:bg-slate-100 rounded transition-colors"
                title="刷新列表"
              >
                <RefreshCw size={10} className="text-slate-400" />
              </button>
            </div>
            {models
              .filter(m => !m.is_active)
              .map(m => renderModelItem(m, false))}
          </div>
        )}

        {/* 上传区域 */}
        <div className="space-y-3">
          <input
            ref={inputRef}
            type="file"
            accept=".pt,.pth,.onnx,.engine,.bin"
            onChange={onFileChange}
            className="hidden"
          />
          <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
            <Upload size={13} /> 上传新权重
          </label>

          {isUploading && (
            <div className="p-4 border rounded-xl space-y-2" style={{ backgroundColor: color.bg, borderColor: color.border }}>
              <div className="flex items-center gap-2">
                <Loader2 size={14} className="animate-spin" style={{ color: color.text }} />
                <p className="text-xs font-bold text-slate-600">上传中...</p>
                <span className="text-xs text-slate-400 ml-auto">{Math.round(uploadProgress)}%</span>
              </div>
              <div className="w-full h-1.5 bg-white rounded-full overflow-hidden">
                <motion.div
                  className="h-full rounded-full" style={{ backgroundColor: color.progress }}
                  initial={{ width: 0 }}
                  animate={{ width: `${uploadProgress}%` }}
                  transition={{ duration: 0.3 }}
                />
              </div>
            </div>
          )}

          {!isUploading && (
            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.99 }}
              onClick={() => inputRef.current?.click()}
              className="w-full p-4 border-2 border-dashed rounded-xl flex flex-col items-center gap-2 hover:bg-[var(--surface-hover)] focus-visible:outline group" style={{ borderColor: color.border }}
            >
              <div className="w-10 h-10 rounded-lg flex items-center justify-center" style={{ backgroundColor: color.iconBg }}>
                <Upload size={18} style={{ color: color.text }} />
              </div>
              <p className="text-xs font-bold text-slate-500">点击上传权重文件</p>
              <span className="text-xs font-medium px-2 py-0.5 rounded-full" style={{ backgroundColor: color.badge }}>支持 .pt .pth .onnx .engine .bin</span>
            </motion.button>
          )}
        </div>
      </div>
    );
  };

  const visibleParamGroups = PARAM_GROUPS.filter(group => group.key !== 'history' || isAdmin);
  const activeParamMeta = visibleParamGroups.find(group => group.key === activeParamGroup) || visibleParamGroups[0];

  const renderParamGroupHeader = (meta: ParamGroupMeta) => (
    <div className="flex items-start justify-between gap-4 pb-5 mb-6 border-b border-slate-100">
      <div className="flex items-start gap-3 min-w-0">
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
          style={{ background: meta.bg, color: meta.color }}
        >
          <meta.icon size={18} />
        </div>
        <div className="min-w-0">
          <h4 className="text-base font-black text-slate-800">{meta.label}</h4>
          <p className="text-xs text-slate-400 font-medium mt-0.5">{meta.desc}</p>
        </div>
      </div>
      <span className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-100 text-xs font-bold text-slate-400">
        {meta.count}
      </span>
    </div>
  );

  return (
    <div className="ds-page space-y-6">

      {uploadError && (
        <div className="p-4 rounded-xl flex items-center gap-3" style={{ background: 'var(--danger-bg)', borderColor: 'var(--danger-border)' }}>
          <AlertCircle size={15} className="shrink-0" style={{ color: 'var(--danger)' }} />
          <p className="text-sm" style={{ color: 'var(--danger)' }}>{uploadError}</p>
          <button onClick={() => setUploadError(null)} className="ml-auto p-1 rounded" style={{ background: 'var(--danger-bg)' }}>
            <X size={13} style={{ color: 'var(--danger)' }} />
          </button>
        </div>
      )}

      {uploadSuccess && (
        <div className="p-4 rounded-xl flex items-center gap-3" style={{ background: 'var(--success-bg)', borderColor: 'var(--success-border)' }}>
          <CheckCircle2 size={15} className="shrink-0" style={{ color: 'var(--success)' }} />
          <p className="text-sm" style={{ color: 'var(--success)' }}>{uploadSuccess}</p>
        </div>
      )}

      {/* 参数配置（服务端持久化） */}
      {activeConfigSub === 'param' && (
        <div className="ds-card ds-card-lg config-parameter-shell p-4 sm:p-6 min-h-[520px] w-full relative">
          <div className="absolute top-0 right-0 p-8 text-slate-100 pointer-events-none">
            <Settings size={160} strokeWidth={0.5} />
          </div>

          <div className="relative z-elevated">
            <div className="flex flex-wrap items-start justify-between gap-4 mb-8">
              <div>
                <h3 className="text-xl font-bold text-slate-800 mb-1">系统参数</h3>
                <p className="text-slate-500 text-sm max-w-2xl">
                  管理机器人、安全、通信与日志参数，保存后写入审计日志。检测、选择和分割参数请到「算法监控」的节点参数窗口调整。
                </p>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  {configMeta.version > 0 && (
                    <p className="text-xs font-bold text-slate-400">
                      当前版本 v{configMeta.version} · 更新人 {configMeta.updated_by} · {configMeta.updated_at}
                    </p>
                  )}
                  {configDirty && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-600 text-[11px] font-black">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                      有未保存修改
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {!isAdmin && (
                  <span className="px-3 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-600 text-xs font-black">
                    只读 · 仅管理员可修改
                  </span>
                )}
                <button
                  onClick={fetchConfig}
                  disabled={configLoading}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 text-slate-600 text-xs font-black hover:bg-slate-200 transition-all disabled:opacity-60"
                >
                  <RefreshCw size={14} className={configLoading ? 'animate-spin' : ''} /> 刷新
                </button>
                {isAdmin && (
                  <>
                    {configDirty && (
                      <button
                        onClick={() => setShowDiff(true)}
                        disabled={configSaving}
                        className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-black hover:bg-slate-50 transition-all disabled:opacity-60"
                      >
                        <FileJson size={14} /> 查看变更 {configDiff.length}
                      </button>
                    )}
                    <button
                      onClick={handleResetConfig}
                      disabled={configSaving}
                      className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-black hover:bg-slate-50 transition-all disabled:opacity-60"
                    >
                      <RotateCcw size={14} /> 恢复默认
                    </button>
                    <button
                      onClick={requestSaveConfig}
                      disabled={!configDirty || configSaving}
                      className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-black hover:bg-indigo-700 shadow-lg shadow-indigo-600/20 transition-all disabled:opacity-60"
                    >
                      {configSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                      {configSaving ? '保存中...' : '保存并应用'}
                    </button>
                  </>
                )}
              </div>
            </div>

            {configError && (
              <div className="mb-6 p-4 rounded-xl flex items-center gap-3" style={{ background: 'var(--danger-bg)', border: '1px solid var(--danger-border)' }}>
                <AlertCircle size={15} className="shrink-0" style={{ color: 'var(--danger)' }} />
                <p className="text-sm" style={{ color: 'var(--danger)' }}>{configError}</p>
                <button onClick={() => setConfigError(null)} className="ml-auto p-1 rounded">
                  <X size={13} style={{ color: 'var(--danger)' }} />
                </button>
              </div>
            )}
            {configNotice && (
              <div className="mb-6 p-4 rounded-xl flex items-center gap-3" style={{ background: 'var(--success-bg)', border: '1px solid var(--success-border)' }}>
                <CheckCircle2 size={15} className="shrink-0" style={{ color: 'var(--success)' }} />
                <p className="text-sm" style={{ color: 'var(--success)' }}>{configNotice}</p>
                <button onClick={() => setConfigNotice(null)} className="ml-auto p-1 rounded">
                  <X size={13} style={{ color: 'var(--success)' }} />
                </button>
              </div>
            )}

            {configLoading && !config ? (
              <div className="flex items-center justify-center py-24 text-slate-400">
                <Loader2 className="animate-spin" size={28} />
              </div>
            ) : config ? (
              <div className="grid grid-cols-1 lg:grid-cols-[232px_minmax(0,1fr)] gap-5 items-start">
                <aside className="ds-config-group rounded-[20px] p-3 lg:sticky lg:top-4">
                  <div className="hidden lg:flex items-center justify-between px-2 pt-1 pb-2">
                    <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest">配置目录</span>
                    {configDirty && (
                      <span className="w-2 h-2 rounded-full bg-amber-400" title="有未保存修改" />
                    )}
                  </div>
                  <nav className="flex lg:flex-col gap-1.5 overflow-x-auto pb-1 lg:pb-0">
                    {visibleParamGroups.map((group) => {
                      const active = activeParamGroup === group.key;
                      return (
                        <button
                          key={group.key}
                          type="button"
                          onClick={() => setActiveParamGroup(group.key)}
                          aria-current={active ? 'page' : undefined}
                          title={group.desc}
                          className={`flex items-center gap-2.5 shrink-0 lg:w-full px-3 py-2.5 rounded-xl text-left border transition-all ${
                            active
                              ? 'bg-white border-slate-100 shadow-sm'
                              : 'bg-transparent border-transparent hover:bg-white/70'
                          }`}
                        >
                          <span
                            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors"
                            style={{
                              background: active ? group.bg : 'var(--surface)',
                              color: active ? group.color : 'var(--text-muted)'
                            }}
                          >
                            <group.icon size={15} />
                          </span>
                          <span className="min-w-0">
                            <span className={`block text-xs font-black ${active ? 'text-slate-800' : 'text-slate-500'}`}>
                              {group.label}
                            </span>
                            <span className="hidden lg:block text-[10px] font-medium text-slate-400 truncate">
                              {group.count}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </nav>
                  <div className="hidden lg:block mt-3 pt-3 border-t border-slate-200/70 px-2 space-y-2">
                    <div className="flex items-center gap-2 text-[11px] font-bold">
                      <span className={`w-2 h-2 rounded-full ${configDirty ? 'bg-amber-400' : 'bg-emerald-400'}`} />
                      <span className={configDirty ? 'text-amber-600' : 'text-slate-400'}>
                        {configDirty ? '有未保存修改' : '配置已同步'}
                      </span>
                    </div>
                    <p className="text-[10px] leading-relaxed text-slate-400">
                      保存后立即应用，并自动写入审计日志与版本历史。
                    </p>
                  </div>
                </aside>

                <div className="ds-config-group min-w-0 rounded-[20px] p-4 sm:p-5">
                  {renderParamGroupHeader(activeParamMeta)}

                  {activeParamGroup === 'robot' && (
                    <div className="space-y-5">
                      <RobotConnectionPanel
                        role={userRole}
                        ip={config?.robot?.ip || ''}
                      />
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {renderConfigField('robot', 'ip', '机械臂 IP', { type: 'text', hint: '修改后下一次运动/状态请求即生效' })}
                      {renderConfigField('robot', 'maxSpeedLevel', '最大运行速度', {
                        type: 'select',
                        options: [
                          { label: '节能模式 (0.2 m/s)', value: 0 },
                          { label: '最佳平衡 (0.5 m/s)', value: 1 },
                          { label: '高性能模式 (1.2 m/s)', value: 2 },
                          { label: '极速模式 (2.0 m/s)', value: 3 }
                        ]
                      })}
                      {renderConfigField('robot', 'gripForceN', '夹爪闭合力矩', { type: 'range', min: 10, max: 100, step: 1, unit: 'N', hint: '建议 20N ~ 80N' })}
                      {renderConfigField('robot', 'motionTimeoutSec', '运动超时', { type: 'number', min: 5, max: 300, step: 1, unit: 's' })}
                      </div>
                    </div>
                  )}

                  {activeParamGroup === 'safety' && (
                    <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
                      <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-4 sm:p-5 space-y-4">
                        <div>
                          <p className="text-xs font-black text-slate-700">急停与软限位</p>
                          <p className="text-[10px] text-slate-400 mt-0.5">决定后端是否拦截危险运动</p>
                        </div>
                        {renderConfigField('safety', 'collisionSensitivity', '碰撞感应灵敏度', {
                          type: 'select',
                          options: [
                            { label: '宽松 (重型工业环境)', value: 0 },
                            { label: '标准 (平衡模式)', value: 1 },
                            { label: '严格 (人机协作环境)', value: 2 }
                          ]
                        })}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {renderConfigField('safety', 'emergencyStopEnabled', '启用后端急停', { type: 'boolean' })}
                          {renderConfigField('safety', 'softLimitEnabled', '启用软限位', { type: 'boolean' })}
                        </div>
                        {renderConfigField('safety', 'jointLimitDeg', '关节软限位', { type: 'number', min: 90, max: 180, step: 1, unit: '±°' })}
                      </div>

                      <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-4 sm:p-5">
                        <div className="mb-4">
                          <p className="text-xs font-black text-slate-700">工作空间</p>
                          <p className="text-[10px] text-slate-400 mt-0.5">单位 mm，超出范围的运动会拒绝执行</p>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-3 gap-y-1">
                          {renderConfigField('safety', 'workspaceXMin', 'X 最小', { type: 'number', min: -1000, max: 2000, step: 10 })}
                          {renderConfigField('safety', 'workspaceXMax', 'X 最大', { type: 'number', min: -1000, max: 2000, step: 10 })}
                          {renderConfigField('safety', 'workspaceYMin', 'Y 最小', { type: 'number', min: -1000, max: 1000, step: 10 })}
                          {renderConfigField('safety', 'workspaceYMax', 'Y 最大', { type: 'number', min: -1000, max: 1000, step: 10 })}
                          {renderConfigField('safety', 'workspaceZMin', 'Z 最小', { type: 'number', min: -500, max: 1500, step: 10 })}
                          {renderConfigField('safety', 'workspaceZMax', 'Z 最大', { type: 'number', min: -500, max: 1500, step: 10 })}
                        </div>
                      </div>

                      <div className="rounded-xl border border-slate-100 bg-slate-50/50 p-4 sm:p-5 2xl:col-span-2">
                        <div className="mb-4">
                          <p className="text-xs font-black text-slate-700">故障与断连策略</p>
                          <p className="text-[10px] text-slate-400 mt-0.5">状态失联、连接断开或检测到碰撞时的处理方式</p>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                          {renderConfigField('safety', 'watchdogSec', '状态看门狗', { type: 'number', min: 3, max: 60, step: 1, unit: 's' })}
                          {renderConfigField('safety', 'disconnectPolicy', '断连策略', {
                            type: 'select',
                            options: [
                              { label: '不动作', value: 'none' },
                              { label: '停止运动', value: 'stop' },
                              { label: '触发急停', value: 'estop' }
                            ]
                          })}
                          {renderConfigField('safety', 'collisionAction', '碰撞动作', {
                            type: 'select',
                            options: [
                              { label: '仅告警', value: 'alarm' },
                              { label: '停止运动', value: 'stop' },
                              { label: '触发急停', value: 'estop' }
                            ]
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {activeParamGroup === 'comm' && (
                    <div className="space-y-5">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        {renderConfigField('comm', 'logLevel', '日志级别', {
                          type: 'select',
                          options: [
                            { label: 'debug', value: 'debug' },
                            { label: 'info', value: 'info' },
                            { label: 'warn', value: 'warn' },
                            { label: 'error', value: 'error' }
                          ]
                        })}
                        {renderConfigField('comm', 'wsHeartbeatSec', 'WS 心跳间隔', { type: 'number', min: 5, max: 120, step: 1, unit: 's' })}
                      </div>
                      <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4 flex items-start gap-2.5">
                        <AlertCircle size={14} className="text-slate-400 mt-0.5 shrink-0" />
                        <p className="text-xs text-slate-500 leading-relaxed">
                          日志级别影响后端日志写入量；WebSocket 心跳过短会增加连接开销，建议保持 15–30s。
                        </p>
                      </div>
                    </div>
                  )}

                  {activeParamGroup === 'history' && isAdmin && (
                    <div className="rounded-2xl border border-slate-200 overflow-hidden">
                      <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                        <span className="text-xs font-black text-slate-500 uppercase tracking-widest">版本历史</span>
                        <span className="text-xs text-slate-400">最近 10 次</span>
                      </div>
                      {configHistory.length === 0 ? (
                        <div className="ds-empty py-12">
                          <Database size={22} />
                          <span className="ds-empty-desc">暂无历史版本</span>
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {configHistory.map(item => (
                            <div key={item.id} className="px-5 py-3 flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-slate-700">
                                  v{item.version}
                                  <span className="ml-2 text-xs font-medium text-slate-400">{item.comment}</span>
                                </p>
                                <p className="text-xs text-slate-400">{item.operator} · {item.created_at}</p>
                              </div>
                              <button
                                onClick={() => handleRollbackConfig(item.version)}
                                disabled={configSaving}
                                className="px-3 py-1.5 rounded-lg text-xs font-black text-indigo-600 bg-indigo-50 hover:bg-indigo-100 transition-all disabled:opacity-60"
                              >
                                回滚
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-8 text-center text-sm text-slate-400">配置加载失败，请点击刷新重试</div>
            )}
          </div>

          {/* G4：变更预览 */}
          <AnimatePresence>
            {showDiff && (
              <motion.div
                className="fixed inset-0 z-modal flex items-center justify-center p-4 sm:p-8"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={closeConfigDiff} />
                <motion.div
                  ref={configDiffRef}
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="config-diff-title"
                  tabIndex={-1}
                  className="relative w-full max-w-2xl max-h-[86vh] ds-card flex flex-col overflow-hidden"
                  initial={{ scale: 0.96, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.96, opacity: 0 }}
                >
                  <div className="shrink-0 px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
                    <div>
                      <h3 id="config-diff-title" className="text-lg font-black text-slate-800">待应用的变更（{configDiff.length}）</h3>
                      <p className="text-xs text-slate-400 mt-1">当前为本地草稿，确认后才会写入服务端并生成新版本。</p>
                    </div>
                    <button type="button" onClick={closeConfigDiff} data-dialog-close aria-label="关闭变更预览" disabled={configSaving}
                      className="p-2 rounded-xl text-slate-400 hover:bg-slate-100">
                      <X size={18} />
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2">
                    {configError && <p role="alert" className="text-sm text-[var(--danger)]">{configError}</p>}
                    {configDiff.length === 0 ? (
                      <div className="ds-empty py-10">
                        <FileJson size={22} />
                        <span className="ds-empty-desc">没有未保存的变更</span>
                      </div>
                    ) : configDiff.map((entry, index) => (
                      <div key={`${entry.section}.${entry.key}.${index}`} className="flex items-center gap-3 p-3 rounded-xl border border-slate-100 bg-slate-50/60">
                        <span className="w-16 shrink-0 text-[10px] font-black text-slate-400 uppercase">{CONFIG_SECTION_LABELS[entry.section] || entry.section}</span>
                        <span className="text-sm font-bold text-slate-700 min-w-0 flex-1 truncate">{entry.label}</span>
                        <span className="text-xs font-mono text-slate-400 line-through max-w-[140px] truncate">{String(entry.before)}</span>
                        <span className="text-slate-300">→</span>
                        <span className="text-xs font-mono font-black text-indigo-600 max-w-[140px] truncate">{String(entry.after)}</span>
                      </div>
                    ))}
                  </div>

                  <div className="shrink-0 px-6 py-4 border-t border-slate-100 flex items-center justify-between gap-3">
                    <div className="text-xs font-bold text-slate-400">
                      {dangerChanges.length > 0
                        ? `包含 ${dangerChanges.length} 项安全/运动参数，保存前需二次确认`
                        : '不包含危险参数，可直接应用'}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => { handleDiscardChanges(); setShowDiff(false); }}
                        disabled={configSaving}
                        className="ds-btn ds-btn-secondary ds-btn-sm"
                      >
                        放弃修改
                      </button>
                      <button
                        onClick={requestSaveConfig}
                        disabled={configSaving || configDiff.length === 0}
                        className="ds-btn ds-btn-primary ds-btn-sm"
                      >
                        {configSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                        保存并应用
                      </button>
                    </div>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* G4：危险参数二次确认 */}
          <AnimatePresence>
            {pendingSave && (
              <motion.div
                className="fixed inset-0 z-modal flex items-center justify-center p-4"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
              >
                <div className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" onClick={closePendingSave} />
                <motion.div
                  ref={pendingSaveRef}
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="config-safety-title"
                  tabIndex={-1}
                  className="relative w-full max-w-lg ds-card p-6 overflow-hidden"
                  initial={{ scale: 0.96, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.96, opacity: 0 }}
                >
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'var(--warning-bg)', color: 'var(--warning)' }}>
                      <AlertTriangle size={20} />
                    </div>
                    <div className="min-w-0">
                      <h3 id="config-safety-title" className="text-lg font-black text-slate-800">确认应用危险参数？</h3>
                      <p className="text-xs text-slate-500 mt-1">
                        以下参数会影响机械臂运动与安全联锁，保存后立即生效。请确认现场安全、急停可用。
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2 max-h-52 overflow-y-auto">
                    {configError && <p role="alert" className="text-sm text-[var(--danger)]">{configError}</p>}
                    {dangerChanges.map((entry) => (
                      <div key={`${entry.section}.${entry.key}`} className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-amber-50 border border-amber-100">
                        <span className="text-xs font-bold text-slate-700">{entry.label}</span>
                        <span className="text-xs font-mono text-slate-500">{String(entry.before)} → <b className="text-amber-700">{String(entry.after)}</b></span>
                      </div>
                    ))}
                  </div>

                  <div className="mt-6 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={closePendingSave}
                      data-dialog-close
                      disabled={configSaving}
                      className="ds-btn ds-btn-secondary ds-btn-sm"
                    >
                      取消
                    </button>
                    <button
                      onClick={commitConfigSave}
                      disabled={configSaving}
                      className="ds-btn ds-btn-warning ds-btn-sm"
                    >
                      {configSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                      确认应用
                    </button>
                  </div>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* 标定中心（A1）/ 深度抓帧（A2） */}
      {activeConfigSub === 'calibration' && (
        <CalibrationCenter userRole={userRole} userName={userName} />
      )}

      {/* 模型配置 */}
      {activeConfigSub === 'model' && (
        <div className="ds-card ds-card-lg p-6 sm:p-8 min-h-[520px] w-full relative overflow-hidden">
          <div className="absolute bottom-0 left-0 p-8 text-slate-100 pointer-events-none">
            <FileCheck size={150} strokeWidth={0.5} />
          </div>

          <div className="relative z-elevated">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h3 className="text-xl font-bold text-slate-800">模型管理</h3>
                <p className="text-slate-500 text-sm mt-1">管理检测和分割模型权重，{isAdmin ? '管理员可删除模型' : '查看当前激活模型'}</p>
              </div>
              {isAdmin && (
                <div className="flex items-center gap-1.5 text-xs text-rose-500 bg-rose-50 px-3 py-1.5 rounded-full border border-rose-200">
                  <Trash2 size={12} />
                  <span>管理员可删除模型</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
              {renderUploadSection(
                '目标检测模型',
                'detection',
                detectionModels,
                activeDetection,
                detectionInputRef,
                handleDetectionFile,
                'indigo'
              )}
              {renderUploadSection(
                '目标分割模型',
                'segment',
                segmentModels,
                activeSegment,
                segmentInputRef,
                handleSegmentFile,
                'emerald'
              )}
            </div>

            <div className="mt-5 p-4 rounded-xl flex items-start gap-3" style={{ background: 'var(--warning-bg)', borderColor: 'var(--warning-border)' }}>
              <AlertCircle size={15} className="mt-0.5 shrink-0" style={{ color: 'var(--warning)' }} />
              <div className="text-xs leading-relaxed" style={{ color: 'var(--warning)' }}>
                <span className="font-bold">上传须知：</span>
                仅支持 <span className="font-mono font-bold">.pt</span>、<span className="font-mono font-bold">.pth</span>、<span className="font-mono font-bold">.onnx</span>、<span className="font-mono font-bold">.engine</span>、<span className="font-mono font-bold">.bin</span> 格式。上传后自动保存到模型数据库，激活后将在检测/分割任务中生效。
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 算法配置 - 完整模型训练流程 */}
      {activeConfigSub === 'algorithm' && (
        <div className="w-full">
          <AlgorithmTrainingPanel
            userName={userName}
            imageList={imageList}
            isLoadingImages={isLoadingImages}
            fetchImages={fetchImages}
            uploadImages={uploadImages}
            uploadAnnotations={uploadAnnotations}
            deleteImages={deleteImages}
            clearAllImages={clearAllImages}
            sessions={sessions}
            sessionTotal={sessionTotal}
            sessionTotalPages={sessionTotalPages}
            isLoadingSessions={isLoadingSessions}
            fetchSessions={fetchSessions}
            sessionStats={sessionStats}
            fetchSessionStats={fetchSessionStats}
            trainedModels={trainedModels}
            fetchTrainedModels={fetchTrainedModels}
            activateModel={activateTrainedModel}
            deactivateModel={deactivateTrainedModel}
            removeModel={removeTrainedModel}
            downloadWeights={downloadWeights}
            onRefreshModels={fetchAllModels}
            epochs={epochs}
            setEpochs={setEpochs}
            batchSize={batchSize}
            setBatchSize={setBatchSize}
            model={model}
            setModel={setModel}
            isTraining={isTrainingState}
            trainingProgress={trainingProgress}
            lastTrainingResult={lastTrainingResult}
            startTraining={doStartTraining}
            stopTraining={stopTraining}
            subscribeToProgress={subscribeToProgress}
            unsubscribe={unsubscribe}
            resetTraining={resetTraining}
            error={trainingErrorFromHook}
            clearError={clearTrainingError}
            visualizationImages={visualizationImages}
            fetchTrainingVisualizations={fetchTrainingVisualizations}
            getVisualizationImageUrl={getVisualizationImageUrl}
          />
        </div>
      )}

      {/* 模板库 - 球面采样数据采集 */}
      {activeConfigSub === 'template' && (
        <div className="w-full">
          <TemplateBuilder username={userName} onNavigateToTrain={() => onConfigSubChange('algorithm')} />
        </div>
      )}

    </div>
  );
};

export default ConfigView;
