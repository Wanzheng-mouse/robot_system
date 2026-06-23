import React, { useState, useEffect } from 'react';
import { Save, RotateCcw, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { motion } from 'framer-motion';

interface TcpOffset {
  dx: number;
  dy: number;
  dz: number;
  rx: number;
  ry: number;
  rz: number;
}

interface TcpMeta {
  calibrated: boolean;
  error: number | null;
}

interface TcpCalibrationProps {
  value: TcpOffset;
  meta: TcpMeta;
  onSave: (offset: TcpOffset) => Promise<void>;
  onReset: () => void;
  isSaving: boolean;
}

const TcpCalibration: React.FC<TcpCalibrationProps> = ({
  value, meta, onSave, onReset, isSaving,
}) => {
  const [offset, setOffset] = useState<TcpOffset>({ ...value });
  const [hasChanges, setHasChanges] = useState(false);

  useEffect(() => {
    setOffset({ ...value });
    setHasChanges(false);
  }, [value]);

  const handleChange = (key: keyof TcpOffset, val: string) => {
    const num = val === '' ? 0 : parseFloat(val);
    if (isNaN(num)) return;
    setOffset(prev => ({ ...prev, [key]: num }));
    setHasChanges(true);
  };

  const handleSave = async () => {
    await onSave(offset);
    setHasChanges(false);
  };

  const handleReset = () => {
    setOffset({ ...value });
    setHasChanges(false);
    onReset();
  };

  const positionFields: { key: keyof TcpOffset; label: string; unit: string }[] = [
    { key: 'dx', label: 'X 偏移', unit: 'mm' },
    { key: 'dy', label: 'Y 偏移', unit: 'mm' },
    { key: 'dz', label: 'Z 偏移', unit: 'mm' },
  ];

  const rotationFields: { key: keyof TcpOffset; label: string; unit: string }[] = [
    { key: 'rx', label: 'RX 旋转', unit: '°' },
    { key: 'ry', label: 'RY 旋转', unit: '°' },
    { key: 'rz', label: 'RZ 旋转', unit: '°' },
  ];

  return (
    <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
            TCP 偏移标定
            <span className="text-xs font-mono text-slate-400">Tool Center Point</span>
          </h3>
          <p className="text-sm text-slate-500 mt-1">机械臂法兰盘到工具中心点的位姿偏移</p>
        </div>
        {meta.calibrated ? (
          <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
            <CheckCircle2 size={12} /> 已标定
          </span>
        ) : (
          <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-50 text-amber-700 text-xs font-bold border border-amber-200">
            <AlertTriangle size={12} /> 未标定
          </span>
        )}
      </div>

      {/* 位置偏移 */}
      <div className="mb-6">
        <label className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 block">位置偏移 (mm)</label>
        <div className="grid grid-cols-3 gap-4">
          {positionFields.map(f => (
            <div key={f.key} className="space-y-1.5">
              <label className="text-xs font-bold text-slate-500">{f.label}</label>
              <div className="relative">
                <input
                  type="number"
                  step="any"
                  value={offset[f.key]}
                  onChange={e => handleChange(f.key, e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold">{f.unit}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 旋转偏移 */}
      <div className="mb-6">
        <label className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-3 block">旋转偏移 (度)</label>
        <div className="grid grid-cols-3 gap-4">
          {rotationFields.map(f => (
            <div key={f.key} className="space-y-1.5">
              <label className="text-xs font-bold text-slate-500">{f.label}</label>
              <div className="relative">
                <input
                  type="number"
                  step="any"
                  value={offset[f.key]}
                  onChange={e => handleChange(f.key, e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 font-bold">{f.unit}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 元数据 */}
      <div className="flex flex-wrap gap-6 mb-6 text-xs text-slate-500">
        <div className="flex items-center gap-1.5">
          <span className="font-bold text-slate-600">标定误差:</span>
          <span className="font-mono">{meta.error != null ? `${meta.error.toFixed(4)} mm` : '—'}</span>
        </div>
      </div>

      {!meta.calibrated && (
        <div className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 text-xs leading-relaxed">
          <AlertTriangle size={14} className="inline mr-1.5 -mt-0.5" />
          TCP 偏移尚未标定。当前使用零偏移（法兰盘中心即工具中心点）。如果实际工具中心与法兰盘中心不一致，请先完成标定。
        </div>
      )}

      {/* 操作按钮 */}
      <div className="flex items-center gap-3">
        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={handleSave}
          disabled={isSaving || !hasChanges}
          className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-indigo-600 text-white text-sm font-bold hover:bg-indigo-700 transition-all disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
        >
          <Save size={14} />
          {isSaving ? '保存中...' : '保存修改'}
        </motion.button>
        <button
          onClick={handleReset}
          disabled={!hasChanges}
          className="flex items-center gap-2 px-5 py-2.5 rounded-2xl border border-slate-200 text-slate-600 text-sm font-bold hover:bg-slate-50 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <RotateCcw size={14} />
          重置
        </button>
        {hasChanges && (
          <span className="text-xs text-amber-600 font-bold">有未保存的修改</span>
        )}
      </div>
    </div>
  );
};

export default TcpCalibration;
