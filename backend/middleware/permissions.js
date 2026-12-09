/**
 * 路由级角色权限
 *
 * 依赖 requireAuth 已经执行并把用户注入 req.user。
 * 角色以服务端会话为准，绝不信任 x-user-role / body.role 等客户端字段。
 */
export const requireRole = (...roles) => (req, res, next) => {
  const role = req.user?.role;
  if (!role) {
    return res.status(401).json({
      success: false,
      code: 'NO_SESSION',
      message: '请先登录'
    });
  }
  if (!roles.includes(role)) {
    return res.status(403).json({
      success: false,
      code: 'FORBIDDEN',
      message: '当前角色无权执行此操作'
    });
  }
  next();
};

export const ROLES = {
  ADMIN: 'admin',
  OPERATOR: 'operator',
  ENGINEER: 'engineer'
};

/** 设备控制类操作：管理员 / 技术工程师 */
export const requireControlRole = requireRole(ROLES.ADMIN, ROLES.ENGINEER);

/** 仅管理员 */
export const requireAdminRole = requireRole(ROLES.ADMIN);
