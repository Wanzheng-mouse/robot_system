import express from 'express';
import * as logModel from '../db/logModel.js';
import { logService } from '../services/logService.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';

const router = express.Router();

/**
 * GET /api/logs - 查询日志列表
 * 支持参数: event_type, level, category, keyword, startDate, endDate, page, pageSize, sort, order
 */
router.get('/logs', requireAuth, async (req, res) => {
  try {
    const params = {
      event_type: req.query.event_type || 'all',
      sub_type: req.query.sub_type || 'all',
      level: req.query.level || 'all',
      category: req.query.category || 'all',
      keyword: req.query.keyword || '',
      startDate: req.query.startDate || '',
      endDate: req.query.endDate || '',
      page: parseInt(req.query.page) || 1,
      pageSize: Math.min(parseInt(req.query.pageSize) || 50, 200),
      sort: req.query.sort || 'timestamp',
      order: req.query.order || 'desc'
    };

    const result = await logModel.query(params);
    res.json(result);
  } catch (error) {
    console.error('[LogRoutes] 查询日志失败:', error);
    res.status(500).json({ error: '查询日志失败' });
  }
});

/**
 * GET /api/logs/types - 获取所有事件类型（来自注册表，非 SELECT DISTINCT）
 */
router.get('/logs/types', requireAuth, async (req, res) => {
  try {
    const types = await logModel.getEventTypes();
    res.json(types);
  } catch (error) {
    console.error('[LogRoutes] 获取事件类型失败:', error);
    res.status(500).json({ error: '获取事件类型失败' });
  }
});

/**
 * GET /api/logs/event-types - 获取完整注册表（事件类型 + 子分类）
 * 取代 SELECT DISTINCT — 即使该类型尚无日志也能返回
 */
router.get('/logs/event-types', requireAuth, async (req, res) => {
  try {
    const registry = await logModel.getEventTypeRegistry();
    res.json(registry);
  } catch (error) {
    console.error('[LogRoutes] 获取事件类型注册表失败:', error);
    res.status(500).json({ error: '获取事件类型注册表失败' });
  }
});

/**
 * GET /api/logs/sub-types?event_type=robot - 获取指定事件类型下的子分类
 */
router.get('/logs/sub-types', requireAuth, async (req, res) => {
  try {
    const eventType = req.query.event_type;
    if (!eventType || eventType === 'all') {
      return res.status(400).json({ error: '缺少 event_type 参数' });
    }
    const subs = await logModel.getSubTypes(eventType);
    res.json(subs);
  } catch (error) {
    console.error('[LogRoutes] 获取子分类失败:', error);
    res.status(500).json({ error: '获取子分类失败' });
  }
});

/**
 * GET /api/logs/categories - 获取所有日志分类
 */
router.get('/logs/categories', requireAuth, async (req, res) => {
  try {
    const categories = await logModel.getCategories(req.query.event_type);
    res.json(categories);
  } catch (error) {
    console.error('[LogRoutes] 获取日志分类失败:', error);
    res.status(500).json({ error: '获取日志分类失败' });
  }
});

/**
 * GET /api/logs/stats - 获取日志统计信息
 */
router.get('/logs/stats', requireAuth, async (req, res) => {
  try {
    const stats = await logModel.getStats(req.query.event_type);
    res.json(stats);
  } catch (error) {
    console.error('[LogRoutes] 获取日志统计失败:', error);
    res.status(500).json({ error: '获取日志统计失败' });
  }
});

/**
 * GET /api/logs/category-stats - 获取分类统计
 */
router.get('/logs/category-stats', requireAuth, async (req, res) => {
  try {
    const stats = await logModel.getCategoryStats(req.query.event_type);
    res.json(stats);
  } catch (error) {
    console.error('[LogRoutes] 获取分类统计失败:', error);
    res.status(500).json({ error: '获取分类统计失败' });
  }
});

/**
 * GET /api/logs/event-type-stats - 获取事件类型统计
 */
router.get('/logs/event-type-stats', requireAuth, async (req, res) => {
  try {
    const stats = await logModel.getEventTypeStats();
    res.json(stats);
  } catch (error) {
    console.error('[LogRoutes] 获取事件类型统计失败:', error);
    res.status(500).json({ error: '获取事件类型统计失败' });
  }
});

/**
 * GET /api/logs/sub-type-stats?event_type=algorithm - 获取选中 event_type 下 sub_type 分布
 * V2 新增：用于环形图联动
 */
router.get('/logs/sub-type-stats', requireAuth, async (req, res) => {
  try {
    const stats = await logModel.getSubTypeStats(req.query.event_type);
    res.json(stats);
  } catch (error) {
    console.error('[LogRoutes] 获取子分类统计失败:', error);
    res.status(500).json({ error: '获取子分类统计失败' });
  }
});

/**
 * GET /api/logs/daily - 获取时间桶聚合（V2 支持 granularity=day|week|month）
 * 支持参数: days 默认 7 天, granularity 默认 day
 */
router.get('/logs/daily', requireAuth, async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 7;
    const granularity = req.query.granularity || 'day';
    const validGranularity = ['day', 'week', 'month'].includes(granularity) ? granularity : 'day';
    const data = await logModel.getStatsByGranularity({
      days,
      eventType: req.query.event_type,
      granularity: validGranularity
    });
    res.json(data);
  } catch (error) {
    console.error('[LogRoutes] 获取时间桶统计失败:', error);
    res.status(500).json({ error: '获取时间桶统计失败' });
  }
});

/**
 * POST /api/logs - 写入一条日志
 */
router.post('/logs', requireAuth, async (req, res) => {
  try {
    const { event_type, level, category, message, operator, event_data } = req.body;

    if (!event_type || !level || !category || !message) {
      return res.status(400).json({ error: '缺少必要参数: event_type, level, category, message' });
    }

    const result = await logService.write({
      event_type,
      level,
      category,
      message,
      operator: operator || req.session?.user?.name || 'system',
      event_data: event_data || {}
    });

    res.json(result);
  } catch (error) {
    console.error('[LogRoutes] 写入日志失败:', error);
    res.status(500).json({ error: '写入日志失败' });
  }
});

/**
 * DELETE /api/logs - 批量删除日志
 */
router.delete('/logs', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids)) {
      return res.status(400).json({ error: '缺少 ids 参数' });
    }

    // 仅管理员可删除
    if (req.session?.user?.role !== 'admin') {
      return res.status(403).json({ error: '需要管理员权限' });
    }

    const result = await logModel.deleteByIds(ids);
    res.json(result);
  } catch (error) {
    console.error('[LogRoutes] 删除日志失败:', error);
    res.status(500).json({ error: '删除日志失败' });
  }
});

/**
 * DELETE /api/logs/all - 清空所有日志
 */
router.delete('/logs/all', requireAuth, requireAdmin, async (req, res) => {
  try {
    // 仅管理员可清空
    if (req.session?.user?.role !== 'admin') {
      return res.status(403).json({ error: '需要管理员权限' });
    }

    const result = await logModel.clear();
    res.json(result);
  } catch (error) {
    console.error('[LogRoutes] 清空日志失败:', error);
    res.status(500).json({ error: '清空日志失败' });
  }
});

/**
 * GET /api/logs/hourly?event_type= - 获取最近 24 小时按小时聚合
 * 返回 24 项数组（缺失小时补 0）
 */
router.get('/logs/hourly', requireAuth, async (req, res) => {
  try {
    const data = await logModel.getHourlyStats(req.query.event_type);
    res.json(data);
  } catch (error) {
    console.error('[LogRoutes] 获取 24h 时段统计失败:', error);
    res.status(500).json({ error: '获取 24h 时段统计失败' });
  }
});

/**
 * GET /api/logs/:id - 获取单条日志详情
 * 注意：必须放在所有 sibling 路由之后，否则会吞掉 /logs/daily 等具体路径
 */
router.get('/logs/:id', requireAuth, async (req, res) => {
  try {
    const log = await logModel.getById(parseInt(req.params.id));
    if (!log) {
      return res.status(404).json({ error: '日志不存在' });
    }
    res.json(log);
  } catch (error) {
    console.error('[LogRoutes] 获取日志详情失败:', error);
    res.status(500).json({ error: '获取日志详情失败' });
  }
});

export default router;