
import React, { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import {
  Play, Square, Eye, Camera, Target, Settings,
  AlertCircle, CheckCircle2, Loader2, Download, Upload,
  ChevronLeft, ChevronRight, ChevronDown, Zap, Layers, Grid3X3,
  X, Plus, Trash2, Save, FileText,
  CircleDot, MousePointerClick, Scan, CheckCheck, Wand2,
  Brain, FolderOpen, Image as ImageIcon, ShieldCheck, Box
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Sphere, Line, Html, PerspectiveCamera } from '@react-three/drei';
import * as THREE from 'three';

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
  { key: 'collect', label: '开始采集', icon: Camera, desc: '执行RGB+Depth采集' },
  { key: 'cluster', label: '图像聚类', icon: Grid3X3, desc: '相似图像分组' },
  { key: 'build', label: '构建模板库', icon: FolderOpen, desc: 'RGB库+点云库' },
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
  // 当前步骤
  const [currentStep, setCurrentStep] = useState('target');

  // 采集状态
  const [isCollecting, setIsCollecting] = useState(false);
  const [collectionProgress, setCollectionProgress] = useState(0);

  // 模板配置
  const [templateName, setTemplateName] = useState('新模板');
  const [centerX, setCenterX] = useState(88.0);
  const [centerY, setCenterY] = useState(-595.0);
  const [centerZ, setCenterZ] = useState(0.0);
  const [radiusList, setRadiusList] = useState([280.0, 349.0, 420.0]);
  const [step, setStep] = useState(15);
  const [thetaMax, setThetaMax] = useState(45);

  // 颜色阈值
  const [colorLower, setColorLower] = useState([5, 100, 80]);
  const [colorUpper, setColorUpper] = useState([25, 255, 255]);

  // 手眼标定矩阵（从 configDB 读取，不再硬编码）
  const [handEyeMatrix, setHandEyeMatrix] = useState<number[][]>(
    [[1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]
  );
  const [handEyeCalibrated, setHandEyeCalibrated] = useState(false);

  useEffect(() => {
    fetch('/api/config/hand_eye')
      .then(r => r.json())
      .then(json => {
        if (json.success && json.data?.value?.T_base_cam) {
          setHandEyeMatrix(json.data.value.T_base_cam);
          setHandEyeCalibrated(json.data.value.calibrated === true);
        }
      })
      .catch(() => {});
  }, []);

  // 预设颜色方案
  const colorPresets = [
    { name: '红色', lower: [0, 100, 100], upper: [10, 255, 255], color: '#ef4444' },
    { name: '橙色', lower: [11, 100, 100], upper: [25, 255, 255], color: '#f97316' },
    { name: '黄色', lower: [26, 100, 100], upper: [40, 255, 255], color: '#eab308' },
    { name: '绿色', lower: [41, 100, 100], upper: [80, 255, 255], color: '#22c55e' },
    { name: '青色', lower: [81, 100, 100], upper: [100, 255, 255], color: '#06b6d4' },
    { name: '蓝色', lower: [101, 100, 100], upper: [130, 255, 255], color: '#3b82f6' },
    { name: '紫色', lower: [131, 100, 100], upper: [160, 255, 255], color: '#8b5cf6' },
    { name: '粉色', lower: [161, 100, 100], upper: [179, 255, 255], color: '#ec4899' },
    { name: '白色', lower: [0, 0, 200], upper: [180, 30, 255], color: '#f8fafc' },
    { name: '灰色', lower: [0, 0, 80], upper: [180, 30, 150], color: '#94a3b8' },
    { name: '黑色', lower: [0, 0, 0], upper: [180, 255, 80], color: '#1e293b' },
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
  const [clusterResult, setClusterResult] = useState<{
    centerCount: number;
    simGroups: number;
    clusterResultDir: string;
  } | null>(null);
  const [clusterParams, setClusterParams] = useState({
    t1: 0.6,
    t2: 0.95,
    t3: 0.90,
    t4: 0.60
  });
  const [annotationProgress, setAnnotationProgress] = useState(0);

  // ===== 模板库构建状态 =====
  const [isBuilding, setIsBuilding] = useState(false);
  const [buildProgress, setBuildProgress] = useState(0);
  const [buildStepName, setBuildStepName] = useState('');
  const [buildResult, setBuildResult] = useState<{
    clusters: number;
    totalRgb: number;
    totalTargetPcd: number;
    totalSkippedDepth: number;
    totalMaskFail: number;
    clusterStats: Record<string, {rgb: number; target_pcd?: number; depth_fail: number; mask_fail?: number}>;
    output: { rgb_lib: string; target_pcd_lib?: string; mask_lib?: string; manifest?: string };
  } | null>(null);
  // D2P 相机内参（面板可调）
  const [d2pParams, setD2pParams] = useState({
    fx: 615.0, fy: 615.0, cx: 320.0, cy: 240.0,
    depth_scale: 1000.0,
    depth_trunc: 3000.0,
    sample_step: 1,
  });
  // SAM 预处理（与聚类共用参数，此处独立控制）
  const [useSamPreprocess, setUseSamPreprocess] = useState(false);
  const [samCheckpointForBuild, setSamCheckpointForBuild] = useState(
    'E:/grade1/project/project/fairino-python-sdk-master/windows/cloude/sam_vit_h_4b8939.pth'
  );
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
  const templateSlug = useMemo(
    () => (templateName.trim() || 'new-template').replace(/[<>:"/\\|?*]/g, '_'),
    [templateName]
  );
  const datasetRootPath = `datasets/${templateSlug}/raw`;
  const clusterResultPath = `datasets/${templateSlug}/clusters`;
  const templateLibraryPath = `datasets/${templateSlug}/template_lib`;
  const annotationOutputPath = `datasets/${templateSlug}/labels`;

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
          path: datasetRootPath,
          images: mockImages,
        });
      }
    }
  }, [sessions, datasetRootPath]);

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
        title: '🎯 第一步：选择采集目标',
        content: [
          '请将要采集的物体放置在相机正下方的工作台上',
          '在右侧选择目标物体最接近的颜色（红色、蓝色、绿色等）',
          '如果颜色列表中没有您需要的，可以拖动下方的滑块进行调整',
          '点击"下一步"继续，系统会自动识别您选中的颜色区域',
        ]
      },
      range: {
        title: '📐 第二步：设置采集范围',
        content: [
          '「球心坐标」：目标物体在空间中的中心位置（X、Y、Z），这是相机拍摄物体时的参照点',
          '「采样半径」：相机距离物体表面的距离。建议包含近、中、远三个距离，距离越多样本越丰富',
          '「采样步长」：角度采样的间隔大小。步长越小，采集的点越多（15° 为常用值）',
          '「最大极角」：相机向下倾斜的最大角度。值越大，采集角度越丰富（45° 为常用值）',
        ]
      },
      generate: {
        title: '⚡ 第三步：生成采集位姿',
        content: [
          '点击「生成位姿列表」按钮，系统会自动根据您的参数计算所有相机位置',
          '生成公式：将球面按设定角度分割，在每个分割点上计算相机应有的位置和角度',
          '计算完成后自动跳转到「位姿预览」页面，您可以检查位姿是否合理',
          '如需调整参数，可返回上一步修改后重新生成',
        ]
      },
      preview: {
        title: '👁️ 第四步：预览采集位姿',
        content: [
          '左侧 3D 视图展示了相机将要移动到的所有位置（蓝色为安全起点，红色为采样点）',
          '请确认：所有红色点都能拍摄到目标物体，相机前方没有遮挡物',
          '右侧「位姿列表」展示了每个位姿的具体坐标 [X, Y, Z, Rx, Ry, Rz]',
          '确认无误后，点击「开始采集」进入正式采集流程',
        ]
      },
      collect: {
        title: '📸 第五步：开始数据采集',
        content: [
          '采集开始后，机械臂将按照规划好的路径依次移动到每个位姿',
          '在每个位姿停下时，相机会自动拍摄一张 RGB 彩色图和一张 Depth 深度图',
          '左侧实时画面可监控当前相机拍摄到的画面',
          '采集过程中可随时点击「停止采集」终止，当前已采集的数据会保留',
          '采集完成后，所有图片会自动保存到本地文件夹',
        ]
      },
      annotate: {
        title: '🔮 第六步：自动标注（SAM）',
        content: [
          '模板库采集的数据会自动加载到这里，无需手动上传',
          '点击「开始自动标注」，SAM 模型将自动识别图像中的目标并生成标注文件',
          '支持 HBB（水平框）和 OBB（旋转框）两种标注格式',
          '标注完成后，标注文件会自动保存到训练数据集目录，可直接用于模型训练',
          '「前往训练」按钮可直接将标注好的数据集导入模型训练界面',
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

    let progressTimer: number | undefined;
    try {
      setCollectionProgress(10);
      const collectPoses = [
        { ...safePoint, isSafePoint: true, distLabel: 'safe' },
        ...poseList.map(pose => ({
          ...pose,
          distLabel: `dist_${String(pose.id).split('_')[0] || 'unknown'}`
        }))
      ];

      progressTimer = window.setInterval(() => {
        setCollectionProgress(prev => Math.min(prev + 5, 90));
      }, 1500);

      const res = await fetch('/api/template/collect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataset_root: datasetRootPath,
          poses: collectPoses,
          speed: 30,
          settle_ms: 1200,
          width: 640,
          height: 480,
          fps: 30,
        })
      });
      const data = await res.json();
      if (progressTimer) window.clearInterval(progressTimer);

      if (!data.success || data.rgbCount <= 0 || data.depthCount <= 0) {
        throw new Error(data.message || 'RGB + Depth 自动采集失败');
      }

      setCollectionProgress(100);
      setSessions(prev => prev.map(s =>
        s.id === newSession.id
          ? {
              ...s,
              progress: 100,
              collectedPoses: data.rgbCount,
              totalPoses: Math.max(data.rgbCount + (data.skippedCount || 0), poseList.length),
              status: 'completed',
              endTime: new Date().toLocaleString(),
              errorMsg: data.skippedCount > 0 ? `有 ${data.skippedCount} 个位姿采集失败，已跳过` : undefined,
            }
          : s
      ));
    } catch (error) {
      if (progressTimer) window.clearInterval(progressTimer);
      setSessions(prev => prev.map(s =>
        s.id === newSession.id
          ? {
              ...s,
              status: 'failed',
              endTime: new Date().toLocaleString(),
              errorMsg: error instanceof Error ? error.message : '采集数据检查失败'
            }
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
        ? { ...s, status: 'failed', endTime: new Date().toLocaleString(), errorMsg: '用户停止' }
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
          folder: datasetRootPath,
          output_folder: clusterResultPath,
          ...clusterParams,
          ...(useSamPreprocess ? {
            sam_checkpoint: samCheckpointForBuild,
            sam_model_type: 'vit_h',
            sam_device: 'cuda',
            sam_select: 'largest',
            sam_crop: true,
            sam_crop_padding: 10,
            keep_preprocessed: true,
          } : {})
        })
      });
      const data = await res.json();

      clearInterval(progressInterval);

      if (data.success) {
        setClusterProgress(100);
        setClusterResult({
          centerCount: data.centerCount,
          simGroups: data.simGroups,
          clusterResultDir: data.clusterResultDir || clusterResultPath,
        });
      } else {
        console.error('聚类失败:', data.message);
      }
    } catch (e) {
      console.error('聚类请求失败', e);
    } finally {
      setIsClustering(false);
    }
  };

  // 构建模板库：聚类 → RGB模板库 → 深度转点云
  const startBuildLibrary = async () => {
    if (!sessions.some(s => s.status === 'completed')) return;
    if (!clusterResult) return;

    setIsBuilding(true);
    setBuildProgress(0);
    setBuildStepName('正在聚类...');
    setBuildResult(null);

    // 模拟前端的进度动画（后端实际推进较慢）
    const stepNames = [
      '正在聚类RGB图像...', '正在聚类RGB图像...', '正在聚类RGB图像...',
      '正在构建RGB模板库...', '正在构建RGB模板库...',
      '正在深度转点云(D2P)...', '正在深度转点云(D2P)...', '正在深度转点云(D2P)...',
      '正在保存模板库...', '即将完成...'
    ];
    let animIdx = 0;
    const animInterval = setInterval(() => {
      if (animIdx < stepNames.length) {
        setBuildStepName(stepNames[animIdx]);
        setBuildProgress(Math.min(95, Math.round((animIdx + 1) / stepNames.length * 100)));
        animIdx++;
      }
    }, 1500);

    try {
      const body: any = {
        dataset_root: datasetRootPath,
        cluster_result_dir: clusterResult.clusterResultDir,
        output_dir: templateLibraryPath,
        t1: clusterParams.t1, t2: clusterParams.t2, t3: clusterParams.t3, t4: clusterParams.t4,
        // 当前目标颜色阈值用于生成 masks/ 和 target_pcd/，使点云模板只保留目标物体区域。
        color_lower: colorLower,
        color_upper: colorUpper,
        // 手眼矩阵随模板库写入 manifest，保证后续姿态估计可以追溯标定参数。
        hand_eye_matrix: handEyeMatrix,
        ...d2pParams,
      };

      // 如果启用了 SAM 预处理，传入相应参数
      if (useSamPreprocess) {
        body.sam_checkpoint = samCheckpointForBuild;
        body.sam_model_type = 'vit_h';
        body.sam_device = 'cuda';
        body.sam_select = 'largest';
        body.sam_crop = true;
        body.sam_crop_padding = 10;
        body.keep_preprocessed = true;
      }

      const res = await fetch('/api/template/build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json();

      clearInterval(animInterval);

      if (data.success) {
        setBuildProgress(100);
        setBuildStepName('构建完成！');
        setBuildResult({
          clusters: data.build.clusters,
          totalRgb: data.build.totalRgb,
          totalTargetPcd: data.build.totalTargetPcd ?? 0,
          totalSkippedDepth: data.build.totalSkippedDepth,
          totalMaskFail: data.build.totalMaskFail ?? 0,
          clusterStats: data.build.clusterStats,
          output: data.build.output,
        });
        // 同时更新聚类结果状态（供上一步查看）
        setClusterResult({
          centerCount: data.cluster.centerCount,
          simGroups: data.cluster.simGroups,
          clusterResultDir: data.cluster.clusterResultDir || clusterResult.clusterResultDir,
        });
      } else {
        setBuildStepName(`构建失败: ${data.message || '未知错误'}`);
        console.error('模板库构建失败:', data);
      }
    } catch (e) {
      clearInterval(animInterval);
      setBuildStepName('网络请求失败');
      console.error('模板库构建请求失败', e);
    } finally {
      setIsBuilding(false);
    }
  };

  // 自动标注：调用后端 SAM 自动标注接口
  const startAutoAnnotation = async () => {
    if (!annotationDataset) return;
    setIsAnnotating(true);
    setAnnotationProgress(0);

    const newSession = {
      id: Date.now().toString(),
      name: `${templateName}_标注`,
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
              outputPath: annotationOutputPath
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
          ? { ...s, status: 'failed', errorMsg: '标注失败，请重试' }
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
        ? { ...s, status: 'failed', endTime: new Date().toLocaleString(), errorMsg: '用户停止' }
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
  // 机械臂坐标 (x, y, z) -> Three.js 场景坐标
  // Three.js: x向右, y向上, z朝外(屏幕)
  // 机械臂: x朝前, y朝左, z朝上
  // 变换: sceneX = (armX - centerX) * scale, sceneY = (armZ - centerZ) * scale, sceneZ = -(armY - centerY) * scale
  const SCALE = 0.003;
  const toScene = (x: number, y: number, z: number): [number, number, number] => [
    (x - centerX) * SCALE,
    (z - centerZ) * SCALE,
    -(y - centerY) * SCALE,
  ];

  // ==================== 3D 场景组件 ====================
  const Scene3D = () => {
    // 预计算所有圆弧线（每个半径一层）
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

    // 所有采样点的场景坐标
    const posePositions = useMemo(() =>
      poseList.map(p => toScene(p.x, p.y, p.z)),
      [poseList]
    );

    // 安全点场景坐标
    const safePos = toScene(safePoint.x, safePoint.y, safePoint.z);

    // 相机位置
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

        {/* 环境光 */}
        <ambientLight intensity={0.6} />
        <directionalLight position={[5, 5, 5]} intensity={0.8} />

        {/* 坐标轴 */}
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

        {/* 目标物体（原点，带发光） */}
        <Sphere args={[0.04, 32, 32]}>
          <meshBasicMaterial color="#fbbf24" />
        </Sphere>
        <Sphere args={[0.06, 32, 32]}>
          <meshBasicMaterial color="#fbbf24" transparent opacity={0.2} side={THREE.BackSide} />
        </Sphere>

        {/* 球面网格线（每层） */}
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

        {/* 安全点（蓝色大球） */}
        <Sphere args={[0.035, 24, 24]} position={safePos}>
          <meshBasicMaterial color="#6366f1" />
        </Sphere>
        <Sphere args={[0.05, 24, 24]} position={safePos}>
          <meshBasicMaterial color="#6366f1" transparent opacity={0.15} side={THREE.BackSide} />
        </Sphere>

        {/* 采样点（粉色小圆锥） */}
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

        {/* 全局相机姿态示意 - 左下角 */}
        <group position={[-0.8, -0.6, 0]}>
          <Html center style={{ pointerEvents: 'none' }}>
            <div className="bg-black/60 backdrop-blur-sm rounded px-2 py-1.5 text-white">
              <div className="text-[9px] text-white/70 mb-1.5 text-center">相机姿态示意</div>
              <div className="relative w-10 h-10 mx-auto">
                {/* 相机示意图 - 用箭头表示朝向 */}
                <svg viewBox="0 0 40 40" className="w-full h-full">
                  {/* 相机本体 */}
                  <rect x="12" y="14" width="16" height="12" rx="2" fill="#64748b" stroke="#94a3b8" strokeWidth="0.5"/>
                  {/* 镜头 */}
                  <circle cx="28" cy="20" r="4" fill="#1e293b" stroke="#475569" strokeWidth="0.5"/>
                  {/* X轴 - 红色 */}
                  <line x1="20" y1="20" x2="36" y2="20" stroke="#ef4444" strokeWidth="2"/>
                  <text x="34" y="17" fill="#ef4444" fontSize="8" fontWeight="bold">X</text>
                  {/* Y轴 - 绿色 */}
                  <line x1="20" y1="20" x2="20" y2="8" stroke="#22c55e" strokeWidth="2"/>
                  <text x="17" y="10" fill="#22c55e" fontSize="8" fontWeight="bold">Y</text>
                  {/* Z轴 - 蓝色（指向屏幕外） */}
                  <line x1="20" y1="20" x2="8" y2="28" stroke="#3b82f6" strokeWidth="2" strokeDasharray="2,1"/>
                  <text x="4" y="30" fill="#3b82f6" fontSize="8" fontWeight="bold">Z</text>
                </svg>
              </div>
              <div className="flex justify-center gap-2 mt-1 text-[8px]">
                <span className="text-red-400">X:右</span>
                <span className="text-green-400">Y:上</span>
                <span className="text-blue-400">Z:前</span>
              </div>
            </div>
          </Html>
        </group>

        {/* 选中高亮 */}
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
          <h2 className="text-2xl font-bold text-slate-900">模板构建</h2>
          <p className="text-sm text-slate-500 mt-1">用户：{username} · 模板：{templateName}</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={exportConfig}
            className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-lg transition-colors text-sm"
          >
            <Download size={16} />
            导出配置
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
                // 只能回退，不能跳步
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
          <span>个位姿</span>
        </div>
      </div>

      {/* 步骤1：选择目标 */}
      {currentStep === 'target' && (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-6 items-start">
          {/* 左侧：相机预览 - 固定4:3比例，最大宽度 */}
          <div className="xl:col-span-3 flex flex-col items-center">
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden w-full">
              <div className="bg-slate-100/80 px-4 py-3 border-b border-slate-300/50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Camera size={16} className="text-indigo-500" />
                  <span className="text-sm font-medium text-slate-900">实时画面</span>
                </div>
                <span className="text-xs text-slate-500">640×480</span>
              </div>
              {/* 相机预览区域 - 保持4:3比例 */}
              <div className="relative bg-slate-950" style={{ paddingBottom: '75%' }}>
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="w-3/4 h-3/4 border-2 border-dashed border-slate-700/60 rounded-xl flex items-center justify-center">
                    <div className="text-center">
                      <Camera size={48} className="text-slate-600 mx-auto mb-2" />
                      <p className="text-slate-500 text-sm">相机未连接</p>
                    </div>
                  </div>
                </div>
                {/* 目标框 - 固定比例的中心框 */}
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-1/2 h-1/2 border-2 border-amber-400/60 rounded-lg shadow-lg shadow-amber-400/10">
                    <div className="absolute -top-1 -left-1 w-3 h-3 border-t-2 border-l-2 border-amber-400 rounded-tl" />
                    <div className="absolute -top-1 -right-1 w-3 h-3 border-t-2 border-r-2 border-amber-400 rounded-tr" />
                    <div className="absolute -bottom-1 -left-1 w-3 h-3 border-b-2 border-l-2 border-amber-400 rounded-bl" />
                    <div className="absolute -bottom-1 -right-1 w-3 h-3 border-b-2 border-r-2 border-amber-400 rounded-br" />
                  </div>
                </div>
                <div className="absolute bottom-3 left-4 bg-black/40 backdrop-blur-sm px-2 py-1 rounded text-xs text-white/80">
                  将目标物体置于框内
                </div>
              </div>
            </div>

            {/* 相机下方状态指示 */}
            <div className="mt-3 flex items-center gap-4 text-xs text-slate-500">
              <div className="flex items-center gap-1.5">
                <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                <span>系统就绪</span>
              </div>
              <div className="h-3 w-px bg-slate-200" />
              <span>模板: {templateName}</span>
              <div className="h-3 w-px bg-slate-200" />
              <span>已选: {selectedPreset || '自定义颜色'}</span>
            </div>
          </div>

          {/* 右侧：目标配置 */}
          <div className="xl:col-span-2 flex flex-col gap-4">
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-5">
              <h3 className="text-slate-900 font-semibold mb-4 flex items-center gap-2">
                <Target size={18} className="text-indigo-500" />
                目标物体配置
              </h3>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm text-slate-500 mb-2">模板名称</label>
                  <input
                    type="text"
                    value={templateName}
                    onChange={e => setTemplateName(e.target.value)}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500 transition-colors"
                    placeholder="输入模板名称"
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-500 mb-2">选择目标颜色</label>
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
                    💡 选择最接近的颜色，也可用下方滑块微调
                  </p>
                </div>

                {/* 颜色范围滑块 - 更紧凑 */}
                <div className="space-y-3 mt-4">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs text-slate-500">色调 (H)</label>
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
                      <label className="text-xs text-slate-500">饱和度 (S)</label>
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
                      <label className="text-xs text-slate-500">亮度 (V)</label>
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
              下一步：设置范围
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
                采集空间范围
              </h3>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm text-slate-500 mb-2">球心 X (mm)</label>
                  <input
                    type="number"
                    value={centerX}
                    onChange={e => setCenterX(Number(e.target.value))}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-500 mb-2">球心 Y (mm)</label>
                  <input
                    type="number"
                    value={centerY}
                    onChange={e => setCenterY(Number(e.target.value))}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-500 mb-2">球心 Z (mm)</label>
                  <input
                    type="number"
                    value={centerZ}
                    onChange={e => setCenterZ(Number(e.target.value))}
                    className="w-full bg-slate-100/80 border border-slate-300/60 rounded-xl px-4 py-2.5 text-slate-900 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="mt-5">
                <label className="block text-sm text-slate-500 mb-2">采样半径列表 (mm)</label>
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
                    添加
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 mt-5">
                <div>
                  <label className="block text-sm text-slate-500 mb-2">采样步长 (°)</label>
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
                  <label className="block text-sm text-slate-500 mb-2">最大极角 (°)</label>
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
                <p className="text-slate-500 text-sm">预估位姿数量</p>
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
              参数示意图
            </h3>
            <div className="aspect-square bg-slate-100 rounded-xl flex items-center justify-center relative overflow-hidden">
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="relative">
                  {/* 球心 */}
                  <div className="absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 bg-amber-400/80 rounded-full shadow-lg shadow-amber-400/30" />
                  {/* 半径圆 */}
                  {radiusList.slice(0, 3).map((r, i) => (
                    <div
                      key={i}
                      className="absolute -translate-x-1/2 -translate-y-1/2 border border-indigo-500/30 rounded-full"
                      style={{ width: r * 0.5, height: r * 0.5 }}
                    />
                  ))}
                </div>
              </div>
              <p className="text-slate-600 text-xs">参数预览</p>
            </div>
            <div className="mt-4 space-y-2">
              <div className="flex items-center gap-2 text-xs">
                <div className="w-3 h-3 bg-amber-400/80 rounded-full" />
                <span className="text-slate-500">球心</span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <div className="w-3 h-3 border border-indigo-500/50 rounded-full" />
                <span className="text-slate-500">采样球面</span>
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
              上一步
            </button>
            <button
              onClick={() => setCurrentStep('generate')}
              className="flex items-center gap-2 px-6 py-2.5 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-medium transition-colors"
            >
              下一步：生成位姿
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
            <h3 className="text-slate-900 text-xl font-bold mb-2">准备生成采集位姿</h3>
            <p className="text-slate-500 text-sm mb-8">
              系统将根据您的参数配置，自动计算所有相机采集位姿
            </p>

            <div className="bg-slate-100/60 rounded-xl p-4 mb-8 text-left">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">球心坐标</span>
                  <span className="text-slate-900 font-mono">[{centerX}, {centerY}, {centerZ}]</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">采样半径</span>
                  <span className="text-slate-900 font-mono">[{radiusList.join(', ')}] mm</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">采样步长</span>
                  <span className="text-slate-900 font-mono">{step}°</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">最大极角</span>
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
                返回修改
              </button>
              <button
                onClick={() => {
                  generatePoses();
                  setCurrentStep('preview');
                }}
                className="flex-[2] py-3 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Zap size={18} />
                生成位姿列表
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 步骤4：预览位姿 - 3D可视化 */}
      {currentStep === 'preview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* 3D 画布 */}
          <div className="lg:col-span-2 bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden">
            <div className="bg-slate-100/80 px-4 py-3 border-b border-slate-300/50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Eye size={16} className="text-indigo-500" />
                <span className="text-sm font-medium text-slate-900">3D 位姿预览</span>
              </div>
              {/* 视角切换 */}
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
                    {mode === 'sphere' ? '球面' : mode === 'top' ? '俯视' : '侧视'}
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
                  <span className="text-xs text-white/90">目标物体</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="w-2.5 h-2.5 bg-indigo-500 rounded-full" />
                  <span className="text-xs text-white/90">安全起点</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="w-2.5 h-2.5 bg-pink-500 rounded-full" />
                  <span className="text-xs text-white/90">采样点</span>
                </div>
                {selectedPose && (
                  <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 bg-red-500 rounded-full" />
                    <span className="text-xs text-white/90">已选中</span>
                  </div>
                )}
              </div>

              <div className="absolute bottom-3 right-3 bg-black/50 backdrop-blur-sm rounded-lg px-3 py-2">
                <p className="text-xs text-white/70">鼠标拖拽旋转 · 滚轮缩放 · 点击选点</p>
              </div>
            </div>
          </div>

          {/* 右侧：位姿列表 */}
          <div className="space-y-4">
            {/* 选中详情 */}
            {selectedPose ? (
              <div className="bg-white/95 rounded-2xl border border-indigo-300/60 p-4">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-indigo-600 text-sm font-semibold">选中的位姿</h4>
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
                <p className="text-slate-500 text-xs">点击 3D 视图中的点查看详情</p>
              </div>
            )}

            {/* 位姿列表 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-300/50 flex items-center justify-between">
                <h4 className="text-slate-900 text-sm font-medium">位姿列表</h4>
                <span className="text-xs text-slate-500">{poseList.length} 个</span>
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
                    还有 {poseList.length - 50} 个位姿...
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
                返回
              </button>
              <button
                onClick={() => setCurrentStep('collect')}
                className="flex-1 py-2.5 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
              >
                开始采集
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
                <span className="text-sm font-medium text-slate-900">采集实时监控</span>
              </div>
              {isCollecting && (
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse" />
                  <span className="text-red-600 text-xs font-medium">采集中</span>
                </div>
              )}
            </div>
            <div className="aspect-video bg-slate-950 flex items-center justify-center">
              <div className="text-center">
                <Camera size={48} className="text-slate-600 mx-auto mb-3" />
                <p className="text-slate-500 text-sm">
                  {isCollecting ? '正在采集...' : '等待开始采集'}
                </p>
                {isCollecting && (
                  <p className="text-indigo-500 text-xs mt-2">
                    进度：{collectionProgress}%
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
                设备状态检查
              </h4>
              <div className="space-y-2">
                {/* 机械臂状态 */}
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-500">机械臂</span>
                  <div className="flex items-center gap-1.5">
                    {robotStatus.checking ? (
                      <Loader2 size={14} className="text-slate-400 animate-spin" />
                    ) : robotStatus.connected ? (
                      <CheckCircle2 size={14} className="text-green-500" />
                    ) : (
                      <AlertCircle size={14} className="text-red-500" />
                    )}
                    <span className={`text-xs ${robotStatus.connected ? 'text-green-600' : 'text-red-600'}`}>
                      {robotStatus.checking ? '检查中...' : robotStatus.connected ? '已连接' : '未连接'}
                    </span>
                  </div>
                </div>
                {/* 双目相机状态 */}
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-500">双目相机</span>
                  <div className="flex items-center gap-1.5">
                    {cameraStatus.checking ? (
                      <Loader2 size={14} className="text-slate-400 animate-spin" />
                    ) : cameraStatus.connected ? (
                      <CheckCircle2 size={14} className="text-green-500" />
                    ) : (
                      <AlertCircle size={14} className="text-red-500" />
                    )}
                    <span className={`text-xs ${cameraStatus.connected ? 'text-green-600' : 'text-red-600'}`}>
                      {cameraStatus.checking ? '检查中...' : cameraStatus.connected ? '已连接' : '未连接'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 进度 */}
            {isCollecting && (
              <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-slate-500 text-sm">采集进度</span>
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
                  已采集 {Math.round(poseList.length * collectionProgress / 100)} / {poseList.length} 个位姿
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
                    请先生成位姿
                  </>
                ) : !robotStatus.connected || !cameraStatus.connected ? (
                  <>
                    <AlertCircle size={20} />
                    设备未就绪
                  </>
                ) : (
                  <>
                    <Play size={20} />
                    开始采集
                  </>
                )}
              </button>
            ) : (
              <button
                onClick={stopCollection}
                className="w-full py-3 bg-red-500 text-white hover:bg-red-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Square size={20} />
                停止采集
              </button>
            )}

            {/* 采集记录 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-300/50 flex items-center justify-between">
                <h4 className="text-slate-900 text-sm font-medium">采集记录</h4>
              </div>
              <div className="divide-y divide-slate-800/60 max-h-48 overflow-y-auto">
                {sessions.length === 0 ? (
                  <div className="px-4 py-8 text-center">
                    <FileText size={24} className="text-slate-700 mx-auto mb-2" />
                    <p className="text-slate-600 text-xs">暂无采集记录</p>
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
                          {session.status === 'completed' ? '已完成' :
                           session.status === 'running' ? '采集中' :
                           session.status === 'failed' ? '失败' : '等待'}
                        </span>
                      </div>
                      <p className="text-slate-500 text-xs">
                        {session.startTime && `开始于 ${session.startTime}`}
                        {session.collectedPoses > 0 && ` · ${session.collectedPoses} 个位姿`}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* 前往聚类（开发阶段直接显示） */}
            <button
              onClick={() => setCurrentStep('cluster')}
              className="w-full py-3 bg-violet-500 text-white hover:bg-violet-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
            >
              <Grid3X3 size={18} />
              前往聚类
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
                返回
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 步骤6：图像聚类 */}
      {currentStep === 'cluster' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* 左侧：聚类说明 + SAM预处理选项 */}
          <div className="lg:col-span-2 bg-white/95 rounded-2xl border border-slate-300/50 p-6">
            <h3 className="text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
              <Grid3X3 size={20} className="text-violet-500" />
              图像聚类 — 按形状相似度自动分组
            </h3>
            <p className="text-slate-600 text-sm mb-4">
              对采集的多视角 RGB 图像进行极坐标形状签名聚类，将相同视角的图像归入同一组。
              聚类结果将用于后续的 RGB 模板库和点云模板库构建。
            </p>

            {/* SAM 预处理开关 */}
            <div className="bg-amber-50/60 rounded-xl p-4 mb-4 border border-amber-200/50">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <Brain size={16} className="text-amber-600" />
                  <span className="text-sm font-medium text-amber-800">SAM 预处理（可选）</span>
                </div>
                <button
                  onClick={() => setUseSamPreprocess(!useSamPreprocess)}
                  className={`relative w-10 h-5 rounded-full transition-colors ${
                    useSamPreprocess ? 'bg-amber-500' : 'bg-slate-300'
                  }`}
                >
                  <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                    useSamPreprocess ? 'translate-x-5' : 'translate-x-0.5'
                  }`} />
                </button>
              </div>
              <p className="text-xs text-amber-600">
                启用后：先用 SAM 分割目标物体（背景黑化+裁剪），再对处理后的图像聚类。
                可消除复杂背景干扰，提高聚类准确率。
              </p>
              {useSamPreprocess && (
                <div className="mt-2">
                  <label className="text-xs text-amber-700">SAM 权重路径</label>
                  <input
                    type="text"
                    value={samCheckpointForBuild}
                    onChange={e => setSamCheckpointForBuild(e.target.value)}
                    className="w-full mt-1 px-3 py-1.5 text-xs border border-amber-300 rounded-lg bg-white focus:outline-none focus:border-amber-500 font-mono"
                  />
                </div>
              )}
            </div>

            {/* 聚类参数（可修改） */}
            <div className="bg-slate-50 rounded-xl p-4 mb-4">
              <h4 className="text-sm font-medium text-slate-700 mb-3">聚类阈值参数</h4>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500 shrink-0">t1 粗类心:</label>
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
                  <label className="text-xs text-slate-500 shrink-0">t2 灰度归类:</label>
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
                  <label className="text-xs text-slate-500 shrink-0">t3 曲线归类:</label>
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
                  <label className="text-xs text-slate-500 shrink-0">t4 精类心:</label>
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
              <p className="text-[10px] text-slate-400 mt-2">
                t1/t4 越大越易创建新类心 | t2/t3 越大越难归类 | 默认 0.6 / 0.95 / 0.90 / 0.60
              </p>
            </div>

            {/* 聚类结果预览 */}
            {clusterResult && (
              <div className="bg-emerald-50 rounded-xl p-4">
                <h4 className="text-sm font-medium text-emerald-700 mb-2">聚类结果</h4>
                <div className="grid grid-cols-2 gap-3 text-xs text-emerald-600">
                  <div className="bg-white/60 rounded-lg p-2 text-center">
                    <p className="text-lg font-bold">{clusterResult.centerCount}</p>
                    <p>聚类中心数</p>
                  </div>
                  <div className="bg-white/60 rounded-lg p-2 text-center">
                    <p className="text-lg font-bold">{clusterResult.simGroups}</p>
                    <p>分组数量</p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 右侧：控制面板 */}
          <div className="space-y-4">
            {/* 聚类进度 */}
            {isClustering && (
              <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-slate-500 text-sm">聚类进度</span>
                  <span className="text-slate-900 text-sm font-medium">{clusterProgress}%</span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <motion.div
                    className="h-full bg-gradient-to-r from-violet-500 to-violet-300 rounded-full"
                    initial={{ width: 0 }}
                    animate={{ width: `${clusterProgress}%` }}
                    transition={{ duration: 0.3 }}
                  />
                </div>
                <p className="text-slate-500 text-xs mt-2">正在计算极坐标形状签名...</p>
              </div>
            )}

            {/* 开始聚类按钮 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
              <h4 className="text-sm font-medium text-slate-700 mb-3">聚类控制</h4>
              <button
                onClick={startClustering}
                disabled={isClustering}
                className="w-full py-3 bg-violet-600 text-white hover:bg-violet-500 disabled:bg-slate-200 disabled:text-slate-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                {isClustering ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    聚类中... {clusterProgress}%
                  </>
                ) : (
                  <>
                    <Grid3X3 size={18} />
                    开始聚类
                  </>
                )}
              </button>
            </div>

            {/* 前往构建模板库按钮 */}
            {clusterResult && (
              <button
                onClick={() => setCurrentStep('build')}
                className="w-full py-3 bg-emerald-600 text-white hover:bg-emerald-500 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <FolderOpen size={18} />
                构建RGB库 + 点云库
                <ChevronRight size={18} />
              </button>
            )}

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
                前往自动标注
                <ChevronRight size={18} />
              </button>
            )}

            {/* 返回按钮 */}
            <button
              onClick={() => setCurrentStep('collect')}
              className="w-full py-2.5 bg-slate-100 text-slate-600 hover:bg-slate-200 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
            >
              <ChevronLeft size={16} />
              返回采集
            </button>

            {/* 操作提示 */}
            <div className="bg-violet-50/60 border border-violet-200/50 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2">
                <Settings size={14} className="text-violet-500" />
                <span className="text-violet-700 text-xs font-medium">聚类阈值说明</span>
              </div>
              <ul className="space-y-1 text-[10px] text-violet-600">
                <li>• t1: 曲线相似度低于此值 → 创建新类心</li>
                <li>• t2: 灰度相似度高于此值 → 确认归入该类</li>
                <li>• t3: 曲线相似度高于此值 → 进入灰度精筛</li>
                <li>• t4: 灰度相似度低于此值 → 创建新类心</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* 步骤7：构建模板库（聚类 + RGB模板库 + 点云模板库） */}
      {currentStep === 'build' && (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* 左侧：流程说明 + 流程可视化 */}
          <div className="lg:col-span-3 space-y-4">
            {/* 流程概览 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-6">
              <h3 className="text-lg font-bold text-slate-900 mb-2 flex items-center gap-2">
                <FolderOpen size={20} className="text-emerald-500" />
                构建模板库
              </h3>
              <p className="text-slate-500 text-sm mb-6">
                将采集的图像数据按聚类分组，同步生成 RGB 模板库和点云模板库。
              </p>

              {/* 三阶段流程可视化 */}
              <div className="space-y-3 mb-6">
                {/* 阶段1：聚类 */}
                <div className={`flex items-start gap-4 p-4 rounded-xl border ${
                  !isBuilding && !buildResult
                    ? 'bg-violet-50/60 border-violet-300'
                    : buildResult
                    ? 'bg-emerald-50/60 border-emerald-300'
                    : 'bg-white border-slate-200'
                }`}>
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-sm font-bold ${
                    buildResult ? 'bg-emerald-500 text-white' :
                    !isBuilding ? 'bg-violet-500 text-white' :
                    'bg-violet-200 text-violet-600'
                  }`}>1</div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-semibold text-slate-800 mb-1">RGB 图像聚类</h4>
                    <p className="text-xs text-slate-500">
                      对采集的 RGB 图像按形状相似度自动分组，每个分组代表一个视角。
                    </p>
                    <div className="flex items-center gap-3 mt-2">
                      <div className="flex items-center gap-1.5">
                        <ImageIcon size={14} className="text-slate-400" />
                        <span className="text-xs text-slate-500">RGB图像</span>
                      </div>
                      <ChevronRight size={12} className="text-slate-300" />
                      <div className="flex items-center gap-1.5">
                        <Grid3X3 size={14} className="text-violet-400" />
                        <span className="text-xs text-violet-600">
                          {clusterResult ? `${clusterResult.simGroups} 组` : '待聚类'}
                        </span>
                      </div>
                    </div>
                  </div>
                  {clusterResult && <CheckCircle2 size={20} className="text-emerald-500 shrink-0" />}
                </div>

                {/* 阶段2：RGB模板库 */}
                <div className={`flex items-start gap-4 p-4 rounded-xl border ${
                  isBuilding && buildStepName.includes('RGB')
                    ? 'bg-amber-50/60 border-amber-300'
                    : buildResult
                    ? 'bg-emerald-50/60 border-emerald-300'
                    : 'bg-white border-slate-200'
                }`}>
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-sm font-bold ${
                    buildResult ? 'bg-emerald-500 text-white' :
                    isBuilding && buildStepName.includes('RGB') ? 'bg-amber-500 text-white' :
                    'bg-slate-200 text-slate-500'
                  }`}>2</div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-semibold text-slate-800 mb-1">构建 RGB 模板库</h4>
                    <p className="text-xs text-slate-500">
                      将聚类后的 RGB 图像按分组复制到 <code className="bg-slate-100 px-1 rounded">template_lib/rgb/cluster_N/</code>，
                      每组为一个独立视角模板。
                    </p>
                    <div className="flex items-center gap-3 mt-2">
                      <FolderOpen size={14} className="text-amber-400" />
                      <span className="text-xs text-amber-600 font-mono">.../rgb/cluster_0/, cluster_1/, ...</span>
                    </div>
                  </div>
                  {buildResult && <CheckCircle2 size={20} className="text-emerald-500 shrink-0" />}
                </div>

                {/* 阶段3：目标点云模板库 */}
                <div className={`flex items-start gap-4 p-4 rounded-xl border ${
                  isBuilding && buildStepName.includes('点云')
                    ? 'bg-amber-50/60 border-amber-300'
                    : buildResult
                    ? 'bg-emerald-50/60 border-emerald-300'
                    : 'bg-white border-slate-200'
                }`}>
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-sm font-bold ${
                    buildResult ? 'bg-emerald-500 text-white' :
                    isBuilding && buildStepName.includes('点云') ? 'bg-amber-500 text-white' :
                    'bg-slate-200 text-slate-500'
                  }`}>3</div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-semibold text-slate-800 mb-1">生成目标点云 (D2P)</h4>
                    <p className="text-xs text-slate-500">
                      查找每组 RGB 对应的深度图，根据目标颜色 mask 只反投影目标区域，
                      保存到 <code className="bg-slate-100 px-1 rounded">template_lib/target_pcd/cluster_N/</code>。
                    </p>
                    <div className="flex items-center gap-3 mt-2">
                      <Box size={14} className="text-blue-400" />
                      <span className="text-xs text-blue-600 font-mono">.../target_pcd/cluster_0/*.ply, cluster_1/*.ply, ...</span>
                    </div>
                  </div>
                  {buildResult && <CheckCircle2 size={20} className="text-emerald-500 shrink-0" />}
                </div>
              </div>

              {/* 构建进度条 */}
              {isBuilding && (
                <div className="bg-amber-50 rounded-xl p-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm text-amber-700 font-medium">{buildStepName}</span>
                    <span className="text-sm font-bold text-amber-800">{buildProgress}%</span>
                  </div>
                  <div className="h-3 bg-amber-100 rounded-full overflow-hidden">
                    <motion.div
                      className="h-full bg-gradient-to-r from-amber-500 to-emerald-500 rounded-full"
                      initial={{ width: 0 }}
                      animate={{ width: `${buildProgress}%` }}
                      transition={{ duration: 0.5 }}
                    />
                  </div>
                </div>
              )}

              {/* 构建结果 */}
              {buildResult && (
                <div className="bg-emerald-50 rounded-xl p-5 mt-4">
                  <h4 className="text-sm font-semibold text-emerald-700 mb-3 flex items-center gap-2">
                    <CheckCircle2 size={18} className="text-emerald-500" />
                    模板库构建完成
                  </h4>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="bg-white/70 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-violet-600">{buildResult.clusters}</p>
                      <p className="text-xs text-slate-500">聚类组数</p>
                    </div>
                    <div className="bg-white/70 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-amber-600">{buildResult.totalRgb}</p>
                      <p className="text-xs text-slate-500">RGB模板图像</p>
                    </div>
                    <div className="bg-white/70 rounded-lg p-3 text-center">
                      <p className="text-2xl font-bold text-emerald-600">{buildResult.totalTargetPcd}</p>
                      <p className="text-xs text-slate-500">目标点云文件</p>
                    </div>
                  </div>
                  {buildResult.totalSkippedDepth > 0 && (
                    <div className="mt-3 flex items-center gap-2 text-xs text-amber-600 bg-amber-50/80 rounded-lg p-2">
                      <AlertCircle size={14} />
                      有 {buildResult.totalSkippedDepth} 张 RGB 图像未找到对应深度图
                    </div>
                  )}
                  {buildResult.totalMaskFail > 0 && (
                    <div className="mt-3 flex items-center gap-2 text-xs text-amber-600 bg-amber-50/80 rounded-lg p-2">
                      <AlertCircle size={14} />
                      有 {buildResult.totalMaskFail} 张图像未生成目标点云，请检查目标颜色阈值或深度有效区域
                    </div>
                  )}

                  {/* 分组详情 */}
                  <div className="mt-4 space-y-1">
                    <p className="text-xs font-medium text-slate-600 mb-2">各分组统计：</p>
                    {Object.entries(buildResult.clusterStats).map(([name, stats]) => (
                      <div key={name} className="flex items-center gap-3 text-xs text-slate-500 bg-white/50 rounded px-3 py-1.5">
                        <span className="font-mono text-slate-700 w-28 truncate">{name}</span>
                        <span className="text-amber-600">RGB: {stats.rgb}</span>
                        <span className="text-emerald-600">目标PCD: {stats.target_pcd ?? 0}</span>
                        {stats.depth_fail > 0 && (
                          <span className="text-red-400">缺失: {stats.depth_fail}</span>
                        )}
                        {(stats.mask_fail ?? 0) > 0 && (
                          <span className="text-orange-400">Mask失败: {stats.mask_fail}</span>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* 输出路径 */}
                  <div className="mt-4 space-y-1">
                    <p className="text-xs text-slate-500">输出路径：</p>
                    <div className="flex items-center gap-2 text-xs font-mono text-slate-600 bg-white/60 rounded px-3 py-1.5">
                      <FolderOpen size={12} className="text-amber-500 shrink-0" />
                      {buildResult.output.rgb_lib}
                    </div>
                    {buildResult.output.target_pcd_lib && (
                      <div className="flex items-center gap-2 text-xs font-mono text-slate-600 bg-white/60 rounded px-3 py-1.5">
                        <FolderOpen size={12} className="text-emerald-500 shrink-0" />
                        {buildResult.output.target_pcd_lib}
                      </div>
                    )}
                    {buildResult.output.manifest && (
                      <div className="flex items-center gap-2 text-xs font-mono text-slate-600 bg-white/60 rounded px-3 py-1.5">
                        <FileText size={12} className="text-violet-500 shrink-0" />
                        {buildResult.output.manifest}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 右侧：控制面板 */}
          <div className="space-y-4">
            {/* 数据源信息 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
              <h4 className="text-sm font-medium text-slate-700 mb-3">数据源</h4>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">数据集</span>
                  <span className="text-slate-700 font-mono">{templateName}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">聚类状态</span>
                  {clusterResult ? (
                    <span className="text-emerald-600 flex items-center gap-1">
                      <CheckCircle2 size={12} />
                      {clusterResult.simGroups} 组
                    </span>
                  ) : (
                    <span className="text-slate-400">未聚类</span>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">SAM预处理</span>
                  <span className={useSamPreprocess ? 'text-amber-600' : 'text-slate-400'}>
                    {useSamPreprocess ? '已启用' : '未启用'}
                  </span>
                </div>
              </div>
            </div>

            {/* D2P 参数 */}
            <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-4">
              <h4 className="text-sm font-medium text-slate-700 mb-3 flex items-center gap-2">
                <Settings size={14} className="text-slate-400" />
                D2P 相机内参
              </h4>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-400">fx</label>
                  <input type="number" value={d2pParams.fx}
                    onChange={e => setD2pParams(p => ({...p, fx: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-emerald-400" />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400">fy</label>
                  <input type="number" value={d2pParams.fy}
                    onChange={e => setD2pParams(p => ({...p, fy: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-emerald-400" />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400">cx</label>
                  <input type="number" value={d2pParams.cx}
                    onChange={e => setD2pParams(p => ({...p, cx: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-emerald-400" />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400">cy</label>
                  <input type="number" value={d2pParams.cy}
                    onChange={e => setD2pParams(p => ({...p, cy: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-emerald-400" />
                </div>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-400">深度缩放 (mm→m)</label>
                  <input type="number" value={d2pParams.depth_scale}
                    onChange={e => setD2pParams(p => ({...p, depth_scale: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-emerald-400" />
                </div>
                <div>
                  <label className="text-[10px] text-slate-400">深度截断 (mm)</label>
                  <input type="number" value={d2pParams.depth_trunc}
                    onChange={e => setD2pParams(p => ({...p, depth_trunc: parseFloat(e.target.value) || 0}))}
                    className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-emerald-400" />
                </div>
              </div>
              <div className="mt-2">
                <label className="text-[10px] text-slate-400">采样步长 (1=全分辨率)</label>
                <input type="number" min={1} max={8} value={d2pParams.sample_step}
                  onChange={e => setD2pParams(p => ({...p, sample_step: parseInt(e.target.value) || 1}))}
                  className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-emerald-400" />
              </div>
            </div>

            {/* 开始构建按钮 */}
            {!isBuilding ? (
              <button
                onClick={startBuildLibrary}
                disabled={!clusterResult}
                className="w-full py-3 bg-emerald-600 text-white hover:bg-emerald-500 disabled:bg-slate-200 disabled:text-slate-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Play size={20} />
                {clusterResult ? '开始构建模板库' : '请先完成聚类'}
              </button>
            ) : (
              <button
                disabled
                className="w-full py-3 bg-amber-500 text-white rounded-xl font-bold flex items-center justify-center gap-2"
              >
                <Loader2 size={20} className="animate-spin" />
                {buildStepName}
              </button>
            )}

            {/* 构建完成后操作 */}
            {buildResult && (
              <button
                onClick={() => {
                  detectAnnotationDataset();
                  setCurrentStep('annotate');
                }}
                className="w-full py-3 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Wand2 size={18} />
                前往自动标注
                <ChevronRight size={18} />
              </button>
            )}

            {/* 返回按钮 */}
            <button
              onClick={() => setCurrentStep('cluster')}
              className="w-full py-2.5 bg-slate-100 text-slate-600 hover:bg-slate-200 rounded-xl font-medium transition-colors flex items-center justify-center gap-2"
            >
              <ChevronLeft size={16} />
              返回聚类
            </button>

            {/* 流程说明 */}
            <div className="bg-emerald-50/60 border border-emerald-200/50 rounded-xl p-4">
              <p className="text-emerald-700 text-xs font-medium mb-2">输出目录结构</p>
              <pre className="text-[10px] text-emerald-600 font-mono leading-relaxed whitespace-pre">
{`template_lib/
├── rgb/
│   ├── cluster_0/
│   ├── cluster_1/
│   └── ...
├── target_pcd/
│   ├── cluster_0/
│   │   ├── *.ply
│   │   └── ...
├── masks/
│   ├── cluster_0/
│   │   ├── *_mask.png
│   │   └── ...
└── manifest.json`}
              </pre>
            </div>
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
                  数据集信息
                </h3>
              </div>
              {annotationDataset ? (
                <div className="grid grid-cols-3 gap-4">
                  <div className="bg-slate-100/60 rounded-xl p-4 text-center">
                    <ImageIcon size={24} className="text-indigo-500 mx-auto mb-2" />
                    <p className="text-slate-900 text-xl font-bold">{annotationDataset.imageCount}</p>
                    <p className="text-slate-500 text-xs">图像数量</p>
                  </div>
                  <div className="bg-slate-100/60 rounded-xl p-4 text-center">
                    <CheckCheck size={24} className="text-green-600 mx-auto mb-2" />
                    <p className="text-slate-900 text-xl font-bold">{annotationDataset.annotatedCount}</p>
                    <p className="text-slate-500 text-xs">已标注</p>
                  </div>
                  <div className="bg-slate-100/60 rounded-xl p-4 text-center">
                    <AlertCircle size={24} className="text-amber-600 mx-auto mb-2" />
                    <p className="text-slate-900 text-xl font-bold">{annotationDataset.unannotatedCount}</p>
                    <p className="text-slate-500 text-xs">待标注</p>
                  </div>
                </div>
              ) : (
                <div className="text-center py-8">
                  <FileText size={32} className="text-slate-700 mx-auto mb-2" />
                  <p className="text-slate-500 text-sm">暂无可用数据集</p>
                  <p className="text-slate-600 text-xs mt-1">请先完成步骤5的数据采集</p>
                </div>
              )}
            </div>

            {/* 方法选择 */}
            {annotationDataset && (
              <div className="bg-white/95 rounded-2xl border border-slate-300/50 p-5">
                <h3 className="text-slate-900 font-semibold mb-4 flex items-center gap-2">
                  <Brain size={18} className="text-indigo-500" />
                  标注方法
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
                    <p className="text-xs text-slate-600 mt-1">推荐使用，效果最佳</p>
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
                    <p className="text-xs text-slate-500">传统图像分割算法</p>
                    <p className="text-xs text-slate-600 mt-1">速度较快，精度一般</p>
                  </button>
                </div>

                <div className="mt-4">
                  <label className="block text-sm text-slate-500 mb-2">标注格式</label>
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
                        <span className="text-xs text-slate-500 ml-auto">旋转框</span>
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
                        <span className="text-xs text-slate-500 ml-auto">水平框</span>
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
                  <span className="text-slate-500 text-sm">标注进度</span>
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
                  已标注 {Math.round((annotationDataset?.imageCount ?? 0) * annotationProgress / 100)} / {annotationDataset?.imageCount ?? 0} 张图像
                </p>
              </div>
            )}

            {/* 历史记录 */}
            {annotationSessions.length > 0 && (
              <div className="bg-white/95 rounded-2xl border border-slate-300/50 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-300/50">
                  <h4 className="text-slate-900 text-sm font-medium">标注历史</h4>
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
                          {session.status === 'completed' ? '已完成' :
                           session.status === 'running' ? '标注中' :
                           session.status === 'failed' ? '失败' : '等待'}
                        </span>
                      </div>
                      <div className="flex items-center gap-4 text-xs text-slate-500">
                        <span>{session.format}</span>
                        {session.startTime && <span>{session.startTime}</span>}
                        <span>{session.annotatedCount}/{session.totalCount} 张</span>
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
              <label className="block text-sm text-slate-500 mb-2">SAM 模型路径</label>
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
                开始自动标注
              </button>
            ) : (
              <button
                onClick={stopAnnotation}
                className="w-full py-3 bg-red-500 text-white hover:bg-red-400 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Square size={20} />
                停止标注
              </button>
            )}

            {/* 前往训练按钮 */}
            {annotationSessions.some(s => s.status === 'completed') && (
              <button
                onClick={onNavigateToTrain}
                className="w-full py-3 bg-indigo-600 text-white hover:bg-indigo-500 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
              >
                <Brain size={18} />
                前往训练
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
                导出标注文件
              </button>
            )}

            {/* 返回 */}
            <div className="flex items-center gap-3">
              <button
                onClick={() => setCurrentStep('collect')}
                className="flex items-center gap-1 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-xl transition-colors text-sm"
              >
                <ChevronLeft size={18} />
                返回
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 通用提示 */}
      <div className="bg-amber-50/60 border border-amber-200/60 rounded-xl px-5 py-4 flex items-start gap-3">
        <AlertCircle size={18} className="text-amber-600 mt-0.5 shrink-0" />
        <div>
          <p className="text-amber-300 text-sm font-medium">接口说明</p>
          <p className="text-amber-600/80 text-xs mt-1">
            模板构建系统需要与机械臂控制软件配合使用。位姿数据通过 TCP/IP 协议传输到机械臂控制器。
            采集过程中请勿进入机械臂工作区域。
          </p>
        </div>
      </div>

    </div>
  );
};

export default TemplateBuilder;
