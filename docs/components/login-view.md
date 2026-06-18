# LoginView 组件

## 一、概述

登录页面组件，负责用户身份认证和角色选择。用户通过输入账号密码，选择角色（Admin/Operator/Engineer）后登录系统。

**v2.1.0 重要变化（密码安全基线升级）**：
- ✅ fetch `/api/user/login` 加 `credentials: 'include'`,自动携带/接收 `ipris.sid` session cookie
- ✅ 登录成功后 user 对象新增 `userId: number` 字段(后端 login 响应透传,供会话刷新使用)
- ✅ 5 次/分钟/IP 频率限制:错误提示改为后端 `RATE_LIMIT` 码的 message("登录尝试过于频繁,请 1 分钟后再试")
- ✅ 错误码细化:`MISSING_FIELDS / MISSING_ROLE / AUTH_FAILED / RATE_LIMIT / SERVER_ERROR`

**文件位置**：`components/LoginView.tsx`

**依赖组件**：
- Toast（用于错误提示）

**依赖 hooks**：无

---

## 二、Props 接口

```typescript
interface LoginViewProps {
  onLogin: (user: any) => void;
}
```

| 属性 | 类型 | 说明 |
|------|------|------|
| onLogin | `(user: any) => void` | 登录成功后的回调函数，传入用户信息对象 |

---

## 三、状态管理

| 状态 | 类型 | 初始值 | 说明 |
|------|------|--------|------|
| selectedRole | `RoleType` | `'admin'` | 当前选中的角色 |
| loading | `boolean` | `false` | 登录请求是否进行中 |
| username | `string` | `''` | 用户名输入 |
| password | `string` | `''` | 密码输入 |
| showPassword | `boolean` | `false` | 是否显示密码明文 |
| error | `string \| null` | `null` | 错误信息提示 |
| dbStatus | `'online' \| 'offline' \| 'checking'` | `'checking'` | 后端数据库连接状态 |
| focusedField | `string \| null` | `null` | 当前聚焦的输入框 |

---

## 四、角色配置

```typescript
const roleConfigs = {
  admin: {
    label: '系统管理员',
    subLabel: '系统治理与权限审计',
    icon: ShieldCheck,
    color: 'indigo',
  },
  operator: {
    label: '现场操作员',
    subLabel: '生产执行与实时监控',
    icon: UserCircle,
    color: 'emerald',
  },
  engineer: {
    label: '技术工程师',
    subLabel: '算法调试与技术维护',
    icon: Code2,
    color: 'amber',
  }
};
```

---

## 五、核心功能实现

### 5.1 数据库状态检测

```typescript
useEffect(() => {
  const checkStatus = async () => {
    try {
      const res = await fetch(`${API_BASE}/health`, {
        signal: AbortSignal.timeout(2000)
      });
      if (res.ok) setDbStatus('online');
      else setDbStatus('offline');
    } catch {
      setDbStatus('offline');
    }
  };

  checkStatus();
  checkInterval.current = window.setInterval(checkStatus, 5000);
  return () => clearInterval(checkInterval.current);
}, []);
```

- 每 5 秒轮询 `/api/health` 检测后端状态
- 超时时间 2 秒
- 用于判断是否可以发起登录请求

### 5.2 登录提交（v2.1.0）

```typescript
const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  if (dbStatus !== 'online') {
    setError('无法连接到数据库服务，请确保已启动 server.js');
    return;
  }

  setLoading(true);
  try {
    const response = await fetch(`${API_BASE}/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',  // v2.1.0:session cookie 接收/携带
      body: JSON.stringify({ username, password, role: selectedRole }),
    });

    const data = await response.json();

    if (data.success) {
      onLogin(data.user);
    } else {
      setError(data.message || '登录验证失败');
    }
  } catch (err) {
    setError('网络连接异常，无法访问后端接口');
  } finally {
    setLoading(false);
  }
};
```

**API 调用**：`POST /api/login`

**请求体**：
```json
{
  "username": "admin",
  "password": "password123",
  "role": "admin"
}
```

**响应体**（v2.1.0）：
```json
{
  "success": true,
  "user": {
    "userId": 1,            // v2.1.0:后端会话关联键
    "username": "admin",
    "displayName": "系统管理员",
    "role": "admin"
  }
}
```

**响应错误码**（v2.1.0 细分）：

| HTTP | `code` | 含义 |
|---|---|---|
| 400 | `MISSING_FIELDS` | 账号或密码为空 |
| 400 | `MISSING_ROLE` | 未选择角色 |
| 401 | `AUTH_FAILED` | 账号密码错误或角色渠道不符 |
| 429 | `RATE_LIMIT` | 1 分钟内 ≥ 5 次登录尝试 |
| 500 | `SERVER_ERROR` | 服务器异常 |

后端 cookie `ipris.sid` 会在 `Set-Cookie` 头中下发,前端 `credentials: 'include'` 自动接收。

---

## 六、UI/UX 设计

### 6.1 布局结构

```
┌─────────────────────────────────────────────────────────────┐
│                     背景装饰层                               │
│  - 六边形网格 SVG                                            │
│  - 电路板装饰（左上/右下角）                                  │
│  - 动态光晕效果（根据角色变色）                                │
│  - 机器人轮廓动画                                            │
├─────────────────────────────────────────────────────────────┤
│                     主卡片                                   │
│  ┌─────────────────────────────────────────────────────┐    │
│  │  Logo: IPRIS + 机械臂无序抓取系统                     │    │
│  ├─────────────────────────────────────────────────────┤    │
│  │  [Admin] [Operator] [Engineer]  角色选择             │    │
│  ├─────────────────────────────────────────────────────┤    │
│  │  [错误提示区域]                                      │    │
│  │  用户名输入框                                        │    │
│  │  密码输入框（带显示/隐藏切换）                         │    │
│  │  [登录按钮]                                          │    │
│  ├─────────────────────────────────────────────────────┤    │
│  │  数据库状态指示  │  版本号 v1.4                       │    │
│  └─────────────────────────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────┘
```

### 6.2 动画效果

| 动画 | 描述 | 实现方式 |
|------|------|----------|
| Logo 旋转 | Hexagon 图标持续旋转 | `motion.div` + `rotate: 360` |
| 角色切换光晕 | 根据角色改变背景光晕颜色 | `opacity: [0.12, 0.2, 0.12]` |
| 输入框聚焦 | 底部渐变线动画 | `AnimatePresence` |
| 登录按钮 | hover 时上移 + 阴影增强 | `whileHover`, `whileTap` |
| 机器人轮廓 | 微浮动动画 | `animate={{ y: [0, -6, 0] }}` |

---

## 七、注意事项

### 7.1 安全提示

- 密码输入支持 `showPassword` 切换
- 登录按钮在数据库离线时禁用
- 错误信息实时显示，2 秒后自动消失

### 7.2 边界情况

- 数据库状态检测失败时显示"正在搜寻核心数据库..."
- 网络异常时显示"网络连接异常，无法访问后端接口"
- 登录过程中按钮显示 loading 状态，防止重复提交

### 7.3 性能考虑

- 数据库状态轮询每 5 秒一次，避免频繁请求
- 使用 `AbortSignal.timeout(2000)` 控制 API 超时

---

## 八、相关文件

| 文件 | 路径 | 说明 |
|------|------|------|
| App.tsx | `App.tsx` | 父组件，接收 `onLogin` 回调 |
| Toast.tsx | `components/Toast.tsx` | 错误提示组件 |
| userRoutes.js | `backend/routes/userRoutes.js` | 登录 API 路由 |
| server.ts | `backend/server.ts` | 后端入口，定义 `/api/health` 和 `/api/login` |

---

## 九、默认账号

| 角色 | 用户名 | 密码 |
|------|--------|------|
| Admin | admin | password123 |
| Operator | operator | password123 |
| Engineer | engineer | password123 |