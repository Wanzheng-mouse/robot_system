
import React, { useState, Suspense, useRef, useEffect, useCallback, useMemo } from 'react';
import { RotateCcw, Target, Save, Box, ArrowRight, ShieldCheck, UserCircle, Code2, Zap, Cpu, Radio, Loader2, Play, Pause, AlertCircle, Gamepad2, Gauge, Minus, Plus, ChevronUp, ChevronDown, Move3d, Pencil, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Grid, ContactShadows } from '@react-three/drei';
import { RoleType, SystemMode } from '../types';
import { useToast } from './Toast';
import { RobotArmMesh, RobotStudioLighting } from './RobotModel3D';

interface Waypoint {
  id: string;
  name: string;
  joints: number[];
  tcp?: number[];
}

interface TeachViewProps {
  userRole: RoleType;
  systemMode: SystemMode;
  robotConnected: boolean | null;
  robotSimulated?: boolean;
  simSwitching?: boolean;
  onToggleSimulation?: (enabled: boolean) => void;
  robotEstop?: boolean;
}

const roleInfo = {
  admin: { icon: ShieldCheck, label: '系统管理员', color: 'var(--role-admin)', bg: 'var(--role-admin-bg)' },
  operator: { icon: UserCircle, label: '现场操作员', color: 'var(--role-operator)', bg: 'var(--role-operator-bg)' },
  engineer: { icon: Code2, label: '技术工程师', color: 'var(--role-engineer)', bg: 'var(--role-engineer-bg)' }
};

const TeachView: React.FC<TeachViewProps> = ({
  userRole,
  systemMode,
  robotConnected,
  robotSimulated = false,
  simSwitching = false,
  onToggleSimulation,
  robotEstop = false
}) => {
  const [joints, setJoints] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [tcpPose, setTcpPose] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [isMoving, setIsMoving] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const jointMoveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const motionInFlightRef = useRef(0);
  const jointSeqRef = useRef(0);
  const orbitRef = useRef<any>(null);
  // 方案 1：离线 3D 本地预览（独立状态，绝不污染真实 joints，也绝不向后端发送运动指令）
  const [offlinePreview, setOfflinePreview] = useState(false);
  const [previewJoints, setPreviewJoints] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const isOfflinePreview = !robotConnected && offlinePreview;
  const displayJoints = isOfflinePreview ? previewJoints : joints;
  const isControlDisabled = robotEstop || (userRole === 'engineer' && systemMode === 'PRODUCTION');
  const motionLocked = isControlDisabled || !robotConnected;
  const jointControlsLocked = isOfflinePreview ? false : motionLocked;
  const canToggleSim = (userRole === 'admin' || userRole === 'engineer') && Boolean(onToggleSimulation);
  const [activePanelTab, setActivePanelTab] = useState<'jog' | 'joints' | 'waypoints'>('jog');
  const [gripperPosition, setGripperPosition] = useState<number>(50);
  const [gripperBusy, setGripperBusy] = useState(false);
  const [waypointsReadOnly, setWaypointsReadOnly] = useState(false);

  // 一旦真机或后端仿真上线，立即退出离线预览，确保 3D 姿态与后端真实/仿真状态一致
  useEffect(() => {
    if (robotConnected) setOfflinePreview(false);
  }, [robotConnected]);

  // 关节数字框草稿：null = 未编辑，显示实际值；字符串 = 正在编辑，保留空白与中间值。
  // 数字框改为「草稿 + 明确提交」，不再防抖自动下发（自动下发会把清空字段当成 0 发出去）。
  const [jointDraft, setJointDraft] = useState<(string | null)[]>([null, null, null, null, null, null]);
  const [jointError, setJointError] = useState<(string | null)[]>([null, null, null, null, null, null]);
  const [jointSubmitting, setJointSubmitting] = useState<number | null>(null);
  // 软限位以配置中心为准，与后端 set_safety 下发到守护进程的值保持一致。
  const [jointLimitDeg, setJointLimitDeg] = useState(175);
  // 停止请求的三种状态：idle / 发送中 / 已请求（守护进程侧结果未知）
  const [stopState, setStopState] = useState<'idle' | 'sending' | 'requested'>('idle');

  // G3：路点 TCP X/Y 轨迹预览（2D 缩略图，避免依赖尚未实现的 3D 路点渲染）
  const trajectoryPreview = useMemo(() => {
    const points = waypoints
      .map((wp) => ({ x: Number(wp.tcp?.[0]), y: Number(wp.tcp?.[1]) }))
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
    if (points.length < 2) return null;

    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = maxX - minX || 1;
    const spanY = maxY - minY || 1;
    const padding = 10;
    const width = 220;
    const height = 86;

    const projected = points.map((point) => ({
      x: padding + ((point.x - minX) / spanX) * (width - padding * 2),
      y: height - padding - ((point.y - minY) / spanY) * (height - padding * 2)
    }));

    return {
      points,
      projected,
      polyline: projected.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
    };
  }, [waypoints]);

  // B3：点动 / 速度倍率
  const [jogMode, setJogMode] = useState<'joint' | 'cartesian'>('joint');
  const [jogAxis, setJogAxis] = useState(0);
  const [jogStep, setJogStep] = useState(1);
  const [speedPercent, setSpeedPercent] = useState(100);
  const [jogActive, setJogActive] = useState<number | null>(null);
  const jogRepeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const jogBusyRef = useRef(false);
  const speedSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirmedSpeedRef = useRef<number | null>(null);
  const [speedState, setSpeedState] = useState<'idle' | 'pending' | 'saving' | 'unknown'>('idle');

  const jogDisabled = !robotConnected || isControlDisabled;
  // 离线 3D 预览下允许关节模式点动（纯本地驱动 3D 模型，不请求后端）；笛卡尔模式需后端逆解/仿真或真机
  const jogActionDisabled = isOfflinePreview ? jogMode !== 'joint' : jogDisabled;
  // 停止是安全动作，不跟随点动的禁用条件：急停中、断连瞬间或权限变化时，
  // 恰恰最需要能取消在途命令。连接状态未知（null）时也允许尝试，由后端判定。
  // 权限由后端 canControl(admin/engineer) 决定，操作员不显示该入口。
  const canRequestStop = userRole !== 'operator' && robotConnected !== false;
  const jogAxisLabels = jogMode === 'joint'
    ? ['J1', 'J2', 'J3', 'J4', 'J5', 'J6']
    : ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz'];
  const jogUnit = jogMode === 'joint' ? '°' : (jogAxis < 3 ? 'mm' : '°');
  const jogCurrentValue = jogMode === 'joint' ? displayJoints[jogAxis] : tcpPose[jogAxis];
  const toast = useToast();

  // 初始化时获取真实/仿真数据（离线时仍拉取只读历史路点供 2D 轨迹浏览）
  useEffect(() => {
    const fetchWaypoints = async () => {
      try {
        const res = await fetch('/api/robot/waypoints');
        const data = await res.json();
        if (data.success) {
          setWaypoints(data.waypoints || []);
          setWaypointsReadOnly(Boolean(data.offlineReadOnly || !robotConnected));
        }
      } catch {}
    };

    if (!robotConnected) {
      setJoints([0, 0, 0, 0, 0, 0]);
      setTcpPose([0, 0, 0, 0, 0, 0]);
      void fetchWaypoints();
      return;
    }

    const hasLocalMotionPending = () => Boolean(
      jointMoveTimer.current
      || motionInFlightRef.current > 0
      || jogBusyRef.current
      || jogRepeatRef.current
    );

    const fetchJoints = async (force = false) => {
      if (!force && hasLocalMotionPending()) return;
      try {
        const res = await fetch('/api/robot/joints');
        const data = await res.json();
        if (!force && hasLocalMotionPending()) return;
        if (data.success && Array.isArray(data.joints)) setJoints(data.joints);
      } catch {}
    };

    const fetchTcp = async (force = false) => {
      if (!force && hasLocalMotionPending()) return;
      try {
        const res = await fetch('/api/robot/tcp');
        const data = await res.json();
        if (!force && hasLocalMotionPending()) return;
        if (data.success && Array.isArray(data.pose)) setTcpPose(data.pose);
      } catch {}
    };

    const init = async () => {
      setIsLoading(true);
      await fetchJoints(true);
      await fetchTcp(true);
      await fetchWaypoints();
      setIsLoading(false);
    };

    init();

    // 每3秒轮询更新状态；存在本地拖动/防抖/在途运动时跳过覆写，防止把滑块拉回旧值造成抽搐
    const interval = setInterval(() => {
      if (robotConnected && !hasLocalMotionPending()) {
        fetchJoints();
        fetchTcp();
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [robotConnected, robotSimulated]);

  // 定时器触发时必须读取「当前」控制条件：闭包捕获的是 500ms 前的旧值，
  // 等待期间可能已经急停、断连或切走权限。
  const controlStateRef = useRef({ isControlDisabled, robotConnected, isOfflinePreview });
  controlStateRef.current = { isControlDisabled, robotConnected, isOfflinePreview };

  // 控制条件丢失时清掉尚未触发的关节定时器，避免稍后自动下发一条已无权限的指令。
  useEffect(() => {
    if (isControlDisabled || !robotConnected) {
      if (jointMoveTimer.current) {
        clearTimeout(jointMoveTimer.current);
        jointMoveTimer.current = null;
      }
      if (!isOfflinePreview) {
        setJointDraft([null, null, null, null, null, null]);
      }
    }
  }, [isControlDisabled, robotConnected, isOfflinePreview]);

  // 下发关节目标值并读取业务结果：后端拒绝（软限位 / 急停 / 未连接）时提示原因，
  // 不让界面停在一个并未发生的运动上。
  const moveJointsTo = useCallback(async (target: number[]): Promise<boolean> => {
    motionInFlightRef.current += 1;
    try {
      const res = await fetch('/api/robot/move_joints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          j1: target[0], j2: target[1], j3: target[2],
          j4: target[3], j5: target[4], j6: target[5]
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.success !== true) {
        toast.error(data?.message || `关节运动被拒绝（HTTP ${res.status}）`);
        return false;
      }
      return true;
    } catch (e) {
      console.error('关节运动指令失败', e);
      toast.error('关节运动指令发送失败');
      return false;
    } finally {
      motionInFlightRef.current = Math.max(0, motionInFlightRef.current - 1);
    }
  }, [toast]);

  // 回滚/同步后端实际关节与 TCP 值，用于指令完成或被拒绝时即时更新界面。
  const resyncJoints = useCallback(async () => {
    try {
      const res = await fetch('/api/robot/joints');
      const data = await res.json();
      if (data.success && Array.isArray(data.joints)) setJoints(data.joints);
    } catch {
      /* 读不回来就保持当前显示 */
    }
  }, []);

  const resyncTcp = useCallback(async () => {
    try {
      const res = await fetch('/api/robot/tcp');
      const data = await res.json();
      if (data.success && Array.isArray(data.pose)) setTcpPose(data.pose);
    } catch {
      /* ignore */
    }
  }, []);

  // 滑块：离线 3D 预览下仅驱动本地模型；在线/仿真模式下本地平滑跟随并防抖下发（仿真 180ms / 真机 400ms）。
  const updateJoint = useCallback((idx: number, val: number) => {
    const clamped = Math.max(-jointLimitDeg, Math.min(jointLimitDeg, val));
    if (isOfflinePreview) {
      setPreviewJoints((prev) => {
        const next = [...prev];
        next[idx] = clamped;
        return next;
      });
      return;
    }
    if (motionLocked) return;
    const seq = ++jointSeqRef.current;
    const newJoints = [...joints];
    newJoints[idx] = clamped;
    setJoints(newJoints);

    if (jointMoveTimer.current) clearTimeout(jointMoveTimer.current);
    jointMoveTimer.current = setTimeout(async () => {
      jointMoveTimer.current = null;
      const now = controlStateRef.current;
      if (now.isControlDisabled || !now.robotConnected) {
        toast.error('控制条件已变化，关节指令未下发');
        if (seq === jointSeqRef.current) await resyncJoints();
        return;
      }
      const ok = await moveJointsTo(newJoints);
      // 若在途期间用户又继续拖动，不覆盖最新的本地拖动姿态
      if (seq !== jointSeqRef.current) return;
      if (ok) await resyncTcp();
      else await resyncJoints();
    }, robotSimulated ? 180 : 400);
  }, [isOfflinePreview, joints, jointLimitDeg, motionLocked, moveJointsTo, resyncJoints, resyncTcp, robotSimulated, toast]);

  // 数字框：草稿 + 明确提交。空白与中间编辑值保留在草稿里，提交时才校验并下发。
  const commitJoint = useCallback(async (idx: number) => {
    const raw = jointDraft[idx];
    if (raw === null) return; // 未编辑，无需提交

    const setErr = (msg: string | null) =>
      setJointError((prev) => {
        const next = [...prev];
        next[idx] = msg;
        return next;
      });

    const trimmed = raw.trim();
    if (trimmed === '') {
      setErr('请输入角度');
      return;
    }
    const value = Number(trimmed);
    if (!Number.isFinite(value)) {
      setErr('请输入有效数字');
      return;
    }
    if (Math.abs(value) > jointLimitDeg) {
      setErr(`超出软限位 ±${jointLimitDeg}°`);
      return;
    }

    const now = controlStateRef.current;
    if (now.isOfflinePreview) {
      setErr(null);
      setJointDraft((prev) => {
        const next = [...prev];
        next[idx] = null;
        return next;
      });
      setPreviewJoints((prev) => {
        const next = [...prev];
        next[idx] = value;
        return next;
      });
      return;
    }

    if (now.isControlDisabled || !now.robotConnected) {
      setErr('当前无控制条件，未下发');
      return;
    }

    setErr(null);
    // 退出编辑态，显示提交值
    setJointDraft((prev) => {
      const next = [...prev];
      next[idx] = null;
      return next;
    });

    const target = [...joints];
    target[idx] = value;
    setJoints(target);
    setJointSubmitting(idx);
    const ok = await moveJointsTo(target);
    setJointSubmitting(null);
    if (ok) {
      await resyncTcp();
    } else {
      setErr('指令被拒绝，已恢复实际位置');
      await resyncJoints();
    }
  }, [jointDraft, joints, jointLimitDeg, moveJointsTo, resyncJoints, resyncTcp]);

  // 放弃编辑，恢复显示实际值。
  const cancelJointEdit = useCallback((idx: number) => {
    setJointDraft((prev) => {
      const next = [...prev];
      next[idx] = null;
      return next;
    });
    setJointError((prev) => {
      const next = [...prev];
      next[idx] = null;
      return next;
    });
  }, []);

  const handleGripperControl = useCallback(async (action: 'open' | 'close' | 'position', pos?: number) => {
    if (!robotConnected || isControlDisabled || gripperBusy) return;
    setGripperBusy(true);
    try {
      const targetPos = action === 'open' ? 100 : action === 'close' ? 0 : Math.min(100, Math.max(0, Math.round(pos ?? gripperPosition)));
      const res = await fetch('/api/robot/gripper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, position: targetPos })
      });
      const data = await res.json();
      if (data.success) {
        setGripperPosition(targetPos);
        toast.success(data.message || (action === 'open' ? '夹爪已张开' : action === 'close' ? '夹爪已闭合' : `夹爪已定位至 ${targetPos}%`));
      } else {
        toast.error(data.message || '夹爪控制失败');
      }
    } catch {
      toast.error('夹爪控制请求失败，请检查后端连接');
    } finally {
      setGripperBusy(false);
    }
  }, [gripperBusy, gripperPosition, isControlDisabled, robotConnected, toast]);

  const reloadWaypoints = useCallback(async () => {
    try {
      const res = await fetch('/api/robot/waypoints');
      const data = await res.json();
      if (data.success) setWaypoints(data.waypoints || []);
    } catch {
      /* ignore */
    }
  }, []);

  const deleteWaypoint = async (wp: Waypoint) => {
    if (isControlDisabled) return;
    if (!window.confirm(`确认删除路点「${wp.name}」？`)) return;
    try {
      const res = await fetch(`/api/robot/waypoints/${encodeURIComponent(String(wp.id))}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || '路点已删除');
        await reloadWaypoints();
      } else {
        toast.error(data.message || '删除失败');
      }
    } catch {
      toast.error('删除路点失败');
    }
  };

  const renameWaypoint = async (wp: Waypoint) => {
    if (isControlDisabled) return;
    const nextName = window.prompt('输入新的路点名称', wp.name);
    if (nextName == null) return;
    const name = nextName.trim();
    if (!name) {
      toast.error('路点名称不能为空');
      return;
    }
    try {
      const res = await fetch(`/api/robot/waypoints/${encodeURIComponent(String(wp.id))}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || '路点已重命名');
        await reloadWaypoints();
      } else {
        toast.error(data.message || '重命名失败');
      }
    } catch {
      toast.error('重命名路点失败');
    }
  };

  const saveWaypoint = useCallback(async () => {
    if (motionLocked) return;
    try {
      const res = await fetch('/api/robot/waypoints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `路点_${Date.now()}`, joints, tcp: tcpPose })
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || '当前路点已保存');
        // 刷新路点列表
        const wpRes = await fetch('/api/robot/waypoints');
        const wpData = await wpRes.json();
        if (wpData.success) setWaypoints(wpData.waypoints || []);
      } else {
        toast.error(data.message || '保存路点失败');
      }
    } catch (e) {
      console.error('保存路点失败', e);
      toast.error('保存路点失败，请检查机械臂连接');
    }
  }, [joints, tcpPose, motionLocked, toast]);

  const executeTrajectory = async (ids: string[]) => {
    if (isControlDisabled || ids.length === 0) return;
    if (!robotConnected) {
      toast.error('机械臂未连接，无法执行轨迹');
      return;
    }
    try {
      setIsMoving(true);
      const res = await fetch('/api/robot/execute_trajectory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waypointIds: ids })
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '轨迹执行失败');
      } else {
        toast.success(data.message || '轨迹执行完成');
        await Promise.all([resyncJoints(), resyncTcp()]);
      }
    } catch (e) {
      console.error('轨迹执行失败', e);
      toast.error('轨迹执行失败，请检查机械臂状态');
    } finally {
      setIsMoving(false);
    }
  };

  // 读取当前速度倍率
  useEffect(() => {
    if (!robotConnected) return;
    let cancelled = false;
    fetch('/api/robot/speed')
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data.success && typeof data.speedPercent === 'number') {
          confirmedSpeedRef.current = Math.round(data.speedPercent);
          setSpeedPercent(confirmedSpeedRef.current);
          setSpeedState('idle');
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [robotConnected]);

  // 读取关节软限位（配置中心 safety.jointLimitDeg），前端校验与后端 set_safety 保持一致。
  // 读取失败时保留默认值 175，真正的越界仍由后端拒绝。
  useEffect(() => {
    let cancelled = false;
    fetch('/api/config')
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const limit = Number(data?.data?.safety?.jointLimitDeg);
        if (Number.isFinite(limit) && limit > 0) setJointLimitDeg(limit);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // 卸载时清理点动/速度定时器
  useEffect(() => () => {
    if (jogRepeatRef.current) clearInterval(jogRepeatRef.current);
    if (speedSaveTimerRef.current) clearTimeout(speedSaveTimerRef.current);
  }, []);

  const sendJog = useCallback(async (direction: number) => {
    const control = controlStateRef.current;
    // 方案 1：离线 3D 预览下仅做本地关节步进，绝不向后端发送运动请求
    if (control.isOfflinePreview) {
      if (jogMode !== 'joint') return;
      setPreviewJoints((prev) => {
        const next = [...prev];
        const raw = (next[jogAxis] ?? 0) + direction * jogStep;
        next[jogAxis] = Math.round(Math.max(-jointLimitDeg, Math.min(jointLimitDeg, raw)) * 100) / 100;
        return next;
      });
      return;
    }
    if (jogDisabled || control.isControlDisabled || !control.robotConnected || jogBusyRef.current) return;
    jogBusyRef.current = true;
    try {
      const res = await fetch('/api/robot/jog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: jogMode,
          axis: jogAxis,
          direction,
          step: jogStep,
          speed: 30
        })
      });
      const data = await res.json();
      if (!data.success) {
        toast.error(data.message || '点动失败');
        return;
      }
      const result = data.data || {};
      if (Array.isArray(result.joints) && result.joints.length === 6) setJoints(result.joints);
      if (Array.isArray(result.tcp) && result.tcp.length === 6) setTcpPose(result.tcp);
    } catch (e) {
      console.error('点动失败', e);
      toast.error('点动请求失败');
    } finally {
      jogBusyRef.current = false;
    }
  }, [jogDisabled, jogMode, jogAxis, jogStep, jointLimitDeg, toast]);

  const startJog = (direction: number) => {
    if (jogActionDisabled) return;
    setStopState('idle'); // 重新点动后，上一次「已请求停止」的提示不再适用
    setJogActive(direction);
    sendJog(direction);
    if (jogRepeatRef.current) clearInterval(jogRepeatRef.current);
    jogRepeatRef.current = setInterval(() => sendJog(direction), (isOfflinePreview || robotSimulated) ? 180 : 380);
  };

  const stopJog = useCallback(() => {
    setJogActive(null);
    if (jogRepeatRef.current) {
      clearInterval(jogRepeatRef.current);
      jogRepeatRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!jogActionDisabled) return;
    stopJog();
  }, [jogActionDisabled, stopJog]);

  useEffect(() => {
    if (!jogDisabled) return;
    if (speedSaveTimerRef.current) {
      clearTimeout(speedSaveTimerRef.current);
      speedSaveTimerRef.current = null;
      if (confirmedSpeedRef.current !== null) setSpeedPercent(confirmedSpeedRef.current);
      setSpeedState('unknown');
    }
  }, [jogDisabled]);

  useEffect(() => {
    const stopWhenHidden = () => { if (document.hidden) stopJog(); };
    window.addEventListener('blur', stopJog);
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => {
      window.removeEventListener('blur', stopJog);
      document.removeEventListener('visibilitychange', stopWhenHidden);
    };
  }, [stopJog]);

  const handleStopMotion = async () => {
    stopJog();
    // 清掉尚未触发的关节定时器，避免停止后又被自动下发一条运动
    if (jointMoveTimer.current) {
      clearTimeout(jointMoveTimer.current);
      jointMoveTimer.current = null;
    }
    setStopState('sending');
    try {
      const res = await fetch('/api/robot/jog/stop', { method: 'POST' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.success !== true) {
        setStopState('idle');
        toast.error(data?.message || `停止请求被拒绝（HTTP ${res.status}）`);
        return;
      }
      // 后端 cancelCurrent 只保证「已请求」：守护进程侧 cancel 的错误被吞掉，
      // 因此这里不能声称已停止。实际结果以机器人状态为准，下面回读一次关节值。
      setStopState('requested');
      toast.success(data.message || '已请求停止当前运动');
      await resyncJoints();
    } catch (e) {
      console.error('停止请求失败', e);
      setStopState('idle');
      toast.error('停止请求发送失败，机器人状态未知');
    }
  };

  const applySpeed = (value: number) => {
    const percent = Math.max(1, Math.min(100, Math.round(value)));
    if (jogDisabled || speedState === 'saving') return;
    setSpeedPercent(percent);
    setSpeedState('pending');
    if (speedSaveTimerRef.current) clearTimeout(speedSaveTimerRef.current);
    speedSaveTimerRef.current = setTimeout(async () => {
      speedSaveTimerRef.current = null;
      const control = controlStateRef.current;
      if (!control.robotConnected || control.isControlDisabled) {
        if (confirmedSpeedRef.current !== null) setSpeedPercent(confirmedSpeedRef.current);
        setSpeedState('unknown');
        return;
      }
      setSpeedState('saving');
      try {
        const res = await fetch('/api/robot/speed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ percent })
        });
        const data = await res.json();
        if (!res.ok || !data.success || !Number.isFinite(data.speedPercent)) {
          throw new Error(data.message || '速度倍率设置失败');
        }
        confirmedSpeedRef.current = Math.round(data.speedPercent);
        setSpeedPercent(confirmedSpeedRef.current);
        setSpeedState('idle');
      } catch (error) {
        if (confirmedSpeedRef.current !== null) setSpeedPercent(confirmedSpeedRef.current);
        setSpeedState('unknown');
        toast.error(error instanceof Error ? error.message : '速度倍率设置失败');
      }
    }, 250);
  };

  const currentRole = roleInfo[userRole] || roleInfo.admin;
  const RoleIcon = currentRole.icon;

  return (
    <div className="ds-page ds-page-wide w-full flex flex-col gap-6 xl:h-[calc(100vh-160px)] xl:min-h-[600px] px-2 sm:px-4">

      <div className="flex-1 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(340px,38%)] gap-4 min-h-0">
        {/* 3D 视口渲染区 - 工业影棚布光与共享 6 轴协作臂模型 */}
        <div className="h-[440px] xl:h-full min-h-[360px] min-w-0 bg-gradient-to-br from-slate-50 via-white to-indigo-50/30 rounded-[2.5rem] overflow-hidden border border-slate-200/80 shadow-2xl relative flex flex-col">
          {/* 顶部氛围光条 */}
          <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-indigo-400/60 to-transparent z-elevated" />
          <div className="absolute top-0 left-1/4 right-1/4 h-8 bg-gradient-to-b from-indigo-400/10 to-transparent z-elevated pointer-events-none" />
          
          <Canvas
            shadows
            dpr={[1, 2]}
            camera={{ position: [6.4, 2.8, 8.6], fov: 36 }}
            className="flex-1 w-full bg-gradient-to-b from-slate-50 to-slate-100/80"
          >
            <OrbitControls ref={orbitRef} makeDefault target={[0, 0, 0]} enableDamping dampingFactor={0.1} minDistance={4.2} maxDistance={20} />

            <RobotStudioLighting />

            {/* 整体下移 1.75 个单位，使整条 6 轴机械臂居中偏上显示，底座稳居底部 TCP 卡片上方、末端电爪不碰顶栏 */}
            <group position={[0, -1.75, 0]}>
              <Suspense fallback={null}>
                <RobotArmMesh jointValues={displayJoints} showTcpAxes />
                <ContactShadows
                  position={[0, 0.005, 0]}
                  frames={1}
                  resolution={256}
                  opacity={0.35}
                  scale={10}
                  blur={2.2}
                  far={4.2}
                  color="#334155"
                />
              </Suspense>

              <Grid
                infiniteGrid
                fadeDistance={26}
                sectionColor="#cbd5e1"
                sectionThickness={1}
                cellColor="#e2e8f0"
                cellSize={0.5}
                sectionSize={2.5}
                position={[0, 0, 0]}
              />
            </group>
          </Canvas>

          {/* 覆盖层 UI - 增强发光玻璃态 */}
          <div className="absolute top-6 left-6 flex flex-col gap-3 pointer-events-none">
            <motion.div
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              className="px-5 py-2.5 bg-white/70 backdrop-blur-xl rounded-2xl border border-indigo-100/80 text-xs text-slate-800 font-semibold tracking-[0.2em] flex items-center gap-3 shadow-lg shadow-indigo-500/5"
            >
              <div className="relative">
                <div className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                <div className="absolute inset-0 w-2 h-2 rounded-full bg-indigo-400 animate-ping opacity-40" />
              </div>
              三维示教核心
            </motion.div>
            
            <div className="flex items-center gap-2 pointer-events-auto">
              <button
                type="button"
                title="重置视角"
                aria-label="重置视角"
                onClick={() => orbitRef.current?.reset()}
                className="w-11 h-11 bg-white/80 hover:bg-indigo-50/90 backdrop-blur-md rounded-xl text-slate-600 hover:text-indigo-600 flex items-center justify-center transition-all border border-slate-200/80 hover:border-indigo-200 shadow-lg shadow-slate-200/30 hover:shadow-indigo-200/30 group"
              >
                <RotateCcw size={18} className="group-active:rotate-180 transition-transform duration-500" />
              </button>
              {isOfflinePreview && (
                <button
                  type="button"
                  onClick={() => {
                    stopJog();
                    setPreviewJoints([0, 0, 0, 0, 0, 0]);
                    setJointDraft([null, null, null, null, null, null]);
                    setJointError([null, null, null, null, null, null]);
                  }}
                  className="h-11 px-3.5 bg-white/85 hover:bg-violet-50 backdrop-blur-md rounded-xl text-violet-700 text-xs font-black border border-violet-200 shadow-lg shadow-violet-200/20 transition-all whitespace-nowrap"
                >
                  姿态归零
                </button>
              )}
            </div>
          </div>

          {/* 右上角状态指示灯与模式切换（离线 3D 预览 / 后端仿真） */}
          <div className="absolute top-6 right-6 flex flex-col items-end gap-2.5 pointer-events-none">
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.2 }}
              className={`px-3.5 py-2 bg-white/80 backdrop-blur-xl rounded-xl border text-xs font-bold tracking-wider flex items-center gap-2 shadow-lg ${
                robotConnected && robotSimulated
                  ? 'border-indigo-200 text-indigo-700 shadow-indigo-500/10'
                  : robotConnected
                    ? 'border-emerald-200 text-emerald-700 shadow-emerald-500/5'
                    : isOfflinePreview
                      ? 'border-violet-200 text-violet-700 shadow-violet-500/10'
                      : 'border-rose-200 text-rose-700 shadow-rose-500/5'
              }`}
            >
              <div className="relative">
                <div className={`w-1.5 h-1.5 rounded-full ${
                  robotConnected && robotSimulated
                    ? 'bg-indigo-500 animate-ping'
                    : robotConnected
                      ? 'bg-emerald-500 animate-ping'
                      : isOfflinePreview
                        ? 'bg-violet-500 animate-pulse'
                        : 'bg-rose-500'
                }`} />
              </div>
              {isLoading
                ? '连接中...'
                : robotConnected && robotSimulated
                  ? '仿真运行中'
                  : robotConnected
                    ? '已连接'
                    : isOfflinePreview
                      ? '离线 3D 预览'
                      : '未连接'}
            </motion.div>

            {/* 模式交互入口：离线时支持本地 3D 预览或启动后端仿真；仿真中支持一键切回真机 */}
            <div className="flex flex-col items-end gap-2 pointer-events-auto">
              {!robotConnected && (
                <button
                  type="button"
                  onClick={() => {
                    stopJog();
                    setOfflinePreview((prev) => !prev);
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-black border backdrop-blur-xl shadow-md transition-all whitespace-nowrap flex items-center gap-1.5 ${
                    isOfflinePreview
                      ? 'bg-violet-600 text-white border-violet-500 hover:bg-violet-700'
                      : 'bg-white/85 text-violet-700 border-violet-200 hover:bg-violet-50'
                  }`}
                >
                  <Move3d size={13} />
                  {isOfflinePreview ? '退出 3D 预览' : '开启离线 3D 预览'}
                </button>
              )}
              {canToggleSim && !robotConnected && (
                <button
                  type="button"
                  disabled={simSwitching}
                  onClick={() => onToggleSimulation?.(true)}
                  className="px-3.5 py-2 rounded-xl text-xs font-black border border-indigo-200 bg-white/85 hover:bg-indigo-50 text-indigo-700 backdrop-blur-xl shadow-md transition-all whitespace-nowrap flex items-center gap-1.5 disabled:opacity-50"
                >
                  {simSwitching ? <Loader2 size={13} className="animate-spin" /> : <Cpu size={13} />}
                  {simSwitching ? '启动仿真中…' : '启动仿真模式'}
                </button>
              )}
              {canToggleSim && robotConnected && robotSimulated && (
                <button
                  type="button"
                  disabled={simSwitching}
                  onClick={() => onToggleSimulation?.(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-black border border-indigo-200 bg-white/85 hover:bg-indigo-50 text-indigo-700 backdrop-blur-xl shadow-md transition-all whitespace-nowrap flex items-center gap-1.5 disabled:opacity-50"
                >
                  {simSwitching ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
                  {simSwitching ? '切换中…' : '切回真机模式'}
                </button>
              )}
              {robotConnected && !robotSimulated && (
                <div
                  className={`px-3.5 py-1.5 bg-white/75 backdrop-blur-xl rounded-xl border border-emerald-100 text-xs font-semibold tracking-wider flex items-center gap-1.5 shadow ${
                    isMoving ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {isMoving ? <Loader2 size={12} className="animate-spin text-amber-500" /> : <Zap size={12} className="text-emerald-500" />}
                  {isMoving ? '运动中' : '真机在线'}
                </div>
              )}
            </div>
          </div>

          <div className="absolute bottom-4 left-4 right-4 xl:bottom-8 xl:left-8 xl:right-8 flex flex-wrap items-end justify-between gap-3 pointer-events-none">
             <div className="bg-white/70 backdrop-blur-2xl rounded-3xl px-5 py-3.5 xl:px-8 xl:py-5 border border-indigo-100/60 flex items-center gap-6 xl:gap-12 shadow-2xl shadow-indigo-500/5 pointer-events-auto">
                {['TCP_X', 'TCP_Y', 'TCP_Z'].map((axis, i) => (
                  <div key={axis} className="flex flex-col">
                    <span className="text-xs font-semibold text-indigo-400/80 uppercase tracking-widest mb-1">{axis}</span>
                    <motion.span
                      key={tcpPose[i]}
                      className="text-lg xl:text-xl font-black text-slate-800 mono"
                    >
                      {tcpPose[i]?.toFixed(2) ?? '--'}
                    </motion.span>
                  </div>
                ))}
             </div>

             <motion.button
               whileHover={motionLocked ? {} : { scale: 1.05 }}
               whileTap={motionLocked ? {} : { scale: 0.95 }}
               onClick={saveWaypoint}
               disabled={motionLocked}
               className={`px-5 py-3.5 xl:px-10 xl:py-5 text-white rounded-2xl font-black whitespace-nowrap flex items-center gap-3 xl:gap-4 transition-all pointer-events-auto ${motionLocked ? 'opacity-50 cursor-not-allowed' : ''}`}
               style={{ background: 'var(--primary)' }}
             >
               <Save size={20} className="shrink-0" />
               {robotEstop
                 ? '急停已锁定'
                 : isControlDisabled
                   ? '生产模式禁止保存'
                   : isOfflinePreview
                     ? '离线预览不可保存'
                     : !robotConnected
                       ? '机械臂离线'
                       : robotSimulated
                         ? '保存仿真路点'
                         : '保存当前路点'}
             </motion.button>
          </div>
        </div>

        {/* 右侧工业示教器分区面板：顶部 3 页签 + 中部独立滚动内容 + 底部常驻速度/停止安全条 */}
        <div className="flex min-h-0 min-w-0 flex-col gap-3">
          {/* 分区页签 */}
          <div
            role="tablist"
            aria-label="示教控制分区"
            className="shrink-0 grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80"
          >
            {[
              { key: 'jog' as const, label: 'Jog 点动', icon: Gamepad2 },
              { key: 'joints' as const, label: '关节参数', icon: Target, badge: '6轴' },
              { key: 'waypoints' as const, label: '路点轨迹', icon: Radio, badge: String(waypoints.length) }
            ].map((tabItem) => {
              const Icon = tabItem.icon;
              const active = activePanelTab === tabItem.key;
              return (
                <button
                  key={tabItem.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    stopJog();
                    setActivePanelTab(tabItem.key);
                  }}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-xl text-xs font-black whitespace-nowrap transition-all ${
                    active
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-500/25'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/60'
                  }`}
                >
                  <Icon size={14} className="shrink-0" />
                  <span>{tabItem.label}</span>
                  {tabItem.badge && (
                    <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-200/80 dark:bg-slate-700 text-slate-500 dark:text-slate-300'
                    }`}>
                      {tabItem.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* 中部活动页签内容（独立可滚动，内部卡片禁止被 flex 压缩裁切） */}
          <div
            role="tabpanel"
            tabIndex={0}
            aria-label="示教控制与路点列表"
            className="flex-1 min-h-0 overflow-y-auto pr-1 flex flex-col gap-4 focus-visible:outline"
          >
            {/* 页签 1：Jog 点动控制（与关节参数/路点轨迹统一浅白-靛蓝风格，兼顾暗色模式） */}
            {activePanelTab === 'jog' && (
              <div className="shrink-0 relative overflow-hidden rounded-[2rem] border border-indigo-100/60 dark:border-slate-700/80 bg-gradient-to-b from-white to-indigo-50/30 dark:from-slate-900 dark:to-slate-900/90 p-5 xl:p-6 text-slate-800 dark:text-slate-100 shadow-xl shadow-indigo-500/5">
                <div className="relative">
                  <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 shrink-0 rounded-xl flex items-center justify-center" style={{ background: 'var(--primary-bg)' }}>
                        <Gamepad2 size={16} style={{ color: 'var(--primary)' }} />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-base font-black tracking-tight text-slate-800 dark:text-slate-100">Jog 点动控制</h3>
                        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-slate-400 truncate">Manual Jog · Step &amp; Hold</p>
                      </div>
                    </div>
                    <div className="flex items-center shrink-0 bg-slate-100/90 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 p-0.5 rounded-xl">
                      <button
                        type="button"
                        onClick={() => { setJogMode('joint'); setJogAxis(0); }}
                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all ${
                          jogMode === 'joint'
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
                        }`}
                      >
                        关节
                      </button>
                      <button
                        type="button"
                        onClick={() => { setJogMode('cartesian'); setJogAxis(0); }}
                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider whitespace-nowrap transition-all ${
                          jogMode === 'cartesian'
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
                        }`}
                      >
                        笛卡尔
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-6 gap-1.5 mb-4">
                    {jogAxisLabels.map((label, idx) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setJogAxis(idx)}
                        className={`py-2.5 rounded-xl text-xs font-black transition-all border ${
                          jogAxis === idx
                            ? 'bg-indigo-600 border-indigo-500 text-white shadow-md shadow-indigo-500/25'
                            : 'bg-white/80 dark:bg-slate-800/70 border-indigo-100/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-indigo-50/70 dark:hover:bg-slate-700 hover:border-indigo-300 hover:text-indigo-700 dark:hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">步长</span>
                      <div className="flex items-center bg-slate-100/90 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 p-0.5 rounded-xl">
                        {[0.1, 1, 5, 10].map((value) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setJogStep(value)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-black transition-all ${
                              jogStep === value
                                ? 'bg-indigo-600 text-white shadow-sm'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
                            }`}
                          >
                            {value}
                          </button>
                        ))}
                      </div>
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">{jogUnit}</span>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">
                        {jogAxisLabels[jogAxis]} 当前值
                      </p>
                      <p className="text-xl font-black mono text-indigo-700 dark:text-indigo-300">
                        {Number.isFinite(jogCurrentValue) ? jogCurrentValue.toFixed(2) : '--'}
                        <span className="text-xs text-slate-400 ml-1">{jogUnit}</span>
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={jogActionDisabled}
                      onPointerDown={(e) => { e.preventDefault(); if (!jogActionDisabled) startJog(-1); }}
                      onPointerUp={stopJog}
                      onPointerLeave={stopJog}
                      onPointerCancel={stopJog}
                      onContextMenu={(e) => e.preventDefault()}
                      className={`group relative h-24 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all select-none touch-none disabled:opacity-40 disabled:cursor-not-allowed ${
                        jogActive === -1
                          ? 'bg-gradient-to-br from-indigo-600 to-violet-600 border-indigo-500 shadow-lg shadow-indigo-500/25 scale-[0.98]'
                          : 'bg-white/90 dark:bg-slate-800/80 border-indigo-100 dark:border-slate-700 hover:bg-indigo-50/80 dark:hover:bg-slate-700/80 hover:border-indigo-300 shadow-sm'
                      }`}
                    >
                      <Minus size={26} className={jogActive === -1 ? 'text-white' : 'text-indigo-600 dark:text-indigo-400'} />
                      <span className={`text-[10px] font-black uppercase tracking-[0.25em] ${
                        jogActive === -1 ? 'text-white/90' : 'text-slate-500 dark:text-slate-400 group-hover:text-indigo-700 dark:group-hover:text-white'
                      }`}>负向</span>
                    </button>
                    <button
                      type="button"
                      disabled={jogActionDisabled}
                      onPointerDown={(e) => { e.preventDefault(); if (!jogActionDisabled) startJog(1); }}
                      onPointerUp={stopJog}
                      onPointerLeave={stopJog}
                      onPointerCancel={stopJog}
                      onContextMenu={(e) => e.preventDefault()}
                      className={`group relative h-24 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all select-none touch-none disabled:opacity-40 disabled:cursor-not-allowed ${
                        jogActive === 1
                          ? 'bg-gradient-to-br from-indigo-600 to-violet-600 border-indigo-500 shadow-lg shadow-indigo-500/25 scale-[0.98]'
                          : 'bg-white/90 dark:bg-slate-800/80 border-indigo-100 dark:border-slate-700 hover:bg-indigo-50/80 dark:hover:bg-slate-700/80 hover:border-indigo-300 shadow-sm'
                      }`}
                    >
                      <Plus size={26} className={jogActive === 1 ? 'text-white' : 'text-indigo-600 dark:text-indigo-400'} />
                      <span className={`text-[10px] font-black uppercase tracking-[0.25em] ${
                        jogActive === 1 ? 'text-white/90' : 'text-slate-500 dark:text-slate-400 group-hover:text-indigo-700 dark:group-hover:text-white'
                      }`}>正向</span>
                    </button>
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-4 leading-relaxed">
                    {isOfflinePreview
                      ? (jogMode === 'joint'
                          ? '当前为离线 3D 预览：点击或长按可本地驱动 3D 模型（不会向真机发指令）。'
                          : '离线 3D 预览仅支持关节模式；笛卡尔点动请启动后端仿真模式或连接真机。')
                      : '长按会重复发送点动请求，松开即停止发送新请求；如需立即中止当前运动，请点击下方常驻「停止运动」或顶栏「急停」。'}
                  </p>

                  {/* 末端夹爪手动调试区（对接 POST /api/robot/gripper） */}
                  <div className="mt-4 pt-4 border-t border-indigo-100/80 dark:border-slate-700/80 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-700 dark:text-slate-200">末端夹爪手动控制</span>
                      <span className="text-[11px] font-mono text-indigo-600 dark:text-indigo-300">开度 {gripperPosition}%</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!robotConnected || isControlDisabled || isMoving || gripperBusy}
                        onClick={() => void handleGripperControl('open', 100)}
                        className="py-2 px-3 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-emerald-700 text-xs font-black transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        张开夹爪 (100%)
                      </button>
                      <button
                        type="button"
                        disabled={!robotConnected || isControlDisabled || isMoving || gripperBusy}
                        onClick={() => void handleGripperControl('close', 0)}
                        className="py-2 px-3 rounded-xl border border-amber-200 bg-amber-50/70 hover:bg-amber-100 text-amber-700 text-xs font-black transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        闭合夹爪 (0%)
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        aria-label="夹爪开度百分比"
                        disabled={!robotConnected || isControlDisabled || isMoving || gripperBusy}
                        value={gripperPosition}
                        onChange={(e) => setGripperPosition(Number(e.target.value))}
                        className="flex-1 min-w-0 accent-indigo-600 disabled:opacity-40"
                      />
                      <button
                        type="button"
                        disabled={!robotConnected || isControlDisabled || isMoving || gripperBusy}
                        onClick={() => void handleGripperControl('position', gripperPosition)}
                        className="shrink-0 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {gripperBusy ? '执行中…' : '设定开度'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 页签 2：关节精密参数（紧凑 6 轴单屏完整展示，零裁切） */}
            {activePanelTab === 'joints' && (
              <div className="shrink-0 bg-gradient-to-b from-white to-indigo-50/30 dark:from-slate-900 dark:to-slate-900/90 rounded-[2rem] p-5 border border-indigo-100/60 dark:border-slate-700/80 shadow-xl shadow-indigo-500/5 relative">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h3 className="font-black text-slate-800 dark:text-slate-100 text-base flex items-center gap-2.5 tracking-tight">
                    <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'var(--primary-bg)' }}>
                      <Target size={16} style={{ color: 'var(--primary)' }} />
                    </div>
                    关节精密参数
                  </h3>
                  <div className="flex items-center gap-1.5">
                    {isOfflinePreview ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 border border-violet-200">
                        离线预览
                      </span>
                    ) : robotConnected && robotSimulated ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200">
                        仿真模式
                      </span>
                    ) : !robotConnected ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200">
                        离线只读
                      </span>
                    ) : null}
                    <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap" style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}>
                      ±{jointLimitDeg}°
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {displayJoints.map((val, i) => (
                    <div
                      key={i}
                      className="group rounded-xl border border-indigo-100/70 dark:border-slate-700/70 bg-white/80 dark:bg-slate-800/60 px-3.5 py-2.5 transition-colors hover:border-indigo-300/70"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="inline-flex items-center justify-center w-7 h-5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-[11px] font-black text-indigo-600 dark:text-indigo-300 mono shrink-0">
                            J{i + 1}
                          </span>
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 truncate">
                            关节轴 {i + 1}
                          </span>
                        </div>
                        <div className="flex flex-col items-end">
                          <div
                            className={`flex items-center gap-1 rounded-lg border px-1.5 py-0.5 bg-indigo-50/50 dark:bg-slate-900/60 transition-all focus-within:ring-2 focus-within:ring-indigo-200 ${
                              jointError[i] ? 'border-rose-400' : 'border-indigo-100/70 dark:border-slate-700'
                            } ${jointControlsLocked || jointSubmitting === i ? 'opacity-50' : ''}`}
                          >
                            <input
                              type="number"
                              inputMode="decimal"
                              step={1}
                              min={-jointLimitDeg}
                              max={jointLimitDeg}
                              value={jointDraft[i] ?? String(Math.round(val))}
                              onChange={(e) => {
                                const next = [...jointDraft];
                                next[i] = e.target.value;
                                setJointDraft(next);
                                setJointError((prev) => {
                                  const nextErr = [...prev];
                                  nextErr[i] = null;
                                  return nextErr;
                                });
                              }}
                              onBlur={() => commitJoint(i)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitJoint(i);
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  cancelJointEdit(i);
                                }
                              }}
                              disabled={jointControlsLocked || jointSubmitting === i}
                              aria-label={`关节 J${i + 1} 角度（度），范围 ±${jointLimitDeg}`}
                              aria-invalid={Boolean(jointError[i])}
                              className="field-bare w-14 text-right font-black text-indigo-600 dark:text-indigo-300 mono text-sm disabled:cursor-not-allowed"
                            />
                            <span className="text-xs font-bold text-indigo-400">°</span>
                          </div>
                        </div>
                      </div>
                      <div className="relative flex items-center gap-2">
                        <span className="text-[10px] font-mono text-slate-400 w-8 shrink-0">-{jointLimitDeg}</span>
                        <input
                          type="range"
                          min={-jointLimitDeg}
                          max={jointLimitDeg}
                          value={Math.max(-jointLimitDeg, Math.min(jointLimitDeg, val))}
                          onChange={(e) => updateJoint(i, Number(e.target.value))}
                          disabled={jointControlsLocked}
                          aria-label={`滑块调节关节 J${i + 1}`}
                          className={`flex-1 h-1.5 rounded-lg appearance-none cursor-pointer transition-all ${jointControlsLocked ? 'opacity-50 cursor-not-allowed' : ''}`}
                          style={{ accentColor: 'var(--primary)' }}
                        />
                        <span className="text-[10px] font-mono text-slate-400 w-8 text-right shrink-0">+{jointLimitDeg}</span>
                      </div>
                      {jointError[i] && (
                        <p role="alert" className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 mt-1 text-right">
                          {jointError[i]}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 页签 3：路点序列与 2D 轨迹 */}
            {activePanelTab === 'waypoints' && (
              <div className="shrink-0 bg-gradient-to-b from-slate-50 to-indigo-50/20 dark:from-slate-900 dark:to-slate-900/90 rounded-[2rem] p-5 border border-indigo-100/50 dark:border-slate-700/80 shadow-lg shadow-indigo-500/5 relative">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <p className="text-xs font-bold text-indigo-500 uppercase tracking-wider flex items-center gap-2">
                    <Radio size={12} className="text-indigo-400" />
                    路点序列记录
                    {waypointsReadOnly && waypoints.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-slate-200/80 text-slate-600 text-[10px] font-bold normal-case">
                        离线只读
                      </span>
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => executeTrajectory(waypoints.map((wp) => String(wp.id)))}
                    disabled={!robotConnected || isControlDisabled || isMoving || waypoints.length === 0}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-black whitespace-nowrap hover:bg-indigo-700 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                    title="按顺序执行全部路点"
                  >
                    {isMoving ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
                    执行全部轨迹
                  </button>
                </div>

                {trajectoryPreview && (
                  <div className="mb-4 rounded-2xl bg-slate-950/90 border border-indigo-400/20 p-3">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-semibold text-indigo-300">TCP 轨迹预览 · X/Y</span>
                      <span className="text-[10px] font-bold text-slate-400">{trajectoryPreview.points.length} 点</span>
                    </div>
                    <svg viewBox="0 0 220 86" className="w-full h-24" role="img" aria-label="路点 TCP 轨迹预览">
                      <polyline
                        points={trajectoryPreview.polyline}
                        fill="none"
                        stroke="#818CF8"
                        strokeWidth="1.5"
                        strokeDasharray="4 3"
                        strokeLinecap="round"
                      />
                      {trajectoryPreview.projected.map((point, index) => (
                        <g key={index}>
                          <circle cx={point.x} cy={point.y} r="3" fill="#6366F1" stroke="#C7D2FE" strokeWidth="1" />
                          <text x={point.x + 5} y={point.y - 4} fontSize="11" fill="#E0E7FF">{index + 1}</text>
                        </g>
                      ))}
                    </svg>
                  </div>
                )}

                <div className="space-y-2.5">
                  <AnimatePresence>
                    {waypoints.length === 0 ? (
                      <div className="text-center py-8 text-slate-400 text-xs">
                        {robotConnected ? '暂无保存的路点，可在左侧 3D 视口点击「保存当前路点」' : '机械臂未连接，连接后可读写与回放路点序列'}
                      </div>
                    ) : (
                      <>
                        {waypoints.map((wp, idx) => (
                          <motion.div
                            key={wp.id}
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, x: -20 }}
                            role="button"
                            tabIndex={0}
                            onClick={async () => {
                              if (!robotConnected) {
                                toast.error('机械臂未连接');
                                return;
                              }
                              try {
                                setIsMoving(true);
                                const res = await fetch('/api/robot/move_joints', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({
                                    j1: wp.joints[0], j2: wp.joints[1], j3: wp.joints[2],
                                    j4: wp.joints[3], j5: wp.joints[4], j6: wp.joints[5]
                                  })
                                });
                                const data = await res.json();
                                if (data.success) {
                                  setJoints(wp.joints);
                                  await resyncTcp();
                                  toast.success('已移动到路点');
                                } else {
                                  toast.error(data.message || '移动失败');
                                }
                              } catch (e) {
                                console.error('移动到路点失败', e);
                                toast.error('移动到路点失败');
                              } finally { setIsMoving(false); }
                            }}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (e.currentTarget as HTMLElement).click(); } }}
                            className="w-full p-3.5 bg-white/80 hover:bg-indigo-50/80 border border-slate-200/80 hover:border-indigo-200 rounded-2xl flex items-center justify-between group transition-all shadow-sm hover:shadow-md hover:shadow-indigo-100/50 cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-6 h-6 rounded-lg bg-indigo-50 flex items-center justify-center group-hover:bg-indigo-100 transition-colors shrink-0">
                                <Box size={14} className="text-indigo-300 group-hover:text-indigo-500 transition-colors" />
                              </div>
                              <span className="text-[10px] font-black text-slate-400 w-5 shrink-0">#{idx + 1}</span>
                              <span className="text-xs font-bold text-slate-700 group-hover:text-indigo-700 transition-colors truncate">{wp.name}</span>
                            </div>
                            <div
                              className="flex items-center gap-1 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => renameWaypoint(wp)}
                                disabled={isControlDisabled}
                                title="重命名路点"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-all disabled:opacity-40"
                              >
                                <Pencil size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteWaypoint(wp)}
                                disabled={isControlDisabled}
                                title="删除路点"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-all disabled:opacity-40"
                              >
                                <Trash2 size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  if (!robotConnected) {
                                    toast.error('机械臂未连接');
                                    return;
                                  }
                                  try {
                                    setIsMoving(true);
                                    const res = await fetch('/api/robot/move_joints', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({
                                        j1: wp.joints[0], j2: wp.joints[1], j3: wp.joints[2],
                                        j4: wp.joints[3], j5: wp.joints[4], j6: wp.joints[5]
                                      })
                                    });
                                    const data = await res.json();
                                    if (data.success) {
                                      setJoints(wp.joints);
                                      toast.success('已移动到路点');
                                    } else {
                                      toast.error(data.message || '移动失败');
                                    }
                                  } catch {
                                    toast.error('移动到路点失败');
                                  } finally { setIsMoving(false); }
                                }}
                                disabled={!robotConnected || isControlDisabled}
                                title="移动到此路点"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 transition-all disabled:opacity-40"
                              >
                                <ArrowRight size={12} />
                              </button>
                            </div>
                          </motion.div>
                        ))}
                      </>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            )}
          </div>

          {/* 底部常驻安全条：在任意页签下随时可调速度倍率与一键停止运动 */}
          <div className="shrink-0 rounded-2xl border border-indigo-100/70 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/95 px-4 py-3 text-slate-800 dark:text-slate-100 shadow-lg shadow-indigo-500/5 space-y-2.5">
            <div className="flex items-center gap-3">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400 flex items-center gap-1.5 whitespace-nowrap shrink-0">
                <Gauge size={12} className="text-indigo-500 dark:text-indigo-400" /> 速度倍率
              </span>
              <input
                type="range"
                min={1}
                max={100}
                value={speedPercent}
                disabled={jogDisabled || speedState === 'saving'}
                aria-label="全局速度倍率"
                aria-describedby="teach-speed-status"
                onChange={(e) => applySpeed(Number(e.target.value))}
                className="flex-1 min-w-0 h-1.5 accent-indigo-600 dark:accent-indigo-400 rounded-lg appearance-none cursor-pointer disabled:opacity-50"
              />
              <span className="text-xs font-black text-indigo-600 dark:text-indigo-300 mono w-9 text-right shrink-0">{speedPercent}%</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <p id="teach-speed-status" role="status" className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {speedState === 'pending' || speedState === 'saving' ? '正在设置速度倍率…'
                  : speedState === 'unknown' ? '速度设置未确认，请检查连接'
                  : '速度倍率由机器人服务统一应用'}
              </p>
              <button
                type="button"
                onClick={handleStopMotion}
                disabled={!canRequestStop || stopState === 'sending'}
                title={canRequestStop ? '取消在途运动与排队指令' : '当前不可发送停止请求'}
                className="shrink-0 px-4 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-500/20 border border-rose-200 dark:border-rose-400/30 text-rose-600 dark:text-rose-200 text-xs font-black tracking-wider whitespace-nowrap hover:bg-rose-100 dark:hover:bg-rose-500/30 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {stopState === 'sending' ? '正在停止…' : '停止运动'}
              </button>
            </div>
            {stopState === 'requested' && (
              <p className="text-[10px] text-amber-600 dark:text-amber-300/90 leading-relaxed">
                已请求停止。实际结果以机器人状态为准，若仍在运动请使用急停。
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default TeachView;
