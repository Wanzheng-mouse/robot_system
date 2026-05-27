
import express from 'express';
import * as logModel from '../db/logModel.js';

const router = express.Router();

/**
 * GET /api/logs - 查询日志列表
 * 支持参数: level, category, keyword, startDate, endDate, page, pageSize
 */
router.get('/logs', async (req, res) => {
  try {
    const params = {
      level: req.query.level || 'all',
      category: req.query.category || 'all',
      keyword: req.query.keyword || '',
      startDate: req.query.startDate || '',
      endDate: req.query.endDate || '',
      page: parseInt(req.query.page) || 1,
      pageSize: parseInt(req.query.pageSize) || 50
    };

    const result = await logModel.queryLogs(params);
    res.json(result);
  } catch (error) {
    console.error('查询日志失败:', error);
    res.status(500).json({ error: '查询日志失败' });
  }
});

/**
 * GET /api/logs/categories - 获取所有日志分类
 */
router.get('/logs/categories', async (req, res) => {
  try {
    const categories = await logModel.getCategories();
    res.json(categories);
  } catch (error) {
    console.error('获取日志分类失败:', error);
    res.status(500).json({ error: '获取日志分类失败' });
  }
});

/**
 * GET /api/logs/stats - 获取日志统计信息
 */
router.get('/logs/stats', async (req, res) => {
  try {
    const stats = await logModel.getLogStats();
    res.json(stats);
  } catch (error) {
    console.error('获取日志统计失败:', error);
    res.status(500).json({ error: '获取日志统计失败' });
  }
});

/**
 * GET /api/logs/daily - 获取每日日志统计（用于曲线图）
 * 支持参数: days 默认 7 天
 */
router.get('/logs/daily', async (req, res) => {
  try {
    const days = parseInt(req.query.days) || 7;
    const data = await logModel.getDailyStats(days);
    res.json(data);
  } catch (error) {
    console.error('获取每日统计失败:', error);
    res.status(500).json({ error: '获取每日统计失败' });
  }
});

/**
 * POST /api/logs - 写入一条日志
 */
router.post('/logs', async (req, res) => {
  try {
    const { level, category, message, operator } = req.body;
    if (!level || !category || !message) {
      return res.status(400).json({ error: '缺少必要参数: level, category, message' });
    }
    const result = await logModel.saveLog({ level, category, message, operator });
    res.json(result);
  } catch (error) {
    console.error('写入日志失败:', error);
    res.status(500).json({ error: '写入日志失败' });
  }
});

export default router;
