
import express from 'express';
import * as userModel from '../db/userModel.js';
import * as logModel from '../db/logModel.js';
import { requireAuth } from '../middleware/auth.js';
import { loginLimiter, changePasswordLimiter } from '../middleware/rateLimit.js';
import { TRACE_RULE_VERSION } from '../db/algorithmRunModel.js';
import { ALGORITHM_IMAGE_INPUT_VERSION } from '../services/algorithmImageInputs.js';

const router = express.Router();

/**
 * 密码复杂度正则:
 *   - 至少 8 位
 *   - 至少 1 个小写、1 个大写、1 个数字、1 个特殊字符
 *   - 与前端 PasswordPanel 校验规则一致
 */
const PWD_COMPLEXITY_RE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w\s]).{8,}$/;

/**
 * 健康检查(无需认证)
 */
router.get('/health', (req, res) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    version: '2.1.0-password-hash',
    features: {
      algorithmRuns: req.app.locals.algorithmRunsReady === true,
      algorithmTraceRule: req.app.locals.algorithmRunsReady === true ? TRACE_RULE_VERSION : null,
      algorithmInputVersion: req.app.locals.algorithmRunsReady === true ? ALGORITHM_IMAGE_INPUT_VERSION : null
    }
  });
});

/**
 * 登录(v2.1.0):
 *   - bcrypt 校验密码
 *   - 成功 → 写 session.userId / username / role
 *   - 返回 userId(供前端 userId 字段使用)
 *   - 受 loginLimiter 限流(5/分钟/IP)
 */
router.post('/login', loginLimiter, async (req, res) => {
  const { username, password, role } = req.body;

  if (!username || !password) {
    return res.status(400).json({ success: false, code: 'MISSING_FIELDS', message: '请填写账号和密码' });
  }
  if (!role) {
    return res.status(400).json({ success: false, code: 'MISSING_ROLE', message: '请选择登录角色渠道' });
  }

  try {
    const user = await userModel.findUserByCredentials(username, password, role);
    if (!user) {
      return res.status(401).json({ success: false, code: 'AUTH_FAILED', message: '身份验证失败:账号不存在于该角色渠道或密码错误' });
    }

    // 写 session
    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.role = user.role;

    console.log(` [Auth] 用户 ${username} 以 ${role} 身份成功登录 (id=${user.id})`);

    res.json({
      success: true,
      user: {
        userId: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role
      }
    });
  } catch (err) {
    console.error(' [Route] 登录处理异常:', err);
    res.status(500).json({ success: false, code: 'SERVER_ERROR', message: '服务器内部错误' });
  }
});

/**
 * 修改密码(v2.1.0 新增):
 *   - 必须登录态
 *   - 验证旧密码
 *   - 校验新密码复杂度
 *   - 检查新旧密码不同
 *   - bcrypt 重哈希后写入
 *   - 写审计日志
 *   - 受 changePasswordLimiter 限流
 */
router.post('/change-password', requireAuth, changePasswordLimiter, async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  // 1) 非空
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ success: false, code: 'MISSING_FIELDS', field: 'new', message: '请填写当前密码和新密码' });
  }

  // 2) 复杂度
  if (!PWD_COMPLEXITY_RE.test(newPassword)) {
    return res.status(400).json({
      success: false,
      code: 'WEAK_PASSWORD',
      field: 'new',
      message: '新密码至少 8 位,含大小写字母、数字、特殊字符'
    });
  }

  try {
    // 3) 校验旧密码
    const ok = await userModel.verifyPassword(currentPassword, req.user.password_hash);
    if (!ok) {
      return res.status(401).json({
        success: false,
        code: 'WRONG_CURRENT',
        field: 'current',
        message: '当前密码不正确'
      });
    }

    // 4) 新旧不能相同
    const sameAsCurrent = await userModel.verifyPassword(newPassword, req.user.password_hash);
    if (sameAsCurrent) {
      return res.status(400).json({
        success: false,
        code: 'SAME_PASSWORD',
        field: 'new',
        message: '新密码不能与当前密码相同'
      });
    }

    // 5) 哈希新密码 + 写入
    const newHash = await userModel.hashPassword(newPassword);
    await userModel.updateUserPassword(req.user.id, newHash);

    // 6) 写审计日志(fire-and-forget)
    logModel.write({
      event_type: 'user',
      level: 'info',
      category: '安全审计',
      message: `用户 ${req.user.username} 修改密码成功`,
      operator: req.user.username,
      event_data: {
        action: 'change_password',
        userId: req.user.id,
        ip: req.ip,
        ua: req.headers['user-agent'] || ''
      }
    }).catch((err) => console.error(' [Audit] 写改密日志失败:', err.message));

    res.json({ success: true, message: '密码修改成功' });
  } catch (err) {
    console.error(' [Route] 改密处理异常:', err);
    res.status(500).json({ success: false, code: 'SERVER_ERROR', message: '服务器内部错误' });
  }
});

/**
 * 当前会话信息(v2.1.0 新增):
 *   - 前端刷新页面后用于恢复 user 状态
 */
router.get('/me', requireAuth, (req, res) => {
  res.json({
    success: true,
    user: {
      userId: req.user.id,
      username: req.user.username,
      displayName: req.user.displayName,
      role: req.user.role
    }
  });
});

/**
 * 登出(v2.1.0 新增):
 *   - 销毁服务端 session
 */
router.post('/logout', (req, res) => {
  if (!req.session) {
    return res.json({ success: true });
  }
  req.session.destroy((err) => {
    if (err) {
      console.error(' [Auth] 销毁 session 失败:', err);
      return res.status(500).json({ success: false, code: 'SERVER_ERROR', message: '登出失败' });
    }
    res.clearCookie('ipris.sid');
    res.json({ success: true });
  });
});

export default router;
