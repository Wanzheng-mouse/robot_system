import express from 'express';
import * as calibrationService from '../services/calibrationService.js';
import { requireControlRole } from '../middleware/permissions.js';
import * as logModel from '../db/logModel.js';

const router = express.Router();

function fail(res, err, fallback = '标定操作失败') {
  console.error('[Calibration]', err);
  res.status(400).json({ success: false, message: err.message || fallback });
}

/**
 * GET /api/calibration/config
 * 默认标定板/内参、最近会话、激活标定、版本摘要
 */
router.get('/calibration/config', async (req, res) => {
  try {
    const info = await calibrationService.getConfigInfo();
    res.json({ success: true, ...info });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || '读取标定配置失败' });
  }
});

/** POST /api/calibration/selftest — 合成数据数学自检 */
router.post('/calibration/selftest', requireControlRole, async (req, res) => {
  try {
    const result = await calibrationService.runSelfTest({
      rigType: req.body?.rigType,
      count: req.body?.count,
      seed: req.body?.seed
    });
    res.json({ success: true, ...result });
  } catch (err) {
    fail(res, err, '数学自检失败');
  }
});

/** POST /api/calibration/sessions — 创建标定会话 */
router.post('/calibration/sessions', requireControlRole, async (req, res) => {
  try {
    const session = await calibrationService.createSession({
      cameraKey: req.body?.cameraKey,
      rigType: req.body?.rigType || 'eye_to_hand',
      boardParams: req.body?.boardParams,
      intrinsics: req.body?.intrinsics,
      toolTarget: req.body?.toolTarget,
      operator: req.user?.username,
      note: req.body?.note
    });
    logModel.write({
      event_type: 'system',
      level: 'info',
      category: '标定',
      message: `创建标定会话 #${session.id}（${session.camera_key} / ${session.rig_type}）`,
      operator: req.user?.username || '',
      event_data: { action: 'calibration_session_create', sessionId: session.id }
    }).catch(() => {});
    res.json({ success: true, data: session });
  } catch (err) {
    fail(res, err, '创建标定会话失败');
  }
});

/** GET /api/calibration/sessions/:id */
router.get('/calibration/sessions/:id', requireControlRole, async (req, res) => {
  try {
    const session = await calibrationService.getSession(Number(req.params.id));
    if (!session) return res.status(404).json({ success: false, message: '标定会话不存在' });
    res.json({ success: true, data: session });
  } catch (err) {
    fail(res, err, '读取标定会话失败');
  }
});

/** POST /api/calibration/sessions/:id/samples — 真实采集一个样本 */
router.post('/calibration/sessions/:id/samples', requireControlRole, async (req, res) => {
  try {
    const sample = await calibrationService.captureSample(Number(req.params.id), {
      camera: req.body?.camera,
      operator: req.user?.username
    });
    res.json({ success: true, data: sample });
  } catch (err) {
    fail(res, err, '采集样本失败');
  }
});

/** POST /api/calibration/sessions/:id/simulate-samples — 合成样本（无硬件） */
router.post('/calibration/sessions/:id/simulate-samples', requireControlRole, async (req, res) => {
  try {
    const result = await calibrationService.simulateSamples(Number(req.params.id), {
      count: req.body?.count,
      seed: req.body?.seed,
      noiseT: req.body?.noiseT,
      noiseR: req.body?.noiseR,
      truthExtrinsics: req.body?.truthExtrinsics,
      truthToolTarget: req.body?.truthToolTarget
    });
    const session = await calibrationService.getSession(Number(req.params.id));
    res.json({ success: true, data: { ...result, samples: session?.samples || [] } });
  } catch (err) {
    fail(res, err, '生成仿真样本失败');
  }
});

/** DELETE /api/calibration/sessions/:id/samples/:sampleId */
router.delete('/calibration/sessions/:id/samples/:sampleId', requireControlRole, async (req, res) => {
  try {
    const result = await calibrationService.deleteSample(Number(req.params.id), Number(req.params.sampleId));
    res.json({ success: true, data: result });
  } catch (err) {
    fail(res, err, '删除样本失败');
  }
});

/** POST /api/calibration/sessions/:id/solve */
router.post('/calibration/sessions/:id/solve', requireControlRole, async (req, res) => {
  try {
    const result = await calibrationService.solveSession(Number(req.params.id), {
      method: req.body?.method,
      optimizeToolTarget: req.body?.optimizeToolTarget,
      refine: req.body?.refine
    });
    logModel.write({
      event_type: 'system',
      level: result.metrics?.passed ? 'success' : 'warn',
      category: '标定',
      message: `标定求解 #${req.params.id}：v${result.version} ${result.metrics?.passed ? '通过' : '未通过'}（平移RMS ${result.metrics?.translationRmsMm?.toFixed?.(3)}mm）`,
      operator: req.user?.username || '',
      event_data: { action: 'calibration_solve', sessionId: Number(req.params.id), version: result.version, metrics: result.metrics }
    }).catch(() => {});
    res.json({ success: true, data: result });
  } catch (err) {
    fail(res, err, '标定求解失败');
  }
});

/** POST /api/calibration/calibrations/:id/activate */
router.post('/calibration/calibrations/:id/activate', requireControlRole, async (req, res) => {
  try {
    const active = await calibrationService.activateCalibration(Number(req.params.id), req);
    res.json({ success: true, data: active });
  } catch (err) {
    fail(res, err, '激活标定失败');
  }
});

/** GET /api/calibration/active?cameraKey= */
router.get('/calibration/active', async (req, res) => {
  try {
    const { cameraKey } = req.query;
    if (!cameraKey) {
      // 无相机键时返回任意已激活标定，供监控页/顶部状态判断“是否已标定”
      const versions = await calibrationService.getVersions(null);
      const active = (versions || []).find((entry) => entry.is_active) || null;
      return res.json({ success: true, data: active });
    }
    const active = await calibrationService.getActive(String(cameraKey));
    res.json({ success: true, data: active });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message || '读取激活标定失败' });
  }
});

/** GET /api/calibration/versions?cameraKey= */
router.get('/calibration/versions', requireControlRole, async (req, res) => {
  try {
    const versions = await calibrationService.getVersions(req.query.cameraKey ? String(req.query.cameraKey) : null);
    res.json({ success: true, data: versions });
  } catch (err) {
    fail(res, err, '读取标定版本失败');
  }
});

export default router;
