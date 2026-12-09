import React, { useEffect, useId, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { AlertTriangle, Check, RotateCcw, Settings2, SlidersHorizontal, X } from 'lucide-react';

import {
  ALGORITHM_SCHEMAS,
  coerceFieldValue,
  getDefaultParams,
  type ModuleParams,
  type ParamField
} from '../../config/algorithmParams';
import type { TaskMode } from '../hooks/useMonitorLogic';

interface AlgorithmParamModalProps {
  open: boolean;
  moduleId: TaskMode | null;
  values: ModuleParams;
  onSave: (moduleId: TaskMode, values: ModuleParams) => void;
  onReset: (moduleId: TaskMode) => ModuleParams;
  onClose: () => void;
}

const AlgorithmParamModal: React.FC<AlgorithmParamModalProps> = ({
  open,
  moduleId,
  values,
  onSave,
  onReset,
  onClose
}) => {
  const schema = moduleId ? ALGORITHM_SCHEMAS[moduleId] : null;
  const [draft, setDraft] = useState<ModuleParams>({});
  const [formError, setFormError] = useState('');
  const fieldId = useId();
  const dialogRef = useDialogFocus<HTMLDivElement>(Boolean(open && schema), onClose);

  // 打开或切换节点时，用当前值初始化草稿
  useEffect(() => {
    if (open && moduleId) {
      setDraft({ ...getDefaultParams(moduleId), ...values });
      setFormError('');
    }
    // 只在开关/节点变化时重置，避免父组件每次渲染都覆盖用户的输入
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, moduleId]);

  const childModules = useMemo<TaskMode[]>(
    () => ['目标检测', '目标选择', '目标分割'],
    []
  );

  if (!open || !moduleId || !schema) return null;

  const setFieldValue = (field: ParamField, value: string | number | boolean) => {
    setDraft(prev => ({ ...prev, [field.key]: value }));
  };

  const handleSave = () => {
    const next: ModuleParams = {};
    for (const field of schema.fields) {
      const raw = draft[field.key] ?? field.defaultValue;
      if (field.type === 'number') {
        const number = Number(raw);
        if (!String(raw).trim() || !Number.isFinite(number)
          || (field.min != null && number < field.min) || (field.max != null && number > field.max)) {
          setFormError(`${field.label}需要有效数值，范围 ${field.min ?? '不限'} 至 ${field.max ?? '不限'}`);
          document.getElementById(`${fieldId}-${field.key}`)?.focus();
          return;
        }
      }
      next[field.key] = coerceFieldValue(field, raw);
    }
    onSave(moduleId, next);
  };

  const handleReset = () => {
    const defaults = onReset(moduleId);
    setDraft(defaults);
    setFormError('');
  };

  return createPortal(
    <div
      className="fixed inset-0 z-modal flex items-center justify-center p-4 sm:p-8"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${fieldId}-title`}
        tabIndex={-1}
        className="ds-floating-surface relative w-full max-w-xl max-h-[86dvh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-7 pt-6 pb-5 border-b border-slate-100 flex items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-200 shrink-0">
              <SlidersHorizontal size={22} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 id={`${fieldId}-title`} className="text-lg font-semibold text-slate-800 tracking-tight">参数设置 · {schema.title}</h3>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                  schema.implemented
                    ? 'bg-emerald-50 text-emerald-600 border-emerald-100'
                    : 'bg-amber-50 text-amber-600 border-amber-100'
                }`}>
                  {schema.implemented ? '已接入算法' : '待接入'}
                </span>
              </div>
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-[0.25em] truncate mt-0.5">
                {schema.subtitle}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-all shrink-0"
            data-dialog-close
            aria-label="关闭参数设置"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto custom-scrollbar px-7 py-6 space-y-6">
          <p className="text-sm text-slate-500 leading-relaxed">{schema.description}</p>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            节点参数保存在当前浏览器，供下次发起的算法执行使用；不会随系统配置保存、恢复默认或回滚而改变。
          </p>

          {!schema.implemented && (
            <div className="flex items-start gap-3 px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span className="text-xs font-medium leading-relaxed">
                该节点后端算法尚未接入，保存的参数目前不参与执行。
              </span>
            </div>
          )}

          {schema.fields.length === 0 ? (
            <div className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-5">
              <div className="flex items-center gap-2 text-indigo-700 font-black text-sm mb-3">
                <Settings2 size={16} /> 该模式串行复用以下节点参数
              </div>
              <div className="space-y-2">
                {childModules.map((id) => (
                  <div key={id} className="flex items-center justify-between text-xs font-bold">
                    <span className="text-slate-700">{ALGORITHM_SCHEMAS[id].title}</span>
                    <span className="text-slate-400">{ALGORITHM_SCHEMAS[id].subtitle}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-indigo-600/80 leading-relaxed">
                分别打开这三个节点的参数窗口即可调整。全流程执行时会自动使用各节点当前保存的参数。
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-5">
              {schema.fields.map((field) => (
                <div key={field.key} className={field.type === 'select' ? 'sm:col-span-2' : ''}>
                  <label htmlFor={`${fieldId}-${field.key}`} className="block text-sm font-semibold text-slate-600 mb-1.5">
                    {field.label}
                    {field.unit && <span className="ml-1 text-[var(--text-muted)]">({field.unit})</span>}
                  </label>

                  {field.type === 'number' && (
                    <input
                      type="number"
                      id={`${fieldId}-${field.key}`}
                      aria-describedby={`${fieldId}-${field.key}-hint`}
                      className="ds-input w-full px-3 py-2 text-sm"
                      min={field.min}
                      max={field.max}
                      step={field.step ?? 1}
                      value={String(draft[field.key] ?? field.defaultValue)}
                      onChange={(e) => {
                        // 保留原始字符串，保存时再统一转换为数字，避免输入小数时被即时截断
                        setFieldValue(field, e.target.value);
                      }}
                    />
                  )}

                  {field.type === 'select' && (
                    <select
                      id={`${fieldId}-${field.key}`}
                      aria-describedby={field.hint ? `${fieldId}-${field.key}-hint` : undefined}
                      className="ds-select w-full px-3 py-2 text-sm"
                      value={String(draft[field.key] ?? field.defaultValue)}
                      onChange={(e) => setFieldValue(field, e.target.value)}
                    >
                      {field.options?.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  )}

                  {field.type === 'boolean' && (
                    <button
                      type="button"
                      id={`${fieldId}-${field.key}`}
                      role="switch"
                      aria-label={field.label}
                      aria-checked={Boolean(draft[field.key])}
                      aria-describedby={field.hint ? `${fieldId}-${field.key}-hint` : undefined}
                      onClick={() => setFieldValue(field, !draft[field.key])}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border text-sm font-bold transition-all ${
                        draft[field.key]
                          ? 'bg-indigo-600 text-white border-indigo-500'
                          : 'bg-slate-50 text-slate-500 border-slate-200'
                      }`}
                    >
                      <span>{draft[field.key] ? '已开启' : '已关闭'}</span>
                      <span className={`w-9 h-5 rounded-full relative transition-all ${draft[field.key] ? 'bg-white/30' : 'bg-slate-200'}`}>
                        <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${draft[field.key] ? 'left-[18px]' : 'left-0.5'}`} />
                      </span>
                    </button>
                  )}

                  {(field.hint || field.type === 'number') && (
                    <p id={`${fieldId}-${field.key}-hint`} className="mt-1.5 text-xs text-[var(--text-muted)] leading-relaxed">
                      {field.type === 'number' && (field.min != null || field.max != null) && (
                        <span>范围 {field.min ?? '不限'} 至 {field.max ?? '不限'}。 </span>
                      )}
                      {field.hint}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {formError && <p role="alert" className="ds-badge-danger mx-4 my-2 rounded-lg px-3 py-2 text-sm">{formError}</p>}
        {/* Footer */}
        <div className="shrink-0 px-7 py-5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between gap-3">
          <button
            onClick={handleReset}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black text-slate-500 hover:text-slate-800 hover:bg-white border border-transparent hover:border-slate-200 transition-all"
          >
            <RotateCcw size={14} /> 恢复默认
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl text-xs font-black text-slate-500 hover:bg-white hover:border-slate-200 border border-transparent transition-all"
            >
              取消
            </button>
            <button
              onClick={handleSave}
              className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-black hover:bg-indigo-700 shadow-lg shadow-indigo-600/20 transition-all"
            >
              <Check size={14} /> 保存参数
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default AlgorithmParamModal;
