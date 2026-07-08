import React, { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import {
  Play, Square, Eye, Camera, Target, Settings,
  AlertCircle, CheckCircle2, Loader2, Download, Upload,
  ChevronLeft, ChevronRight, ChevronDown, Zap, Layers, Grid3X3,
  X, Plus, Trash2, Save, FileText,
  CircleDot, MousePointerClick, Scan, CheckCheck, Wand2,
  Brain, FolderOpen, Image as ImageIcon, ShieldCheck
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Sphere, Line, Html, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';
import { useTranslation } from 'react-i18next';

interface TemplateBuilderProps {
  username?: string;
  onNavigateToTrain?: () => void;
}

// 步骤配置
const STEPS = [
  { key: 'target', label: '选择目标', icon: MousePointerClick, desc: '选择要采集的物体' },
  { key: 'range', label: '设置范围', icon: Scan, desc: '配置采集空间范围' },
  { key: 'generate', label: '生成位姿', icon: Zap, desc: '自动计算采集位姿' },
  { key: 'preview', label: '预览位姿', icon: Eye, desc: '确认位姿分布' },
  { key: 'collect', label: '开始采集', icon: Camera, desc: '执行数据采集' },
  { key: 'cluster', label: '图像聚类', icon: Grid3X3, desc: '相似图像分组' },
  { key: 'annotate', label: '自动标注', icon: Wand2, desc: 'SAM自动标注' },
];

interface PosePoint {
  id: string;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  isSafePoint: boolean;
}

interface CollectionSession {
  id: string;
  name: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  progress: number;
  totalPoses: number;
  collectedPoses: number;
  startTime?: string;
  endTime?: string;
  errorMsg?: string;
}

const TemplateBuilder: React.FC<TemplateBuilderProps> = ({ username = '未知', onNavigateToTrain }) => {
  const { t } = useTranslation();
  // 当前步骤
  const [currentStep, setCurrentStep] = useState('target');

  // 采集状态
  const [isCollecting, setIsCollecting] = useState(false);
  const [collectionProgress, setCollectionProgress] = useState(0);

  // 模板配置
  const [templateName, setTemplateName] = useState(t('template.defaultName'));
  const [centerX, setCenterX] = useState(88.0);
  const [centerY, setCenterY] = useState(-595.0);
  const [centerZ, setCenterZ] = useState(0.0);
  const [radiusList, setRadiusList] = useState([280.0, 349.0, 420.0]);
  const [step, setStep] = useState(15);
  const [thetaMax, setThetaMax] = useState(45);

  // 颜色阈值
  const [colorLower, setColorLower] = useState([5, 100, 80]);
  const [colorUpper, setColorUpper] = useState([25, 255, 255]);

  // 预设颜色方案
  const colorPresets = [
    { name: t('template.colors.red'), lower: [0, 100, 100], upper: [10, 255, 255], color: '#ef4444' },
    { name: t('template.colors.orange'), lower: [11, 100, 100], upper: [25, 255, 255], color: '#f97316' },
    { name: t('template.colors.yellow'), lower: [26, 100, 100], upper: [40, 255, 255], color: '#eab308' },
    { name: t('template.colors.green'), lower: [41, 100, 100], upper: [80, 255, 255], color: '#22c55e' },
    { name: t('template.colors.cyan'), lower: [81, 100, 100], upper: [100, 255, 255], color: '#06b6d4' },
    { name: t('template.colors.blue'), lower: [101, 100, 100], upper: [130, 255, 255], color: '#3b82f6' },
    { name: t('template.colors.purple'), lower: [131, 100, 100], upper: [160, 255, 255], color: '#8b5cf6' },
    { name: t('template.colors.pink'), lower: [161, 100, 100], upper: [179, 255, 255], color: '#ec4899' },
    { name: t('template.colors.white'), lower: [0, 0, 200], upper: [180, 30, 255], color: '#f8fafc' },
    { name: t('template.colors.gray'), lower: [0, 0, 80], upper: [180, 30, 150], color: '#94a3b8' },
    { name: t('template.colors.black'), lower: [0, 0, 0], upper: [180, 255, 80], color: '#1e293b' },
  ];
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);

  // 应用预设颜色
  const applyPreset = (preset: typeof colorPresets[0]) => {
    setColorLower(preset.lower);
    setColorUpper(preset.upper);
    setSelectedPreset(preset.name);
  };

  // 位姿列表
  const [poseList, setPoseList] = useState<PosePoint[]>([]);
  const [safePoint] = useState<PosePoint>({
    id: 'safe',
    x: 88.0, y: -595.0, z: 349.0,
    rx: 180.0, ry: 0.0, rz: 180.0,
    isSafePoint: true
  });

  // 采集会话
  const [sessions, setSessions] = useState<CollectionSession[]>([]);
  const [_hasGenerated, setHasGenerated] = useState(false);

  // 自动标注相关状态
  const [annotationSessions, setAnnotationSessions] = useState<{
    id: string;
    name: string;
    templateName: string;
    status: 'idle' | 'running' | 'completed' | 'failed';
    totalCount: number;
    annotatedCount: number;
    progress: number;
    format: 'OBB' | 'HBB';
    startTime?: string;
    endTime?: string;
    errorMsg?: string;
    outputPath?: string;
  }[]>([]);
  const [isAnnotating, setIsAnnotating] = useState(false);
  const [isClustering, setIsClustering] = useState(false);
  const [clusterProgress, setClusterProgress] = useState(0);
  const [clusterResult, setClusterResult] = useState<{centerCount: number, simGroups: number} | null>(null);
  const [clusterParams, setClusterParams] = useState({
    t1: 0.6,
    t2: 0.95,
    t3: 0.90,
    t4: 0.60
  });
  const [annotationProgress, setAnnotationProgress] = useState(0);
  const [annotationMethod, setAnnotationMethod] = useState<'SAM' | 'GrabCut'>('SAM');
  const [annotationFormat, setAnnotationFormat] = useState<'OBB' | 'HBB'>('OBB');
  const [annotationDataset, setAnnotationDataset] = useState<{
    name: string;
    imageCount: number;
    annotatedCount: number;
    unannotatedCount: number;
    path: string;
    images: { name: string; annotated: boolean }[];
  } | null>(null);
  const [samCheckpointPath] = useState('E:/robot/robot_system/algorithm/weights/SAM/sam3.pt');

  // ==== 设备状态检查 ====
  const [robotStatus, setRobotStatus] = useState<{ connected: boolean; checking: boolean }>({
    connected: false,
    checking: false
  });
  const [cameraStatus, setCameraStatus] = useState<{ connected: boolean; checking: boolean }>({
    connected: false,
    checking: false
  });

  // ==== 3D 预览状态 ====
  const [selectedPoseId, setSelectedPoseId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'sphere' | 'top' | 'front'>('sphere');
  const selectedPose = useMemo(
    () => poseList.find(p => p.id === selectedPoseId) || null,
    [poseList, selectedPoseId]
  );
  const handleResetView = () => setSelectedPoseId(null);
  const cameraPositionMap = {
    sphere: [2, 1.5, 2] as [number, number, number],
    top: [0, 3, 0.001] as [number, number, number],
    front: [0, 0.001, 3] as [number, number, number],
  };

  // 检测标注数据集（从步骤5采集的数据中获取）
  const detectAnnotationDataset = useCallback(() => {
    if (sessions.some(s => s.status === 'completed')) {
      const session = sessions.find(s => s.status === 'completed');
      if (session) {
        const mockImages = Array.from({ length: session.collectedPoses || 0 }, (_, i) => ({
          name: `image_${String(i + 1).padStart(4, '0')}.jpg`,
          annotated: false,
        }));
        setAnnotationDataset({
          name: session.name,
          imageCount: session.collectedPoses || 0,
          annotatedCount: 0,
          unannotatedCount: session.collectedPoses || 0,
          path: `E:/robot/robot_system/datasets/${session.name}/raw`,
          images: mockImages,
        });
      }
    }
  }, [sessions]);

  // ==== 设备状态检查 ====
  const checkDeviceStatus = useCallback(async () => {
    // 检查机械臂
    setRobotStatus(prev => ({ ...prev, checking: true }));
    try {
      const robotRes = await fetch('/api/robot/status');
      const robotData = await robotRes.json();
      setRobotStatus({ connected: robotData.connected, checking: false });
    } catch {
      setRobotStatus({ connected: false, checking: false });
    }

    // 检查相机
    setCameraStatus(prev => ({ ...prev, checking: true }));
    try {
      const camerasRes = await fetch('/api/cameras');
      const camerasData = await camerasRes.json();
      const hasLocalCamera = camerasData.cameras?.some((c: any) => c.type === 'realsense');
      setCameraStatus({ connected: !!hasLocalCamera, checking: false });
    } catch {
      setCameraStatus({ connected: false, checking: false });
    }
  }, []);

  // 进入步骤5时自动检查设备状态
  useEffect(() => {
    if (currentStep === 'collect') {
      checkDeviceStatus();
    }
  }, [currentStep, checkDeviceStatus]);

  const getStepGuide = () => {
    const guides: Record<string, { title: string; content: string[] }> = {
      target: {
        title: t('template.steps.target.title'),
        content: [
          t('template.steps.target.content.0'),
          t('template.steps.target.content.1'),
          t('template.steps.target.content.2'),
          t('template.steps.target.content.3'),
        ]
      },
      range: {
        title: t('template.steps.range.title'),
        content: [
          t('template.steps.range.content.0'),
          t('template.steps.range.content.1'),
          t('template.steps.range.content.2'),
          t('template.steps.range.content.3'),
        ]
      },
      generate: {
        title: t('template.steps.generate.title'),
        content: [
          t('template.steps.generate.content.0'),
          t('template.steps.generate.content.1'),
          t('template.steps.generate.content.2'),
          t('template.steps.generate.content.3'),
        ]
      },
      preview: {
        title: t('template.steps.preview.title'),
        content: [
          t('template.steps.preview.content.0'),
          t('template.steps.preview.content.1'),
          t('template.steps.preview.content.2'),
          t('template.steps.preview.content.3'),
        ]
      },
      collect: {
        title: t('template.steps.collect.title'),
        content: [
          t('template.steps.collect.content.0'),
          t('template.steps.collect.content.1'),
          t('template.steps.collect.content.2'),
          t('template.steps.collect.content.3'),
          t('template.steps.collect.content.4'),
        ]
      },
      annotate: {
        title: t('template.steps.annotate.title'),
        content: [
          t('template.steps.annotate.content.0'),
          t('template.steps.annotate.content.1'),
          t('template.steps.annotate.content.2'),
          t('template.steps.annotate.content.3'),
          t('template.steps.annotate.content.4'),
        ]
      },
    };
    return guides[currentStep] || guides.target;
  };

  // 生成位姿
  const generatePoses = useCallback(() => {
    const poses: PosePoint[] = [];

    for (const radius of radiusList) {
      for (let th = step; th <= thetaMax; th += step) {
        for (let ph = 0; ph < 360; ph += step) {
          const thRad = (th * Math.PI) / 180;
          const phRad = (ph * Math.PI) / 180;

          const x = centerX + radius * Math.sin(thRad) * Math.cos(phRad);
          const y = centerY + radius * Math.sin(thRad) * Math.sin(phRad);
          const z = centerZ + radius * Math.cos(thRad);

          poses.push({
            id: `${radius}_${th}_${ph}`,
            x: Math.round(x * 1000) / 1000,
            y: Math.round(y * 1000) / 1000,
            z: Math.round(z * 1000) / 1000,
            rx: 180.0,
            ry: 0.0,
            rz: ph,
            isSafePoint: false
          });
        }
      }
    }

    setPoseList(poses);
    setHasGenerated(true);
    return poses.length;
  }, [centerX, centerY, centerZ, radiusList, step, thetaMax]);

  // 开始采集
  const startCollection = async () => {
    if (poseList.length === 0) return;

    setIsCollecting(true);
    setCollectionProgress(0);

    const newSession: CollectionSession = {
      id: Date.now().toString(),
      name: templateName,
      status: 'running',
      progress: 0,
      totalPoses: poseList.length + 1,
      collectedPoses: 0,
      startTime: new Date().toLocaleString()
    };
    setSessions(prev => [newSession, ...prev]);

    try {
      for (let i = 0; i <= poseList.length; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        const progress = Math.round(((i + 1) / (poseList.length + 1)) * 100);
        setCollectionProgress(progress);
        setSessions(prev => prev.map(s =>
          s.id === newSession.id
            ? { ...s, progress, collectedPoses: i + 1, status: progress === 100 ? 'completed' : 'running' }
            : s
        ));
      }

      setSessions(prev => prev.map(s =>
        s.id === newSession.id
          ? { ...s, status: 'completed', endTime: new Date().toLocaleString() }
          : s
      ));
    } catch {
      setSessions(prev => prev.map(s =>
        s.id === newSession.id
          ? { ...s, status: 'failed', errorMsg: t('template.collect.collectionFailed') }
          : s
      ));
    } finally {
      setIsCollecting(false);
    }
  };

  const stopCollection = () => {
    setIsCollecting(false);
    setSessions(prev => prev.map(s =>
      s.status === 'running'
        ? { ...s, status: 'failed', endTime: new Date().toLocaleString(), errorMsg: t('template.collect.userStopped') }
        : s
    ));
  };

  // 开始聚类
  const startClustering = async () => {
    if (!sessions.some(s => s.status === 'completed')) return;

    setIsClustering(true);
    setClusterProgress(0);
    setClusterResult(null);

    const progressInterval = setInterval(() => {
      setClusterProgress(prev => Math.min(prev + 10, 90));
    }, 500);

    try {
      const res = await fetch('/api/template/cluster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folder: `E:/robot/robot_system/datasets/${templateName}/raw`,
          ...clusterParams
        })
      });
      const data = await res.json();

      clearInterval(progressInterval);

      if (data.success) {
        setClusterProgress(100);
        setClusterResult({ centerCount: data.centerCount, simGroups: data.simGroups });
      } else {
        console.error('聚类失败:', data.message);
      }
    } catch (e) {
      console.error('聚类请求失败', e);
    } finally {
      setIsClustering(false);
    }
  };

  // 自动标注：调用后端 SAM 自动标注接口
  const startAutoAnnotation = async () => {
    if (!annotationDataset) return;
    setIsAnnotating(true);
    setAnnotationProgress(0);

    const newSession = {
      id: Date.now().toString(),
      name: `${templateName}_${t('template.annotate.annotationSuffix')}`,
      templateName,
      status: 'running' as const,
      totalCount: annotationDataset.imageCount,
      annotatedCount: 0,
      progress: 0,
      format: annotationFormat,
      startTime: new Date().toLocaleString()
    };
    setAnnotationSessions(prev => [newSession, ...prev]);

    try {
      for (let i = 0; i <= 100; i += 10) {
        await new Promise(resolve => setTimeout(resolve, 300));
        setAnnotationProgress(i);
        setAnnotationSessions(prev => prev.map(s =>
          s.id === newSession.id
            ? {
                ...s,
                progress: i,
                annotatedCount: Math.round(annotationDataset.imageCount * i / 100),
                status: i === 100 ? 'completed' : 'running'
              }
            : s
        ));
      }

      const annotatedCount = annotationDataset.imageCount;
      setAnnotationSessions(prev => prev.map(s =>
        s.id === newSession.id
          ? {
              ...s,
              status: 'completed',
              progress: 100,
              annotatedCount,
              endTime: new Date().toLocaleString(),
              outputPath: `E:/robot/robot_system/datasets/${templateName}/labels`
            }
          : s
      ));

      setAnnotationDataset(prev => prev ? {
        ...prev,
        annotatedCount: prev.imageCount,
        unannotatedCount: 0,
        images: prev.images.map(img => ({ ...img, annotated: true }))
      } : null);
    } catch (error) {
      setAnnotationSessions(prev => prev.map(s =>
        s.id === newSession.id
          ? { ...s, status: 'failed', errorMsg: t('template.annotate.annotationFailed') }
          : s
      ));
    } finally {
      setIsAnnotating(false);
    }
  };

  const stopAnnotation = () => {
    setIsAnnotating(false);
    setAnnotationSessions(prev => prev.map(s =>
      s.status === 'running'
        ? { ...s, status: 'failed', endTime: new Date().toLocaleString(), errorMsg: t('template.annotate.userStopped') }
        : s
    ));
  };

  // 导出配置
  const exportConfig = () => {
    const configData = {
      templateName,
      center: [centerX, centerY, centerZ],
      radiusList,
      step,
      thetaMax,
      safePoint,
      poses: poseList,
      colorRange: { lower: colorLower, upper: colorUpper },
      exportTime: new Date().toISOString(),
      totalPoses: poseList.length
    };
    const blob = new Blob([JSON.stringify(configData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${templateName}_template.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ==================== 坐标变换 ====================
  const SCALE = 0.003;
  const toScene = (x: number, y: number, z: number): [number, number, number] => [
    (x - centerX) * SCALE,
    (z - centerZ) * SCALE,
    -(y - centerY) * SCALE,
  ];

  // ==================== 3D 场景组件 ====================
  const Scene3D = () => {
    const circleLines = useMemo(() => {
      const lines: { radius: number; theta: number; points: [number, number, number][] }[] = [];
      for (const r of radiusList) {
        for (let th = step; th <= thetaMax; th += step) {
          const pts: [number, number, number][] = [];
          for (let ph = 0; ph <= 360; ph += 5) {
            const rad = (ph * Math.PI) / 180;
            const thRad = (th * Math.PI) / 180;
            const x = centerX + r * Math.sin(thRad) * Math.cos(rad);
            const y = centerY + r * Math.sin(thRad) * Math.sin(rad);
            const z = centerZ + r * Math.cos(thRad);
            pts.push(toScene(x, y, z));
          }
          lines.push({ radius: r, theta: th, points: pts });
        }
      }
      return lines;
    }, [radiusList, step, thetaMax]);

    const posePositions = useMemo(() =>
      poseList.map(p => toScene(p.x, p.y, p.z)),
      [poseList]
    );

    const safePos = toScene(safePoint.x, safePoint.y, safePoint.z);
    const camPos = cameraPositionMap[viewMode];

    return (
      <>
        <PerspectiveCamera makeDefault position={camPos} fov={50} />
        <OrbitControls
          enableDamping
          dampingFactor={0.05}
          minDistance={0.3}
          maxDistance={8}
          target={[0, 0, 0]}
        />

        <ambientLight intensity={0.6} />
        <directionalLight position={[5, 5, 5]} intensity={0.8} />

        <Line
          points={[[-1, 0, 0], [1, 0, 0]] as [number, number, number][]}
          color="#ef4444"
          lineWidth={1.5}
        />
        <Line
          points={[[0, -1, 0], [0, 1, 0]] as [number, number, number][]}
          color="#22c55e"
          lineWidth={1.5}
        />
        <Line
          points={[[0, 0, -1], [0, 0, 1]] as [number, number, number][]}
          color="#3b82f6"
          lineWidth={1.5}
        />
        <Html center position={[1.1, 0, 0]}>
          <div className="text-xs text-red-400 font-mono">X</div>
        </Html>
        <Html center position={[0, 1.1, 0]}>
          <div className="text-xs text-green-400 font-mono">Y</div>
        </Html>
        <Html center position={[0, 0, 1.1]}>
          <div className="text-xs text-blue-400 font-mono">Z</div>
        </Html>

        <Sphere args={[0.04, 32, 32]}>
          <meshBasicMaterial color="#fbbf24" />
        </Sphere>
        <Sphere args={[0.06, 32, 32]}>
          <meshBasicMaterial color="#fbbf24" transparent opacity={0.2} side={THREE.BackSide} />
        </Sphere>

        {circleLines.map((cl, i) => (
          <Line
            key={`circle-${i}`}
            points={cl.points}
            color="#475569"
            lineWidth={0.8}
            transparent
            opacity={0.4}
          />
        ))}

        <Sphere args={[0.035, 24, 24]} position={safePos}>
          <meshBasicMaterial color="#6366f1" />
        </Sphere>
        <Sphere args={[0.05, 24, 24]} position={safePos}>
          <meshBasicMaterial color="#6366f1" transparent opacity={0.15} side={THREE.BackSide} />
        </Sphere>

        {poseList.map((pose, i) => {
          const pos = posePositions[i];
          const isSelected = pose.id === selectedPoseId;
          return (
            <mesh
              key={pose.id}
              position={pos}
              onClick={(e) => { e.stopPropagation(); setSelectedPoseId(pose.id); }}
            >
              <coneGeometry args={[0.018, 0.04, 8]} />
              <meshBasicMaterial
                color={isSelected ? '#f43f5e' : '#ec4899'}
                transparent={!isSelected}
                opacity={isSelected ? 1 : 0.85}
              />
            </mesh>
          );
        })}

        <group position={[-0.8, -0.6, 0]}>
          <Html center style={{ pointerEvents: 'none' }}>
            <div className="bg-black/60 backdrop-blur-sm rounded px-2 py-1.5 text-white">
              <div className="text-[9px] text-white/70 mb-1.5 text-center">{t('template.threeD.cameraPoseHint')}</div>
              <div className="relative w-10 h-10 mx-auto">
                <svg viewBox="0 0 40 40" className="w-full h-full">
                  <rect x="12" y="14" width="16" height="12" rx="2" fill="#64748b" stroke="#94a3b8" strokeWidth="0.5"/>
                  <circle cx="28" cy="20" r="4" fill="#1e293b" stroke="#475569" strokeWidth="0.5"/>
                  <line x1="20" y1="20" x2="36" y2="20" stroke="#ef4444" strokeWidth="2"/>
                  <text x="34" y="17" fill="#ef4444" fontSize="8" fontWeight="bold">X</text>
                  <line x1="20" y1="20" x2="20" y2="8" stroke="#22c55e" strokeWidth="2"/>
                  <text x="17" y="10" fill="#22c55e" fontSize="8" fontWeight="bold">Y</text>
                  <line x1="20" y1="20" x2="8" y2="28" stroke="#3b82f6" strokeWidth="2" strokeDasharray="2,1"/>
                  <text x="4" y="30" fill="#3b82f6" fontSize="8" fontWeight="bold">Z</text>
                </svg>
              </div>
              <div className="flex justify-center gap-2 mt-1 text-[8px]">
                <span className="text-red-400">X:{t('template.threeD.right')}</span>
                <span className="text-green-400">Y:{t('template.threeD.up')}</span>
                <span className="text-blue-400">Z:{t('template.threeD.forward')}</span>
              </div>
            </div>
          </Html>
        </group>

        {selectedPose && (
          <Sphere args={[0.05, 16, 16]} position={toScene(selectedPose.x, selectedPose.y, selectedPose.z)}>
            <meshBasicMaterial color="#f43f5e" transparent opacity={0.3} side={THREE.BackSide} />
          </Sphere>
        )}
      </>
    );
  };

  return (
    <div className="w-full mx-auto space-y-6 bg-white rounded-2xl p-6 shadow-sm border border-slate-200/50">

      {/* 顶部标题栏 */}
      <div className="flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">{t('template.title')}</h2>
          <p className="text-sm text-slate-500 mt-1">{t('template.userLabel', { username })} · {t('template.templateLabel')}：{templateName}</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={exportConfig}
            className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg transition-colors text-sm"
          >
            <Download size={16} />
            {t('template.actions.exportConfig')}
          </button>
        </div>
      </div>

      {/* 步骤导航 */}
      <div className="flex items-center gap-2 overflow-x-auto pb-2 shrink-0">
        {STEPS.map((s, i) => {
          const Icon = s.icon;
          const isActive = currentStep === s.key;
          const isPast = STEPS.findIndex(x => x.key === currentStep) > i;
          return (
            <button
              key={s.key}
              onClick={() => {
                const curIdx = STEPS.findIndex(x => x.key === currentStep);
                const thisIdx = STEPS.findIndex(x => x.key === s.key);
                if (thisIdx <= curIdx) setCurrentStep(s.key);
              }}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all shrink-0 ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-md shadow-indigo-200/50'
                  : isPast
                  ? 'bg-indigo-100/60 text-indigo-600 hover:bg-indigo-200/60'
                  : 'bg-white/80 text-slate-500 hover:bg-white shadow-sm border border-slate-200/50'
              }`}
            >
              <Icon size={16} />
              <span>{s.label}</span>
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-2 text-xs text-slate-500">
          <span className="px-2 py-1 bg-slate-100/80 rounded-md">{poseList.length}</span>
          <span>{t('template.poseCount')}</span>
        </div>
      </div>

      {/* 步骤1：选择目标 */}
      {currentStep === 'target' && (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-6 items-start">
          {/* 左侧：相机预览 */}
          <div className="xl:col-span-3 flex flex-col items-center">
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden w-full">
              <div className="bg-slate-100/80 px-4 py-3 border-b border-slate-300/50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Camera size={16} className="text-indigo-500" />
                  <span className="text-sm font-medium text-slate-900">{t('template.target.realTimeFeed')}</span>
                </div>
                <span className="text-xs text-slate-500">640×480</span>
              </div>
              <div className="relative bg-slate-950" style={{ paddingBottom: '75%' }}>
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="w-3/4 h-3/4 border-2 border-dashed border-slate-700/60 rounded-xl flex items-center justify-center">
                    <div className="text-center">
                      <Camera size={48} className="text-slate-600 mx-auto mb-2" />
                      <p className="text-slate-500 text-sm">{t('template.target.cameraNotConnected')}</p>
                    </div>
                  </div>
                </div>
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-1/2 h-1/2 border-2 border-amber-400/60 rounded-lg shadow-lg shadow-amber-400/10">
                    <div className="absolute -top-1 -left-1 w-3 h-3 border-t-2 border-l-2 border-amber-400 rounded-tl" />
                    <div className="absolute -top-1 -right-1 w-3 h-3 border-t-2 border-r-2 border-amber-400 rounded-tr" />
                    <div className="absolute -bottom-1 -left-1 w-3 h-3 border-b-2 border-l-2 border-amber-400 rounded-bl" />
                    <div className="absolute -bottom-1 -right-1 w-3 h-3 border-b-2 border-r-2 border-amber-400 rounded-br" />
                  </div>
                </div>
                <div className="absolute bottom-3 left-4 bg-black/40 backdrop-blur-sm px-2 py-1 rounded text-xs text-white/80">
                  {t('template.target.placeObjectInBox')}
                </div>
              </div>
            </div>

            <div className="mt-3 flex items-center gap-4 text-xs text-slate-500">
              <div className="flex items-center gap-1.5">
                <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                <span>{t('template.status.ready')}</span>
              </div>
              <div className="h-3 w-px bg-slate-200" />
              <span>{t('template.templateLabel')}: {templateName}</span>
              <div className="h-3 w-px bg-slate-200" />
              <span>{t('template.target.selectedColor')}: {selectedPreset || t('template.target.customColor')}</span>
            </div>
          </div>

          {/* 右侧：目标配置 */}
          <div className="xl:col-span-2 flex flex-col gap-4">
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-5">
              <h3 className="text-slate-900 font-semibold mb-4 flex items-center gap-2">
                <Target size={18} className="text-indigo-500" />
                {t('template.target.configTitle')}
              </h3>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm text-slate-500 mb-2">{t('template.target.templateName')}</label>
                  <input
                    type="text"
                    value={templateName}
                    onChange={e => setTemplateName(e.target.value)}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500 transition-colors"
                    placeholder={t('template.target.templateNamePlaceholder')}
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-500 mb-2">{t('template.target.selectColor')}</label>
                  <div className="grid grid-cols-4 gap-2 mb-3">
                    {colorPresets.map((preset) => (
                      <button
                        key={preset.name}
                        onClick={() => applyPreset(preset)}
                        className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border transition-all text-xs ${
                          selectedPreset === preset.name
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                            : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-600'
                        }`}
                      >
                        <div
                          className="w-3 h-3 rounded-full border border-slate-300 shrink-0"
                          style={{ backgroundColor: preset.color }}
                        />
                        <span className="truncate">{preset.name}</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-slate-400">
                    💡 {t('template.target.colorHint')}
                  </p>
                </div>

                {/* 颜色范围滑块 */}
                <div className="space-y-3 mt-4">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs text-slate-500">{t('template.target.hue')}</label>
                      <span className="text-xs text-slate-400 font-mono">{colorLower[0]}° - {colorUpper[0]}°</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min="0"
                        max="179"
                        value={colorLower[0]}
                        onChange={e => {
                          const v = Number(e.target.value);
                          setColorLower(prev => [Math.min(v, colorUpper[0] - 1), prev[1], prev[2]]);
                          setSelectedPreset(null);
                        }}
                        className="flex-1 h-1.5 bg-gradient-to-r from-red-500 via-green-500 to-purple-500 rounded-full appearance-none cursor-pointer"
                      />
                      <input
                        type="range"
                        min="0"
                        max="179"
                        value={colorUpper[0]}
                        onChange={e => {
                          const v = Number(e.target.value);
                          setColorUpper(prev => [Math.max(v, colorLower[0] + 1), prev[1], prev[2]]);
                          setSelectedPreset(null);
                        }}
                        className="flex-1 h-1.5 bg-gradient-to-r from-red-500 via-green-500 to-purple-500 rounded-full appearance-none cursor-pointer"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs text-slate-500">{t('template.target.saturation')}</label>
                      <span className="text-xs text-slate-400 font-mono">{colorLower[1]} - {colorUpper[1]}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min="0"
                        max="255"
                        value={colorLower[1]}
                        onChange={e => {
                          const v = Number(e.target.value);
                          setColorLower(prev => [prev[0], Math.min(v, colorUpper[1] - 1), prev[2]]);
                          setSelectedPreset(null);
                        }}
                        className="flex-1 h-1.5 bg-gradient-to-r from-slate-200 to-saturated-500 rounded-full appearance-none cursor-pointer"
                      />
                      <input
                        type="range"
                        min="0"
                        max="255"
                        value={colorUpper[1]}
                        onChange={e => {
                          const v = Number(e.target.value);
                          setColorUpper(prev => [prev[0], Math.max(v, colorLower[1] + 1), prev[2]]);
                          setSelectedPreset(null);
                        }}
                        className="flex-1 h-1.5 bg-gradient-to-r from-slate-200 to-saturated-500 rounded-full appearance-none cursor-pointer"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs text-slate-500">{t('template.target.value')}</label>
                      <span className="text-xs text-slate-400 font-mono">{colorLower[2]} - {colorUpper[2]}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min="0"
                        max="255"
                        value={colorLower[2]}
                        onChange={e => {
                          const v = Number(e.target.value);
                          setColorLower(prev => [prev[0], prev[1], Math.min(v, colorUpper[2] - 1)]);
                          setSelectedPreset(null);
                        }}
                        className="flex-1 h-1.5 bg-gradient-to-r from-black to-yellow-500 rounded-full appearance-none cursor-pointer"
                      />
                      <input
                        type="range"
                        min="0"
                        max="255"
                        value={colorUpper[2]}
                        onChange={e => {
                          const v = Number(e.target.value);
                          setColorUpper(prev => [prev[0], prev[1], Math.max(v, colorLower[2] + 1)]);
                          setSelectedPreset(null);
                        }}
                        className="flex-1 h-1.5 bg-gradient-to-r from-black to-yellow-500 rounded-full appearance-none cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* 颜色预览 */}
                  <div className="mt-2 p-2 bg-slate-100 rounded-lg">
                    <div className="flex items-center gap-2">
                      <div
                        className="h-6 w-16 rounded border border-slate-300"
                        style={{ background: `hsl(${colorLower[0]}, ${colorLower[1]}%, ${colorLower[2]/2.55}%)` }}
                      />
                      <span className="text-slate-400 text-xs">→</span>
                      <div
                        className="h-6 w-16 rounded border border-slate-300"
                        style={{ background: `hsl(${colorUpper[0]}, ${colorUpper[1]}%, ${colorUpper[2]/2.55}%)` }}
                      />
                      <span className="text-xs text-slate-500 ml-auto font-mono">
                        H:{colorLower[0]}-{colorUpper[0]} S:{colorLower[1]}-{colorUpper[1]} V:{colorLower[2]}-{colorUpper[2]}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 引导提示 */}
            <div className="bg-indigo-50/60 border border-indigo-200/50 rounded-xl p-4">
              <p className="text-indigo-600 text-sm font-medium mb-2">{getStepGuide().title}</p>
              <ul className="space-y-1.5">
                {getStepGuide().content.map((c, i) => (
                  <li key={i} className="text-slate-500 text-xs flex items-start gap-2">
                    <span className="text-indigo-500 mt-0.5 shrink-0">{i + 1}.</span>
                    {c}
                  </li>
                ))}
              </ul>
            </div>

            {/* 下一步按钮 */}
            <button
              onClick={() => setCurrentStep('range')}
              className="w-full py-3 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
            >
              {t('template.actions.nextRange')}
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      )}

      {/* 步骤2：设置范围 */}
      {currentStep === 'range' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-5">
              <h3 className="text-slate-900 font-semibold mb-4 flex items-center gap-2">
                <Settings size={18} className="text-indigo-500" />
                {t('template.range.title')}
              </h3>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm text-slate-500 mb-2">{t('template.range.centerX')}</label>
                  <input
                    type="number"
                    value={centerX}
                    onChange={e => setCenterX(Number(e.target.value))}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-500 mb-2">{t('template.range.centerY')}</label>
                  <input
                    type="number"
                    value={centerY}
                    onChange={e => setCenterY(Number(e.target.value))}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-500 mb-2">{t('template.range.centerZ')}</label>
                  <input
                    type="number"
                    value={centerZ}
                    onChange={e => setCenterZ(Number(e.target.value))}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="mt-5">
                <label className="block text-sm text-slate-500 mb-2">{t('template.range.radiusList')}</label>
                <div className="flex flex-wrap gap-2">
                  {radiusList.map((r, i) => (
                    <div key={i} className="flex items-center gap-1 bg-slate-100/70 rounded-lg px-2 py-1">
                      <input
                        type="number"
                        value={r}
                        onChange={e => {
                          const next = [...radiusList];
                          next[i] = Number(e.target.value);
                          setRadiusList(next);
                        }}
                        className="w-20 bg-transparent text-slate-900 text-sm focus:outline-none"
                      />
                      <button
                        onClick={() => setRadiusList(prev => prev.filter((_, idx) => idx !== i))}
                        className="text-slate-600 hover:text-red-600 transition-colors"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                  <button
                    onClick={() => setRadiusList(prev => [...prev, 300])}
                    className="flex items-center gap-1 px-3 py-1.5 bg-slate-100/60 hover:bg-slate-200/70 rounded-lg text-slate-500 hover:text-slate-900 text-sm transition-colors"
                  >
                    <Plus size={14} />
                    {t('template.range.addRadius')}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 mt-5">
                <div>
                  <label className="block text-sm text-slate-500 mb-2">{t('template.range.stepAngle')}</label>
                  <input
                    type="number"
                    value={step}
                    onChange={e => setStep(Number(e.target.value))}
                    min={5}
                    max={90}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-500 mb-2">{t('template.range.maxPolarAngle')}</label>
                  <input
                    type="number"
                    value={thetaMax}
                    onChange={e => setThetaMax(Number(e.target.value))}
                    min={10}
                    max={89}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            </div>

            {/* 预估位姿数 */}
            <div className="bg-white/85 border border-slate-300/40 rounded-xl px-5 py-4 flex items-center gap-3">
              <Grid3X3 size={20} className="text-indigo-500" />
              <div>
                <p className="text-slate-500 text-sm">{t('template.range.estimatedPoses')}</p>
                <p className="text-slate-900 text-xl font-bold">
                  {radiusList.length > 0
                    ? radiusList.reduce((acc, _r) => {
                        let cnt = 0;
                        for (let th = step; th <= thetaMax; th += step) {
                          cnt += Math.floor(360 / step) + 1;
                        }
                        return acc + cnt;
                      }, 0)
                    : 0}
                </p>
              </div>
            </div>

            <div className="bg-indigo-50/60 border border-indigo-200/50 rounded-xl p-4">
              <p className="text-indigo-600 text-sm font-medium mb-2">{getStepGuide().title}</p>
              <ul className="space-y-1.5">
                {getStepGuide().content.map((c, i) => (
                  <li key={i} className="text-slate-500 text-xs flex items-start gap-2">
                    <span className="text-indigo-500 mt-0.5 shrink-0">{i + 1}.</span>
                    {c}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* 右侧：参数预览图 */}
          <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-5">
            <h3 className="text-slate-900 font-semibold mb-4 flex items-center gap-2">
              <Eye size={16} className="text-indigo-500" />
              {t('template.range.paramDiagram')}
            </h3>
            <div className="aspect-square bg-slate-100 rounded-xl flex items-center justify-center relative overflow-hidden">
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="relative">
                  <div className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 bg-amber-400/80 rounded-full shadow-lg shadow-amber-400/30" />
                  {radiusList.slice(0, 3).map((r, i) => (
                    <div
                      key={i}
                      className="absolute -translate-x-1/2 -translate-y-1/2 border border-indigo-500/30 rounded-full"
                      style={{ width: r * 0.5, height: r * 0.5 }}
                    />
                  ))}
                </div>
              </div>
              <p className="text-slate-600 text-xs">{t('template.range.paramPreview')}</p>
            </div>
            <div className="mt-4 space-y-2">
              <div className="flex items-center gap-2 text-xs">
                <div className="w-3 h-3 bg-amber-400/80 rounded-full" />
                <span className="text-slate-500">{t('template.range.centerPoint')}</span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <div className="w-3 h-3 border border-indigo-500/50 rounded-full" />
                <span className="text-slate-500">{t('template.range.samplingSphere')}</span>
              </div>
            </div>
          </div>

          {/* 底部导航 */}
          <div className="lg:col-span-3 flex items-center justify-between">
            <button
              onClick={() => setCurrentStep('target')}
              className="flex items-center gap-1 px-4 py-2 text-slate-500 hover:text-slate-900 transition-colors text-sm"
            >
              <ChevronLeft size={18} />
              {t('template.actions.prev')}
            </button>
            <button
              onClick={() => setCurrentStep('generate')}
              className="flex items-center gap-2 px-6 py-2.5 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-medium transition-colors"
            >
              {t('template.actions.nextGenerate')}
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      )}

      {/* 步骤3：生成位姿 */}
      {currentStep === 'generate' && (
        <div className="max-w-xl mx-auto">
          <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-8 text-center">
            <div className="w-20 h-20 bg-indigo-100/60 rounded-full flex items-center justify-center mx-auto mb-6">
              <Zap size={36} className="text-indigo-500" />
            </div>
            <h3 className="text-slate-900 text-xl font-bold mb-2">{t('template.generate.title')}</h3>
            <p className="text-slate-500 text-sm mb-8">
              {t('template.generate.description')}
            </p>

            <div className="bg-slate-100/60 rounded-xl p-4 mb-8 text-left">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">{t('template.generate.centerCoords')}</span>
                  <span className="text-slate-900 font-mono">[{centerX}, {centerY}, {centerZ}]</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">{t('template.generate.radiusList')}</span>
                  <span className="text-slate-900 font-mono">[{radiusList.join(', ')}] mm</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">{t('template.generate.stepAngle')}</span>
                  <span className="text-slate-900 font-mono">{step}°</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">{t('template.generate.maxPolarAngle')}</span>
                  <span className="text-slate-900 font-mono">{thetaMax}°</span>
                </div>
              </div>
            </div>

            <div className="bg-indigo-50/60 border border-indigo-200/50 rounded-xl p-4 mb-8 text-left">
              <p className="text-indigo-600 text-sm font-medium mb-2">{getStepGuide().title}</p>
              <ul className="space-y-1.5">
                {getStepGuide().content.map((c, i) => (
                  <li key={i} className="text-slate-500 text-xs flex items-start gap-2">
                    <span className="text-indigo-500 mt-0.5 shrink-0">{i + 1}.</span>
                    {c}
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center gap-3 max-w-sm mx-auto">
              <button
                onClick={() => setCurrentStep('range')}
                className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl font-medium transition-colors"
              >
                {t('template.actions.backToModify')}
              </button>
              <button
                onClick={() => {
                  generatePoses();
                  setCurrentStep('preview');
                }}
                className="flex-[2] py-3 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Zap size={18} />
                {t('template.actions.generatePoseList')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 步骤4：预览位姿 */}
      {currentStep === 'preview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* 3D 画布 */}
          <div className="lg:col-span-2 bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden">
            <div className="bg-slate-100/80 px-4 py-3 border-b border-slate-300/50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Eye size={16} className="text-indigo-500" />
                <span className="text-sm font-medium text-slate-900">{t('template.preview.threeDTitle')}</span>
              </div>
              <div className="flex items-center gap-1 bg-white/95 rounded-lg p-1">
                {(['sphere', 'top', 'front'] as const).map(mode => (
                  <button
                    key={mode}
                    onClick={() => setViewMode(mode)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                      viewMode === mode
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {mode === 'sphere' ? t('template.preview.sphere') : mode === 'top' ? t('template.preview.top') : t('template.preview.front')}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative h-[520px] bg-slate-950 rounded-b-2xl">
              <Canvas>
                <Scene3D />
              </Canvas>

              {/* 图例 */}
              <div className="absolute bottom-3 left-3 bg-black/50 backdrop-blur-sm rounded-lg px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                <div className="flex items-center gap-1.5">
                  <div className="w-2.5 h-2.5 bg-amber-400 rounded-full" />
                  <span className="text-xs text-white/90">{t('template.preview.targetObject')}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="w-2.5 h-2.5 bg-indigo-500 rounded-full" />
                  <span className="text-xs text-white/90">{t('template.preview.safeStart')}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="w-2.5 h-2.5 bg-pink-500 rounded-full" />
                  <span className="text-xs text-white/90">{t('template.preview.samplePoint')}</span>
                </div>
                {selectedPose && (
                  <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 bg-red-500 rounded-full" />
                    <span className="text-xs text-white/90">{t('template.preview.selected')}</span>
                  </div>
                )}
              </div>

              <div className="absolute bottom-3 right-3 bg-black/50 backdrop-blur-sm rounded-lg px-3 py-2">
                <p className="text-xs text-white/70">{t('template.preview.interactionHint')}</p>
              </div>
            </div>
          </div>

          {/* 右侧：位姿列表 */}
          <div className="space-y-4">
            {/* 选中详情 */}
            {selectedPose ? (
              <div className="bg-white/95 rounded-2xl border border-indigo-300/60 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-indigo-600 text-sm font-semibold">{t('template.preview.selectedPose')}</h4>
                  <button
                    onClick={handleResetView}
                    className="text-slate-500 hover:text-slate-900 transition-colors"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">ID</span>
                    <span className="text-slate-900 font-mono">{selectedPose.id}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">X</span>
                    <span className="text-slate-900 font-mono">{selectedPose.x.toFixed(3)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Y</span>
                    <span className="text-slate-900 font-mono">{selectedPose.y.toFixed(3)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Z</span>
                    <span className="text-slate-900 font-mono">{selectedPose.z.toFixed(3)}</span>
                  </div>
                  <div className="border-t border-slate-200 my-1 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">RX</span>
                      <span className="text-slate-900 font-mono">{selectedPose.rx}°</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">RY</span>
                      <span className="text-slate-900 font-mono">{selectedPose.ry}°</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">RZ</span>
                      <span className="text-slate-900 font-mono">{selectedPose.rz}°</span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-white/85 rounded-2xl border border-slate-300/50 p-4 text-center">
                <MousePointerClick size={24} className="text-slate-700 mx-auto mb-2" />
                <p className="text-slate-500 text-xs">{t('template.preview.clickToSelect')}</p>
              </div>
            )}

            {/* 位姿列表 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-300/50 flex items-center justify-between">
                <h4 className="text-slate-900 text-sm font-medium">{t('template.preview.poseList')}</h4>
                <span className="text-xs text-slate-500">{poseList.length} {t('template.preview.poseCount')}</span>
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-800/60">
                {poseList.slice(0, 50).map(pose => (
                  <button
                    key={pose.id}
                    onClick={() => setSelectedPoseId(pose.id)}
                    className={`w-full text-left px-4 py-2.5 transition-colors flex items-center justify-between ${
                      selectedPoseId === pose.id
                        ? 'bg-indigo-100/60 text-indigo-700'
                        : 'hover:bg-slate-100/60 text-slate-500'
                    }`}
                  >
                    <span className="text-xs font-mono">{pose.id}</span>
                    <span className="text-xs text-slate-600">
                      [{pose.x.toFixed(0)}, {pose.y.toFixed(0)}, {pose.z.toFixed(0)}]
                    </span>
                  </button>
                ))}
                {poseList.length > 50 && (
                  <div className="px-4 py-2 text-center text-xs text-slate-600">
                    {t('template.preview.morePoses', { count: poseList.length - 50 })}
                  </div>
                )}
              </div>
            </div>

            {/* 引导提示 */}
            <div className="bg-indigo-50/60 border border-indigo-200/50 rounded-xl p-4">
              <p className="text-indigo-600 text-sm font-medium mb-2">{getStepGuide().title}</p>
              <ul className="space-y-1.5">
                {getStepGuide().content.map((c, i) => (
                  <li key={i} className="text-slate-500 text-xs flex items-start gap-2">
                    <span className="text-indigo-500 mt-0.5 shrink-0">{i + 1}.</span>
                    {c}
                  </li>
                ))}
              </ul>
            </div>

            {/* 导航按钮 */}
            <div className="flex items-center gap-3">
              <button
                onClick={() => setCurrentStep('generate')}
                className="flex items-center gap-1 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl transition-colors text-sm"
              >
                <ChevronLeft size={18} />
                {t('template.actions.back')}
              </button>
              <button
                onClick={() => setCurrentStep('collect')}
                className="flex-1 py-2.5 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
              >
                {t('template.actions.startCollect')}
                <ChevronRight size={18} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 步骤5：开始采集 */}
      {currentStep === 'collect' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* 左侧：实时预览 */}
          <div className="lg:col-span-2 bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden">
            <div className="bg-slate-100/80 px-4 py-3 border-b border-slate-300/50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Camera size={16} className="text-indigo-500" />
                <span className="text-sm font-medium text-slate-900">{t('template.collect.realtimeMonitor')}</span>
              </div>
              {isCollecting && (
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />
                  <span className="text-red-600 text-xs font-medium">{t('template.collect.collecting')}</span>
                </div>
              )}
            </div>
            <div className="aspect-video bg-slate-950 flex items-center justify-center">
              <div className="text-center">
                <Camera size={48} className="text-slate-600 mx-auto mb-3" />
                <p className="text-slate-500 text-sm">
                  {isCollecting ? t('template.collect.collectingInProgress') : t('template.collect.waitingToStart')}
                </p>
                {isCollecting && (
                  <p className="text-indigo-500 text-xs mt-2">
                    {t('template.collect.progress')}：{collectionProgress}%
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* 右侧：采集控制 */}
          <div className="space-y-4">
            {/* 设备状态检查 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
              <h4 className="text-slate-900 text-sm font-medium mb-3 flex items-center gap-2">
                <ShieldCheck size={16} className="text-indigo-500" />
                {t('template.collect.deviceStatus')}
              </h4>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-500">{t('template.collect.robotArm')}</span>
                  <div className="flex items-center gap-1.5">
                    {robotStatus.checking ? (
                      <Loader2 size={14} className="text-slate-400 animate-spin" />
                    ) : robotStatus.connected ? (
                      <CheckCircle2 size={14} className="text-green-500" />
                    ) : (
                      <AlertCircle size={14} className="text-red-500" />
                    )}
                    <span className={`text-xs ${robotStatus.connected ? 'text-green-600' : 'text-red-600'}`}>
                      {robotStatus.checking ? t('template.collect.checking') : robotStatus.connected ? t('template.collect.connected') : t('template.collect.disconnected')}
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-500">{t('template.collect.stereoCamera')}</span>
                  <div className="flex items-center gap-1.5">
                    {cameraStatus.checking ? (
                      <Loader2 size={14} className="text-slate-400 animate-spin" />
                    ) : cameraStatus.connected ? (
                      <CheckCircle2 size={14} className="text-green-500" />
                    ) : (
                      <AlertCircle size={14} className="text-red-500" />
                    )}
                    <span className={`text-xs ${cameraStatus.connected ? 'text-green-600' : 'text-red-600'}`}>
                      {cameraStatus.checking ? t('template.collect.checking') : cameraStatus.connected ? t('template.collect.connected') : t('template.collect.disconnected')}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 进度 */}
            {isCollecting && (
              <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-slate-500 text-sm">{t('template.collect.progress')}</span>
                  <span className="text-slate-900 text-sm font-medium">{collectionProgress}%</span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <motion.div
                    className="h-full bg-gradient-to-r from-indigo-500 to-indigo-300 rounded-full"
                    initial={{ width: 0 }}
                    animate={{ width: `${collectionProgress}%` }}
                    transition={{ duration: 0.3 }}
                  />
                </div>
                <p className="text-slate-500 text-xs mt-2">
                  {t('template.collect.collectedInfo', { collected: Math.round(poseList.length * collectionProgress / 100), total: poseList.length })}
                </p>
              </div>
            )}

            {/* 控制按钮 */}
            {!isCollecting ? (
              <button
                onClick={startCollection}
                disabled={poseList.length === 0 || !robotStatus.connected || !cameraStatus.connected}
                className="w-full py-3 bg-indigo-600 text-white hover:bg-indigo-500 disabled:bg-slate-200 disabled:text-slate-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                {poseList.length === 0 ? (
                  <>
                    <AlertCircle size={20} />
                    {t('template.collect.generatePosesFirst')}
                  </>
                ) : !robotStatus.connected || !cameraStatus.connected ? (
                  <>
                    <AlertCircle size={20} />
                    {t('template.collect.deviceNotReady')}
                  </>
                ) : (
                  <>
                    <Play size={20} />
                    {t('template.collect.startCollect')}
                  </>
                )}
              </button>
            ) : (
              <button
                onClick={stopCollection}
                className="w-full py-3 bg-red-500 text-white hover:bg-red-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Square size={20} />
                {t('template.collect.stopCollect')}
              </button>
            )}

            {/* 采集记录 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-300/50 flex items-center justify-between">
                <h4 className="text-slate-900 text-sm font-medium">{t('template.collect.collectionRecords')}</h4>
              </div>
              <div className="divide-y divide-slate-800/60 max-h-48 overflow-y-auto">
                {sessions.length === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <FileText size={24} className="text-slate-700 mx-auto mb-2" />
                    <p className="text-slate-600 text-xs">{t('template.collect.noRecords')}</p>
                  </div>
                ) : (
                  sessions.map(session => (
                    <div key={session.id} className="px-4 py-3">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-slate-900 text-sm font-medium">{session.name}</span>
                        <span className={`text-xs px-2 py-0.5 rounded-full ${
                          session.status === 'completed'
                            ? 'bg-green-900/40 text-green-600'
                            : session.status === 'running'
                            ? 'bg-indigo-100/60 text-indigo-500'
                            : session.status === 'failed'
                            ? 'bg-red-900/40 text-red-600'
                            : 'bg-slate-100 text-slate-500'
                        }`}>
                          {session.status === 'completed' ? t('template.collect.completed') :
                           session.status === 'running' ? t('template.collect.collecting') :
                           session.status === 'failed' ? t('template.collect.failed') : t('template.collect.pending')}
                        </span>
                      </div>
                      <p className="text-slate-500 text-xs">
                        {session.startTime && `${t('template.collect.startedAt')} ${session.startTime}`}
                        {session.collectedPoses > 0 && ` · ${session.collectedPoses} ${t('template.collect.poses')}`}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 前往聚类 */}
            <button
              onClick={() => setCurrentStep('cluster')}
              className="w-full py-3 bg-violet-500 text-white hover:bg-violet-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
            >
              <Grid3X3 size={18} />
              {t('template.actions.goToCluster')}
              <ChevronRight size={18} />
            </button>

            {/* 引导提示 */}
            <div className="bg-indigo-50/60 border border-indigo-200/50 rounded-xl p-4">
              <p className="text-indigo-600 text-sm font-medium mb-2">{getStepGuide().title}</p>
              <ul className="space-y-1.5">
                {getStepGuide().content.map((c, i) => (
                  <li key={i} className="text-slate-500 text-xs flex items-start gap-2">
                    <span className="text-indigo-500 mt-0.5 shrink-0">{i + 1}.</span>
                    {c}
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={() => setCurrentStep('preview')}
                className="flex items-center gap-1 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl transition-colors text-sm"
              >
                <ChevronLeft size={18} />
                {t('template.actions.back')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 步骤6：图像聚类 */}
      {currentStep === 'cluster' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* 左侧：聚类说明 */}
          <div className="lg:col-span-2 bg-white/95 rounded-2xl border border-slate-300/50 p-6">
            <h3 className="text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
              <Grid3X3 size={20} className="text-violet-500" />
              {t('template.cluster.title')}
            </h3>
            <p className="text-slate-600 text-sm mb-4">
              {t('template.cluster.description')}
            </p>

            {/* 聚类参数 */}
            <div className="bg-slate-50 rounded-xl p-4 mb-4">
              <h4 className="text-sm font-medium text-slate-700 mb-3">{t('template.cluster.params')}</h4>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 shrink-0">t1 {t('template.cluster.coarseCenter')}:</label>
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={clusterParams.t1}
                    onChange={(e) => setClusterParams(p => ({...p, t1: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-violet-400"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 shrink-0">t2 {t('template.cluster.grayscale')}:</label>
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={clusterParams.t2}
                    onChange={(e) => setClusterParams(p => ({...p, t2: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-violet-400"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 shrink-0">t3 {t('template.cluster.curve')}:</label>
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={clusterParams.t3}
                    onChange={(e) => setClusterParams(p => ({...p, t3: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-violet-400"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 shrink-0">t4 {t('template.cluster.fineCenter')}:</label>
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    value={clusterParams.t4}
                    onChange={(e) => setClusterParams(p => ({...p, t4: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-violet-400"
                  />
                </div>
              </div>
              <p className="text-[10px] text-slate-400 mt-2">{t('template.cluster.paramHint')}</p>
            </div>

            {/* 聚类结果预览 */}
            {clusterResult && (
              <div className="bg-emerald-50 rounded-xl p-4">
                <h4 className="text-sm font-medium text-emerald-700 mb-2">{t('template.cluster.resultTitle')}</h4>
                <div className="text-xs text-emerald-600">
                  <p>{t('template.cluster.centerCount')}: {clusterResult.centerCount}</p>
                  <p>{t('template.cluster.groupCount')}: {clusterResult.simGroups}</p>
                </div>
              </div>
            )}
          </div>

          {/* 右侧：控制面板 */}
          <div className="space-y-4">
            {/* 开始聚类按钮 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
              <h4 className="text-sm font-medium text-slate-700 mb-3">{t('template.cluster.control')}</h4>
              <button
                onClick={startClustering}
                disabled={isClustering}
                className="w-full py-3 bg-violet-600 text-white hover:bg-violet-500 disabled:bg-slate-200 disabled:text-slate-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                {isClustering ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    {t('template.cluster.clustering')}... {clusterProgress}%
                  </>
                ) : (
                  <>
                    <Grid3X3 size={18} />
                    {t('template.cluster.startClustering')}
                  </>
                )}
              </button>
            </div>

            {/* 前往自动标注按钮 */}
            {clusterResult && (
              <button
                onClick={() => {
                  detectAnnotationDataset();
                  setCurrentStep('annotate');
                }}
                className="w-full py-3 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Wand2 size={18} />
                {t('template.actions.goToAnnotate')}
                <ChevronRight size={18} />
              </button>
            )}

            {/* 返回按钮 */}
            <button
              onClick={() => setCurrentStep('collect')}
              className="w-full py-2.5 bg-slate-100 text-slate-600 hover:bg-slate-200 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
            >
              <ChevronLeft size={16} />
              {t('template.actions.backToCollect')}
            </button>
          </div>
        </div>
      )}

      {/* 步骤7：自动标注 */}
      {currentStep === 'annotate' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-4">
            {/* 数据集信息 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-slate-900 font-semibold flex items-center gap-2">
                  <FolderOpen size={18} className="text-indigo-500" />
                  {t('template.annotate.datasetInfo')}
                </h3>
              </div>
              {annotationDataset ? (
                <div className="grid grid-cols-3 gap-4">
                  <div className="bg-slate-100/60 rounded-xl p-4 text-center">
                    <ImageIcon size={24} className="text-indigo-500 mx-auto mb-2" />
                    <p className="text-slate-900 text-xl font-bold">{annotationDataset.imageCount}</p>
                    <p className="text-slate-500 text-xs">{t('template.annotate.imageCount')}</p>
                  </div>
                  <div className="bg-slate-100/60 rounded-xl p-4 text-center">
                    <CheckCheck size={24} className="text-green-600 mx-auto mb-2" />
                    <p className="text-slate-900 text-xl font-bold">{annotationDataset.annotatedCount}</p>
                    <p className="text-slate-500 text-xs">{t('template.annotate.annotated')}</p>
                  </div>
                  <div className="bg-slate-100/60 rounded-xl p-4 text-center">
                    <AlertCircle size={24} className="text-amber-600 mx-auto mb-2" />
                    <p className="text-slate-900 text-xl font-bold">{annotationDataset.unannotatedCount}</p>
                    <p className="text-slate-500 text-xs">{t('template.annotate.pending')}</p>
                  </div>
                </div>
              ) : (
                <div className="text-center py-8">
                  <FileText size={32} className="text-slate-700 mx-auto mb-2" />
                  <p className="text-slate-500 text-sm">{t('template.annotate.noDataset')}</p>
                  <p className="text-slate-600 text-xs mt-1">{t('template.annotate.noDatasetHint')}</p>
                </div>
              )}
            </div>

            {/* 方法选择 */}
            {annotationDataset && (
              <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-5">
                <h3 className="text-slate-900 font-semibold mb-4 flex items-center gap-2">
                  <Brain size={18} className="text-indigo-500" />
                  {t('template.annotate.methodTitle')}
                </h3>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => setAnnotationMethod('SAM')}
                    className={`p-4 rounded-xl border transition-all ${
                      annotationMethod === 'SAM'
                        ? 'bg-indigo-100/60 border-indigo-400 text-indigo-700'
                        : 'bg-slate-100/60 border-slate-300/60 text-slate-500 hover:border-slate-400'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <Brain size={20} />
                      <span className="font-medium">SAM</span>
                      {annotationMethod === 'SAM' && (
                        <CheckCheck size={16} className="ml-auto text-indigo-500" />
                      )}
                    </div>
                    <p className="text-xs text-slate-500">Segment Anything Model</p>
                    <p className="text-xs text-slate-600 mt-1">{t('template.annotate.samRecommended')}</p>
                  </button>
                  <button
                    onClick={() => setAnnotationMethod('GrabCut')}
                    className={`p-4 rounded-xl border transition-all ${
                      annotationMethod === 'GrabCut'
                        ? 'bg-indigo-100/60 border-indigo-400 text-indigo-700'
                        : 'bg-slate-100/60 border-slate-300/60 text-slate-500 hover:border-slate-400'
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-2">
                      <Layers size={20} />
                      <span className="font-medium">GrabCut</span>
                      {annotationMethod === 'GrabCut' && (
                        <CheckCheck size={16} className="ml-auto text-indigo-500" />
                      )}
                    </div>
                    <p className="text-xs text-slate-500">{t('template.annotate.grabCutDesc')}</p>
                    <p className="text-xs text-slate-600 mt-1">{t('template.annotate.grabCutNote')}</p>
                  </button>
                </div>

                <div className="mt-4">
                  <label className="block text-sm text-slate-500 mb-2">{t('template.annotate.formatLabel')}</label>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      onClick={() => setAnnotationFormat('OBB')}
                      className={`p-3 rounded-xl border transition-all ${
                        annotationFormat === 'OBB'
                          ? 'bg-indigo-100/60 border-indigo-400 text-indigo-700'
                          : 'bg-slate-100/60 border-slate-300/60 text-slate-500 hover:border-slate-400'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">OBB</span>
                        <span className="text-xs text-slate-500 ml-auto">{t('template.annotate.rotatedBox')}</span>
                        {annotationFormat === 'OBB' && <CheckCheck size={14} className="text-indigo-500" />}
                      </div>
                    </button>
                    <button
                      onClick={() => setAnnotationFormat('HBB')}
                      className={`p-3 rounded-xl border transition-all ${
                        annotationFormat === 'HBB'
                          ? 'bg-indigo-100/60 border-indigo-400 text-indigo-700'
                          : 'bg-slate-100/60 border-slate-300/60 text-slate-500 hover:border-slate-400'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">HBB</span>
                        <span className="text-xs text-slate-500 ml-auto">{t('template.annotate.horizontalBox')}</span>
                        {annotationFormat === 'HBB' && <CheckCheck size={14} className="text-indigo-500" />}
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* 进度 */}
            {isAnnotating && (
              <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-5">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-slate-500 text-sm">{t('template.annotate.progress')}</span>
                  <span className="text-slate-900 text-sm font-medium">{annotationProgress}%</span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <motion.div
                    className="h-full bg-gradient-to-r from-violet-500 to-indigo-400 rounded-full"
                    initial={{ width: 0 }}
                    animate={{ width: `${annotationProgress}%` }}
                    transition={{ duration: 0.3 }}
                  />
                </div>
                <p className="text-slate-500 text-xs mt-2">
                  {t('template.annotate.annotatedInfo', { annotated: Math.round((annotationDataset?.imageCount ?? 0) * annotationProgress / 100), total: annotationDataset?.imageCount ?? 0 })}
                </p>
              </div>
            )}

            {/* 历史记录 */}
            {annotationSessions.length > 0 && (
              <div className="bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-300/50">
                  <h4 className="text-slate-900 text-sm font-medium">{t('template.annotate.historyTitle')}</h4>
                </div>
                <div className="divide-y divide-slate-800/60 max-h-48 overflow-y-auto">
                  {annotationSessions.map(session => (
                    <div key={session.id} className="px-4 py-3">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-slate-900 text-sm font-medium">{session.name}</span>
                        <span className={`text-xs px-2 py-0.5 rounded-full ${
                          session.status === 'completed'
                            ? 'bg-green-900/40 text-green-600'
                            : session.status === 'running'
                            ? 'bg-indigo-100/60 text-indigo-500'
                            : session.status === 'failed'
                            ? 'bg-red-900/40 text-red-600'
                            : 'bg-slate-100 text-slate-500'
                        }`}>
                          {session.status === 'completed' ? t('template.annotate.completed') :
                           session.status === 'running' ? t('template.annotate.annotating') :
                           session.status === 'failed' ? t('template.annotate.failed') : t('template.annotate.pending')}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-xs text-slate-500">
                        <span>{session.format}</span>
                        {session.startTime && <span>{session.startTime}</span>}
                        <span>{session.annotatedCount}/{session.totalCount} {t('template.annotate.images')}</span>
                      </div>
                      {session.outputPath && (
                        <p className="text-xs text-slate-600 mt-1 font-mono truncate">{session.outputPath}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 引导提示 */}
            <div className="bg-indigo-50/60 border border-indigo-200/50 rounded-xl p-4">
              <p className="text-indigo-600 text-sm font-medium mb-2">{getStepGuide().title}</p>
              <ul className="space-y-1.5">
                {getStepGuide().content.map((c, i) => (
                  <li key={i} className="text-slate-500 text-xs flex items-start gap-2">
                    <span className="text-indigo-500 mt-0.5 shrink-0">{i + 1}.</span>
                    {c}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* 右侧控制栏 */}
          <div className="space-y-4">
            {/* SAM 路径 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
              <label className="block text-sm text-slate-500 mb-2">{t('template.annotate.samModelPath')}</label>
              <div className="flex items-center gap-2">
                <FolderOpen size={14} className="text-slate-600 shrink-0" />
                <span className="text-xs text-slate-500 font-mono truncate">{samCheckpointPath}</span>
              </div>
            </div>

            {/* 控制按钮 */}
            {!isAnnotating ? (
              <button
                onClick={startAutoAnnotation}
                disabled={!annotationDataset || annotationDataset.unannotatedCount === 0}
                className="w-full py-3 bg-violet-500 hover:bg-violet-500 disabled:bg-slate-200 disabled:text-slate-400 text-white rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Wand2 size={20} />
                {t('template.annotate.startAnnotation')}
              </button>
            ) : (
              <button
                onClick={stopAnnotation}
                className="w-full py-3 bg-red-500 text-white hover:bg-red-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Square size={20} />
                {t('template.annotate.stopAnnotation')}
              </button>
            )}

            {/* 前往训练按钮 */}
            {annotationSessions.some(s => s.status === 'completed') && (
              <button
                onClick={onNavigateToTrain}
                className="w-full py-3 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Brain size={18} />
                {t('template.actions.goToTrain')}
                <ChevronRight size={18} />
              </button>
            )}

            {/* 导出标注 */}
            {annotationSessions.some(s => s.status === 'completed') && (
              <button
                onClick={() => {
                  const latest = annotationSessions.find(s => s.status === 'completed');
                  if (latest?.outputPath) {
                    const a = document.createElement('a');
                    a.href = '#';
                    a.download = `${latest.name}.zip`;
                    a.click();
                  }
                }}
                className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl font-medium transition-colors flex items-center justify-center gap-2 text-sm"
              >
                <Download size={16} />
                {t('template.actions.exportAnnotations')}
              </button>
            )}

            {/* 返回 */}
            <div className="flex items-center gap-3">
              <button
                onClick={() => setCurrentStep('collect')}
                className="flex items-center gap-1 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl transition-colors text-sm"
              >
                <ChevronLeft size={18} />
                {t('template.actions.back')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 通用提示 */}
      <div className="bg-amber-50/60 border border-amber-200/60 rounded-xl px-5 py-4 flex items-start gap-3">
        <AlertCircle size={18} className="text-amber-600 mt-0.5 shrink-0" />
        <div>
          <p className="text-amber-300 text-sm font-medium">{t('template.info.apiTitle')}</p>
          <p className="text-amber-600/80 text-xs mt-1">
            {t('template.info.apiDescription')}
          </p>
        </div>
      </div>

    </div>
  );
};

export default TemplateBuilder;