const layers = [
  'base', 'decor', 'elevated', 'floating-rail', 'sticky', 'dropdown',
  'popover', 'side-drawer', 'overlay-scrim', 'overlay-content',
  'overlay-drawer', 'user-menu', 'modal', 'account-panel', 'toast', 'system',
];

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    './index.html',
    './src/**/*.{ts,tsx}',
    './config/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      zIndex: Object.fromEntries(layers.map(layer => [layer, `var(--z-${layer})`])),
    },
  },
};
