
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Upload, Play, Square, Trash2, RefreshCw, Image, FileJson,
  Layers, Activity, CheckCircle2, XCircle, AlertCircle, Loader2,
  X, FolderOpen, TrendingUp, Clock, Target, HardDrive, Zap,
  ChevronLeft, ChevronRight, Star, ShieldCheck, Database,
  Brain, Eye, ToggleLeft, ToggleRight, Cpu, Settings, Save,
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

interface ConfigViewProps {
  userRole: RoleType;
  userName: string;
  systemMode: SystemMode;
  activeConfigSub: ConfigSubKey;
  onConfigSubChange: (sub: ConfigSubKey) => void;
}

const ConfigView: React.FC<ConfigViewProps> = ({ userRole, userName, systemMode, activeConfigSub, onConfigSubChange }) => {
  const isAdmin = userRole === 'admin';

  const subTabs: { key: ConfigSubKey; label: string; icon: React.ElementType }[] = [
    { key: 'param', label: '参数配置', icon: SlidersHorizontal },
    { key: 'model', label: '模型管理', icon: Layers },
    { key: 'algorithm', label: '模型训练', icon: Cpu },
    { key: 'template', label: '模板库', icon: Target },
    { key: 'user', label: '用户设置', icon: User }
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
  const [gripForce, setGripForce] = useState(45);
  const [maxSpeed, setMaxSpeed] = useState(1);
  const [collisionSensitivity, setCollisionSensitivity] = useState(1);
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
            <div className={`p-4 ${color.bg} border ${color.border} rounded-xl space-y-2`}>
              <div className="flex items-center gap-2">
                <Loader2 size={14} className={`${color.text} animate-spin`} />
                <p className="text-xs font-bold text-slate-600">上传中...</p>
                <span className="text-xs text-slate-400 ml-auto">{Math.round(uploadProgress)}%</span>
              </div>
              <div className="w-full h-1.5 bg-white rounded-full overflow-hidden">
                <motion.div
                  className={`h-full ${color.progress} rounded-full`}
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
              className={`w-full p-4 border-2 border-dashed ${color.border} hover:${color.border.replace('200', '400')} rounded-xl flex flex-col items-center gap-2 transition-all cursor-pointer group`}
            >
              <div className={`w-10 h-10 ${color.iconBg} rounded-lg flex items-center justify-center group-hover:scale-110 transition-transform`}>
                <Upload size={18} className={color.text} />
              </div>
              <p className="text-xs font-bold text-slate-500">点击上传权重文件</p>
              <span className={`text-xs font-medium ${color.badge} px-2 py-0.5 rounded-full`}>支持 .pt .pth .onnx .engine .bin</span>
            </motion.button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6">

      {/* 二级标签切换 */}
      <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-2xl w-fit">
        {subTabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => onConfigSubChange(tab.key)}
            className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold transition-all ${
              activeConfigSub === tab.key
                ? 'bg-white text-indigo-600 shadow-sm'
                : 'text-slate-400 hover:text-slate-600'
            }`}
          >
            <tab.icon size={14} />
            {tab.label}
          </button>
        ))}
      </div>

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

      {/* 参数配置 */}
      {activeConfigSub === 'param' && (
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm min-h-[520px] w-full max-w-[1600px] relative overflow-hidden">
          <div className="absolute top-0 right-0 p-8 text-slate-100 pointer-events-none">
            <Settings size={160} strokeWidth={0.5} />
          </div>

          <div className="relative z-10">
            <h3 className="text-xl font-bold text-slate-800 mb-1">参数配置</h3>
            <p className="text-slate-500 text-sm mb-8 max-w-md">微调机械臂的运动动态、速度限制和加速度配置文件。</p>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
              <div className="space-y-6">
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <Zap size={14} className="text-amber-500" /> 最大运行速度
                  </label>
                  <select
                    value={maxSpeed}
                    onChange={e => setMaxSpeed(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-5 py-4 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all">
                    <option value={0}>节能模式 (0.2 m/s)</option>
                    <option value={1}>最佳平衡 (0.5 m/s)</option>
                    <option value={2}>高性能模式 (1.2 m/s)</option>
                    <option value={3}>极速模式 (2.0 m/s)</option>
                  </select>
                  <p className="text-xs text-slate-400 font-medium">更高的速度会增加机械磨损和功耗。</p>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <Cog size={14} className="text-indigo-500" /> 夹爪闭合力矩
                  </label>
                  <div className="px-5 py-4 bg-slate-50 border border-slate-200 rounded-2xl flex items-center gap-4">
                    <input
                      type="range"
                      min="10"
                      max="100"
                      value={gripForce}
                      onChange={e => setGripForce(Number(e.target.value))}
                      className="flex-1 accent-indigo-600 h-1.5 rounded-lg appearance-none cursor-pointer"
                    />
                    <span className="text-sm font-bold text-indigo-600 mono min-w-[3ch]">{gripForce}N</span>
                  </div>
                  <p className="text-xs text-slate-400 font-medium">建议范围 20N ~ 80N，过高可能损坏工件。</p>
                </div>
              </div>

              <div className="space-y-6">
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <ShieldCheck size={14} className="text-emerald-500" /> 碰撞感应灵敏度
                  </label>
                  <select
                    value={collisionSensitivity}
                    onChange={e => setCollisionSensitivity(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-5 py-4 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all">
                    <option value={0}>宽松 (重型工业环境)</option>
                    <option value={1}>标准 (平衡模式)</option>
                    <option value={2}>严格 (人机协作环境)</option>
                  </select>
                </div>

                <div className="p-5 rounded-2xl bg-indigo-50 border border-indigo-100">
                  <div className="flex items-center gap-3 mb-2">
                     <div className="p-2 bg-indigo-600 rounded-lg text-white">
                        <ShieldCheck size={15} />
                     </div>
                     <h4 className="font-bold text-indigo-900 text-sm">自适应负载均衡</h4>
                  </div>
                  <p className="text-xs text-indigo-600/70 leading-relaxed">系统当前正针对不同负载进行优化（平均 2.4kg）。动态重心校正功能已 <span className="font-bold text-emerald-600">激活</span>。</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 模型配置 */}
      {activeConfigSub === 'model' && (
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm min-h-[520px] w-full max-w-[1600px] relative overflow-hidden">
          <div className="absolute bottom-0 left-0 p-8 text-slate-100 pointer-events-none">
            <FileCheck size={150} strokeWidth={0.5} />
          </div>

          <div className="relative z-10">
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

      {/* 用户设置 */}
      {activeConfigSub === 'user' && (
        <div className="w-full max-w-2xl">
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-indigo-100 flex items-center justify-center">
                  <User size={18} className="text-indigo-600" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-800">用户设置</h3>
                  <p className="text-xs text-slate-400">管理您的账户信息</p>
                </div>
              </div>
            </div>

            <div className="p-6 space-y-6">
              {/* 当前用户信息 */}
              <div className="flex items-center gap-4 p-4 bg-slate-50 rounded-xl">
                <div className="w-14 h-14 rounded-full bg-indigo-600 flex items-center justify-center text-white text-lg font-bold">
                  {userName.substring(0, 1).toUpperCase()}
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-700">{userName}</div>
                  <div className="text-xs text-slate-400 capitalize">{userRole}</div>
                </div>
              </div>

              {/* 通知设置 */}
              <div>
                <div className="flex items-center gap-2 mb-3">
                  <Bell size={16} className="text-slate-500" />
                  <h4 className="text-sm font-bold text-slate-700">通知设置</h4>
                </div>
                <div className="space-y-2">
                  <label className="flex items-center justify-between p-3 bg-slate-50 rounded-lg cursor-pointer hover:bg-slate-100 transition-colors">
                    <div>
                      <div className="text-xs font-semibold text-slate-700">浏览器通知</div>
                      <div className="text-xs text-slate-400">任务完成时接收浏览器通知</div>
                    </div>
                    <input type="checkbox" id="browserNotif" className="w-4 h-4 accent-indigo-600" />
                  </label>
                  <label className="flex items-center justify-between p-3 bg-slate-50 rounded-lg cursor-pointer hover:bg-slate-100 transition-colors">
                    <div>
                      <div className="text-xs font-semibold text-slate-700">任务完成提示音</div>
                      <div className="text-xs text-slate-400">任务完成时播放提示音</div>
                    </div>
                    <input type="checkbox" id="soundNotif" defaultChecked className="w-4 h-4 accent-indigo-600" />
                  </label>
                </div>
              </div>

              {/* 修改密码 */}
              <div>
                <div className="flex items-center gap-2 mb-3">
                  <Key size={16} className="text-slate-500" />
                  <h4 className="text-sm font-bold text-slate-700">修改密码</h4>
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">当前密码</label>
                    <input type="password" placeholder="请输入当前密码"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">新密码</label>
                    <input type="password" placeholder="请输入新密码"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wider mb-1">确认新密码</label>
                    <input type="password" placeholder="请再次输入新密码"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-200 focus:border-indigo-400" />
                  </div>
                  <button className="w-full py-2 bg-indigo-600 text-white text-sm font-semibold rounded-lg hover:bg-indigo-700 transition-colors">
                    修改密码
                  </button>
                </div>
              </div>

              {/* 关于系统 */}
              <div>
                <div className="flex items-center gap-2 mb-3">
                  <Cog size={16} className="text-slate-500" />
                  <h4 className="text-sm font-bold text-slate-700">关于系统</h4>
                </div>
                <div className="p-4 bg-slate-50 rounded-lg space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-500">系统版本</span>
                    <span className="text-slate-700 font-medium">v1.0.0</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-500">构建时间</span>
                    <span className="text-slate-700 font-medium">2026-05-28</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-500"> IPRIS 实验室</span>
                    <span className="text-slate-700 font-medium">济南大学</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

export default ConfigView;
