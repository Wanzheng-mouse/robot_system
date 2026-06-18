@echo off
chcp 65001 >nul
title IPRIS 机械臂抓取系统 - 开发模式

echo =========================================
echo   IPRIS 机械臂抓取系统 - 开发模式
echo =========================================
echo.

REM 检查是否在正确的目录
if not exist "package.json" (
    echo [错误] 请在项目根目录运行此脚本
    pause
    exit /b 1
)

REM 启动前端开发服务器（Vite中间件模式，端口3000，支持热更新）
echo [启动] 前端开发服务器（端口3000，支持热更新）...
start /B npm run dev

echo.
echo =========================================
echo   服务已启动
echo =========================================
echo 前端：http://localhost:3000
echo 后端：http://localhost:3001
echo.
echo 停止服务：
echo   按 Ctrl+C 停止所有服务
echo.
echo =========================================
echo.

REM 等待用户按键退出
pause

REM 清理：停止所有后台进程
echo.
echo [停止] 正在停止所有服务...
taskkill /F /IM node.exe 2>nul
echo 所有服务已停止
pause
