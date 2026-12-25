import React, { useState, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Upload, Trash2, RefreshCw, CheckCircle2, XCircle, AlertCircle, Loader2,
  X, FolderOpen, Database, Crosshair, Circle, ShieldCheck, Pencil, Check,
  HardDrive, FileWarning, Sparkles, Tag, Search, Download, Type, AlertTriangle, BarChart3
} from 'lucide-react';
import { RoleType } from '../types';
import { Model } from '../hooks/useModelManagement';
import { useDialogFocus } from '../hooks/useDialogFocus';

interface ModelManagementPanelProps {
  userRole: RoleType;
  userName: string;
  detectionModels: Model[];
  segmentModels: Model[];
  loading: boolean;
  error: string | null;
  fetchAllModels: () => Promise<void>;
  uploadModel: (file: File, type: 'detection' | 'segment', name?: string, operator?: string) => Promise<any>;
  registerLocalModel: (payload: {
    filePath: string;
    type: 'detection' | 'segment';
    name?: string;
    description?: string;
    modelVariant?: string;
    skipValidation?: boolean;
    operator?: string;
  }) => Promise<any>;
  updateModelMeta: (id: number, payload: { name?: string; description?: string; note?: string }) => Promise<any>;
  revalidateModel: (id: number) => Promise<any>;
  inspectModelClasses: (id: number) => Promise<any>;
  activateModel: (id: number, type: 'detection' | 'segment', operator?: string, role?: string) => Promise<any>;
  deactivateModel: (id: number, type: 'detection' | 'segment', operator?: string, role?: string) => Promise<any>;
  removeModel: (id: number, operator?: string, role?: string) => Promise<any>;
  onModelsChanged?: () => void;
}

function formatModelDisplayName(name: string): string {
  return String(name || '').replace(/XNet/gi, 'OARS-net');
}

function formatFileSize(bytes?: number): string {
  const b = Number(bytes || 0);
  if (!Number.isFinite(b) || b <= 0) return '0 B';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatMapScore(val?: number | null): string | null {
  if (val == null || !Number.isFinite(Number(val))) return null;
  const n = Number(val);
  const pct = n <= 1.0001 ? n * 100 : n;
  return `${pct.toFixed(1)}%`;
}

const ModelManagementPanel: React.FC<ModelManagementPanelProps> = ({
  userRole,
  userName,
  detectionModels,
  segmentModels,
  loading,
  error,
  fetchAllModels,
  uploadModel,
  registerLocalModel,
  updateModelMeta,
  revalidateModel,
  inspectModelClasses,
  activateModel,
  deactivateModel,
  removeModel,
  onModelsChanged
}) => {
  const isAdmin = userRole === 'admin';
  const canControl = userRole === 'admin' || userRole === 'engineer';

  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [uploadingType, setUploadingType] = useState<'detection' | 'segment' | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [validatingId, setValidatingId] = useState<number | null>(null);
  const [inspectingId, setInspectingId] = useState<number | null>(null);
  const [expandedClassIds, setExpandedClassIds] = useState<Record<number, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // 内联备注编辑
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [editingNoteValue, setEditingNoteValue] = useState('');
  const [savingNoteId, setSavingNoteId] = useState<number | null>(null);

  // P3：内联重命名
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renamingValue, setRenamingValue] = useState('');
  const [savingRenameId, setSavingRenameId] = useState<number | null>(null);

  // P3：搜索与状态筛选
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'trained' | 'unhealthy'>('all');

  // 本地路径注册大模型弹窗
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [localType, setLocalType] = useState<'detection' | 'segment'>('segment');
  const [localPath, setLocalPath] = useState('');
  const [localName, setLocalName] = useState('');
  const [localNote, setLocalNote] = useState('');
  const [localSkipValidate, setLocalSkipValidate] = useState(true);
  const [registeringLocal, setRegisteringLocal] = useState(false);

  // D4 / D5：模型评估报告弹窗与阶段流转状态
  const [stageUpdatingId, setStageUpdatingId] = useState<number | null>(null);
  const [evalModalModel, setEvalModalModel] = useState<Model | null>(null);
  const [evalLoading, setEvalLoading] = useState(false);
  const [evalData, setEvalData] = useState<any>(null);
  const [evalError, setEvalError] = useState<string | null>(null);

  const closeEvalModal = useCallback(() => setEvalModalModel(null), []);
  const evalDialogRef = useDialogFocus<HTMLDivElement>(Boolean(evalModalModel), closeEvalModal);

  const handleStageChange = async (model: Model, nextStage: 'dev' | 'staging' | 'prod') => {
    setStageUpdatingId(model.id);
    try {
      const res = await fetch(`/api/models/${model.id}/stage`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage: nextStage })
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        notify('error', json.error || '更新阶段失败');
        return;
      }
      await fetchAllModels();
      notify('success', json.message || '模型阶段已更新');
    } catch {
      notify('error', '更新模型阶段失败，请检查后端服务');
    } finally {
      setStageUpdatingId(null);
    }
  };

  const openEvaluationModal = async (model: Model) => {
    setEvalModalModel(model);
    setEvalLoading(true);
    setEvalData(null);
    setEvalError(null);
    try {
      const res = await fetch(`/api/models/${model.id}/evaluation`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        setEvalError(json.error || '读取评估报告失败');
        return;
      }
      setEvalData(json.data);
    } catch {
      setEvalError('读取评估报告失败，请检查后端服务');
    } finally {
      setEvalLoading(false);
    }
  };

  const detectionInputRef = useRef<HTMLInputElement>(null);
  const segmentInputRef = useRef<HTMLInputElement>(null);

  const closeRegisterModal = useCallback(() => {
    if (!registeringLocal) setRegisterModalOpen(false);
  }, [registeringLocal]);

  const registerDialogRef = useDialogFocus<HTMLDivElement>(registerModalOpen, closeRegisterModal);

  const activeDetection = useMemo(
    () => detectionModels.find(m => m.is_active === 1) || null,
    [detectionModels]
  );
  const activeSegment = useMemo(
    () => segmentModels.find(m => m.is_active === 1) || null,
    [segmentModels]
  );

  const matchesFilter = useCallback((m: Model) => {
    if (statusFilter === 'active' && m.is_active !== 1) return false;
    if (statusFilter === 'trained' && m.training_session_id == null) return false;
    if (statusFilter === 'unhealthy' && m.file_exists !== false && m.is_valid !== 0) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const hay = [
      m.name,
      formatModelDisplayName(m.name),
      m.note || '',
      m.description || '',
      m.box_format || '',
      ...(Array.isArray(m.class_names) ? m.class_names : [])
    ].join(' ').toLowerCase();
    return hay.includes(q);
  }, [searchQuery, statusFilter]);

  const unhealthyCount = useMemo(() => {
    return [...detectionModels, ...segmentModels].filter(
      m => m.file_exists === false || m.is_valid === 0
    ).length;
  }, [detectionModels, segmentModels]);

  const sortedDetection = useMemo(
    () => [...detectionModels].filter(matchesFilter).sort((a, b) => (b.is_active || 0) - (a.is_active || 0) || b.id - a.id),
    [detectionModels, matchesFilter]
  );
  const sortedSegment = useMemo(
    () => [...segmentModels].filter(matchesFilter).sort((a, b) => (b.is_active || 0) - (a.is_active || 0) || b.id - a.id),
    [segmentModels, matchesFilter]
  );

  const notify = (type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>, type: 'detection' | 'segment') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const ext = '.' + (file.name.split('.').pop()?.toLowerCase() || '');
    if (!['.pt', '.pth', '.onnx', '.engine', '.bin'].includes(ext)) {
      notify('error', '仅支持 .pt / .pth / .onnx / .engine / .bin 格式权重文件');
      return;
    }
    setUploadingType(type);
    setNotice(null);
    try {
      const res = await uploadModel(file, type, file.name.replace(/\.[^.]+$/, ''), userName);
      onModelsChanged?.();
      if (res?.validated === false) {
        notify('error', `已上传 ${res.name}，但权重校验未通过：${res.validation_error || '格式不匹配'}`);
      } else {
        notify('success', `已上传并注册模型：${res?.name || file.name}`);
      }
    } catch (err: any) {
      notify('error', err?.message || '上传模型失败');
    } finally {
      setUploadingType(null);
    }
  };

  const handleActivate = async (model: Model) => {
    if (!canControl) return;
    setBusyId(model.id);
    setNotice(null);
    try {
      await activateModel(model.id, model.type, userName, userRole);
      await fetchAllModels();
      onModelsChanged?.();
      notify('success', `已激活${model.type === 'detection' ? '检测' : '分割'}模型：${formatModelDisplayName(model.name)}`);
    } catch (err: any) {
      notify('error', err?.message || '激活模型失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeactivate = async (model: Model) => {
    if (!canControl) return;
    setBusyId(model.id);
    setNotice(null);
    try {
      await deactivateModel(model.id, model.type, userName, userRole);
      await fetchAllModels();
      onModelsChanged?.();
      notify('success', `已停用模型：${formatModelDisplayName(model.name)}`);
    } catch (err: any) {
      notify('error', err?.message || '停用模型失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevalidate = async (model: Model) => {
    if (!canControl) return;
    setValidatingId(model.id);
    setNotice(null);
    try {
      const res = await revalidateModel(model.id);
      if (res?.validated) {
        const clsCount = Array.isArray(res?.class_names) ? res.class_names.length : 0;
        notify('success', `模型 ${formatModelDisplayName(model.name)} 权重校验通过${clsCount > 0 ? `（已识别 ${clsCount} 个可检测类别）` : ''}`);
      } else {
        notify('error', `模型 ${formatModelDisplayName(model.name)} 校验失败：${res?.validation_error || '未知原因'}`);
      }
    } catch (err: any) {
      notify('error', err?.message || '校验模型失败');
    } finally {
      setValidatingId(null);
    }
  };

  const handleInspectClasses = async (model: Model) => {
    if (!canControl || model.file_exists === false) return;
    setInspectingId(model.id);
    setNotice(null);
    try {
      const res = await inspectModelClasses(model.id);
      const count = Array.isArray(res?.class_names) ? res.class_names.length : 0;
      if (count > 0) {
        notify('success', `已从权重解析 ${count} 个可检测类别：${res.class_names.slice(0, 6).join('、')}${count > 6 ? '…' : ''}`);
      } else {
        notify('error', res?.note || '未能从该权重文件中解析出类别名称列表');
      }
    } catch (err: any) {
      notify('error', err?.message || '读取权重类别失败');
    } finally {
      setInspectingId(null);
    }
  };

  const handleConfirmDelete = async (model: Model) => {
    if (!isAdmin) return;
    setBusyId(model.id);
    setNotice(null);
    try {
      await removeModel(model.id, userName, userRole);
      setConfirmDeleteId(null);
      await fetchAllModels();
      onModelsChanged?.();
      notify('success', `已删除模型：${formatModelDisplayName(model.name)}`);
    } catch (err: any) {
      notify('error', err?.message || '删除模型失败');
    } finally {
      setBusyId(null);
    }
  };

  const startEditNote = (model: Model) => {
    setEditingNoteId(model.id);
    setEditingNoteValue((model.note || model.description || '').trim());
  };

  const saveEditNote = async (model: Model) => {
    setSavingNoteId(model.id);
    setNotice(null);
    try {
      await updateModelMeta(model.id, { description: editingNoteValue.trim(), note: editingNoteValue.trim() });
      setEditingNoteId(null);
      onModelsChanged?.();
      notify('success', `已更新模型 ${formatModelDisplayName(model.name)} 备注${model.training_session_id ? '（已同步至模型训练）' : ''}`);
    } catch (err: any) {
      notify('error', err?.message || '保存备注失败');
    } finally {
      setSavingNoteId(null);
    }
  };

  const startRename = (model: Model) => {
    setRenamingId(model.id);
    setRenamingValue(formatModelDisplayName(model.name || ''));
  };

  const saveRename = async (model: Model) => {
    const nextName = renamingValue.trim();
    if (!nextName) {
      notify('error', '模型名称不能为空');
      return;
    }
    if (nextName === model.name) {
      setRenamingId(null);
      return;
    }
    setSavingRenameId(model.id);
    setNotice(null);
    try {
      await updateModelMeta(model.id, { name: nextName });
      setRenamingId(null);
      onModelsChanged?.();
      notify('success', `已重命名模型为：${formatModelDisplayName(nextName)}`);
    } catch (err: any) {
      notify('error', err?.message || '重命名失败');
    } finally {
      setSavingRenameId(null);
    }
  };

  const handleDownloadWeight = (model: Model) => {
    if (!canControl || model.file_exists === false) return;
    const a = document.createElement('a');
    a.href = `/api/models/${model.id}/download`;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleRegisterLocalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!localPath.trim()) {
      notify('error', '请输入本地权重文件路径');
      return;
    }
    setRegisteringLocal(true);
    setNotice(null);
    try {
      const res = await registerLocalModel({
        filePath: localPath.trim(),
        type: localType,
        name: localName.trim() || undefined,
        description: localNote.trim() || undefined,
        skipValidation: localSkipValidate,
        operator: userName
      });
      setRegisterModalOpen(false);
      setLocalPath('');
      setLocalName('');
      setLocalNote('');
      onModelsChanged?.();
      if (res?.validated === false) {
        notify('error', `已注册 ${res.name}，但校验未通过：${res.validation_error || '格式不匹配'}`);
      } else {
        notify('success', `已从本地路径注册模型：${res?.name}（${formatFileSize(res?.file_size)}）`);
      }
    } catch (err: any) {
      notify('error', err?.message || '本地路径注册失败');
    } finally {
      setRegisteringLocal(false);
    }
  };

  const renderModelCard = (model: Model, accent: 'indigo' | 'emerald') => {
    const isActive = model.is_active === 1;
    const isMissing = model.file_exists === false;
    const isInvalid = model.is_valid === 0;
    const isBusy = busyId === model.id;
    const isValidating = validatingId === model.id;
    const isEditingNote = editingNoteId === model.id;
    const isSavingNote = savingNoteId === model.id;
    const isRenaming = renamingId === model.id;
    const isSavingRename = savingRenameId === model.id;
    const displayName = formatModelDisplayName(model.name);
    const mapStr = formatMapScore(model.val_map);
    const classNames = Array.isArray(model.class_names) ? model.class_names : [];
    const noteText = (model.note || model.description || '').trim();

    const activeBorder = accent === 'indigo'
      ? 'bg-indigo-50/70 border-indigo-300 shadow-sm'
      : 'bg-emerald-50/70 border-emerald-300 shadow-sm';

    return (
      <div
        key={model.id}
        className={`rounded-xl border p-3.5 transition-all min-w-0 ${
          isActive ? activeBorder : 'bg-white border-slate-200 hover:border-slate-300'
        }`}
      >
        {/* 顶行：名称 + 核心徽章 */}
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
              isActive
                ? (accent === 'indigo' ? 'bg-indigo-600 text-white' : 'bg-emerald-600 text-white')
                : 'bg-slate-100 text-slate-500'
            }`}>
              <Database size={14} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {isRenaming ? (
                  <div className="flex items-center gap-1.5 w-full mb-1">
                    <input
                      type="text"
                      value={renamingValue}
                      onChange={e => setRenamingValue(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') { e.preventDefault(); void saveRename(model); }
                        if (e.key === 'Escape') { e.preventDefault(); setRenamingId(null); }
                      }}
                      className="ds-input flex-1 min-w-0 px-2 py-1 text-xs font-bold"
                      autoFocus
                      disabled={isSavingRename}
                    />
                    <button
                      type="button"
                      onClick={() => void saveRename(model)}
                      disabled={isSavingRename}
                      className="ds-btn ds-btn-primary ds-btn-xs shrink-0"
                    >
                      {isSavingRename ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                      保存
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingId(null)}
                      disabled={isSavingRename}
                      className="ds-btn ds-btn-secondary ds-btn-xs shrink-0"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <span className="text-sm font-bold text-slate-800 break-all">{displayName}</span>
                )}
                {isActive && (
                  <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full text-white shrink-0 ${
                    accent === 'indigo' ? 'bg-indigo-600' : 'bg-emerald-600'
                  }`}>
                    已激活
                  </span>
                )}
                {model.box_format && (
                  <span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                    {model.box_format}
                  </span>
                )}
                {model.training_session_id != null && (
                  <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                    会话 #{model.training_session_id}
                  </span>
                )}
                {mapStr && (
                  <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                    mAP {mapStr}
                  </span>
                )}
              </div>

              {/* 磁盘健康 + 校验状态 + 大小 */}
              <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px]">
                {isMissing ? (
                  <span className="inline-flex items-center gap-1 text-rose-600 font-semibold bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200">
                    <FileWarning size={11} /> 文件缺失
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                    <HardDrive size={11} /> 文件正常 · {formatFileSize(model.file_size)}
                  </span>
                )}
                {isInvalid ? (
                  <span
                    className="inline-flex items-center gap-1 text-rose-600 font-semibold bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200"
                    title={model.validation_error || '权重校验失败'}
                  >
                    <XCircle size={11} /> 校验失败
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                    <ShieldCheck size={11} /> 校验通过
                  </span>
                )}
              </div>

              {/* 校验错误信息 */}
              {isInvalid && model.validation_error && (
                <p className="text-[11px] text-rose-600 mt-1 break-all">
                  校验详情：{model.validation_error}
                </p>
              )}

              {/* 目标检测模型：显式「可检测目标类别」区块 */}
              {model.type === 'detection' && (
                <div className="mt-2 rounded-lg bg-slate-50/90 border border-slate-200/80 px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700">
                      <Tag size={11} className="text-indigo-500 shrink-0" />
                      可检测目标类别
                      <span className="text-[10px] font-semibold text-indigo-600 bg-indigo-50 px-1.5 py-0.2 rounded-full border border-indigo-200">
                        {classNames.length} 类
                      </span>
                    </span>
                    {canControl && !isMissing && (
                      <button
                        type="button"
                        onClick={() => void handleInspectClasses(model)}
                        disabled={inspectingId === model.id}
                        title="从 .pt 权重文件头部自动读取可检测类别列表"
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 hover:text-indigo-800 disabled:opacity-50"
                      >
                        {inspectingId === model.id ? <Loader2 size={10} className="animate-spin" /> : <RefreshCw size={10} />}
                        {classNames.length > 0 ? '刷新类别' : '读取权重类别'}
                      </button>
                    )}
                  </div>
                  {classNames.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1 mt-1.5">
                      {(expandedClassIds[model.id] ? classNames : classNames.slice(0, 8)).map((cls, idx) => (
                        <span
                          key={`${model.id}-cls-${idx}`}
                          className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-white text-slate-700 border border-indigo-200/70 shadow-2xs"
                        >
                          <span className="text-[10px] font-mono text-indigo-500">{idx}</span>
                          <span>{cls}</span>
                        </span>
                      ))}
                      {classNames.length > 8 && (
                        <button
                          type="button"
                          onClick={() => setExpandedClassIds(prev => ({ ...prev, [model.id]: !prev[model.id] }))}
                          className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200"
                        >
                          {expandedClassIds[model.id] ? '收起' : `展开全部 ${classNames.length} 类`}
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-700 mt-1">
                      暂未识别到类别列表，点击右上角「读取权重类别」即可从权重文件自动解析。
                    </p>
                  )}
                </div>
              )}

              {/* 路径 */}
              <p className="text-[11px] text-slate-400 font-mono truncate mt-1.5" title={model.file_path || ''}>
                {model.file_path || '未绑定物理文件路径'}
              </p>

              {/* 备注显示 / 内联编辑 */}
              {isEditingNote ? (
                <div className="flex items-center gap-1.5 mt-2">
                  <input
                    type="text"
                    value={editingNoteValue}
                    onChange={e => setEditingNoteValue(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') { e.preventDefault(); void saveEditNote(model); }
                      if (e.key === 'Escape') { e.preventDefault(); setEditingNoteId(null); }
                    }}
                    placeholder="输入模型备注（关联训练模型将同步更新）"
                    className="ds-input flex-1 min-w-0 px-2.5 py-1 text-xs"
                    autoFocus
                    disabled={isSavingNote}
                  />
                  <button
                    type="button"
                    onClick={() => void saveEditNote(model)}
                    disabled={isSavingNote}
                    className="ds-btn ds-btn-primary ds-btn-xs shrink-0"
                  >
                    {isSavingNote ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                    保存
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingNoteId(null)}
                    disabled={isSavingNote}
                    className="ds-btn ds-btn-secondary ds-btn-xs shrink-0"
                  >
                    取消
                  </button>
                </div>
              ) : noteText ? (
                <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md max-w-full">
                  <span className="truncate" title={noteText}>备注：{noteText}</span>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* 操作按钮区 */}
        {canControl && (
          <div className="flex flex-wrap items-center justify-end gap-1.5 mt-3 pt-2.5 border-t border-slate-100">
            {!isActive ? (
              <button
                type="button"
                onClick={() => void handleActivate(model)}
                disabled={isBusy || isMissing}
                title={isMissing ? '磁盘文件缺失，无法激活' : '激活该模型用于推理与算子流'}
                className="ds-btn ds-btn-primary ds-btn-xs disabled:opacity-50"
              >
                {isBusy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                激活
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleDeactivate(model)}
                disabled={isBusy}
                className="ds-btn ds-btn-secondary ds-btn-xs"
              >
                {isBusy ? <Loader2 size={12} className="animate-spin" /> : <X size={12} />}
                停用
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleRevalidate(model)}
              disabled={isValidating || isMissing}
              title="重新校验权重文件格式"
              className="ds-btn ds-btn-secondary ds-btn-xs disabled:opacity-50"
            >
              {isValidating ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />}
              校验
            </button>

            <button
              type="button"
              onClick={() => startRename(model)}
              className="ds-btn ds-btn-secondary ds-btn-xs"
              title="重命名模型"
            >
              <Type size={12} />
              重命名
            </button>

            <button
              type="button"
              onClick={() => startEditNote(model)}
              className="ds-btn ds-btn-secondary ds-btn-xs"
            >
              <Pencil size={12} />
              改备注
            </button>

            <button
              type="button"
              onClick={() => void openEvaluationModal(model)}
              title="查看该模型的训练评估指标（Precision / Recall / mAP / Loss）"
              className="ds-btn ds-btn-secondary ds-btn-xs"
            >
              <BarChart3 size={12} />
              评估报告
            </button>

            <select
              aria-label={`切换模型 ${model.name} 发布阶段`}
              value={model.stage || 'dev'}
              disabled={stageUpdatingId === model.id}
              onChange={e => void handleStageChange(model, e.target.value as 'dev' | 'staging' | 'prod')}
              className="px-2 py-1 text-[11px] font-bold rounded-lg border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:opacity-50"
            >
              <option value="dev">开发 (dev)</option>
              <option value="staging">灰度 (staging)</option>
              <option value="prod">生产 (prod)</option>
            </select>

            <button
              type="button"
              onClick={() => handleDownloadWeight(model)}
              disabled={isMissing}
              title={isMissing ? '磁盘文件缺失，无法下载' : '下载权重文件到本地'}
              className="ds-btn ds-btn-secondary ds-btn-xs disabled:opacity-50"
            >
              <Download size={12} />
              下载
            </button>

            {isAdmin && (
              confirmDeleteId === model.id ? (
                <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-0.5">
                  <span className="text-[11px] font-semibold text-rose-700">确认删除？</span>
                  <button
                    type="button"
                    onClick={() => void handleConfirmDelete(model)}
                    disabled={isBusy}
                    className="text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 px-1.5 py-0.5 rounded"
                  >
                    确定
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="text-[11px] font-semibold text-slate-600 hover:text-slate-800 px-1 py-0.5"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(model.id)}
                  disabled={isBusy}
                  className="ds-btn ds-btn-xs text-rose-600 hover:bg-rose-50 border border-rose-200 bg-white"
                  title="删除模型记录"
                >
                  <Trash2 size={12} />
                  删除
                </button>
              )
            )}
          </div>
        )}
      </div>
    );
  };

  const renderColumn = (
    title: string,
    type: 'detection' | 'segment',
    models: Model[],
    inputRef: React.RefObject<HTMLInputElement | null>,
    accent: 'indigo' | 'emerald'
  ) => {
    const isUploading = uploadingType === type;
    return (
      <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 flex flex-col gap-3.5 min-w-0">
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              accent === 'indigo' ? 'bg-indigo-100 text-indigo-600' : 'bg-emerald-100 text-emerald-600'
            }`}>
              {type === 'detection' ? <Crosshair size={16} /> : <Circle size={16} />}
            </div>
            <div className="min-w-0">
              <h4 className={`text-sm font-bold ${accent === 'indigo' ? 'text-indigo-800' : 'text-emerald-800'}`}>
                {title}
              </h4>
              <p className="text-[11px] text-slate-500">共 {models.length} 个已注册模型</p>
            </div>
          </div>

          {canControl && (
            <>
              <input
                ref={inputRef}
                type="file"
                accept=".pt,.pth,.onnx,.engine,.bin"
                onChange={e => void handleFileChange(e, type)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                disabled={isUploading}
                className="ds-btn ds-btn-secondary ds-btn-xs shrink-0"
              >
                {isUploading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
                {isUploading ? '上传中...' : '上传权重 (≤500MB)'}
              </button>
            </>
          )}
        </div>

        {models.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 p-6 text-center text-xs text-slate-400">
            暂无{title}，可点击右上角上传权重或「按本地路径注册大模型」
          </div>
        ) : (
          <div className="space-y-2.5">
            {models.map(m => renderModelCard(m, accent))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="ds-card ds-card-lg p-5 sm:p-6 w-full max-w-full min-w-0 overflow-hidden space-y-5">
      {/* 头部标题 + 当前激活摘要 + 操作按钮 */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="min-w-0">
          <h3 className="text-lg font-bold text-slate-800">模型管理</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            统一管理检测与分割模型权重；与「模型训练」激活状态及备注实时同步，并可直接用于「算子流编排」与推理监控。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canControl && (
            <button
              type="button"
              onClick={() => setRegisterModalOpen(true)}
              className="ds-btn ds-btn-primary ds-btn-sm"
            >
              <FolderOpen size={14} />
              按本地路径注册大模型
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchAllModels()}
            disabled={loading}
            className="ds-btn ds-btn-secondary ds-btn-sm"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            刷新
          </button>
        </div>
      </div>

      {/* 当前激活概览条 */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Crosshair size={15} className="text-indigo-600 shrink-0" />
            <span className="text-xs font-semibold text-indigo-700 shrink-0">当前激活检测模型</span>
          </div>
          <span className="text-xs font-bold text-indigo-900 truncate">
            {activeDetection ? formatModelDisplayName(activeDetection.name) : '未激活（使用默认权重）'}
          </span>
        </div>
        <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Circle size={15} className="text-emerald-600 shrink-0" />
            <span className="text-xs font-semibold text-emerald-700 shrink-0">当前激活分割模型</span>
          </div>
          <span className="text-xs font-bold text-emerald-900 truncate">
            {activeSegment ? formatModelDisplayName(activeSegment.name) : '未激活（使用默认权重）'}
          </span>
        </div>
      </div>

      {/* P3：磁盘健康异常巡检汇总提示 */}
      {unhealthyCount > 0 && (
        <div className="rounded-xl px-3.5 py-2.5 bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle size={14} className="shrink-0 text-rose-600" />
            <span>
              磁盘健康巡检发现 <span className="font-bold">{unhealthyCount}</span> 个模型存在文件缺失或校验未通过，建议核查路径或重新校验。
            </span>
          </div>
          <button
            type="button"
            onClick={() => setStatusFilter(statusFilter === 'unhealthy' ? 'all' : 'unhealthy')}
            className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100 shrink-0"
          >
            {statusFilter === 'unhealthy' ? '显示全部' : '仅看异常'}
          </button>
        </div>
      )}

      {/* P3：搜索与状态筛选工具条 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="relative flex-1 min-w-0 max-w-md">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="搜索模型名称、类别或备注..."
            className="ds-input w-full py-1.5 text-xs"
            style={{ paddingLeft: '2.1rem', paddingRight: '2rem' }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="清空搜索"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {([
            { key: 'all', label: '全部' },
            { key: 'active', label: '已激活' },
            { key: 'trained', label: '训练产出' },
            { key: 'unhealthy', label: unhealthyCount > 0 ? `状态异常 (${unhealthyCount})` : '状态异常' }
          ] as const).map(tab => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                statusFilter === tab.key
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 操作反馈 / 错误横幅 */}
      {(notice || error) && (
        <div
          className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-2 text-xs ${
            (notice?.type === 'error' || (!notice && error))
              ? 'bg-rose-50 border-rose-200 text-rose-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-700'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {(notice?.type === 'error' || (!notice && error))
              ? <AlertCircle size={14} className="shrink-0" />
              : <CheckCircle2 size={14} className="shrink-0" />}
            <span className="break-all">{notice?.text || error}</span>
          </div>
          {notice && (
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="p-1 rounded hover:bg-black/5 shrink-0"
              aria-label="关闭提示"
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}

      {/* 两列模型卡片区 */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 min-w-0">
        {renderColumn('目标检测模型', 'detection', sortedDetection, detectionInputRef, 'indigo')}
        {renderColumn('目标分割模型', 'segment', sortedSegment, segmentInputRef, 'emerald')}
      </div>

      {/* 底部说明 */}
      <div className="rounded-xl px-3.5 py-2.5 bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-800">
        <Sparkles size={14} className="mt-0.5 shrink-0 text-amber-600" />
        <p className="leading-relaxed">
          支持 <span className="font-mono font-bold">.pt / .pth / .onnx / .engine / .bin</span> 格式。浏览器直传上限 500MB；超过 500MB 的大模型（如 3.45GB 的 <span className="font-mono font-bold">sam3.pt</span>）请点击上方「按本地路径注册大模型」直接绑定磁盘路径。
        </p>
      </div>

      {/* 本地路径注册大模型 Portal 弹窗 */}
      {registerModalOpen && createPortal(
        <div
          className="fixed inset-0 z-[120] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) closeRegisterModal(); }}
        >
          <div
            ref={registerDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="register-local-model-title"
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 bg-slate-50/70">
              <div className="flex items-center gap-2">
                <FolderOpen size={16} className="text-indigo-600" />
                <h4 id="register-local-model-title" className="text-sm font-bold text-slate-800">
                  按本地路径注册大模型
                </h4>
              </div>
              <button
                type="button"
                onClick={closeRegisterModal}
                disabled={registeringLocal}
                className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-500"
                aria-label="关闭弹窗"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={e => void handleRegisterLocalSubmit(e)} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">模型类型</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setLocalType('detection')}
                    className={`px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${
                      localType === 'detection'
                        ? 'bg-indigo-50 border-indigo-400 text-indigo-700'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    目标检测模型
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocalType('segment')}
                    className={`px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${
                      localType === 'segment'
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-700'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    目标分割模型
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  本地权重文件路径 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  value={localPath}
                  onChange={e => setLocalPath(e.target.value)}
                  placeholder="例如：algorithm/weights/SAM/sam3.pt 或 E:/weights/best.pt"
                  className="ds-input w-full px-3 py-2 text-xs font-mono"
                  required
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  支持相对于项目根目录的路径或绝对路径，不会复制物理文件。
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">模型名称（可选）</label>
                  <input
                    type="text"
                    value={localName}
                    onChange={e => setLocalName(e.target.value)}
                    placeholder="默认取文件名"
                    className="ds-input w-full px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">备注说明（可选）</label>
                  <input
                    type="text"
                    value={localNote}
                    onChange={e => setLocalNote(e.target.value)}
                    placeholder="如：SAM3 文本提示分割大模型"
                    className="ds-input w-full px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={localSkipValidate}
                  onChange={e => setLocalSkipValidate(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  跳过即时加载校验（推荐用于 &gt;1GB 大权重如 SAM3，注册后仍可随时点「校验」）
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={closeRegisterModal}
                  disabled={registeringLocal}
                  className="ds-btn ds-btn-secondary ds-btn-sm"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={registeringLocal || !localPath.trim()}
                  className="ds-btn ds-btn-primary ds-btn-sm"
                >
                  {registeringLocal ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                  确认注册
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
      {/* D4：模型评估报告弹窗（Portal + Esc 关闭） */}
      {evalModalModel && createPortal(
        <div
          className="fixed inset-0 z-[120] bg-slate-900/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={e => { if (e.target === e.currentTarget) closeEvalModal(); }}
        >
          <div
            ref={evalDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="model-eval-modal-title"
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2 min-w-0">
                <BarChart3 size={16} className="text-indigo-600 shrink-0" />
                <h3 id="model-eval-modal-title" className="text-sm font-bold text-slate-800 truncate">
                  模型评估报告 · {evalModalModel.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeEvalModal}
                aria-label="关闭评估报告弹窗"
                className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-500"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {evalLoading ? (
                <div className="py-10 flex flex-col items-center gap-2 text-slate-500">
                  <Loader2 size={20} className="animate-spin text-indigo-500" />
                  <span>正在解析训练评估指标 (results.csv)…</span>
                </div>
              ) : evalError ? (
                <div className="px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-medium">{evalError}</div>
              ) : evalData?.hasCsv && evalData?.summary ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="rounded-xl border border-indigo-100 bg-indigo-50/40 p-3">
                      <div className="text-[11px] text-slate-500">最佳 mAP@0.5</div>
                      <div className="text-base font-black text-indigo-700 mt-0.5">
                        {evalData.summary.bestMap50 != null ? `${(evalData.summary.bestMap50 * 100).toFixed(2)}%` : '—'}
                      </div>
                      <div className="text-[10px] text-slate-400">Epoch {evalData.summary.bestEpoch ?? '—'}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                      <div className="text-[11px] text-slate-500">末轮 mAP@0.5:0.95</div>
                      <div className="text-base font-black text-slate-800 mt-0.5">
                        {evalData.summary.finalMap50_95 != null ? `${(evalData.summary.finalMap50_95 * 100).toFixed(2)}%` : '—'}
                      </div>
                      <div className="text-[10px] text-slate-400">总轮数 {evalData.summary.totalEpochs}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                      <div className="text-[11px] text-slate-500">精确率 Precision</div>
                      <div className="text-base font-black text-emerald-700 mt-0.5">
                        {evalData.summary.finalPrecision != null ? `${(evalData.summary.finalPrecision * 100).toFixed(2)}%` : '—'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                      <div className="text-[11px] text-slate-500">召回率 Recall</div>
                      <div className="text-base font-black text-amber-700 mt-0.5">
                        {evalData.summary.finalRecall != null ? `${(evalData.summary.finalRecall * 100).toFixed(2)}%` : '—'}
                      </div>
                    </div>
                  </div>
                  {Array.isArray(evalData.artifacts) && evalData.artifacts.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                      <div className="font-bold text-slate-700 mb-1.5">已生成的评估图表产物</div>
                      <div className="flex flex-wrap gap-1.5">
                        {evalData.artifacts.map((art: string) => (
                          <span key={art} className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono text-[11px] text-slate-600">{art}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-bold text-slate-700">最近训练轮次明细</div>
                    <div className="max-h-56 overflow-y-auto">
                      <table className="w-full text-left font-mono text-[11px]">
                        <thead className="bg-slate-50/80 text-slate-500 sticky top-0">
                          <tr>
                            <th className="px-2.5 py-1.5">Epoch</th>
                            <th className="px-2.5 py-1.5">P</th>
                            <th className="px-2.5 py-1.5">R</th>
                            <th className="px-2.5 py-1.5">mAP50</th>
                            <th className="px-2.5 py-1.5">mAP50-95</th>
                            <th className="px-2.5 py-1.5">BoxLoss</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {[...(evalData.epochs || [])].reverse().slice(0, 20).map((row: any, i: number) => (
                            <tr key={i} className="hover:bg-slate-50">
                              <td className="px-2.5 py-1">{row.epoch}</td>
                              <td className="px-2.5 py-1">{row.precision != null ? row.precision.toFixed(3) : '—'}</td>
                              <td className="px-2.5 py-1">{row.recall != null ? row.recall.toFixed(3) : '—'}</td>
                              <td className="px-2.5 py-1 font-bold text-indigo-700">{row.map50 != null ? row.map50.toFixed(3) : '—'}</td>
                              <td className="px-2.5 py-1">{row.map50_95 != null ? row.map50_95.toFixed(3) : '—'}</td>
                              <td className="px-2.5 py-1 text-slate-500">{row.box_loss != null ? row.box_loss.toFixed(3) : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-8 text-center text-slate-500 space-y-1">
                  <p className="font-semibold text-slate-700">该权重未关联本地训练评估日志（results.csv）</p>
                  <p className="text-[11px] text-slate-400">外部直接上传或本地注册的预训练权重无训练过程 CSV，可通过在线训练生成完整评估报告。</p>
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

export default ModelManagementPanel;
