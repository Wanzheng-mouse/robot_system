import React, { Suspense, useEffect, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Grid, PerspectiveCamera, ContactShadows, GizmoHelper, GizmoViewport } from '@react-three/drei';

interface RobotModel3DProps {
  joints: { label: string; value: number }[];
}

const RobotArm: React.FC<{ jointValues: number[] }> = ({ jointValues }) => {
  const rad = (deg: number) => (deg * Math.PI) / 180;

  const baseMaterial = <meshStandardMaterial color="#e2e8f0" metalness={0.95} roughness={0.05} envMapIntensity={2.0} />;
  const bodyMaterial = <meshStandardMaterial color="#f1f5f9" metalness={0.93} roughness={0.06} envMapIntensity={2.0} />;
  const activeMaterial = <meshStandardMaterial color="#c7d2fe" metalness={0.9} roughness={0.08} emissive="#a5b4fc" emissiveIntensity={0.35} envMapIntensity={2.2} />;
  const wristMaterial = <meshStandardMaterial color="#f8fafc" metalness={0.92} roughness={0.05} envMapIntensity={2.0} />;
  const toolMaterial = <meshStandardMaterial color="#fecdd3" metalness={0.88} roughness={0.08} emissive="#fda4af" emissiveIntensity={0.3} envMapIntensity={2.0} />;

  return (
    <group position={[0, -0.5, 0]}>
      
      <mesh position={[0, 0.2, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.8, 0.9, 0.4, 40]} />
        {baseMaterial}
      </mesh>

      <group rotation={[0, rad(jointValues[0] || 0), 0]}>
        <mesh position={[0, 0.5, 0]} castShadow>
          <cylinderGeometry args={[0.55, 0.55, 0.3, 32]} />
          {bodyMaterial}
        </mesh>

        <group position={[0, 0.7, 0]} rotation={[rad(jointValues[1] || 0), 0, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.35, 0.35, 0.6, 32]} />
            {activeMaterial}
          </mesh>

          <mesh position={[0, 1.1, 0]} castShadow>
            <cylinderGeometry args={[0.25, 0.25, 2.2, 32]} />
            {activeMaterial}
          </mesh>

          <group position={[0, 2.2, 0]} rotation={[rad(jointValues[2] || 0), 0, 0]}>
            <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
              <cylinderGeometry args={[0.3, 0.3, 0.5, 32]} />
              {bodyMaterial}
            </mesh>

            <mesh position={[0, 0.8, 0]} castShadow>
              <cylinderGeometry args={[0.18, 0.18, 1.6, 32]} />
              {bodyMaterial}
            </mesh>

            <group position={[0, 1.6, 0]} rotation={[0, rad(jointValues[3] || 0), 0]}>
              <mesh position={[0, 0.2, 0]} castShadow>
                <cylinderGeometry args={[0.18, 0.18, 0.5, 32]} />
                {wristMaterial}
              </mesh>

              <group position={[0, 0.5, 0]} rotation={[rad(jointValues[4] || 0), 0, 0]}>
                <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
                  <cylinderGeometry args={[0.2, 0.2, 0.4, 32]} />
                  {wristMaterial}
                </mesh>

                <group position={[0, 0.3, 0]} rotation={[0, rad(jointValues[5] || 0), 0]}>
                  <mesh castShadow>
                    <cylinderGeometry args={[0.25, 0.25, 0.1, 32]} />
                    {toolMaterial}
                  </mesh>

                  <mesh position={[0, 0.15, 0]} castShadow>
                    <cylinderGeometry args={[0.1, 0.1, 0.2, 32]} />
                    {toolMaterial}
                  </mesh>

                  <group position={[0, 0.3, 0]}>
                    <mesh position={[0.12, 0, 0]} castShadow>
                      <boxGeometry args={[0.04, 0.3, 0.08]} />
                      {toolMaterial}
                    </mesh>

                    <mesh position={[-0.12, 0, 0]} castShadow>
                      <boxGeometry args={[0.04, 0.3, 0.08]} />
                      {toolMaterial}
                    </mesh>

                    {/* TCP Axis */}
                    <axesHelper args={[1]} rotation={[Math.PI / 2, 0, 0]} />
                  </group>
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
      <Canvas shadows dpr={[1, 2]} fallback={unavailable}>
        <RobotContextStatus onLoss={onLoss} onRestore={onRestore} />
        <PerspectiveCamera makeDefault position={[12, 10, 12]} fov={30} />
        <OrbitControls makeDefault enableDamping dampingFactor={0.1} minDistance={5} maxDistance={25} />

        {/* 多层灯光系统 - 与示教器统一 */}
        <ambientLight intensity={0.4} />
        <hemisphereLight args={['#e0e7ff', '#f1f5f9', 0.6]} />
        <pointLight position={[10, 15, 10]} intensity={2.0} castShadow color="#c7d2fe" />
        <directionalLight position={[-5, 10, 5]} intensity={1.0} castShadow color="#e0e7ff" />
        <pointLight position={[-8, 5, -8]} intensity={0.5} color="#a5b4fc" />
        <pointLight position={[5, 3, -10]} intensity={0.3} color="#fbcfe8" />
        <spotLight position={[0, 20, 0]} angle={0.4} penumbra={0.8} intensity={1.5} castShadow color="#818cf8" />

        <Suspense fallback={null}>
          <RobotArm jointValues={jointValues} />

          {/* 世界坐标轴 */}
          <axesHelper args={[5]} rotation={[-Math.PI / 2, 0, 0]} />

          <ContactShadows
            position={[0, -0.5, 0]}
            opacity={0.4}
            scale={25}
            blur={2.5}
            far={4}
            color="#4338ca"
          />
        </Suspense>

        <Grid
          infiniteGrid
          fadeDistance={40}
          sectionColor="#c7d2fe"
          sectionThickness={1}
          cellColor="#eef2ff"
          cellSize={1}
          sectionSize={5}
          position={[0, -0.51, 0]}
        />

        {/* <GizmoHelper alignment="bottom-right" margin={[80, 80]}>
          <GizmoViewport axisColors={['#f43f5e', '#10b981', '#3b82f6']} labelColor="white" />
        </GizmoHelper> */}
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
