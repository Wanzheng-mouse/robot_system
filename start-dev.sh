#!/bin/bash

# 前后端分离模式启动脚本
# 前端：Vite开发服务器（端口3000，支持热更新）
# 后端：Express API服务器（端口3001）

echo "========================================="
echo "  IPRIS 机械臂抓取系统 - 开发模式"
echo "========================================="
echo ""

# 检查是否在正确的目录
if [ ! -f "package.json" ]; then
    echo "错误：请在项目根目录运行此脚本"
    exit 1
fi

# 启动前端开发服务器（Vite中间件模式，端口3000，支持热更新）
echo "[启动] 前端开发服务器（端口3000，支持热更新）..."
npm run dev &
FRONTEND_PID=$!

echo ""
echo "========================================="
echo "  服务已启动"
echo "========================================="
echo "前端：http://localhost:3000"
echo "后端：http://localhost:3001"
echo ""
echo "停止服务："
echo "  按 Ctrl+C 停止所有服务"
echo ""
echo "========================================="

# 等待任意键退出
wait

# 清理：停止所有后台进程
echo ""
echo "[停止] 正在停止所有服务..."
kill $BACKEND_PID $FRONTEND_PID 2>/dev/null
echo "所有服务已停止"
