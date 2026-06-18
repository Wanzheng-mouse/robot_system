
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
