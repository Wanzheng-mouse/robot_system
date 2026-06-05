import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

// 获取当前文件的目录 (backend/routes/)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 获取项目根目录 (robot_system/)
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const router = express.Router();
const ROBOT_IP = process.env.ROBOT_IP || '192.168.58.4';

// 获取 robot 模块路径
const getRobotPath = () => path.join(PROJECT_ROOT, 'robot');
// 获取 algorithm/template 模块路径
const getTemplatePath = () => path.join(PROJECT_ROOT, 'algorithm', 'template');

const runRobotScript = async (script, timeoutMs = 5000) => {
  const { spawn } = await import('child_process');

  return new Promise((resolve) => {
    const proc = spawn('python', ['-c', script], {
      cwd: PROJECT_ROOT,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1'
      }
    });

    let output = '';
    let errorOutput = '';
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    proc.stdout.on('data', (data) => { output += data.toString(); });
    proc.stderr.on('data', (data) => {
      const text = data.toString();
      errorOutput += text;
      console.error('Python stderr:', text);
    });

    proc.on('close', (code) => {
      finish({ code, output: output.trim(), errorOutput: errorOutput.trim(), timeout: false });
    });

    proc.on('error', (error) => {
      finish({ code: -1, output: output.trim(), errorOutput: error.message, timeout: false });
    });

    setTimeout(() => {
      try { proc.kill(); } catch {}
      finish({ code: -1, output: output.trim(), errorOutput: errorOutput.trim(), timeout: true });
    }, timeoutMs);
  });
};

// GET /api/robot/status
router.get('/robot/status', async (req, res) => {
  try {
    const checkScript = `
import sys
import json
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient

robot = RobotClient(ip='${ROBOT_IP}')
success, msg = robot.connect()
print(json.dumps({
    'connected': success,
    'message': msg,
    'ip': robot.ip,
    'status': robot.get_status()
}, ensure_ascii=False))
`;

    const result = await runRobotScript(checkScript, 5000);

    if (result.timeout) {
      return res.json({
        success: false,
        connected: false,
        ip: ROBOT_IP,
        message: `连接 ${ROBOT_IP} 超时，请检查机械臂电源、网线和控制器 IP`
      });
    }

    let status;
    try {
      const jsonStart = result.output.indexOf('{');
      const jsonEnd = result.output.lastIndexOf('}');
      if (jsonStart === -1 || jsonEnd === -1) {
        throw new Error('Python 未返回 JSON');
      }
      status = JSON.parse(result.output.slice(jsonStart, jsonEnd + 1));
    } catch (parseError) {
      return res.json({
        success: false,
        connected: false,
        ip: ROBOT_IP,
        message: result.errorOutput || result.output || parseError.message || '机械臂状态解析失败'
      });
    }

    res.json({
      success: true,
      connected: Boolean(status.connected),
      ip: status.ip || ROBOT_IP,
      message: status.message || (status.connected ? '机械臂已连接' : '机械臂未连接'),
      detail: status.status
    });
  } catch (error) {
    console.error('Robot status check error:', error.message);
    res.json({
      success: false,
      connected: false,
      error: error.message
    });
  }
});

router.post('/robot/emergency-stop', async (req, res) => {
  try {
    const { spawn } = await import('child_process');

    const stopScript = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient

robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, message = robot.emergency_stop()
print(f'RESULT:{success}:{message}')
`;

    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', stopScript], {
        cwd: PROJECT_ROOT,
        timeout: 5000
      });

      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });

      proc.on('close', (code) => {
        resolve(output.trim());
      });

      setTimeout(() => {
        try { proc.kill(); } catch {}
        resolve('TIMEOUT');
      }, 5000);
    });

    // Parse result like "RESULT:True:急停已触发"
    const match = result.match(/RESULT:(True|False):(.+)/);
    if (match) {
      res.json({
        success: match[1] === 'True',
        message: match[2]
      });
    } else {
      res.json({ success: false, message: '急停执行失败' });
    }
  } catch (error) {
    console.error('Emergency stop error:', error.message);
    res.json({ success: false, message: error.message });
  }
});

export default router;

// ==================== 示教器 API 端点 ====================

// GET /api/robot/joints - 获取关节角度
router.get('/robot/joints', async (req, res) => {
  try {
    const script = `
import sys
import json
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, joints, msg = robot.get_joint_positions()
print(json.dumps({
    'success': success,
    'joints': joints,
    'message': msg
}, ensure_ascii=False))
`;

    const result = await runRobotScript(script, 5000);
    if (result.timeout) {
      return res.json({
        success: false,
        joints: [],
        message: `读取 ${ROBOT_IP} 关节角度超时`
      });
    }

    const jsonStart = result.output.indexOf('{');
    const jsonEnd = result.output.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd === -1) {
      return res.json({
        success: false,
        joints: [],
        message: result.errorOutput || result.output || '获取关节角度失败'
      });
    }

    const data = JSON.parse(result.output.slice(jsonStart, jsonEnd + 1));
    const joints = Array.isArray(data.joints) ? data.joints.map(Number).slice(0, 6) : [];
    res.json({
      success: Boolean(data.success) && joints.length === 6 && joints.every(Number.isFinite),
      joints,
      message: data.message || '获取成功'
    });
  } catch (error) {
    res.json({ success: false, joints: [], error: error.message });
  }
});

// GET /api/robot/tcp - 获取 TCP 位姿
router.get('/robot/tcp', async (req, res) => {
  try {
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, pose, msg = robot.get_tcp_position()
print(f'RESULT:{success}:{pose}:{msg}' if success else f'ERROR:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 5000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 5000);
    });
    const match = result.match(/RESULT:(True|False):\[(.+)\]:(.+)/);
    if (match) {
      const pose = match[2].split(',').map(Number);
      res.json({ success: true, pose, message: match[3] });
    } else {
      res.json({ success: false, pose: [], message: '获取TCP位置失败' });
    }
  } catch (error) {
    res.json({ success: false, pose: [], error: error.message });
  }
});

// POST /api/robot/move_joints - 关节运动
router.post('/robot/move_joints', async (req, res) => {
  try {
    const { j1, j2, j3, j4, j5, j6, speed = 50 } = req.body;
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.move_joints(${j1},${j2},${j3},${j4},${j5},${j6},${speed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 5000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 5000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '运动失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// POST /api/robot/move_tcp - TCP 运动
router.post('/robot/move_tcp', async (req, res) => {
  try {
    const { x, y, z, rx, ry, rz, speed = 50 } = req.body;
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.move_to_position(${x},${y},${z},${rx},${ry},${rz},${speed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 5000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 5000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '运动失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// GET /api/robot/waypoints - 获取路点列表
router.get('/robot/waypoints', async (req, res) => {
  try {
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
import json
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, waypoints, msg = robot.load_waypoints()
print(f'RESULT:{success}:{json.dumps(waypoints)}:{msg}' if success else f'ERROR:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 5000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 5000);
    });
    const match = result.match(/RESULT:(True|False):(\[.*\]):(.+)/);
    if (match) {
      const waypoints = JSON.parse(match[2]);
      res.json({ success: true, waypoints, message: match[3] });
    } else {
      res.json({ success: false, waypoints: [], message: '获取路点失败' });
    }
  } catch (error) {
    res.json({ success: false, waypoints: [], error: error.message });
  }
});

// POST /api/robot/waypoints - 保存路点
router.post('/robot/waypoints', async (req, res) => {
  try {
    const { name, joints, tcp } = req.body;
    const { spawn } = await import('child_process');
    const jointsStr = joints ? joints.join(',') : '0,0,0,0,0,0';
    const tcpStr = tcp ? tcp.join(',') : '0,0,0,0,0,0';
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
# 先移动到指定关节位置
if joints:
    robot.move_joints(${jointsStr.split(',').join(',')}, 30)
import time; time.sleep(2)
success, msg = robot.save_waypoint('${name}')
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 10000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 10000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '保存失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// POST /api/robot/execute_trajectory - 执行轨迹
router.post('/robot/execute_trajectory', async (req, res) => {
  try {
    const { waypointIds, speed = 30 } = req.body;
    const { spawn } = await import('child_process');
    const idsStr = JSON.stringify(waypointIds || []);
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
import json
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.execute_trajectory(${idsStr}, ${speed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 60000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 60000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '执行失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// POST /api/robot/grasp - 移动到目标位置并抓取
router.post('/robot/grasp', async (req, res) => {
  try {
    const { x, y, z, rx = 180, ry = 0, rz = 0, gripper_position = 50, speed = 30 } = req.body;
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.grasp_at_position(${x},${y},${z},${rx},${ry},${rz},${gripper_position},${speed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 30000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 30000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '抓取失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// POST /api/robot/place - 移动到目标位置并放置
router.post('/robot/place', async (req, res) => {
  try {
    const { x, y, z, rx = 180, ry = 0, rz = 0, speed = 30 } = req.body;
    const { spawn } = await import('child_process');
    const script = `
import sys
sys.path.insert(0, r'${getRobotPath()}')
from robot_client import RobotClient
robot = RobotClient(ip='${ROBOT_IP}')
robot.connect()
success, msg = robot.place_at_position(${x},${y},${z},${rx},${ry},${rz},${speed})
print(f'RESULT:{success}:{msg}')
`;
    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', script], { cwd: PROJECT_ROOT, timeout: 30000 });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 30000);
    });
    const match = result.match(/RESULT:(True|False):(.+)/);
    res.json({ success: match?.[1] === 'True', message: match?.[2] || '放置失败' });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

// POST /api/template/cluster - 图像聚类
router.post('/template/cluster', async (req, res) => {
  try {
    const { folder, t1 = 0.6, t2 = 0.95, t3 = 0.90, t4 = 0.60 } = req.body;
    const { spawn } = await import('child_process');

    const script = `
import sys
sys.path.insert(0, r'${getTemplatePath()}')
from cluster import cluster_images
cluster_images(r'${folder}', ${t1}, ${t2}, ${t3}, ${t4})
print('CLUSTER_DONE')
`;

    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', script], {
        cwd: PROJECT_ROOT,
        timeout: 120000
      });
      let output = '';
      proc.stdout.on('data', (data) => { output += data.toString(); });
      proc.stderr.on('data', (data) => { console.error('Python stderr:', data.toString()); });
      proc.on('close', () => resolve(output.trim()));
      setTimeout(() => { try { proc.kill(); } catch {} resolve('TIMEOUT'); }, 120000);
    });

    if (result.includes('CLUSTER_DONE') || result.includes('聚类任务圆满完成')) {
      const fs = await import('fs');
      const centerDir = `${folder}/center`;
      const simDir = `${folder}/sim`;
      const centerCount = fs.existsSync(centerDir) ? fs.readdirSync(centerDir).length : 0;
      const simGroups = fs.existsSync(simDir) ? fs.readdirSync(simDir).filter(f => fs.statSync(`${simDir}/${f}`).isDirectory()).length : 0;

      res.json({ success: true, message: '聚类完成', centerCount, simGroups });
    } else {
      res.json({ success: false, message: '聚类失败' });
    }
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});
