"""
机械臂操作客户端 - 简化接口
用于模板库安全保护机制中的机械臂连接状态检查
"""
import sys
import time
from typing import Optional, Tuple, List

# 导入 Robot.py 中的 RPC 类
try:
    sys.path.insert(0, r"E:/robot/robot_system/robot/fairino")
    from Robot import RPC, RobotStatePkg
except ImportError as e:
    print(f"导入 Robot.py 失败: {e}")
    RPC = None


class RobotClient:
    """机械臂操作客户端"""

    def __init__(self, ip: str = "192.168.58.2", port: int = 8080):
        self.ip = ip
        self.port = port
        self._robot = None  # RPC instance
        self._is_connected = False

    def connect(self) -> Tuple[bool, str]:
        """
        连接到机械臂

        Returns:
            Tuple[bool, str]: (是否成功, 状态信息)
        """
        if RPC is None:
            return False, "Robot.py 未找到，请检查路径"

        try:
            # 创建 RPC 实例 - RPC(ip) 会自动连接
            self._robot = RPC(self.ip)

            # 等待连接初始化完成
            time.sleep(0.5)

            # 检查类变量 is_connect
            self._is_connected = RPC.is_connect

            if self._is_connected:
                return True, f"成功连接到 {self.ip}"
            else:
                return False, f"无法连接到 {self.ip}，请检查网络"

        except Exception as e:
            self._is_connected = False
            return False, f"连接异常: {str(e)}"

    def disconnect(self) -> bool:
        """断开机械臂连接"""
        try:
            if self._robot:
                self._robot.close()
                self._robot = None
            self._is_connected = False
            return True
        except Exception:
            self._is_connected = False
            return False

    def is_connected(self) -> bool:
        """检查机械臂是否已连接"""
        if self._robot and RPC:
            self._is_connected = RPC.is_connect
        return self._is_connected

    def get_status(self) -> dict:
        """获取机械臂详细状态"""
        return {
            "connected": self.is_connected(),
            "ip": self.ip,
            "port": self.port,
            "robot_instance": self._robot is not None
        }

    def reconnect(self, max_retries: int = 3) -> Tuple[bool, str]:
        """重新连接机械臂"""
        for attempt in range(max_retries):
            success, msg = self.connect()
            if success:
                return True, msg
            if attempt < max_retries - 1:
                time.sleep(1)
        return False, f"重连失败，已尝试 {max_retries} 次"


# ==================== 独立测试 ====================
if __name__ == "__main__":
    robot = RobotClient(ip="192.168.58.4")

    print("=" * 40)
    print("机械臂连接测试")
    print("=" * 40)

    success, msg = robot.connect()
    print(f"连接结果: {msg}")

    print(f"当前状态: {robot.get_status()}")

    robot.disconnect()
    print("已断开连接")