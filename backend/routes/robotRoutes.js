import express from 'express';

const router = express.Router();

// GET /api/robot/status
router.get('/robot/status', async (req, res) => {
  try {
    // Use robot_client.py to check connection status
    const { spawn } = await import('child_process');

    const checkScript = `
import sys
sys.path.insert(0, r'E:/robot/robot_system/robot/fairino')
from robot_client import RobotClient

robot = RobotClient(ip='192.168.58.4')
success, msg = robot.connect()
print('CONNECTED' if success else 'DISCONNECTED')
`;

    const result = await new Promise((resolve) => {
      const proc = spawn('python', ['-c', checkScript], {
        cwd: 'E:/robot/robot_system',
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

    const connected = result === 'CONNECTED';

    res.json({
      success: true,
      connected,
      message: connected ? 'Robot is connected' : 'Robot is not connected'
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

export default router;