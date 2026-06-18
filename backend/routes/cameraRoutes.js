/**
 * 相机相关 REST API
 *
 * 阶段 1 重构：
 *   - GET /api/cameras 改用 deviceRegistry（15s 内存缓存）
 *   - POST /api/cameras/release 主动释放 worker（用户反馈：HTTP 兜底接口）
 *   - GET /api/cameras/status 调试用：列出当前所有 worker 状态
 *
 * 阶段 3 引入：deviceId ↔ opencvIndex 绑定接口
 *   - GET    /api/cameras/binding              列出全部 binding
 *   - POST   /api/cameras/binding              upsert 一条 binding
 *   - DELETE /api/cameras/binding/:deviceId    物理删除一条 binding
 *   - POST   /api/cameras/binding/lookup       按 deviceId 查 binding
 *   - GET    /api/cameras?withBindings=1       合并 binding 字段的相机列表（阶段 3.3 集成用）
 */

import { Router } from 'express';
import { cameraService } from '../services/cameraService.ts';
import { bindingRegistry } from '../camera/bindingRegistry.ts';
import { requireAuth, requireAdmin } from '../middleware/auth.js';

const router = Router();

/**
 * GET /api/cameras
 * 获取系统可用相机列表（通过 OpenCV + pyrealsense2 枚举）
 *
 * 阶段 1：使用 deviceRegistry 内存缓存（TTL 15s）
 *   - 二次响应 < 1ms
 *   - 频繁切页不重复 spawn Python
 */
router.get('/cameras', requireAuth, async (req, res) => {
  try {
    const withBindings = req.query.withBindings === '1' || req.query.withBindings === 'true';

    if (withBindings) {
      // 阶段 3 扩展：合并 bindingRegistry 字段
      // 旧字段（index/name/type/info）保持 100% 兼容，新增字段追加在末尾
      const cameras = await cameraService.listCamerasWithBindings();
      res.json({ success: true, cameras });
      return;
    }

    const entries = await cameraService.getDeviceRegistry().list();
    // 转换格式：去掉 cachedAt 字段，对前端保持原有格式
    const cameras = entries.map((cam) => ({
      index: cam.index,
      name: cam.name,
      type: cam.type,
      info: cam.info,
    }));
    res.json({ success: true, cameras });
  } catch (err) {
    console.error('[CameraRoutes] 枚举相机失败:', err.message);
    res.json({ success: false, cameras: [], error: err.message });
  }
});

/**
 * POST /api/cameras/release
 * 主动释放指定 worker（HTTP 兜底接口；主流程是 WS close handler）
 *
 * Body: { type: "webcam" | "realsense", index?: number, serial?: string }
 * Response reason 字段:
 *   - "released" - 成功
 *   - "already_releasing" - 正在释放中
 *   - "active_clients_exist" - 仍有客户端在用（409 Conflict）
 *   - "worker_not_found" - 找不到 worker（404）
 *   - "missing_params" - 参数缺失（400）
 */
router.post('/cameras/release', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { type, index, serial } = req.body || {};
    const result = await cameraService.releaseWorker({ type, index, serial });

    // 映射 reason 到 HTTP 状态
    let httpStatus = 200;
    if (result.reason === 'active_clients_exist') httpStatus = 409;
    else if (result.reason === 'worker_not_found') httpStatus = 404;
    else if (result.reason === 'missing_params') httpStatus = 400;

    res.status(httpStatus).json(result);
  } catch (err) {
    console.error('[CameraRoutes] release failed:', err.message);
    res.status(500).json({ success: false, reason: 'internal_error', error: err.message });
  }
});

/**
 * GET /api/cameras/status
 * 调试用：列出当前所有 worker 状态
 *   - key: workerKey
 *   - activeClients: 当前客户端数
 *   - workerType: webcam / realsense / 等
 */
router.get('/cameras/status', requireAuth, (req, res) => {
  try {
    const status = cameraService.getWorkerStatus();
    res.json({ success: true, workers: status });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================================
// 阶段 3 引入：deviceId ↔ opencvIndex 绑定接口
// ============================================================================

/**
 * GET /api/cameras/binding
 * 列出全部 binding（用于调试 + 前端 fallback）
 *
 * Response: { success: true, bindings: BindingEntry[] }
 */
router.get('/cameras/binding', requireAuth, (req, res) => {
  try {
    const bindings = bindingRegistry.list();
    res.json({ success: true, bindings });
  } catch (err) {
    console.error('[CameraRoutes] GET binding failed:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/cameras/binding
 * upsert 一条 binding（手动绑定 / 重绑定都用这个）
 *
 * Body: {
 *   deviceId: string,
 *   opencvIndex: number,
 *   cameraType?: 'opencv-webcam' | 'realsense' | ...   (默认 'opencv-webcam')
 *   serial?: string                                       (realsense 才用)
 *   boundByUser?: boolean                                 (默认 true)
 * }
 *
 * Response: { success: true, key: deviceId, entry: BindingEntry }
 */
router.post('/cameras/binding', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { deviceId, opencvIndex, cameraType, serial, boundByUser } = req.body || {};
    if (!deviceId || typeof deviceId !== 'string') {
      return res.status(400).json({ success: false, reason: 'missing_params', error: 'deviceId required' });
    }
    if (typeof opencvIndex !== 'number' || !Number.isInteger(opencvIndex) || opencvIndex < 0) {
      return res.status(400).json({ success: false, reason: 'missing_params', error: 'opencvIndex (non-negative integer) required' });
    }
    const entry = await bindingRegistry.upsert({
      deviceId,
      opencvIndex,
      cameraType: cameraType || 'opencv-webcam',
      serial: serial ?? null,
      boundByUser: boundByUser !== false,
    });
    // binding 变更后让 deviceRegistry 缓存失效（保证 /api/cameras 立即反映新 binding）
    cameraService.getDeviceRegistry().invalidate();
    res.json({ success: true, key: deviceId, entry });
  } catch (err) {
    console.error('[CameraRoutes] POST binding failed:', err.message);
    res.status(500).json({ success: false, reason: 'internal_error', error: err.message });
  }
});

/**
 * DELETE /api/cameras/binding/:deviceId
 * 物理删除一条 binding
 *
 * Response: { success: true, removed: boolean }
 */
router.delete('/cameras/binding/:deviceId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { deviceId } = req.params;
    if (!deviceId) {
      return res.status(400).json({ success: false, reason: 'missing_params', error: 'deviceId required' });
    }
    const result = await bindingRegistry.remove(deviceId);
    cameraService.getDeviceRegistry().invalidate();
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('[CameraRoutes] DELETE binding failed:', err.message);
    res.status(500).json({ success: false, reason: 'internal_error', error: err.message });
  }
});

/**
 * POST /api/cameras/binding/lookup
 * 按 deviceId 查 binding（前端 CameraSource 合并用）
 *
 * Body: { deviceId: string }
 * Response: { success: true, entry: BindingEntry | null }
 */
router.post('/cameras/binding/lookup', requireAuth, (req, res) => {
  try {
    const { deviceId } = req.body || {};
    if (!deviceId || typeof deviceId !== 'string') {
      return res.status(400).json({ success: false, reason: 'missing_params', error: 'deviceId required' });
    }
    const entry = bindingRegistry.lookupByDeviceId(deviceId);
    res.json({ success: true, entry });
  } catch (err) {
    console.error('[CameraRoutes] lookup binding failed:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;
