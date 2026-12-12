import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Grid, ContactShadows } from '@react-three/drei';

const JOINT_AXES = ['y', 'x', 'x', 'y', 'x', 'y'] as const;

interface RobotModel3DProps {
  joints: { label: string; value: number }[];
}

/**
 * 离线可用的工业影棚三点布光（不依赖外网 HDRI，兼顾缎面珠光白机身与阳极氧化石墨金属高光）
 */
export const RobotStudioLighting: React.FC = () => (
  <>
    <ambientLight intensity={0.55} />
    <hemisphereLight args={['#ffffff', '#cbd5e1', 1.25]} />
    <directionalLight
      position={[6, 11, 8]}
      intensity={1.75}
      castShadow
      shadow-mapSize-width={1024}
      shadow-mapSize-height={1024}
      color="#ffffff"
    />
    <directionalLight position={[-7, 6, 6]} intensity={0.95} color="#e0f2fe" />
    <directionalLight position={[0, 7, -9]} intensity={1.05} color="#e0e7ff" />
    <pointLight position={[3.5, 3, 5]} intensity={0.55} color="#f8fafc" />
  </>
);

/**
 * 旋转关节驱动鼓（CNC 铝壳 + 倒角阳极氧化石墨端盖 + 中心金属铭牌 + IPRIS 靛蓝状态环）
 */
const RotaryJointDrum: React.FC<{
  radius: number;
  width: number;
  capGeo: THREE.BufferGeometry;
  capMat: THREE.Material;
  metalMat: THREE.Material;
  accentMat: THREE.Material;
}> = ({ radius, width, capGeo, capMat, metalMat, accentMat }) => {
  const half = width / 2;
  const capThickness = width * 0.18;
  return (
    <group>
      {/* 主驱金属壳体 */}
      <mesh rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow material={metalMat}>
        <cylinderGeometry args={[radius, radius, width * 0.72, 40]} />
      </mesh>
      {/* 两侧倒角阳极氧化端盖（Lathe 旋转体缩放适配半径） */}
      <mesh
        position={[half * 0.72, 0, 0]}
        rotation={[0, 0, -Math.PI / 2]}
        scale={[radius, capThickness, radius]}
        castShadow
        material={capMat}
        geometry={capGeo}
      />
      <mesh
        position={[-half * 0.72, 0, 0]}
        rotation={[0, 0, Math.PI / 2]}
        scale={[radius, capThickness, radius]}
        castShadow
        material={capMat}
        geometry={capGeo}
      />
      {/* 端盖中心拉丝铝装饰盘 */}
      <mesh position={[half * 0.99, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={metalMat}>
        <cylinderGeometry args={[radius * 0.42, radius * 0.46, 0.024, 28]} />
      </mesh>
      <mesh position={[-half * 0.99, 0, 0]} rotation={[0, 0, Math.PI / 2]} material={metalMat}>
        <cylinderGeometry args={[radius * 0.46, radius * 0.42, 0.024, 28]} />
      </mesh>
      {/* 两侧 IPRIS 状态光环 */}
      <mesh position={[half * 0.68, 0, 0]} rotation={[0, Math.PI / 2, 0]} material={accentMat}>
        <torusGeometry args={[radius * 1.005, 0.017, 12, 40]} />
      </mesh>
      <mesh position={[-half * 0.68, 0, 0]} rotation={[0, Math.PI / 2, 0]} material={accentMat}>
        <torusGeometry args={[radius * 1.005, 0.017, 12, 40]} />
      </mesh>
    </group>
  );
};

/**
 * 标准 6 轴工业协作机械臂三维模型（共享组件：监控页与示教页统一复用）
 * 运动学链：J1(Y 底座回转) -> J2(X 大臂俯仰) -> J3(X 小臂俯仰) -> J4(Y 腕部回转) -> J5(X 腕部俯仰) -> J6(Y 法兰旋转 + 眼在手相机 + 平行二指电爪)
 * 模型自然总高约 4.22（底座 y=0 至电爪指尖 y=4.22），便于外部场景按中心点对齐取景。
 */
export const RobotArmMesh: React.FC<{
  jointValues: number[];
  showTcpAxes?: boolean;
}> = ({ jointValues, showTcpAxes = false }) => {
  const rad = (deg: number) => (deg * Math.PI) / 180;

  // 统一复用 PBR 材质（低金属度珠光白 + 阳极氧化石墨灰 + 拉丝铝，离线无 HDRI 下层次分明）
  const mats = useMemo(() => ({
    shell: new THREE.MeshStandardMaterial({ color: '#f8fafc', metalness: 0.08, roughness: 0.30 }),
    shellTint: new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.16, roughness: 0.32 }),
    metal: new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.40, roughness: 0.26 }),
    graphite: new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.28, roughness: 0.38 }),
    darkAccent: new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.22, roughness: 0.46 }),
    accent: new THREE.MeshStandardMaterial({
      color: '#6366f1',
      emissive: '#4f46e5',
      emissiveIntensity: 0.55,
      metalness: 0.15,
      roughness: 0.25
    }),
    cyanLed: new THREE.MeshStandardMaterial({
      color: '#06b6d4',
      emissive: '#22d3ee',
      emissiveIntensity: 0.85,
      metalness: 0.1,
      roughness: 0.2
    }),
    lens: new THREE.MeshStandardMaterial({ color: '#0f172a', metalness: 0.6, roughness: 0.12 }),
    pad: new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.05, roughness: 0.85 }),
    bolt: new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.55, roughness: 0.25 })
  }), []);

  // 统一复用 CAD 级程序化几何体（倒角挤压体 + 工业旋转体），卸载时统一 dispose
  const geos = useMemo(() => {
    // 1. 倒角锥形机座（LatheGeometry）
    const basePts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.76, 0.0),
      new THREE.Vector2(0.76, 0.065),
      new THREE.Vector2(0.71, 0.095),
      new THREE.Vector2(0.62, 0.105),
      new THREE.Vector2(0.56, 0.145),
      new THREE.Vector2(0.49, 0.26),
      new THREE.Vector2(0.43, 0.42),
      new THREE.Vector2(0.41, 0.48),
      new THREE.Vector2(0.0, 0.48)
    ];
    const basePedestal = new THREE.LatheGeometry(basePts, 48);

    // 2. 底座顶缘金属安装环
    const baseCollarPts = [
      new THREE.Vector2(0.60, 0.085),
      new THREE.Vector2(0.72, 0.085),
      new THREE.Vector2(0.70, 0.115),
      new THREE.Vector2(0.58, 0.115)
    ];
    const baseCollar = new THREE.LatheGeometry(baseCollarPts, 48);

    // 3. 关节倒角端盖（单位半径=1，单位高度=1，由 RotaryJointDrum 按需缩放）
    const capPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.99, 0.0),
      new THREE.Vector2(0.99, 0.45),
      new THREE.Vector2(0.90, 0.85),
      new THREE.Vector2(0.76, 1.0),
      new THREE.Vector2(0.0, 1.0)
    ];
    const jointCap = new THREE.LatheGeometry(capPts, 36);

    // 4. J1 腰部转台（微弧度工业圆筒）
    const turretPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.41, 0.0),
      new THREE.Vector2(0.42, 0.08),
      new THREE.Vector2(0.40, 0.24),
      new THREE.Vector2(0.36, 0.30),
      new THREE.Vector2(0.0, 0.30)
    ];
    const j1Turret = new THREE.LatheGeometry(turretPts, 40);

    // 5. 肩部双耳倒角承力侧板（ExtrudeGeometry，XY 平面描绘侧轮廓，沿 Z 挤压后旋转对齐）
    const yokeShape = new THREE.Shape();
    yokeShape.moveTo(-0.22, 0.0);
    yokeShape.lineTo(0.24, 0.0);
    yokeShape.quadraticCurveTo(0.26, 0.20, 0.22, 0.34);
    yokeShape.absarc(0.06, 0.36, 0.17, 0, Math.PI, false);
    yokeShape.quadraticCurveTo(-0.20, 0.20, -0.22, 0.0);
    const shoulderYoke = new THREE.ExtrudeGeometry(yokeShape, {
      depth: 0.09,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.022,
      bevelSegments: 4
    });
    shoulderYoke.center();

    // 6. 大臂流线倒角外壳（从肩部向肘部优雅收窄）
    const armShape = new THREE.Shape();
    armShape.moveTo(-0.21, 0.0);
    armShape.lineTo(0.21, 0.0);
    armShape.quadraticCurveTo(0.20, 0.62, 0.16, 1.24);
    armShape.absarc(0, 1.24, 0.16, 0, Math.PI, false);
    armShape.quadraticCurveTo(-0.20, 0.62, -0.21, 0.0);
    const upperArmShell = new THREE.ExtrudeGeometry(armShape, {
      depth: 0.24,
      bevelEnabled: true,
      bevelThickness: 0.045,
      bevelSize: 0.035,
      bevelSegments: 5
    });
    // 将厚度居中在 Z=0，底部留在 Y=0
    upperArmShell.translate(0, 0, -0.12);

    // 7. 小臂锥形流线管（LatheGeometry）
    const forearmPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.205, 0.0),
      new THREE.Vector2(0.195, 0.12),
      new THREE.Vector2(0.168, 0.46),
      new THREE.Vector2(0.158, 0.56),
      new THREE.Vector2(0.166, 0.60),
      new THREE.Vector2(0.0, 0.60)
    ];
    const forearmTube = new THREE.LatheGeometry(forearmPts, 36);

    // 8. 腕部双耳叉架（倒角挤压体）
    const clevisShape = new THREE.Shape();
    clevisShape.moveTo(-0.12, 0.0);
    clevisShape.lineTo(0.12, 0.0);
    clevisShape.lineTo(0.10, 0.20);
    clevisShape.absarc(0, 0.20, 0.10, 0, Math.PI, false);
    clevisShape.lineTo(-0.12, 0.0);
    const wristClevis = new THREE.ExtrudeGeometry(clevisShape, {
      depth: 0.05,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 3
    });
    wristClevis.center();

    // 9. CNC 倒角电爪手指（梯形流线指节）
    const fingerShape = new THREE.Shape();
    fingerShape.moveTo(-0.022, 0.0);
    fingerShape.lineTo(0.028, 0.0);
    fingerShape.lineTo(0.024, 0.15);
    fingerShape.lineTo(0.008, 0.235);
    fingerShape.lineTo(-0.022, 0.235);
    fingerShape.lineTo(-0.022, 0.0);
    const gripperFinger = new THREE.ExtrudeGeometry(fingerShape, {
      depth: 0.068,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 3
    });
    gripperFinger.translate(0, 0, -0.034);

    return {
      basePedestal,
      baseCollar,
      jointCap,
      j1Turret,
      shoulderYoke,
      upperArmShell,
      forearmTube,
      wristClevis,
      gripperFinger
    };
  }, []);

  useEffect(() => () => {
    Object.values(mats).forEach((m) => m.dispose());
    Object.values(geos).forEach((g) => g.dispose());
  }, [mats, geos]);

  const baseBoltAngles = [0, 45, 90, 135, 180, 225, 270, 315];
  const flangeBoltAngles = [0, 60, 120, 180, 240, 300];

  // 关节姿态在渲染帧内平滑插值：后端状态是离散到达的（仿真一步到位、点动按步长跳变、状态帧 5Hz），
  // 直接赋值会让 3D 模型逐帧跳变。用稳定的 ref 回调避免 React 重渲染时解绑重绑导致瞬间跳回目标角。
  const jointRefs = useRef<(THREE.Group | null)[]>([null, null, null, null, null, null]);
  const initializedRef = useRef<boolean[]>([false, false, false, false, false, false]);
  const targetRef = useRef<number[]>([0, 0, 0, 0, 0, 0]);
  targetRef.current = [0, 1, 2, 3, 4, 5].map((i) => rad(Number(jointValues[i]) || 0));

  const jointRefCallbacks = useMemo(
    () => [0, 1, 2, 3, 4, 5].map((i) => (g: THREE.Group | null) => {
      jointRefs.current[i] = g;
      if (g && !initializedRef.current[i]) {
        g.rotation[JOINT_AXES[i]] = targetRef.current[i];
        initializedRef.current[i] = true;
      }
    }),
    []
  );

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1);
    for (let i = 0; i < 6; i += 1) {
      const g = jointRefs.current[i];
      if (!g) continue;
      const axis = JOINT_AXES[i];
      const target = targetRef.current[i];
      const current = g.rotation[axis];
      g.rotation[axis] = Math.abs(target - current) < 1e-4 ? target : THREE.MathUtils.damp(current, target, 16, dt);
    }
  });

  return (
    <group position={[0, 0, 0]}>
      {/* ========== 固定底座（倒角机座 + 8 颗安装螺栓 + 后置工业重载接口盒） ========== */}
      <mesh castShadow receiveShadow material={mats.shell} geometry={geos.basePedestal} />
      <mesh castShadow receiveShadow material={mats.graphite} geometry={geos.baseCollar} />
      {/* 底部暗色减震安装底盘 */}
      <mesh position={[0, 0.032, 0]} castShadow receiveShadow material={mats.darkAccent}>
        <cylinderGeometry args={[0.78, 0.80, 0.064, 48]} />
      </mesh>
      {baseBoltAngles.map((deg) => {
        const a = rad(deg);
        return (
          <mesh key={deg} position={[Math.cos(a) * 0.67, 0.115, Math.sin(a) * 0.67]} castShadow material={mats.bolt}>
            <cylinderGeometry args={[0.028, 0.028, 0.036, 6]} />
          </mesh>
        );
      })}
      {/* 后置航插重载接口箱与双线缆接头 */}
      <group position={[0, 0.24, -0.49]}>
        <mesh castShadow material={mats.graphite}>
          <boxGeometry args={[0.26, 0.22, 0.16]} />
        </mesh>
        <mesh position={[-0.06, -0.02, -0.095]} rotation={[Math.PI / 2, 0, 0]} material={mats.metal}>
          <cylinderGeometry args={[0.032, 0.032, 0.04, 16]} />
        </mesh>
        <mesh position={[0.06, -0.02, -0.095]} rotation={[Math.PI / 2, 0, 0]} material={mats.metal}>
          <cylinderGeometry args={[0.032, 0.032, 0.04, 16]} />
        </mesh>
      </group>
      {/* J1 状态光环 */}
      <mesh position={[0, 0.485, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.accent}>
        <torusGeometry args={[0.415, 0.018, 12, 48]} />
      </mesh>

      {/* ========== J1：腰部回转（绕 Y 轴） ========== */}
      <group position={[0, 0.50, 0]} ref={jointRefCallbacks[0]}>
        <mesh castShadow receiveShadow material={mats.shell} geometry={geos.j1Turret} />
        {/* 金属回转承接环 */}
        <mesh position={[0, 0.02, 0]} castShadow material={mats.metal}>
          <cylinderGeometry args={[0.418, 0.418, 0.04, 40]} />
        </mesh>
        {/* 肩部双耳倒角承力侧板 */}
        <mesh
          position={[0.27, 0.30, 0.03]}
          rotation={[0, Math.PI / 2, 0]}
          castShadow
          receiveShadow
          material={mats.shellTint}
          geometry={geos.shoulderYoke}
        />
        <mesh
          position={[-0.27, 0.30, 0.03]}
          rotation={[0, Math.PI / 2, 0]}
          castShadow
          receiveShadow
          material={mats.shellTint}
          geometry={geos.shoulderYoke}
        />
        {/* 后置伺服配重/散热舱 */}
        <group position={[0, 0.32, -0.28]}>
          <mesh rotation={[Math.PI / 2, 0, 0]} castShadow material={mats.graphite}>
            <cylinderGeometry args={[0.175, 0.185, 0.24, 28]} />
          </mesh>
          <mesh position={[0, 0, -0.125]} rotation={[Math.PI / 2, 0, 0]} material={mats.metal}>
            <cylinderGeometry args={[0.14, 0.16, 0.03, 28]} />
          </mesh>
        </group>

        {/* ========== J2：肩部俯仰（绕 X 轴） ========== */}
        <group position={[0, 0.42, 0.06]} ref={jointRefCallbacks[1]}>
          <RotaryJointDrum
            radius={0.285}
            width={0.72}
            capGeo={geos.jointCap}
            capMat={mats.graphite}
            metalMat={mats.metal}
            accentMat={mats.accent}
          />

          {/* 大臂流线倒角外壳 */}
          <mesh position={[0, 0.06, 0]} castShadow receiveShadow material={mats.shell} geometry={geos.upperArmShell} />
          {/* 正/背面嵌入式石墨灰装饰铭板 */}
          <mesh position={[0, 0.68, 0.156]} castShadow material={mats.graphite}>
            <boxGeometry args={[0.13, 0.88, 0.025]} />
          </mesh>
          <mesh position={[0, 0.68, -0.156]} castShadow material={mats.darkAccent}>
            <boxGeometry args={[0.14, 0.92, 0.035]} />
          </mesh>
          {/* 侧面靛蓝细线条饰件 */}
          <mesh position={[0.205, 0.66, 0]} material={mats.accent}>
            <boxGeometry args={[0.018, 0.64, 0.04]} />
          </mesh>
          <mesh position={[-0.205, 0.66, 0]} material={mats.accent}>
            <boxGeometry args={[0.018, 0.64, 0.04]} />
          </mesh>

          {/* ========== J3：肘部俯仰（绕 X 轴） ========== */}
          <group position={[0, 1.36, 0]} ref={jointRefCallbacks[2]}>
            <RotaryJointDrum
              radius={0.23}
              width={0.58}
              capGeo={geos.jointCap}
              capMat={mats.graphite}
              metalMat={mats.metal}
              accentMat={mats.accent}
            />
            {/* 肘部后置同轴伺服驱动舱 + 散热环 */}
            <group position={[0, 0.02, -0.24]}>
              <mesh rotation={[Math.PI / 2, 0, 0]} castShadow material={mats.graphite}>
                <cylinderGeometry args={[0.145, 0.165, 0.24, 28]} />
              </mesh>
              <mesh position={[0, 0, -0.125]} rotation={[Math.PI / 2, 0, 0]} material={mats.metal}>
                <cylinderGeometry args={[0.115, 0.135, 0.028, 28]} />
              </mesh>
            </group>

            {/* 小臂流线锥管 */}
            <mesh position={[0, 0.04, 0]} castShadow receiveShadow material={mats.shell} geometry={geos.forearmTube} />
            {/* 小臂中段金属紧固环 */}
            <mesh position={[0, 0.34, 0]} castShadow material={mats.shellTint}>
              <cylinderGeometry args={[0.184, 0.19, 0.07, 32]} />
            </mesh>
            <mesh position={[0, 0.625, 0]} castShadow material={mats.metal}>
              <cylinderGeometry args={[0.168, 0.168, 0.045, 32]} />
            </mesh>

            {/* ========== J4：小臂/腕部回转（绕 Y 轴） ========== */}
            <group position={[0, 0.64, 0]} ref={jointRefCallbacks[3]}>
              <mesh position={[0, 0.015, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.accent}>
                <torusGeometry args={[0.17, 0.015, 12, 32]} />
              </mesh>
              <mesh position={[0, 0.16, 0]} castShadow receiveShadow material={mats.shell}>
                <cylinderGeometry args={[0.142, 0.162, 0.28, 32]} />
              </mesh>
              {/* 腕部双耳倒角叉架 */}
              <mesh
                position={[0.132, 0.34, 0]}
                rotation={[0, Math.PI / 2, 0]}
                castShadow
                material={mats.shellTint}
                geometry={geos.wristClevis}
              />
              <mesh
                position={[-0.132, 0.34, 0]}
                rotation={[0, Math.PI / 2, 0]}
                castShadow
                material={mats.shellTint}
                geometry={geos.wristClevis}
              />

              {/* ========== J5：腕部俯仰（绕 X 轴） ========== */}
              <group position={[0, 0.40, 0]} ref={jointRefCallbacks[4]}>
                <RotaryJointDrum
                  radius={0.145}
                  width={0.38}
                  capGeo={geos.jointCap}
                  capMat={mats.graphite}
                  metalMat={mats.metal}
                  accentMat={mats.accent}
                />
                {/* 腕颈过渡段 */}
                <mesh position={[0, 0.17, 0]} castShadow receiveShadow material={mats.shell}>
                  <cylinderGeometry args={[0.125, 0.138, 0.22, 28]} />
                </mesh>

                {/* ========== J6：ISO 末端法兰 + 眼在手相机 + 平行二指电爪（绕 Y 轴） ========== */}
                <group position={[0, 0.30, 0]} ref={jointRefCallbacks[5]}>
                  {/* ISO-9409 末端法兰盘与 6 颗安装螺栓 */}
                  <mesh position={[0, 0.028, 0]} castShadow material={mats.metal}>
                    <cylinderGeometry args={[0.165, 0.152, 0.056, 32]} />
                  </mesh>
                  {flangeBoltAngles.map((deg) => {
                    const a = rad(deg);
                    return (
                      <mesh key={deg} position={[Math.cos(a) * 0.132, 0.058, Math.sin(a) * 0.132]} material={mats.bolt}>
                        <cylinderGeometry args={[0.012, 0.012, 0.016, 6]} />
                      </mesh>
                    );
                  })}
                  <mesh position={[0, 0.058, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.accent}>
                    <torusGeometry args={[0.158, 0.012, 10, 32]} />
                  </mesh>

                  {/* 末端快换/力控过渡环 */}
                  <mesh position={[0, 0.105, 0]} castShadow material={mats.graphite}>
                    <cylinderGeometry args={[0.128, 0.144, 0.085, 28]} />
                  </mesh>

                  {/* 眼在手（Eye-in-Hand）双目视觉相机模块（贴合 IPRIS 视觉无序抓取系统） */}
                  <group position={[0, 0.15, 0.165]}>
                    <mesh castShadow material={mats.darkAccent}>
                      <boxGeometry args={[0.24, 0.075, 0.08]} />
                    </mesh>
                    <mesh position={[0, 0, 0.042]} material={mats.graphite}>
                      <boxGeometry args={[0.21, 0.055, 0.01]} />
                    </mesh>
                    {/* 双目镜头 */}
                    <mesh position={[-0.058, 0, 0.048]} rotation={[Math.PI / 2, 0, 0]} material={mats.lens}>
                      <cylinderGeometry args={[0.018, 0.018, 0.012, 20]} />
                    </mesh>
                    <mesh position={[0.058, 0, 0.048]} rotation={[Math.PI / 2, 0, 0]} material={mats.lens}>
                      <cylinderGeometry args={[0.018, 0.018, 0.012, 20]} />
                    </mesh>
                    {/* 视觉状态青色 LED */}
                    <mesh position={[0, 0, 0.05]} material={mats.cyanLed}>
                      <sphereGeometry args={[0.011, 12, 12]} />
                    </mesh>
                  </group>

                  {/* 平行电爪驱动本体 */}
                  <mesh position={[0, 0.225, 0]} castShadow material={mats.graphite}>
                    <boxGeometry args={[0.35, 0.155, 0.175]} />
                  </mesh>
                  {/* 电爪侧铭板高光条 */}
                  <mesh position={[0, 0.225, 0.09]} material={mats.shellTint}>
                    <boxGeometry args={[0.24, 0.06, 0.012]} />
                  </mesh>
                  {/* 精密拉丝直线导轨 */}
                  <mesh position={[0, 0.315, 0]} castShadow material={mats.metal}>
                    <boxGeometry args={[0.37, 0.032, 0.088]} />
                  </mesh>

                  {/* 左/右滑块与 CNC 倒角铝指 + 橡胶防滑垫 */}
                  {[-1, 1].map((side) => (
                    <group key={side} position={[side * 0.118, 0.33, 0]}>
                      <mesh position={[0, 0.032, 0]} castShadow material={mats.metal}>
                        <boxGeometry args={[0.066, 0.064, 0.108]} />
                      </mesh>
                      <mesh
                        position={[side * 0.008, 0.055, 0]}
                        scale={[side, 1, 1]}
                        castShadow
                        material={mats.shellTint}
                        geometry={geos.gripperFinger}
                      />
                      {/* 内侧橡胶防滑夹持垫 */}
                      <mesh position={[-side * 0.018, 0.20, 0]} castShadow material={mats.pad}>
                        <boxGeometry args={[0.018, 0.15, 0.074]} />
                      </mesh>
                    </group>
                  ))}

                  {/* 可选 TCP 末端坐标轴（锚定在指尖夹持中心） */}
                  {showTcpAxes && (
                    <group position={[0, 0.50, 0]}>
                      <axesHelper args={[0.48]} rotation={[Math.PI / 2, 0, 0]} />
                    </group>
                  )}
                </group>
              </group>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
};

class RobotPreviewBoundary extends React.Component<{
  fallback: React.ReactNode;
  children: React.ReactNode;
}, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function RobotContextStatus({ onLoss, onRestore }: { onLoss: () => void; onRestore: () => void }) {
  const canvas = useThree(state => state.gl.domElement);
  useEffect(() => {
    const lose = (event: Event) => {
      event.preventDefault();
      onLoss();
    };
    canvas.addEventListener('webglcontextlost', lose);
    canvas.addEventListener('webglcontextrestored', onRestore);
    return () => {
      canvas.removeEventListener('webglcontextlost', lose);
      canvas.removeEventListener('webglcontextrestored', onRestore);
    };
  }, [canvas, onLoss, onRestore]);
  return null;
}

const RobotModel3D: React.FC<RobotModel3DProps> = ({ joints }) => {
  const jointValues = joints.map(j => j.value);
  const [view, setView] = useState(0);
  const [contextLost, setContextLost] = useState(false);
  const onLoss = React.useCallback(() => setContextLost(true), []);
  const onRestore = React.useCallback(() => setContextLost(false), []);
  const reset = () => {
    setContextLost(false);
    setView(value => value + 1);
  };
  const unavailable = <div role="status" className="absolute inset-0 flex items-center justify-center p-4 bg-[var(--surface)] text-center text-sm">
    3D 视图暂不可用，可尝试重置视角。相机和其他监控信息仍可查看。
  </div>;

  return (
    <div className="w-full h-full bg-gradient-to-br from-slate-50 via-white to-indigo-50/30 rounded-3xl overflow-hidden border border-slate-200/80 shadow-inner relative">
      {/* 顶部氛围光条 */}
      <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-indigo-400/60 to-transparent z-elevated" />
      <div className="absolute top-0 left-1/4 right-1/4 h-6 bg-gradient-to-b from-indigo-400/10 to-transparent z-elevated pointer-events-none" />

      <RobotPreviewBoundary key={view} fallback={unavailable}>
      <Canvas shadows dpr={[1, 2]} camera={{ position: [6.0, 2.7, 8.0], fov: 36 }} fallback={unavailable}>
        <RobotContextStatus onLoss={onLoss} onRestore={onRestore} />
        <OrbitControls makeDefault target={[0, 0, 0]} enableDamping dampingFactor={0.1} minDistance={4.0} maxDistance={18} />

        <RobotStudioLighting />

        {/* 整体下移使机械臂几何中点落在世界原点，确保 OrbitControls 默认 target=[0,0,0] 与重置视角始终居中不裁切 */}
        <group position={[0, -2.05, 0]}>
          <Suspense fallback={null}>
            <RobotArmMesh jointValues={jointValues} showTcpAxes />

            {/* 世界基座参考坐标轴 */}
            <axesHelper args={[1.25]} />

            <ContactShadows
              position={[0, 0.005, 0]}
              frames={1}
              resolution={256}
              opacity={0.35}
              scale={10}
              blur={2.2}
              far={4.2}
              color="#334155"
            />
          </Suspense>

          <Grid
            infiniteGrid
            fadeDistance={24}
            sectionColor="#cbd5e1"
            sectionThickness={1}
            cellColor="#e2e8f0"
            cellSize={0.5}
            sectionSize={2.5}
            position={[0, 0, 0]}
          />
        </group>
      </Canvas>
      </RobotPreviewBoundary>
      {contextLost && unavailable}
      <div className="absolute bottom-2 left-2 right-2 z-elevated flex justify-between items-center gap-2 pointer-events-none">
        <span className="rounded bg-slate-950/80 px-2 py-1 text-xs text-white">拖动旋转 · 滚轮缩放</span>
        <button type="button" onClick={reset} className="pointer-events-auto ds-btn-secondary px-2 py-1 rounded text-xs">重置视角</button>
      </div>
    </div>
  );
};

export default RobotModel3D;
