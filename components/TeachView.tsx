import React, { useState, Suspense, useRef, useEffect, useCallback } from 'react';
import { RotateCcw, Target, Save, Box, ArrowRight, ShieldCheck, UserCircle, Code2, Zap, Cpu, Radio, Loader2, Play, Pause, AlertCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Grid, PerspectiveCamera, ContactShadows, SpotLight, Environment } from '@react-three/drei';
import { RoleType, SystemMode } from '../types';
import { useToast } from './Toast';
import { useTranslation } from 'react-i18next';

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

const TeachView: React.FC<TeachViewProps> = ({ userRole, systemMode, robotConnected }) => {
  const { t } = useTranslation();
  const [joints, setJoints] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [tcpPose, setTcpPose] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [isMoving, setIsMoving] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const jointMoveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isControlDisabled = userRole === 'engineer' && systemMode === 'PRODUCTION';
  const toast = useToast();

  // 初始化时获取真实数据
  useEffect(() => {
    if (!robotConnected) return;

    const fetchJoints = async () => {
      try {
        const res = await fetch('/api/robot/joints');
        const data = await res.json();
        if (data.success && Array.isArray(data.joints)) {
          const normalizedJoints = data.joints.map(Number).filter(Number.isFinite).slice(0, 6);
          if (normalizedJoints.length === 6) {
            setJoints(normalizedJoints);
          }
        }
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

  const updateJoint = useCallback((idx: number, val: number) => {
    if (isControlDisabled) return;
    const newJoints = [...joints];
    newJoints[idx] = val;
    setJoints(newJoints);

    // 防抖：停止移动500ms后才发送指令
    if (jointMoveTimer.current) clearTimeout(jointMoveTimer.current);
    jointMoveTimer.current = setTimeout(async () => {
      try {
        await fetch('/api/robot/move_joints', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            j1: newJoints[0], j2: newJoints[1], j3: newJoints[2],
            j4: newJoints[3], j5: newJoints[4], j6: newJoints[5]
          })
        });
      } catch (e) {
        console.error('关节运动指令失败', e);
        toast.error(t('teach.errors.jointMoveFailed'));
      }
    }, 500);
  }, [joints, isControlDisabled, t, toast]);

  const saveWaypoint = useCallback(async () => {
    if (isControlDisabled) return;
    try {
      const res = await fetch('/api/robot/waypoints', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `${t('teach.waypoint.defaultName')}_${Date.now()}`, joints, tcp: tcpPose })
      });
      const data = await res.json();
      if (data.success) {
        // 刷新路点列表
        const wpRes = await fetch('/api/robot/waypoints');
        const wpData = await wpRes.json();
        if (wpData.success) setWaypoints(wpData.waypoints || []);
        toast.success(t('teach.waypoint.saveSuccess'));
      } else {
        toast.error(data.message || t('teach.waypoint.saveFailed'));
      }
    } catch (e) {
      console.error('保存路点失败', e);
      toast.error(t('teach.waypoint.saveFailed'));
    }
  }, [joints, tcpPose, isControlDisabled, t, toast]);

  const executeTrajectory = async (ids: string[]) => {
    if (isControlDisabled || ids.length === 0) return;
    if (!robotConnected) {
      toast.error(t('teach.errors.robotNotConnected'));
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
        toast.error(data.message || t('teach.trajectory.executeFailed'));
      } else {
        toast.success(data.message || t('teach.trajectory.executeSuccess'));
      }
    } catch (e) {
      console.error('轨迹执行失败', e);
      toast.error(t('teach.trajectory.executeFailed'));
    } finally {
      setIsMoving(false);
    }
    // 30秒超时保护
    setTimeout(() => {
      if (isMoving) {
        setIsMoving(false);
        toast.error(t('teach.errors.timeout'));
      }
    }, 30000);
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
    <div className="max-w-[1800px] mx-auto w-full flex flex-col gap-6 h-[calc(100vh-160px)] min-h-[600px]">

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-4 gap-6 min-h-0">
        {/* 3D 视口渲染区 - 增强灯光氛围 */}
        <div className="lg:col-span-3 bg-gradient-to-br from-slate-50 via-white to-indigo-50/30 rounded-[2.5rem] overflow-hidden border border-slate-200/80 shadow-2xl relative flex flex-col h-full">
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
              {t('teach.viewport.title')}
            </motion.div>
            
            <button
              title={t('teach.actions.resetView')}
              onClick={() => !isControlDisabled && setJoints([0, 0, 0, 0, 0, 0])}
              disabled={isControlDisabled}
              className={`w-14 h-14 bg-white/70 hover:bg-indigo-50/80 backdrop-blur-md rounded-[1.25rem] text-slate-500 hover:text-indigo-600 flex items-center justify-center transition-all border border-slate-200/80 hover:border-indigo-200 shadow-lg shadow-slate-200/30 hover:shadow-indigo-200/30 group pointer-events-auto ${isControlDisabled ? 'opacity-50 cursor-not-allowed' : ''}`}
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
              {isLoading ? t('teach.status.connecting') : robotConnected ? t('teach.status.connected') : t('teach.status.disconnected')}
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
                  {t('teach.status.offline')}
                </>
              ) : isMoving ? (
                <>
                  <Loader2 size={12} className="animate-spin text-amber-500" />
                  {t('teach.status.moving')}
                </>
              ) : (
                <>
                  <Zap size={12} className="text-emerald-500" />
                  {t('teach.status.online')}
                </>
              )}
            </motion.div>
          </div>

          <div className="absolute bottom-8 left-8 right-8 flex items-end justify-between pointer-events-none">
             <div className="bg-white/70 backdrop-blur-2xl rounded-[2rem] px-8 py-5 border border-indigo-100/60 flex items-center gap-12 shadow-2xl shadow-indigo-500/5 pointer-events-auto">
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
               className={`px-10 py-5 text-white rounded-[1.5rem] font-black flex items-center gap-4 transition-all pointer-events-auto ${isControlDisabled ? 'opacity-50 cursor-not-allowed' : ''}`}
               style={{ background: 'var(--primary)' }}
             >
               <Save size={20} /> {isControlDisabled ? t('teach.actions.saveDisabled') : t('teach.actions.saveWaypoint')}
             </motion.button>
          </div>
        </div>

        {/* 控制面板 - 增强灯光与渐变 */}
        <div className="flex flex-col gap-6 overflow-y-auto pr-2 scrollbar-hide">
          <div className="bg-gradient-to-b from-white to-indigo-50/30 rounded-[2.5rem] p-8 border border-indigo-100/50 shadow-xl shadow-indigo-500/5 flex-1 relative overflow-hidden flex flex-col min-h-0 max-h-[calc(100vh-9rem)]">
            {/* 面板顶部光晕 */}
            <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-indigo-300/50 to-transparent" />
            <div className="absolute top-0 left-1/3 right-1/3 h-6 bg-gradient-to-b from-indigo-300/10 to-transparent pointer-events-none" />
            
            <div className="flex items-center justify-between mb-8 shrink-0">
              <h3 className="font-black text-slate-800 text-lg flex items-center gap-3 tracking-tight uppercase">
                <div className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: 'var(--primary-bg)' }}>
                  <Target size={18} style={{ color: 'var(--primary)' }} />
                </div>
                {t('teach.panel.jointTitle')}
              </h3>
              <span className="text-xs font-semibold px-3 py-1 rounded-full" style={{ background: 'var(--primary-bg)', color: 'var(--primary)' }}>{t('teach.panel.degrees')}</span>
            </div>
            
            <div className="space-y-10 overflow-y-auto pr-2 pb-2 min-h-0">
              {joints.map((val, i) => (
                <div key={i} className="group">
                  <div className="flex justify-between items-end mb-4">
                    <div className="flex flex-col">
                      <label className="text-xs font-semibold text-indigo-400/70 uppercase tracking-wider">{t('teach.panel.axis', { num: i + 1 })}</label>
                      <span className="text-xs text-slate-300 font-medium uppercase">{t('teach.panel.jointControl')}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={Math.round(val)}
                        onChange={(e) => updateJoint(i, Number(e.target.value))}
                        disabled={isControlDisabled}
                        className={`w-16 bg-indigo-50/50 border border-indigo-100/50 text-right font-black text-indigo-600 mono text-sm focus:ring-2 focus:ring-indigo-200 rounded-lg p-1 transition-all ${isControlDisabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                      />
                      <span className="text-xs font-bold text-indigo-300">°</span>
                    </div>
                  </div>
                  <div className="relative flex items-center">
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
            <div className="absolute bottom-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-indigo-200/40 to-transparent" />
             <p className="text-xs font-semibold text-indigo-400/70 uppercase tracking-wider mb-4 ml-2 flex items-center gap-2">
               <Radio size={10} className="text-indigo-400" />
               {t('teach.waypoint.sequenceTitle')}
             </p>
             <div className="space-y-3">
                <AnimatePresence>
                  {waypoints.length === 0 ? (
                    <div className="text-center py-8 text-slate-400 text-xs">
                      {robotConnected ? t('teach.waypoint.noWaypoints') : t('teach.waypoint.robotDisconnected')}
                    </div>
                  ) : (
                    <>
                    {waypoints.map((wp, idx) => (
                    <motion.button
                      key={wp.id}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, x: -20 }}
                      onClick={async () => {
                        if (!robotConnected) {
                          toast.error(t('teach.errors.robotNotConnected'));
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
                            toast.success(t('teach.waypoint.moveSuccess'));
                          } else {
                            toast.error(data.message || t('teach.waypoint.moveFailed'));
                          }
                        } catch (e) {
                          console.error('移动到路点失败', e);
                          toast.error(t('teach.waypoint.moveFailed'));
                        } finally { setIsMoving(false); }
                      }}
                      className="w-full p-4 bg-white/80 hover:bg-indigo-50/80 border border-slate-200/80 hover:border-indigo-200 rounded-2xl flex items-center justify-between group transition-all shadow-sm hover:shadow-md hover:shadow-indigo-100/50"
                    >
                      <div className="flex items-center gap-3">
                         <div className="w-6 h-6 rounded-lg bg-indigo-50 flex items-center justify-center group-hover:bg-indigo-100 transition-colors">
                           <Box size={14} className="text-indigo-300 group-hover:text-indigo-500 transition-colors" />
                         </div>
                         <span className="text-xs font-bold text-slate-700 group-hover:text-indigo-700 transition-colors">{wp.name}</span>
                      </div>
                      <ArrowRight size={14} className="text-slate-300 group-hover:text-indigo-400 group-hover:translate-x-1 transition-all" />
                    </motion.button>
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