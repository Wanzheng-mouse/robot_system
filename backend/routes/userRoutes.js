
import express from 'express';
import * as userModel from '../db/userModel.js';

const router = express.Router();

// 健康检查接口
router.get('/health', (req, res) => {
  res.json({ 
    status: 'online', 
    timestamp: new Date().toISOString(),
    version: '1.2.1-role-aware'
  });
});

// 登录验证接口 - 增加角色验证逻辑
router.post('/login', async (req, res) => {
  // 从请求体中提取用户名、密码和所选的角色渠道
  const { username, password, role } = req.body;
  
  if (!role) {
    return res.status(400).json({ success: false, message: '请选择登录角色渠道' });
  }

  try {
    // 调用模型层进行三元验证：账号 + 密码 + 角色
    const user = await userModel.findUserByCredentials(username, password, role);
    
    if (user) {
      console.log(` [Auth] 用户 ${username} 以 ${role} 身份成功登录`);
      res.json({ 
        success: true, 
        user: {
          username: user.username,
          displayName: user.displayName,
          role: user.role
        } 
      });
    } else {
      // 如果账号密码正确但角色不符，也会返回错误，实现渠道隔离
      res.status(401).json({ success: false, message: '身份验证失败：账号不存在于该角色渠道或密码错误' });
    }
  } catch (err) {
    console.error(' [Route] 登录处理异常:', err);
    res.status(500).json({ success: false, message: '服务器内部错误' });
  }
});

export default router;
