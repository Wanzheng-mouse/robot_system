import React, { useState, useEffect } from 'react';
import { Save, RotateCcw, AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { motion } from 'framer-motion';

interface HandEyeMeta {
  calibrated: boolean;
  reprojection_error: number | null;
  sample_count: number;
  updated_at: string | null;
}

interface HandEyeCalibrationProps {
  value: number[][];
  meta: HandEyeMeta;
  onSave: (matrix: number[][]) => Promise<void>;
  onReset: () => void;
  isSaving: boolean;
}

const IDENTITY_4X4: number[][] = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
  [0, 0, 0, 1],
];

const ROW_LABELS = ['R0', 'R1', 'R2', 'R3'];
const COL_LABELS = ['C0', 'C1', 'C2', 'C3'];

const HandEyeCalibration: React.FC<HandEyeCalibrationProps> = ({
  value, meta, onSave, onReset, isSaving,
}) => {
  const [matrix, setMatrix] = useState<number[][]>(value.map(r => [...r]));
  const [hasChanges, setHasChanges] = useState(false);

  useEffect(() => {
    setMatrix(value.map(r => [...r]));
    setHasChanges(false);
  }, [value]);

  const handleChange = (row: number, col: number, val: string) => {
    const num = val === '' ? 0 : parseFloat(val);
    if (isNaN(num)) return;
    const newMatrix = matrix.map(r => [...r]);
    newMatrix[row][col] = num;
    setMatrix(newMatrix);
    setHasChanges(JSON.stringify(newMatrix) !== JSON.stringify(value));
  };

  const handleSave = async () => {
    await onSave(matrix);
    setHasChanges(false);
  };

  const handleReset = () => {
    setMatrix(value.map(r => [...r]));
    setHasChanges(false);
    onReset();
  };

  const formatTime = (ts: string | null) => {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleString('zh-CN', { hour12: false });
    } catch {
      return ts;
    }
  };

  return (
    <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
            手眼标定矩阵
            <span className="text-xs font-mono text-slate-400">T_base_cam</span>
          </h3>
          <p className="text-sm text-slate-500 mt-1">相机坐标系 → 机械臂基坐标系的 4×4 齐次变换矩阵</p>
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

      {/* 矩阵输入 */}
      <div className="mb-6">
        <div className="grid grid-cols-[auto_repeat(4,1fr)] gap-2 items-center">
          <div />
          {COL_LABELS.map(c => (
            <div key={c} className="text-center text-[10px] font-bold text-slate-400 uppercase">{c}</div>
          ))}
          {matrix.map((row, ri) => (
            <React.Fragment key={ri}>
              <div className="text-[10px] font-bold text-slate-400 uppercase w-6 text-right pr-2">{ROW_LABELS[ri]}</div>
              {row.map((cell, ci) => (
                <input
                  key={`${ri}-${ci}`}
                  type="number"
                  step="any"
                  value={Number(cell.toFixed(7)).toString()}
                  onChange={e => handleChange(ri, ci, e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm font-mono text-slate-800 text-center focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 transition-all"
                />
              ))}
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* 元数据 */}
      <div className="flex flex-wrap gap-6 mb-6 text-xs text-slate-500">
        <div className="flex items-center gap-1.5">
          <span className="font-bold text-slate-600">重投影误差:</span>
          <span className="font-mono">{meta.reprojection_error != null ? `${meta.reprojection_error.toFixed(4)} mm` : '—'}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="font-bold text-slate-600">样本数量:</span>
          <span className="font-mono">{meta.sample_count || 0} 组</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Clock size={12} className="text-slate-400" />
          <span className="font-bold text-slate-600">更新时间:</span>
          <span>{formatTime(meta.updated_at)}</span>
        </div>
      </div>

      {!meta.calibrated && (
        <div className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 text-xs leading-relaxed">
          <AlertTriangle size={14} className="inline mr-1.5 -mt-0.5" />
          手眼标定尚未完成。当前使用的是单位矩阵（无变换）。构建模板库前请先完成标定，否则姿态估计将无法正确转换坐标系。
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

export default HandEyeCalibration;
