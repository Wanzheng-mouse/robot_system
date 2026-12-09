import React from 'react';

interface DemoCameraFeedProps {
  variant?: 'global' | 'local';
}

/**
 * 无相机时的演示画面。
 * 这是纯 UI 仿真预览，不来自真实相机，也不参与算法结果。
 */
const DemoCameraFeed: React.FC<DemoCameraFeedProps> = ({ variant = 'global' }) => {
  const uid = `demo-${variant}`;
  const viewBox = variant === 'local' ? '120 90 560 380' : '0 0 800 500';
  const label = variant === 'local' ? 'CAM-02 · 末端特写' : 'CAM-01 · 工位全景';

  return (
    <svg
      viewBox={viewBox}
      className="demo-feed absolute inset-0 w-full h-full"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="演示相机画面"
    >
      <defs>
        <linearGradient id={`${uid}-bg`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0b1220" />
          <stop offset="55%" stopColor="#111a2e" />
          <stop offset="100%" stopColor="#020617" />
        </linearGradient>
        <radialGradient id={`${uid}-glow`} cx="50%" cy="38%" r="60%">
          <stop offset="0%" stopColor="#6366f1" stopOpacity="0.26" />
          <stop offset="55%" stopColor="#0ea5e9" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#020617" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-metal`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#e2e8f0" />
          <stop offset="45%" stopColor="#94a3b8" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
        <linearGradient id={`${uid}-metal-2`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#cbd5e1" />
          <stop offset="100%" stopColor="#64748b" />
        </linearGradient>
        <linearGradient id={`${uid}-part`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#d97706" />
        </linearGradient>
        <filter id={`${uid}-soft-glow`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <rect width="800" height="500" fill={`url(#${uid}-bg)`} />
      <rect width="800" height="500" fill={`url(#${uid}-glow)`} />

      {/* 透视网格地面 */}
      <g opacity="0.5">
        <path d="M0 402 L800 402 L800 500 L0 500 Z" fill="#07101f" />
        {Array.from({ length: 15 }).map((_, i) => (
          <line
            key={`v-${i}`}
            x1={400 + (i - 7) * 46}
            y1="402"
            x2={400 + (i - 7) * 160}
            y2="500"
            stroke="#334155"
            strokeOpacity="0.45"
          />
        ))}
        {[0, 1, 2, 3, 4].map((i) => (
          <line
            key={`h-${i}`}
            x1="0"
            y1={410 + i * 23}
            x2="800"
            y2={410 + i * 23}
            stroke="#334155"
            strokeOpacity={0.38 - i * 0.05}
          />
        ))}
      </g>

      {/* 输送台 */}
      <g>
        <path d="M120 392 L640 392 L710 420 L180 420 Z" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />
        <path d="M120 392 L640 392 L640 404 L120 404 Z" fill="#1e293b" />
        {Array.from({ length: 13 }).map((_, i) => (
          <line key={i} x1={150 + i * 38} y1="393" x2={178 + i * 38} y2="403" stroke="#475569" strokeWidth="1" opacity="0.7" />
        ))}
      </g>

      {/* 机械臂 */}
      <g>
        <ellipse cx="246" cy="378" rx="74" ry="18" fill="#020617" opacity="0.65" />
        <ellipse cx="246" cy="368" rx="58" ry="16" fill="#0f172a" stroke="#334155" strokeWidth="2" />
        <rect x="220" y="330" width="52" height="42" rx="15" fill={`url(#${uid}-metal-2)`} />
        <path d="M250 342 L302 232" stroke={`url(#${uid}-metal)`} strokeWidth="26" strokeLinecap="round" />
        <path d="M302 232 L412 268" stroke={`url(#${uid}-metal)`} strokeWidth="21" strokeLinecap="round" />
        <path d="M412 268 L462 326" stroke={`url(#${uid}-metal-2)`} strokeWidth="14" strokeLinecap="round" />
        {[
          { x: 250, y: 342, r: 18 },
          { x: 302, y: 232, r: 15 },
          { x: 412, y: 268, r: 13 },
          { x: 462, y: 326, r: 10 }
        ].map((joint, i) => (
          <g key={i}>
            <circle cx={joint.x} cy={joint.y} r={joint.r + 4} fill="#0f172a" opacity="0.8" />
            <circle cx={joint.x} cy={joint.y} r={joint.r} fill="#1e293b" stroke="#94a3b8" strokeWidth="2" />
            <circle cx={joint.x} cy={joint.y} r={Math.max(3, joint.r - 8)} fill="#c7d2fe" opacity="0.9" />
          </g>
        ))}
        {/* 夹爪 */}
        <path d="M462 326 L474 360" stroke="#cbd5e1" strokeWidth="8" strokeLinecap="round" />
        <path d="M474 360 L464 388" stroke="#e2e8f0" strokeWidth="4" strokeLinecap="round" />
        <path d="M474 360 L486 388" stroke="#e2e8f0" strokeWidth="4" strokeLinecap="round" />
        <path d="M462 382 L454 394" stroke="#fca5a5" strokeWidth="3" strokeLinecap="round" />
        <path d="M478 382 L486 394" stroke="#fca5a5" strokeWidth="3" strokeLinecap="round" />
      </g>

      {/* 抓取目标 */}
      <g className="demo-target">
        <ellipse cx="520" cy="377" rx="46" ry="12" fill="#020617" opacity="0.55" />
        <path d="M484 362 L520 342 L558 360 L522 382 Z" fill="#fbbf24" />
        <path d="M484 362 L484 384 L522 404 L522 382 Z" fill="#b45309" />
        <path d="M522 382 L558 360 L558 382 L522 404 Z" fill="#d97706" />
        <path d="M491 364 L520 348 L548 362 L520 379 Z" fill="#fde68a" opacity="0.55" />
      </g>

      {/* 检测框 */}
      <g filter={`url(#${uid}-soft-glow)`}>
        <rect x="466" y="326" width="112" height="92" rx="2" fill="none" stroke="#34d399" strokeWidth="1.5" strokeDasharray="6 4" />
        <path d="M466 344 V326 H484" fill="none" stroke="#6ee7b7" strokeWidth="3" />
        <path d="M578 400 V418 H560" fill="none" stroke="#6ee7b7" strokeWidth="3" />
        <path d="M578 326 H560" fill="none" stroke="#6ee7b7" strokeWidth="3" />
        <rect x="466" y="306" width="128" height="16" rx="3" fill="#022c22" stroke="#34d399" strokeOpacity="0.4" />
        <text x="472" y="317" fill="#a7f3d0" fontSize="9" fontFamily="JetBrains Mono, monospace" fontWeight="700">
          TARGET-01 · 0.96
        </text>
        <line x1="522" y1="360" x2="522" y2="368" stroke="#34d399" strokeWidth="1" opacity="0.8" />
      </g>

      {/* HUD */}
      <g fontFamily="JetBrains Mono, monospace" fill="#94a3b8">
        <rect x="24" y="24" width="164" height="30" rx="8" fill="#020617" fillOpacity="0.5" stroke="#334155" strokeOpacity="0.6" />
        <circle cx="38" cy="39" r="3" fill="#34d399" />
        <text x="48" y="43" fontSize="9" fontWeight="700" fill="#cbd5e1">{label}</text>

        <rect x="640" y="24" width="136" height="30" rx="8" fill="#020617" fillOpacity="0.5" stroke="#334155" strokeOpacity="0.6" />
        <text x="652" y="43" fontSize="9" fontWeight="700" fill="#a5b4fc">SIMULATED</text>

        <text x="26" y="470" fontSize="9" fill="#64748b">TCP X 520.0  Y 120.0  Z 70.0</text>
        <text x="676" y="470" fontSize="9" fill="#64748b">30 FPS</text>
      </g>

      {/* 扫描线 */}
      <rect className="demo-scan" x="0" y="0" width="800" height="2" fill="#60a5fa" opacity="0.45" />
    </svg>
  );
};

export default DemoCameraFeed;
