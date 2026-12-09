@echo off
chcp 65001 >nul
cd /d "%~dp0"
title IPRIS 机械臂抓取系统 - 一键开发模式

if not exist "package.json" (
    echo [错误] 未找到 package.json，请在项目根目录运行此脚本
    pause
    exit /b 1
)

node scripts/dev-all.mjs %*
if errorlevel 1 (
    echo.
    echo [提示] 启动异常退出，请查看上方日志。
    pause
    exit /b 1
)
