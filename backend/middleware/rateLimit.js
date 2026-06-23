
import rateLimit from 'express-rate-limit';

/**
 * 登录限流: 5 次/分钟/IP
 * 防止暴力破解账号密码。
 */
export const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip || req.connection.remoteAddress || 'unknown',
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      code: 'RATE_LIMIT',
      message: '登录尝试过于频繁,请 1 分钟后再试'
    });
  }
});

/**
 * 改密限流: 5 次/分钟/IP
 * 防止恶意改密爆破。
 */
export const changePasswordLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip || req.connection.remoteAddress || 'unknown',
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      code: 'RATE_LIMIT',
      message: '改密尝试过于频繁,请 1 分钟后再试'
    });
  }
});

/**
 * AI 推理限流: 10 次/分钟/IP
 * 防止 Python 子进程被恶意并发调用。
 */
export const inferenceLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip || req.connection.remoteAddress || 'unknown',
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      code: 'RATE_LIMIT',
      message: 'AI 推理请求过于频繁,请 1 分钟后再试'
    });
  }
});

/**
 * 通用 API 限流: 60 次/分钟/IP
 */
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.ip || req.connection.remoteAddress || 'unknown',
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      code: 'RATE_LIMIT',
      message: '请求过于频繁,请稍后再试'
    });
  }
});
