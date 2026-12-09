
import React, { useState, Suspense, useRef, useEffect, useCallback, useMemo } from 'react';
import { RotateCcw, Target, Save, Box, ArrowRight, ShieldCheck, UserCircle, Code2, Zap, Cpu, Radio, Loader2, Play, Pause, AlertCircle, Gamepad2, Gauge, Minus, Plus, ChevronUp, ChevronDown, Move3d, Pencil, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Grid, PerspectiveCamera, ContactShadows, SpotLight, Environment } from '@react-three/drei';
import { RoleType, SystemMode } from '../types';
import { useToast } from './Toast';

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
  robotEstop?: boolean;
}

/**
 * 机械臂 3D 模型组件 - 圆柱形工业设计
 */
const RobotModel = ({ joints }: { joints: number[] }) => {
  const rad = (deg: number) => (deg * Math.PI) / 180;

  const Group = 'group' as any;
  const Mesh = 'mesh' as any;
  const CylinderGeometry = 'cylinderGeometry' as any;
  const MeshStandardMaterial = 'meshStandardMaterial' as any;
  const BoxGeometry = 'boxGeometry' as any;

  // 材质配置 - 明亮银白工业风配色
  const baseMaterial = <MeshStandardMaterial color="#e2e8f0" metalness={0.95} roughness={0.05} envMapIntensity={2.0} />;
  const bodyMaterial = <MeshStandardMaterial color="#f1f5f9" metalness={0.93} roughness={0.06} envMapIntensity={2.0} />;
  const activeMaterial = <MeshStandardMaterial color="#c7d2fe" metalness={0.9} roughness={0.08} emissive="#a5b4fc" emissiveIntensity={0.35} envMapIntensity={2.2} />;
  const wristMaterial = <MeshStandardMaterial color="#f8fafc" metalness={0.92} roughness={0.05} envMapIntensity={2.0} />;
  const toolMaterial = <MeshStandardMaterial color="#fecdd3" metalness={0.88} roughness={0.08} emissive="#fda4af" emissiveIntensity={0.3} envMapIntensity={2.0} />;

  return (
    <Group position={[0, -0.5, 0]}>
      {/* 1. 基座 Base */}
      <Mesh position={[0, 0.2, 0]} castShadow receiveShadow>
        <CylinderGeometry args={[0.8, 0.9, 0.4, 40]} />
        {baseMaterial}
      </Mesh>

      {/* 2. J1 旋转层 */}
      <Group rotation={[0, rad(joints[0]), 0]}>
        <Mesh position={[0, 0.5, 0]} castShadow>
          <CylinderGeometry args={[0.55, 0.55, 0.3, 32]} />
          {bodyMaterial}
        </Mesh>

        {/* 3. J2 肩部旋转舱 */}
        <Group position={[0, 0.7, 0]} rotation={[rad(joints[1]), 0, 0]}>
          <Mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <CylinderGeometry args={[0.35, 0.35, 0.6, 32]} />
            {activeMaterial}
          </Mesh>
          
          <Mesh position={[0, 1.1, 0]} castShadow>
            <CylinderGeometry args={[0.25, 0.25, 2.2, 32]} />
            {activeMaterial}
          </Mesh>

          {/* 4. J3 肘部旋转舱 */}
          <Group position={[0, 2.2, 0]} rotation={[rad(joints[2]), 0, 0]}>
            <Mesh rotation={[0, 0, Math.PI / 2]} castShadow>
              <CylinderGeometry args={[0.3, 0.3, 0.5, 32]} />
              {bodyMaterial}
            </Mesh>
            
            <Mesh position={[0, 0.8, 0]} castShadow>
              <CylinderGeometry args={[0.18, 0.18, 1.6, 32]} />
              {bodyMaterial}
            </Mesh>

            {/* 5. J4 腕部旋转 */}
            <Group position={[0, 1.6, 0]} rotation={[0, rad(joints[3]), 0]}>
              <Mesh position={[0, 0.2, 0]} castShadow>
                <CylinderGeometry args={[0.18, 0.18, 0.5, 32]} />
                {wristMaterial}
              </Mesh>

              {/* 6. J5 腕部俯仰 */}
              <Group position={[0, 0.5, 0]} rotation={[rad(joints[4]), 0, 0]}>
                <Mesh rotation={[0, 0, Math.PI / 2]} castShadow>
                  <CylinderGeometry args={[0.2, 0.2, 0.4, 32]} />
                  {wristMaterial}
                </Mesh>

                {/* 7. J6 末端工具法兰 */}
                <Group position={[0, 0.3, 0]} rotation={[0, rad(joints[5]), 0]}>
                  <Mesh castShadow>
                    <CylinderGeometry args={[0.25, 0.25, 0.1, 32]} />
                    {toolMaterial}
                  </Mesh>
                  
                  <Mesh position={[0, 0.15, 0]} castShadow>
                    <CylinderGeometry args={[0.1, 0.1, 0.2, 32]} />
                    {toolMaterial}
                  </Mesh>

                  <Group position={[0, 0.3, 0]}>
                    <Mesh position={[0.12, 0, 0]} castShadow>
                      <BoxGeometry args={[0.04, 0.3, 0.08]} />
                      {toolMaterial}
                    </Mesh>
                    <Mesh position={[-0.12, 0, 0]} castShadow>
                      <BoxGeometry args={[0.04, 0.3, 0.08]} />
                      {toolMaterial}
                    </Mesh>
                  </Group>
                </Group>
              </Group>
            </Group>
          </Group>
        </Group>
      </Group>
    </Group>
  );
};

const roleInfo = {
  admin: { icon: ShieldCheck, label: '系统管理员', color: 'var(--role-admin)', bg: 'var(--role-admin-bg)' },
  operator: { icon: UserCircle, label: '现场操作员', color: 'var(--role-operator)', bg: 'var(--role-operator-bg)' },
  engineer: { icon: Code2, label: '技术工程师', color: 'var(--role-engineer)', bg: 'var(--role-engineer-bg)' }
};

const TeachView: React.FC<TeachViewProps> = ({ userRole, systemMode, robotConnected, robotEstop = false }) => {
  const [joints, setJoints] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [tcpPose, setTcpPose] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [isMoving, setIsMoving] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const jointMoveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isControlDisabled = robotEstop || (userRole === 'engineer' && systemMode === 'PRODUCTION');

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
  // 停止是安全动作，不跟随点动的禁用条件：急停中、断连瞬间或权限变化时，
  // 恰恰最需要能取消在途命令。连接状态未知（null）时也允许尝试，由后端判定。
  // 权限由后端 canControl(admin/engineer) 决定，操作员不显示该入口。
  const canRequestStop = userRole !== 'operator' && robotConnected !== false;
  const jogAxisLabels = jogMode === 'joint'
    ? ['J1', 'J2', 'J3', 'J4', 'J5', 'J6']
    : ['X', 'Y', 'Z', 'Rx', 'Ry', 'Rz'];
  const jogUnit = jogMode === 'joint' ? '°' : (jogAxis < 3 ? 'mm' : '°');
  const jogCurrentValue = jogMode === 'joint' ? joints[jogAxis] : tcpPose[jogAxis];
  const toast = useToast();

  // 初始化时获取真实数据
  useEffect(() => {
    if (!robotConnected) return;

    const fetchJoints = async () => {
      try {
        const res = await fetch('/api/robot/joints');
        const data = await res.json();
        if (data.success) setJoints(data.joints);
      } catch {}
    };

    const fetchTcp = async () => {
      try {
        const res = await fetch('/api/robot/tcp');
        const data = await res.json();
        if (data.success) setTcpPose(data.pose);
      } catch {}
    };

    const fetchWaypoints = async () => {
      try {
        const res = await fetch('/api/robot/waypoints');
        const data = await res.json();
        if (data.success) setWaypoints(data.waypoints || []);
      } catch {}
    };

    const init = async () => {
      setIsLoading(true);
      await fetchJoints();
      await fetchTcp();
      await fetchWaypoints();
      setIsLoading(false);
    };

    init();

    // 每3秒轮询更新状态
    const interval = setInterval(() => {
      if (robotConnected) {
        fetchJoints();
        fetchTcp();
      }
    }, 3000);

    return () => clearInterval(interval);
  }, [robotConnected]);

  // 定时器触发时必须读取「当前」控制条件：闭包捕获的是 500ms 前的旧值，
  // 等待期间可能已经急停、断连或切走权限。
  const controlStateRef = useRef({ isControlDisabled, robotConnected });
  controlStateRef.current = { isControlDisabled, robotConnected };

  // 控制条件丢失时清掉尚未触发的关节定时器，避免稍后自动下发一条已无权限的指令。
  useEffect(() => {
    if (isControlDisabled || !robotConnected) {
      if (jointMoveTimer.current) {
        clearTimeout(jointMoveTimer.current);
        jointMoveTimer.current = null;
      }
      setJointDraft([null, null, null, null, null, null]);
    }
  }, [isControlDisabled, robotConnected]);

  // 下发关节目标值并读取业务结果：后端拒绝（软限位 / 急停 / 未连接）时提示原因，
  // 不让界面停在一个并未发生的运动上。
  const moveJointsTo = useCallback(async (target: number[]): Promise<boolean> => {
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
    }
  }, [toast]);

  // 回滚到后端实际关节值，用于指令被拒绝或状态未知时纠正界面。
  const resyncJoints = useCallback(async () => {
    try {
      const res = await fetch('/api/robot/joints');
      const data = await res.json();
      if (data.success && Array.isArray(data.joints)) setJoints(data.joints);
    } catch {
      /* 读不回来就保持当前显示 */
    }
  }, []);

  // 滑块：拖动时本地预览，停手 500ms 后下发。
  const updateJoint = useCallback((idx: number, val: number) => {
    if (isControlDisabled) return;
    const newJoints = [...joints];
    newJoints[idx] = val;
    setJoints(newJoints);

    if (jointMoveTimer.current) clearTimeout(jointMoveTimer.current);
    jointMoveTimer.current = setTimeout(async () => {
      jointMoveTimer.current = null;
      const now = controlStateRef.current;
      if (now.isControlDisabled || !now.robotConnected) {
        toast.error('控制条件已变化，关节指令未下发');
        await resyncJoints();
        return;
      }
      const ok = await moveJointsTo(newJoints);
      if (!ok) await resyncJoints();
    }, 500);
  }, [joints, isControlDisabled, moveJointsTo, resyncJoints, toast]);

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
    if (!ok) {
      setErr('指令被拒绝，已恢复实际位置');
      await resyncJoints();
    }
  }, [jointDraft, joints, jointLimitDeg, moveJointsTo, resyncJoints]);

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
    if (isControlDisabled) return;
    try {
      const res = await fetch('/api/robot/waypoints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `路点_${Date.now()}`, joints, tcp: tcpPose })
      });
      const data = await res.json();
      if (data.success) {
        // 刷新路点列表
        const wpRes = await fetch('/api/robot/waypoints');
        const wpData = await wpRes.json();
        if (wpData.success) setWaypoints(wpData.waypoints || []);
      }
    } catch (e) {
      console.error('保存路点失败', e);
      toast.error('保存路点失败，请检查机械臂连接');
    }
  }, [joints, tcpPose, isControlDisabled]);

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
      }
    } catch (e) {
      console.error('轨迹执行失败', e);
      toast.error('轨迹执行失败，请检查机械臂状态');
    } finally {
      setIsMoving(false);
    }
    // 30秒超时保护
    setTimeout(() => {
      if (isMoving) {
        setIsMoving(false);
        toast.error('运动超时，请检查机械臂状态');
      }
    }, 30000);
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
  }, [jogDisabled, jogMode, jogAxis, jogStep, toast]);

  const startJog = (direction: number) => {
    if (jogDisabled) return;
    setStopState('idle'); // 重新点动后，上一次「已请求停止」的提示不再适用
    setJogActive(direction);
    sendJog(direction);
    if (jogRepeatRef.current) clearInterval(jogRepeatRef.current);
    jogRepeatRef.current = setInterval(() => sendJog(direction), 380);
  };

  const stopJog = useCallback(() => {
    setJogActive(null);
    if (jogRepeatRef.current) {
      clearInterval(jogRepeatRef.current);
      jogRepeatRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!jogDisabled) return;
    stopJog();
    if (speedSaveTimerRef.current) {
      clearTimeout(speedSaveTimerRef.current);
      speedSaveTimerRef.current = null;
      if (confirmedSpeedRef.current !== null) setSpeedPercent(confirmedSpeedRef.current);
      setSpeedState('unknown');
    }
  }, [jogDisabled, stopJog]);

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

  // Fix for JSX intrinsic elements missing from the environment's type definitions
  const AmbientLight = 'ambientLight' as any;
  const PointLight = 'pointLight' as any;
  const DirectionalLight = 'directionalLight' as any;
  const SpotLightComp = 'spotLight' as any;
  const HemisphereLight = 'hemisphereLight' as any;

  return (
    <div className="ds-page ds-page-wide w-full flex flex-col gap-6 lg:h-[calc(100vh-160px)] lg:min-h-[600px] px-2 sm:px-4">

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(340px,38%)] gap-4 min-h-0">
        {/* 3D 视口渲染区 - 增强灯光氛围 */}
        <div className="min-h-[360px] min-w-0 bg-gradient-to-br from-slate-50 via-white to-indigo-50/30 rounded-[2.5rem] overflow-hidden border border-slate-200/80 shadow-2xl relative flex flex-col h-full">
          {/* 顶部氛围光条 */}
          <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-indigo-400/60 to-transparent z-elevated" />
          <div className="absolute top-0 left-1/4 right-1/4 h-8 bg-gradient-to-b from-indigo-400/10 to-transparent z-elevated pointer-events-none" />
          
          <Canvas shadows dpr={[1, 2]} className="flex-1 w-full bg-gradient-to-b from-white to-slate-50">
            <PerspectiveCamera makeDefault position={[12, 10, 12]} fov={30} />
            <OrbitControls makeDefault enableDamping dampingFactor={0.1} minDistance={5} maxDistance={25} />
            
            {/* 多层灯光系统 */}
            <AmbientLight intensity={0.4} />
            <HemisphereLight args={['#e0e7ff', '#f1f5f9', 0.6]} />
            <PointLight position={[10, 15, 10]} intensity={2.0} castShadow color="#c7d2fe" />
            <DirectionalLight position={[-5, 10, 5]} intensity={1.0} castShadow color="#e0e7ff" />
            <PointLight position={[-8, 5, -8]} intensity={0.5} color="#a5b4fc" />
            <PointLight position={[5, 3, -10]} intensity={0.3} color="#fbcfe8" />
            <SpotLightComp
              position={[0, 20, 0]}
              angle={0.4}
              penumbra={0.8}
              intensity={1.5}
              castShadow
              color="#818cf8"
            />
            
            <Suspense fallback={null}>
              <RobotModel joints={joints} />
              <ContactShadows
                position={[0, -0.5, 0]}
                opacity={0.4}
                scale={25}
                blur={2.5}
                far={4}
                color="#4338ca"
              />
            </Suspense>

            <Grid
              infiniteGrid
              fadeDistance={40}
              sectionColor="#c7d2fe"
              sectionThickness={1}
              cellColor="#eef2ff"
              cellSize={1}
              sectionSize={5}
              position={[0, -0.51, 0]}
            />
          </Canvas>

          {/* 覆盖层 UI - 增强发光玻璃态 */}
          <div className="absolute top-8 left-8 flex flex-col gap-4 pointer-events-none">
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
            
            <button
              title="重置视角"
              onClick={() => !isControlDisabled && setJoints([0, 0, 0, 0, 0, 0])}
              disabled={isControlDisabled}
              className={`w-14 h-14 bg-white/70 hover:bg-indigo-50/80 backdrop-blur-md rounded-xl text-slate-500 hover:text-indigo-600 flex items-center justify-center transition-all border border-slate-200/80 hover:border-indigo-200 shadow-lg shadow-slate-200/30 hover:shadow-indigo-200/30 group pointer-events-auto ${isControlDisabled ? 'opacity-50 cursor-not-allowed' : ''}`}
            >
              <RotateCcw size={22} className="group-active:rotate-180 transition-transform duration-500" />
            </button>
          </div>

          {/* 右上角状态指示灯 */}
          <div className="absolute top-8 right-8 flex flex-col gap-3 pointer-events-none">
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.2 }}
              className={`px-4 py-2 bg-white/70 backdrop-blur-xl rounded-xl border font-bold tracking-wider flex items-center gap-2 shadow-lg shadow-emerald-500/5 ${
                robotConnected
                  ? 'border-emerald-100/80 text-emerald-700'
                  : 'border-rose-100/80 text-rose-700'
              }`}
            >
              <div className="relative">
                <div className={`w-1.5 h-1.5 rounded-full ${robotConnected ? 'bg-emerald-500 animate-ping' : 'bg-rose-500'}`} />
              </div>
              {isLoading ? '连接中...' : robotConnected ? '已连接' : '未连接'}
            </motion.div>
            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.3 }}
              className={`px-4 py-2 bg-white/70 backdrop-blur-xl rounded-xl border border-amber-100/80 text-xs font-semibold tracking-wider flex items-center gap-2 shadow-lg shadow-amber-500/5 ${
                !robotConnected ? 'text-slate-500' : isMoving ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {!robotConnected ? (
                <>
                  <AlertCircle size={12} className="text-slate-400" />
                  离线
                </>
              ) : isMoving ? (
                <>
                  <Loader2 size={12} className="animate-spin text-amber-500" />
                  运动中
                </>
              ) : (
                <>
                  <Zap size={12} className="text-emerald-500" />
                  在线
                </>
              )}
            </motion.div>
          </div>

          <div className="absolute bottom-8 left-8 right-8 flex items-end justify-between pointer-events-none">
             <div className="bg-white/70 backdrop-blur-2xl rounded-3xl px-8 py-5 border border-indigo-100/60 flex items-center gap-12 shadow-2xl shadow-indigo-500/5 pointer-events-auto">
                {['TCP_X', 'TCP_Y', 'TCP_Z'].map((axis, i) => (
                  <div key={axis} className="flex flex-col">
                    <span className="text-xs font-semibold text-indigo-400/80 uppercase tracking-widest mb-1">{axis}</span>
                    <motion.span
                      key={tcpPose[i]}
                      className="text-xl font-black text-slate-800 mono"
                    >
                      {tcpPose[i]?.toFixed(2) ?? '--'}
                    </motion.span>
                  </div>
                ))}
             </div>

             <motion.button
               whileHover={isControlDisabled ? {} : { scale: 1.05 }}
               whileTap={isControlDisabled ? {} : { scale: 0.95 }}
               onClick={saveWaypoint}
               disabled={isControlDisabled}
               className={`px-10 py-5 text-white rounded-2xl font-black flex items-center gap-4 transition-all pointer-events-auto ${isControlDisabled ? 'opacity-50 cursor-not-allowed' : ''}`}
               style={{ background: 'var(--primary)' }}
             >
               <Save size={20} /> {isControlDisabled ? '生产模式禁止保存' : '保存当前路点'}
             </motion.button>
          </div>
        </div>

        {/* 控制面板 - 增强灯光与渐变 */}
        <div className="flex min-h-0 min-w-0 flex-col gap-6 overflow-y-auto pr-2 focus-visible:outline" tabIndex={0} aria-label="示教控制与路点列表">
          {/* B3：Jog 点动控制 */}
          <div className="relative overflow-hidden rounded-[2.5rem] border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 p-7 text-white shadow-2xl shadow-indigo-950/30">
            <div className="absolute -top-24 -right-16 h-56 w-56 rounded-full bg-indigo-500/20 blur-3xl pointer-events-none" />
            <div className="absolute -bottom-20 -left-16 h-48 w-48 rounded-full bg-violet-500/10 blur-3xl pointer-events-none" />

            <div className="relative">
              <div className="flex items-start justify-between gap-4 mb-6">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-white/10 border border-white/10 flex items-center justify-center shadow-lg shadow-indigo-900/40">
                    <Gamepad2 size={20} className="text-indigo-300" />
                  </div>
                  <div>
                    <h3 className="text-base font-black tracking-tight">Jog 点动控制</h3>
                    <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-slate-500">Manual Jog · Speed Override</p>
                  </div>
                </div>
                <div className="flex items-center bg-white/5 border border-white/10 p-0.5 rounded-xl">
                  <button
                    onClick={() => { setJogMode('joint'); setJogAxis(0); }}
                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                      jogMode === 'joint' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    关节
                  </button>
                  <button
                    onClick={() => { setJogMode('cartesian'); setJogAxis(0); }}
                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                      jogMode === 'cartesian' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    笛卡尔
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-6 gap-1.5 mb-5">
                {jogAxisLabels.map((label, idx) => (
                  <button
                    key={label}
                    onClick={() => setJogAxis(idx)}
                    className={`py-2.5 rounded-xl text-xs font-black transition-all border ${
                      jogAxis === idx
                        ? 'bg-indigo-500 border-indigo-400 text-white shadow-lg shadow-indigo-500/30'
                        : 'bg-white/5 border-white/10 text-slate-400 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">步长</span>
                  <div className="flex items-center bg-white/5 border border-white/10 p-0.5 rounded-xl">
                    {[0.1, 1, 5, 10].map((value) => (
                      <button
                        key={value}
                        onClick={() => setJogStep(value)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black transition-all ${
                          jogStep === value ? 'bg-indigo-500 text-white shadow-sm' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {value}
                      </button>
                    ))}
                  </div>
                  <span className="text-[10px] font-bold text-slate-500">{jogUnit}</span>
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                    {jogAxisLabels[jogAxis]} 当前值
                  </p>
                  <p className="text-xl font-black mono text-white">
                    {Number.isFinite(jogCurrentValue) ? jogCurrentValue.toFixed(2) : '--'}
                    <span className="text-xs text-slate-500 ml-1">{jogUnit}</span>
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={jogDisabled}
                  onPointerDown={(e) => { e.preventDefault(); if (!jogDisabled) startJog(-1); }}
                  onPointerUp={stopJog}
                  onPointerLeave={stopJog}
                  onPointerCancel={stopJog}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`group relative h-24 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all select-none touch-none disabled:opacity-40 disabled:cursor-not-allowed ${
                    jogActive === -1
                      ? 'bg-gradient-to-br from-indigo-500 to-violet-600 border-indigo-400 shadow-xl shadow-indigo-500/30 scale-[0.98]'
                      : 'bg-white/5 border-white/10 hover:bg-white/10 hover:border-indigo-400/40'
                  }`}
                >
                  <Minus size={26} className={jogActive === -1 ? 'text-white' : 'text-indigo-300'} />
                  <span className="text-[10px] font-black uppercase tracking-[0.25em] text-slate-400 group-hover:text-white">负向</span>
                </button>
                <button
                  type="button"
                  disabled={jogDisabled}
                  onPointerDown={(e) => { e.preventDefault(); if (!jogDisabled) startJog(1); }}
                  onPointerUp={stopJog}
                  onPointerLeave={stopJog}
                  onPointerCancel={stopJog}
                  onContextMenu={(e) => e.preventDefault()}
                  className={`group relative h-24 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-all select-none touch-none disabled:opacity-40 disabled:cursor-not-allowed ${
                    jogActive === 1
                      ? 'bg-gradient-to-br from-indigo-500 to-violet-600 border-indigo-400 shadow-xl shadow-indigo-500/30 scale-[0.98]'
                      : 'bg-white/5 border-white/10 hover:bg-white/10 hover:border-indigo-400/40'
                  }`}
                >
                  <Plus size={26} className={jogActive === 1 ? 'text-white' : 'text-indigo-300'} />
                  <span className="text-[10px] font-black uppercase tracking-[0.25em] text-slate-400 group-hover:text-white">正向</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleStopMotion}
                disabled={!canRequestStop || stopState === 'sending'}
                title={canRequestStop ? '取消在途运动与排队指令' : '当前不可发送停止请求'}
                className="mt-3 w-full py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/20 text-rose-300 text-[10px] font-black uppercase tracking-[0.25em] hover:bg-rose-500/25 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {stopState === 'sending' ? '正在请求停止…' : '停止运动'}
              </button>
              {stopState === 'requested' && (
                <p className="mt-1.5 text-[10px] text-amber-300/90 leading-relaxed">
                  已请求停止。实际结果以机器人状态为准，若仍在运动请使用急停。
                </p>
              )}

              <div className="mt-5">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 flex items-center gap-1.5">
                    <Gauge size={12} /> 速度倍率
                  </span>
                  <span className="text-xs font-black text-indigo-300 mono">{speedPercent}%</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={speedPercent}
                  disabled={jogDisabled || speedState === 'saving'}
                  aria-label="全局速度倍率"
                  aria-describedby="teach-speed-status"
                  onChange={(e) => applySpeed(Number(e.target.value))}
                  className="w-full h-1.5 accent-indigo-400 rounded-lg appearance-none cursor-pointer disabled:opacity-50"
                />
                <p id="teach-speed-status" role="status" className="text-xs text-slate-300 mt-2">
                  {speedState === 'pending' || speedState === 'saving' ? '正在设置速度倍率…'
                    : speedState === 'unknown' ? '速度设置结果未确认，请检查连接或重新设置。'
                    : '速度倍率由机器人服务统一应用。'}
                </p>
                <p className="text-xs text-slate-300 mt-2 leading-relaxed">
                  长按会重复发送点动请求。松开后停止发送新请求，如需停止当前运动，请使用「停止运动」。
                </p>
              </div>
            </div>
          </div>

          <div className="bg-gradient-to-b from-white to-indigo-50/30 rounded-[2.5rem] p-8 border border-indigo-100/50 shadow-xl shadow-indigo-500/5 flex-1 relative overflow-hidden">
            {/* 面板顶部光晕 */}
            <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-indigo-300/50 to-transparent" />
            <div className="absolute top-0 left-1/3 right-1/3 h-6 bg-gradient-to-b from-indigo-300/10 to-transparent pointer-events-none" />
            
            <div className="flex items-center justify-between mb-10">
              <h3 className="font-black text-slate-800 text-lg flex items-center gap-3 tracking-tight uppercase">
                <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: 'var(--primary-bg)' }}>
                  <Target size={18} style={{ color: 'var(--primary)' }} />
                </div>
                关节精密参数
              </h3>
              <span className="text-xs font-semibold px-3 py-1 rounded-full" style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}>度</span>
            </div>
            
            <div className="space-y-10">
              {joints.map((val, i) => (
                <div key={i} className="group">
                  <div className="flex justify-between items-end mb-4">
                    <div className="flex flex-col">
                      <label className="text-xs font-semibold text-indigo-400/70 uppercase tracking-wider">轴 J{i+1}</label>
                      <span className="text-xs text-slate-300 font-medium uppercase">关节控制系统</span>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <div
                        className={`flex items-center gap-1 rounded-lg border px-1.5 py-0.5 bg-indigo-50/50 transition-all focus-within:ring-2 focus-within:ring-indigo-200 ${
                          jointError[i] ? 'border-rose-400/60' : 'border-indigo-100/50'
                        } ${isControlDisabled || jointSubmitting === i ? 'opacity-50' : ''}`}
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
                            // 输入过程中清掉旧错误，避免边打字边报错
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
                          disabled={isControlDisabled || jointSubmitting === i}
                          aria-label={`关节 J${i + 1} 角度（度），范围 ±${jointLimitDeg}`}
                          aria-invalid={Boolean(jointError[i])}
                          className="field-bare w-14 text-right font-black text-indigo-600 mono text-sm disabled:cursor-not-allowed"
                        />
                        <span className="text-xs font-bold text-indigo-300">°</span>
                      </div>
                      {jointError[i] && (
                        <span className="text-[10px] text-rose-300 leading-tight">{jointError[i]}</span>
                      )}
                    </div>
                  </div>
                  <div className="relative flex items-center">
                    {/* 滑块轨道发光背景 */}
                    <div className="absolute inset-0 h-1.5 bg-gradient-to-r from-indigo-100 via-indigo-200/50 to-indigo-100 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity" />
                    <input
                      type="range"
                      min="-180"
                      max="180"
                      value={val}
                      onChange={(e) => updateJoint(i, Number(e.target.value))}
                      disabled={isControlDisabled}
                      className={`w-full h-1.5 rounded-lg appearance-none cursor-pointer transition-all relative z-elevated ${isControlDisabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                      style={{ accentColor: 'var(--primary)' }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 示教点序列 - 增强光效 */}
          <div className="bg-gradient-to-b from-slate-50 to-indigo-50/20 rounded-[2.5rem] p-6 border border-indigo-100/30 shadow-lg shadow-indigo-500/5 relative overflow-hidden">
            {/* 底部光晕 */}
            <div className="absolute bottom-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-indigo-200/40 to-transparent" />
             <div className="flex items-center justify-between gap-3 mb-4 ml-2">
               <p className="text-xs font-semibold text-indigo-400/70 uppercase tracking-wider flex items-center gap-2">
                 <Radio size={10} className="text-indigo-400" />
                 路点序列记录
               </p>
               <button
                 type="button"
                 onClick={() => executeTrajectory(waypoints.map((wp) => String(wp.id)))}
                 disabled={!robotConnected || isControlDisabled || isMoving || waypoints.length === 0}
                 className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-black hover:bg-indigo-700 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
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
             <div className="space-y-3">
                <AnimatePresence>
                  {waypoints.length === 0 ? (
                    <div className="text-center py-8 text-slate-400 text-xs">
                      {robotConnected ? '暂无保存的路点' : '机械臂未连接'}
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
                      className="w-full p-4 bg-white/80 hover:bg-indigo-50/80 border border-slate-200/80 hover:border-indigo-200 rounded-2xl flex items-center justify-between group transition-all shadow-sm hover:shadow-md hover:shadow-indigo-100/50 cursor-pointer"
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
        </div>
      </div>
    </div>
  );
};

export default TeachView;
