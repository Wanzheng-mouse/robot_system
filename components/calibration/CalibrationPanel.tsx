import React, { useState, useEffect, useCallback } from 'react';
import { Crosshair, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react';
import HandEyeCalibration from './HandEyeCalibration';
import TcpCalibration from './TcpCalibration';

interface CalibrationPanelProps {
  userRole: string;
  userName: string;
}

interface HandEyeData {
  T_base_cam: number[][];
  calibrated: boolean;
  reprojection_error: number | null;
  sample_count: number;
  updated_at: string | null;
}

interface TcpData {
  dx: number;
  dy: number;
  dz: number;
  rx: number;
  ry: number;
  rz: number;
  calibrated: boolean;
  error: number | null;
}

const IDENTITY_4X4: number[][] = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
  [0, 0, 0, 1],
];

const CalibrationPanel: React.FC<CalibrationPanelProps> = ({ userRole, userName }) => {
  const [handEye, setHandEye] = useState<HandEyeData>({
    T_base_cam: IDENTITY_4X4,
    calibrated: false,
    reprojection_error: null,
    sample_count: 0,
    updated_at: null,
  });
  const [tcpOffset, setTcpOffset] = useState<TcpData>({
    dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0,
    calibrated: false,
    error: null,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'success' | 'error'>('idle');
  const [saveMessage, setSaveMessage] = useState('');

  const fetchConfigs = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/config');
      const json = await res.json();
      if (json.success && json.data) {
        if (json.data.hand_eye) {
          setHandEye(json.data.hand_eye);
        }
        if (json.data.tcp_offset) {
          setTcpOffset(json.data.tcp_offset);
        }
      }
    } catch (err) {
      console.error('[CalibrationPanel] 加载配置失败:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchConfigs();
  }, [fetchConfigs]);

  const saveHandEye = async (matrix: number[][]) => {
    setSaveStatus('saving');
    try {
      const res = await fetch('/api/config/hand_eye', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value: {
            T_base_cam: matrix,
            calibrated: true,
            reprojection_error: handEye.reprojection_error,
            sample_count: handEye.sample_count,
            updated_at: new Date().toISOString(),
          },
        }),
      });
      const json = await res.json();
      if (json.success) {
        setSaveStatus('success');
        setSaveMessage('手眼标定矩阵已保存');
        setHandEye(prev => ({
          ...prev,
          T_base_cam: matrix,
          calibrated: true,
          updated_at: new Date().toISOString(),
        }));
      } else {
        setSaveStatus('error');
        setSaveMessage(json.message || '保存失败');
      }
    } catch {
      setSaveStatus('error');
      setSaveMessage('网络错误');
    }
    setTimeout(() => setSaveStatus('idle'), 3000);
  };

  const saveTcp = async (offset: { dx: number; dy: number; dz: number; rx: number; ry: number; rz: number }) => {
    setSaveStatus('saving');
    try {
      const res = await fetch('/api/config/tcp_offset', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value: {
            ...offset,
            calibrated: true,
            error: tcpOffset.error,
          },
        }),
      });
      const json = await res.json();
      if (json.success) {
        setSaveStatus('success');
        setSaveMessage('TCP 偏移已保存');
        setTcpOffset(prev => ({ ...prev, ...offset, calibrated: true }));
      } else {
        setSaveStatus('error');
        setSaveMessage(json.message || '保存失败');
      }
    } catch {
      setSaveStatus('error');
      setSaveMessage('网络错误');
    }
    setTimeout(() => setSaveStatus('idle'), 3000);
  };

  const bothCalibrated = handEye.calibrated && tcpOffset.calibrated;

  return (
    <div className="space-y-6 w-full max-w-[1600px]">
      {/* 页面标题 */}
      <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm">
        <div className="flex items-center gap-4 mb-2">
          <div className="w-12 h-12 bg-indigo-600 text-white rounded-2xl flex items-center justify-center shadow-lg shadow-indigo-100">
            <Crosshair size={24} />
          </div>
          <div>
            <h2 className="text-xl font-bold text-slate-800">标定管理</h2>
            <p className="text-sm text-slate-500">管理手眼标定矩阵和 TCP 工具偏移参数</p>
          </div>
        </div>

        {/* 状态总览 */}
        <div className="grid grid-cols-2 gap-4 mt-6">
          <div className={`p-4 rounded-2xl border ${handEye.calibrated ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
            <div className="flex items-center gap-2 mb-1">
              {handEye.calibrated ? (
                <CheckCircle2 size={16} className="text-emerald-600" />
              ) : (
                <AlertTriangle size={16} className="text-amber-600" />
              )}
              <span className={`text-sm font-bold ${handEye.calibrated ? 'text-emerald-700' : 'text-amber-700'}`}>
                手眼标定
              </span>
            </div>
            <p className={`text-xs ${handEye.calibrated ? 'text-emerald-600' : 'text-amber-600'}`}>
              {handEye.calibrated
                ? `已标定 · 误差 ${handEye.reprojection_error?.toFixed(2) ?? '—'} mm · ${handEye.sample_count} 组样本`
                : '尚未标定，当前使用单位矩阵'
              }
            </p>
          </div>
          <div className={`p-4 rounded-2xl border ${tcpOffset.calibrated ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
            <div className="flex items-center gap-2 mb-1">
              {tcpOffset.calibrated ? (
                <CheckCircle2 size={16} className="text-emerald-600" />
              ) : (
                <AlertTriangle size={16} className="text-amber-600" />
              )}
              <span className={`text-sm font-bold ${tcpOffset.calibrated ? 'text-emerald-700' : 'text-amber-700'}`}>
                TCP 偏移
              </span>
            </div>
            <p className={`text-xs ${tcpOffset.calibrated ? 'text-emerald-600' : 'text-amber-600'}`}>
              {tcpOffset.calibrated
                ? `已标定 · dx=${tcpOffset.dx} dy=${tcpOffset.dy} dz=${tcpOffset.dz} mm`
                : '尚未标定，当前使用零偏移'
              }
            </p>
          </div>
        </div>

        {/* 保存状态提示 */}
        {saveStatus !== 'idle' && (
          <div className={`mt-4 p-3 rounded-xl text-sm font-bold ${
            saveStatus === 'saving' ? 'bg-indigo-50 text-indigo-600' :
            saveStatus === 'success' ? 'bg-emerald-50 text-emerald-600' :
            'bg-red-50 text-red-600'
          }`}>
            {saveStatus === 'saving' && <Loader2 size={14} className="inline mr-2 animate-spin" />}
            {saveMessage}
          </div>
        )}
      </div>

      {/* 手眼标定 */}
      <HandEyeCalibration
        value={handEye.T_base_cam}
        meta={{
          calibrated: handEye.calibrated,
          reprojection_error: handEye.reprojection_error,
          sample_count: handEye.sample_count,
          updated_at: handEye.updated_at,
        }}
        onSave={saveHandEye}
        onReset={() => {}}
        isSaving={saveStatus === 'saving'}
      />

      {/* TCP 偏移 */}
      <TcpCalibration
        value={{
          dx: tcpOffset.dx,
          dy: tcpOffset.dy,
          dz: tcpOffset.dz,
          rx: tcpOffset.rx,
          ry: tcpOffset.ry,
          rz: tcpOffset.rz,
        }}
        meta={{
          calibrated: tcpOffset.calibrated,
          error: tcpOffset.error,
        }}
        onSave={saveTcp}
        onReset={() => {}}
        isSaving={saveStatus === 'saving'}
      />
    </div>
  );
};

export default CalibrationPanel;
