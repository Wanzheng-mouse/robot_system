/**
 * 相机类型共享定义（阶段 3 引入）
 *
 * 设计目标：
 *   - 统一前后端"一台相机"的抽象：CameraSource
 *   - 区分直连（browser-webcam）和后端（opencv-webcam / realsense / orbbec / hikrobot / processed）
 *   - 21 关键词黑名单从 MonitorView.tsx 迁出（避免组件膨胀）
 *   - 工具函数 isVirtualCamera() / getDirectConnectCapable() 给前端复用
 *
 * 向后兼容：
 *   - 通过 types.ts 顶层 re-export 所有符号
 *   - 老用法（'webcam' | 'realsense'）仍可继续使用
 *   - 新 CameraSourceType 是超集，老 type 是其子集
 */

/** 相机类型字符串字面量联合（前后端共用的"类型"） */
export type CameraSourceType =
  | 'browser-webcam'   // 浏览器原生 getUserMedia 直连
  | 'opencv-webcam'    // Python OpenCV 后端采集
  | 'realsense'        // Python pyrealsense2 后端采集
  | 'orbbec'           // 阶段 5+ 预留
  | 'hikrobot'         // 阶段 5+ 预留
  | 'processed';       // 算法处理后画面

/** 渲染模式选择（用户选择） */
export type CameraMode = 'direct' | 'backend';

/**
 * 单台相机的完整抽象（阶段 3 重构目标）
 *
 * 直连 / 后端共用同一 CameraSource；具体走哪条链路由组件根据 mode 决定：
 *   - mode === 'direct' && type === 'browser-webcam' → <BrowserCameraView deviceId>
 *   - mode === 'backend' && type === 'opencv-webcam' → <CameraStreamV2 opencvIndex>
 *   - mode === 'backend' && type === 'realsense'     → <CameraStreamV2 serial stream>
 */
export interface CameraSource {
  /** 类型字符串 */
  type: CameraSourceType;
  /** 显示名（来自 enumerateDevices label 或 OpenCV name） */
  label: string;
  /** 浏览器 deviceId（browser-webcam 必有） */
  deviceId?: string;
  /** Python OpenCV 相机索引（opencv-webcam 必有） */
  opencvIndex?: number;
  /** RealSense 序列号（realsense 必有） */
  serial?: string;
  /**
   * 是否用户主动绑定
   *   - true  = 来自后端 SQLite camera_bindings 表，explicit 绑定
   *   - false = 启发式匹配（name.includes），未持久化
   */
  boundByUser: boolean;
}

/**
 * 已知虚拟相机关键词（从 MonitorView.tsx:421-444 迁移）
 *
 * 用途：过滤第三方软件虚拟相机（OBS / ToDesk / Zoom 虚拟背景等），
 *       避免它们出现在 availableCameras 列表。
 *
 * 共 21 个关键词；顺序无意义。
 */
export const VIRTUAL_CAMERA_PATTERNS: readonly string[] = [
  'todesk',           // ToDesk 虚拟相机
  'obs',              // OBS 虚拟相机
  'virtual camera',   // 通用虚拟相机
  'virtual webcam',   // 通用虚拟摄像头
  'screen capture',   // 屏幕捕获
  'screen recorder',  // 屏幕录制
  'camtasia',         // Camtasia 虚拟相机
  'zoom',             // Zoom 虚拟背景相机
  'teams',            // Teams 虚拟背景相机
  'skype',            // Skype 虚拟相机
  'google meet',      // Google Meet 虚拟相机
  'webex',            // Webex 虚拟相机
  'duet display',     // Duet Display 虚拟相机
  'spacedesk',        // Spacedesk 虚拟显示器
  'iVCam',            // iVCam 虚拟相机
  'epoccam',          // EpocCam 虚拟相机
  'droidcam',         // DroidCam 虚拟相机
  'nDI',              // NewTek NDI 虚拟相机
  'v4l2',             // Linux V4L2 虚拟设备
  'loopback',         // macOS Camera Loopback
  'blackhole',        // macOS BlackHole 虚拟设备
] as const;

/**
 * 判定一台浏览器枚举出来的设备是否是"虚拟相机"（应过滤）
 *
 * 双重判定（与原 MonitorView.tsx:447-458 完全一致）：
 *   1. deviceId 含 virtual/todesk/obs 关键词
 *   2. label 含 VIRTUAL_CAMERA_PATTERNS 任意关键词
 *
 * @param label   设备 label（来自 enumerateDevices）
 * @param deviceId 设备 deviceId（来自 enumerateDevices）
 * @returns true = 应过滤；false = 应保留
 */
export function isVirtualCamera(label: string, deviceId: string): boolean {
  const lowerLabel = (label || '').toLowerCase();
  const lowerId = (deviceId || '').toLowerCase();

  // 判定 1：deviceId 含已知虚拟相机特征
  if (
    lowerId.includes('virtual') ||
    lowerId.includes('todesk') ||
    lowerId.includes('obs')
  ) {
    return true;
  }

  // 判定 2：label 含 21 关键词任意一个
  return VIRTUAL_CAMERA_PATTERNS.some((pattern) => lowerLabel.includes(pattern));
}

/**
 * 判定该 type 的相机是否"支持浏览器直连"
 *
 * 直连条件：type 是 browser-webcam 或 opencv-webcam
 *   - browser-webcam：直接 getUserMedia
 *   - opencv-webcam：双模式支持（直连走 getUserMedia，后端走 Python OpenCV）
 *
 * 不支持直连：realsense / orbbec / hikrobot（必须走后端 SDK）
 * 不支持直连：processed（无源设备，是后端算法处理结果）
 */
export function getDirectConnectCapable(type: CameraSourceType): boolean {
  return type === 'browser-webcam' || type === 'opencv-webcam';
}

/**
 * 映射 CameraSourceType → CameraStreamV2.cameraType 字符串
 *
 * CameraStreamV2 的 cameraType 是阶段 1/2 既有的字面量：
 *   - 'webcam'   ↔ opencv-webcam
 *   - 'realsense' ↔ realsense
 *
 * 阶段 3 需把后端渲染的 source.type 转换为 CameraStreamV2 接受的字面量。
 *
 * @param type CameraSourceType
 * @returns CameraStreamV2 接受的 cameraType；不支持后端渲染的 type 返回 undefined
 */
export function toCameraStreamV2Type(
  type: CameraSourceType
): 'webcam' | 'realsense' | undefined {
  switch (type) {
    case 'opencv-webcam':
      return 'webcam';
    case 'realsense':
      return 'realsense';
    default:
      // browser-webcam / orbbec / hikrobot / processed 走其他渲染路径
      return undefined;
  }
}

/**
 * 构造 CameraSource 的工厂函数（带默认值）
 *
 * 减少使用方样板代码。
 */
export function makeCameraSource(
  partial: Omit<CameraSource, 'boundByUser'> & { boundByUser?: boolean }
): CameraSource {
  return {
    boundByUser: false,
    ...partial,
  };
}
