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
import { useTranslation } from 'react-i18next';

interface ConfigViewProps {
  userRole: RoleType;
  userName: string;
  systemMode: SystemMode;
  activeConfigSub: ConfigSubKey;
  onConfigSubChange: (sub: ConfigSubKey) => void;
}

const ConfigView: React.FC<ConfigViewProps> = ({ userRole, userName, systemMode, activeConfigSub, onConfigSubChange }) => {
  const { t } = useTranslation();
  const isAdmin = userRole === 'admin';

  const subTabs: { key: ConfigSubKey; label: string; icon: React.ElementType }[] = [
    { key: 'param', label: t('config.subTabs.param'), icon: SlidersHorizontal },
    { key: 'model', label: t('config.subTabs.model'), icon: Layers },
    { key: 'algorithm', label: t('config.subTabs.algorithm'), icon: Cpu },
    { key: 'template', label: t('config.subTabs.template'), icon: Target }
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
      setUploadSuccess(`${t('config.model.uploadSuccess')}: ${file.name}`);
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
      setUploadError(err.message || t('config.model.uploadFailed'));
      setUploadingType(null);
      setUploadProgress(0);
    }
  }, [uploadModel, fetchActiveModel, userName, t]);

  const handleDetectionFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = '.' + file.name.split('.').pop()?.toLowerCase();
    if (!['.pt', '.pth', '.onnx', '.engine', '.bin'].includes(ext)) {
      setUploadError(t('config.model.unsupportedFormat'));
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
      setUploadError(t('config.model.unsupportedFormat'));
      return;
    }
    handleUpload(file, 'segment');
    if (segmentInputRef.current) segmentInputRef.current.value = '';
  };

  const handleDelete = async (model: Model) => {
    if (!window.confirm(t('config.model.deleteConfirm', { name: model.name }))) return;
    setDeletingId(model.id);
    try {
      await removeModel(model.id, userName, userRole);
      await fetchAllModels();
      if (model.is_active) {
        const active = await fetchActiveModel(model.type);
        if (model.type === 'detection') setActiveDetection(active);
        else setActiveSegment(active);
      }
    } catch (err: any) {
      alert(err.message || t('config.model.deleteFailed'));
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
      alert(err.message || t('config.model.activateFailed'));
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
      alert(err.message || t('config.model.deactivateFailed'));
    }
  };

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
              <span className="text-xs font-semibold bg-indigo-600 text-white px-1.5 py-0.5 rounded-full shrink-0">{t('config.model.active')}</span>
            )}
          </div>
          <p className="text-xs text-slate-400 truncate">
            {model.file_path ? (
              <span title={model.file_path}>{model.file_path.split('/').pop()}</span>
            ) : t('config.model.noPath')} {model.file_size ? `· ${formatFileSize(model.file_size)}` : ''}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0 ml-2">
        {isAdmin && (
          <>
            {!isActive && (
              <button
                onClick={() => handleActivate(model)}
                className="p-1.5 hover:bg-indigo-100 rounded-lg transition-colors text-indigo-500" 
                title={t('config.model.activateTitle')}
              >
                <Check size={14} />
              </button>
            )}
            {isActive && (
              <button
                onClick={() => handleDeactivate(model)}
                className="p-1.5 hover:bg-amber-100 rounded-lg transition-colors text-amber-400 hover:text-amber-600"
                title={t('config.model.deactivateTitle')}
              >
                <X size={14} />
              </button>
            )}
            <button
              onClick={() => handleDelete(model)}
              disabled={deletingId === model.id}
              className="p-1.5 hover:bg-rose-100 rounded-lg transition-colors text-rose-400 hover:text-rose-600"
              title={isActive ? t('config.model.deleteActiveWarning') : t('config.model.deleteTitle')}
            >
              {deletingId === model.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
            </button>
          </>
        )}
      </div>
    </div>
  );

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

        {activeModel && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{t('config.model.currentlyUsing')}</p>
            {renderModelItem(activeModel, true)}
          </div>
        )}

        {models.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                {isAdmin ? t('config.model.allModels') : t('config.model.otherModels')}
              </p>
              <button
                onClick={() => fetchAllModels()}
                className="p-1 hover:bg-slate-100 rounded transition-colors"
                title={t('config.model.refreshList')}
              >
                <RefreshCw size={10} className="text-slate-400" />
              </button>
            </div>
            {models
              .filter(m => !m.is_active)
              .map(m => renderModelItem(m, false))}
          </div>
        )}

        <div className="space-y-3">
          <input
            ref={inputRef}
            type="file"
            accept=".pt,.pth,.onnx,.engine,.bin"
            onChange={onFileChange}
            className="hidden"
          />
          <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
            <Upload size={13} /> {t('config.model.uploadNewWeights')}
          </label>

          {isUploading && (
            <div className={`p-4 ${color.bg} border ${color.border} rounded-xl space-y-2`}>
              <div className="flex items-center gap-2">
                <Loader2 size={14} className={`${color.text} animate-spin`} />
                <p className="text-xs font-bold text-slate-600">{t('config.model.uploading')}</p>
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
              <p className="text-xs font-bold text-slate-500">{t('config.model.clickToUpload')}</p>
              <span className={`text-xs font-medium ${color.badge} px-2 py-0.5 rounded-full`}>{t('config.model.supportedFormats')}</span>
            </motion.button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto space-y-6">

      <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-2xl w-fit flex-wrap">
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

      {activeConfigSub === 'param' && (
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm min-h-[520px] w-full max-w-[1600px] relative overflow-hidden">
          <div
            className="absolute top-0 right-0 p-8 pointer-events-none"
            style={{ color: 'var(--decor-icon-color)' }}
            aria-hidden="true"
            role="presentation"
          >
            <Settings size={160} strokeWidth={0.5} />
          </div>

          <div className="relative z-elevated">
            <h3 className="text-xl font-bold text-slate-800 mb-1">{t('config.param.title')}</h3>
            <p className="text-slate-500 text-sm mb-8 max-w-md">{t('config.param.description')}</p>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
              <div className="space-y-6">
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <Zap size={14} className="text-amber-500" /> {t('config.param.maxSpeed')}
                  </label>
                  <select
                    value={maxSpeed}
                    onChange={e => setMaxSpeed(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-5 py-4 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all">
                    <option value={0}>{t('config.param.speedEco')}</option>
                    <option value={1}>{t('config.param.speedBalanced')}</option>
                    <option value={2}>{t('config.param.speedPerformance')}</option>
                    <option value={3}>{t('config.param.speedMax')}</option>
                  </select>
                  <p className="text-xs text-slate-400 font-medium">{t('config.param.speedNote')}</p>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <Cog size={14} className="text-indigo-500" /> {t('config.param.gripForce')}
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
                  <p className="text-xs text-slate-400 font-medium">{t('config.param.gripNote')}</p>
                </div>
              </div>

              <div className="space-y-6">
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <ShieldCheck size={14} className="text-emerald-500" /> {t('config.param.collisionSensitivity')}
                  </label>
                  <select
                    value={collisionSensitivity}
                    onChange={e => setCollisionSensitivity(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl px-5 py-4 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 transition-all">
                    <option value={0}>{t('config.param.sensitivityLoose')}</option>
                    <option value={1}>{t('config.param.sensitivityStandard')}</option>
                    <option value={2}>{t('config.param.sensitivityStrict')}</option>
                  </select>
                </div>

                <div className="p-5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/35 border border-indigo-100 dark:border-indigo-800/60">
                  <div className="flex items-center gap-3 mb-2">
                     <div className="p-2 bg-indigo-600 rounded-lg text-white">
                        <ShieldCheck size={15} />
                     </div>
                     <h4 className="font-bold text-indigo-900 dark:text-indigo-100 text-sm">{t('config.param.adaptiveLoad')}</h4>
                  </div>
                  <p className="text-xs text-indigo-600/70 dark:text-indigo-200/80 leading-relaxed">
                    {t('config.param.adaptiveLoadDesc')}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeConfigSub === 'model' && (
        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm min-h-[520px] w-full max-w-[1600px] relative overflow-hidden">
          <div
            className="absolute bottom-0 left-0 p-8 pointer-events-none"
            style={{ color: 'var(--decor-icon-color)' }}
            aria-hidden="true"
            role="presentation"
          >
            <FileCheck size={150} strokeWidth={0.5} />
          </div>

          <div className="relative z-elevated">
            <div className="flex items-center justify-between mb-6 flex-wrap gap-2">
              <div>
                <h3 className="text-xl font-bold text-slate-800">{t('config.model.title')}</h3>
                <p className="text-slate-500 text-sm mt-1">{isAdmin ? t('config.model.adminDesc') : t('config.model.viewerDesc')}</p>
              </div>
              {isAdmin && (
                <div className="flex items-center gap-1.5 text-xs text-rose-500 bg-rose-50 px-3 py-1.5 rounded-full border border-rose-200">
                  <Trash2 size={12} />
                  <span>{t('config.model.adminBadge')}</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
              {renderUploadSection(
                t('config.model.detectionModel'),
                'detection',
                detectionModels,
                activeDetection,
                detectionInputRef,
                handleDetectionFile,
                'indigo'
              )}
              {renderUploadSection(
                t('config.model.segmentationModel'),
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
                <span className="font-bold">{t('config.model.uploadNotice')}</span>
                {t('config.model.uploadNoticeDesc')}
              </div>
            </div>
          </div>
        </div>
      )}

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

      {activeConfigSub === 'template' && (
        <div className="w-full">
          <TemplateBuilder username={userName} onNavigateToTrain={() => onConfigSubChange('algorithm')} />
        </div>
      )}

    </div>
  );
};

export default ConfigView;