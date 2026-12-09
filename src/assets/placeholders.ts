/**
 * 本地占位图（不依赖外网，避免 Unsplash/picsum 假画面）
 */
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0f172a"/>
      <stop offset="1" stop-color="#1e293b"/>
    </linearGradient>
  </defs>
  <rect width="400" height="300" fill="url(#g)"/>
  <rect x="150" y="96" width="100" height="76" rx="10" fill="none" stroke="#334155" stroke-width="2"/>
  <circle cx="178" cy="122" r="9" fill="none" stroke="#334155" stroke-width="2"/>
  <path d="M156 158l22-22 18 18 12-12 20 20" fill="none" stroke="#334155" stroke-width="2"/>
  <text x="200" y="208" text-anchor="middle" fill="#475569" font-family="Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="3">NO DATA</text>
</svg>`;

export const PLACEHOLDER_IMAGE = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG)}`;
