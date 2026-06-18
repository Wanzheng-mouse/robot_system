
import * as userModel from '../db/userModel.js';

/**
 * 登录态校验中间件
 *
 * 行为:
 *   1) 从 req.session.userId 取会话 ID
 *   2) 无会话 → 401 NO_SESSION
 *   3) 取不到用户(可能已被删除) → 401 SESSION_INVALID
 *   4) 成功 → 把 {id, username, displayName, role, password_hash} 注入 req.user,next()
 */
export const requireAuth = async (req, res, next) => {
  try {
    if (!req.session || !req.session.userId) {
      return res.status(401).json({
        success: false,
        code: 'NO_SESSION',
        message: '请先登录'
      });
    }

    const user = await userModel.getUserById(req.session.userId);
    if (!user) {
      // 会话存在但用户已不存在(被删除/被禁用)
      req.session.destroy(() => {});
      return res.status(401).json({
        success: false,
        code: 'SESSION_INVALID',
        message: '会话已失效,请重新登录'
      });
    }

    req.user = user;
    next();
  } catch (err) {
    console.error(' [Auth] requireAuth 异常:', err);
    next(err);
  }
};

/**
 * 管理员权限校验中间件
 *
 * 前置条件：必须在 requireAuth 之后挂载（依赖 req.user 已注入）
 * 行为：
 *   1) req.user.role === 'admin' → 放行
 *   2) 否则 → 403 FORBIDDEN
 */
export const requireAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({
      success: false,
      code: 'FORBIDDEN',
      message: '需要管理员权限'
    });
  }
  next();
};
