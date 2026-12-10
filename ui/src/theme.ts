import type { AppearancePrefs, LayoutPrefs } from './types';

export const DEFAULT_LAYOUT: LayoutPrefs = {
  sidebar: true,
  bottom: true,
  sidebarWidth: 272,
  bottomHeight: 132,
  studiosHeight: 44
};

export const FONTS: AppearancePrefs['font'][] = ['Inter', 'GoldmanUI', 'Segoe UI', 'Arial', 'Georgia', 'Consolas', 'System UI'];

export const THEMES: Record<
  AppearancePrefs['theme'],
  {
    name: string;
    light: [string, string, string, string];
    dark: [string, string, string, string];
  }
> = {
  orchard: {
    name: 'Orchard',
    light: ['#f3f3f2', '#141517', '#e54d35', '#157f52'],
    dark: ['#0b0c0e', '#f0efe9', '#f26449', '#5ed195']
  },
  everforest: {
    name: 'Everforest',
    light: ['#edf0ea', '#1b2620', '#2b7a52', '#b8505f'],
    dark: ['#0c120f', '#e7e4d9', '#6ec58c', '#e67e80']
  },
  graphite: {
    name: 'Graphite',
    light: ['#f0f2f7', '#131620', '#5060e6', '#4654b8'],
    dark: ['#0a0b10', '#eef0f6', '#7b8cff', '#9aa6ff']
  },
  rosewood: {
    name: 'Rosewood',
    light: ['#f6eff2', '#26171e', '#c94c71', '#914262'],
    dark: ['#130c11', '#f3e7ec', '#ec7d99', '#e2a3bc']
  },
  nord: {
    name: 'Nord',
    light: ['#edf2f7', '#192230', '#347ca0', '#3d6b8a'],
    dark: ['#0b1018', '#e5ebf4', '#72c2dc', '#9bc490']
  }
};

export function clamp(value: number, range: [number, number]): number {
  return Math.max(range[0], Math.min(range[1], Math.round(value)));
}

export function sizeLimits(width: number, height: number, studiosHeight: number) {
  return {
    sidebarWidth: [244, Math.max(244, Math.min(520, width - 500))] as [number, number],
    bottomHeight: [96, Math.max(96, Math.min(380, height - studiosHeight - 40 - 180))] as [number, number],
    studiosHeight: [42, 56] as [number, number]
  };
}

function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ];
}

export function mixHex(a: string, b: string, fraction: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return (
    '#' +
    [
      Math.round(ar * (1 - fraction) + br * fraction),
      Math.round(ag * (1 - fraction) + bg * fraction),
      Math.round(ab * (1 - fraction) + bb * fraction)
    ]
      .map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0'))
      .join('')
  );
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function themeTokens(prefs: AppearancePrefs, systemDark: boolean): Record<string, string> {
  const dark = prefs.mode === 'dark' || (prefs.mode === 'system' && systemDark);
  const palette = THEMES[prefs.theme] || THEMES.orchard;
  const [shellBase, inkBase, accentBase, greenBase] = palette[dark ? 'dark' : 'light'];

  const shell = prefs.background || shellBase;
  const fg = prefs.foreground || inkBase;
  const accent = prefs.accent || accentBase;

  // 3-tier spatial depth with subtle theme-reactive atmospheric sheen on the outer bezel.
  const surface = dark ? mixHex(shell, '#ffffff', 0.048) : '#ffffff';
  const surfaceRaised = dark ? mixHex(shell, '#ffffff', 0.095) : '#ffffff';
  const well = dark ? rgba('#000000', 0.34) : 'rgba(15, 23, 42, 0.045)';
  const hover = dark ? 'rgba(255, 255, 255, 0.062)' : 'rgba(15, 23, 42, 0.048)';
  const hoverStrong = dark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(15, 23, 42, 0.085)';

  const fontStack =
    prefs.font === 'Inter' || prefs.font === 'System UI'
      ? "'Inter Variable', 'Segoe UI', system-ui, -apple-system, sans-serif"
      : prefs.font === 'GoldmanUI'
        ? "'GoldmanUI', 'Goldman', 'Inter Variable', system-ui, sans-serif"
        : `"${prefs.font}", 'Inter Variable', system-ui, sans-serif`;

  return {
    '--shell': shell,
    '--shell-hi': dark ? mixHex(shell, '#ffffff', 0.03) : mixHex(shell, '#ffffff', 0.55),
    '--ambient-glow': rgba(accent, dark ? 0.11 : 0.075),
    '--surface': surface,
    '--surface-raised': surfaceRaised,
    '--well': well,
    '--paper': shell,
    '--ink': fg,
    '--muted': dark ? rgba(fg, 0.6) : rgba(fg, 0.58),
    '--subtle': dark ? rgba(fg, 0.39) : rgba(fg, 0.42),
    '--red': accent,
    '--red-soft': rgba(accent, dark ? 0.16 : 0.11),
    '--red-ring': rgba(accent, dark ? 0.44 : 0.34),
    '--switch-on': dark ? mixHex(accent, '#ffffff', 0.06) : accent,
    '--green': prefs.foreground || greenBase,
    '--line': dark ? 'rgba(255, 255, 255, 0.078)' : 'rgba(15, 23, 42, 0.085)',
    '--line-strong': dark ? 'rgba(255, 255, 255, 0.145)' : 'rgba(15, 23, 42, 0.14)',
    '--specular': dark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(255, 255, 255, 0.94)',
    '--hover': hover,
    '--hover-strong': hoverStrong,
    '--backdrop-scrim': dark ? 'rgba(5, 6, 9, 0.56)' : 'rgba(235, 238, 243, 0.58)',
    '--shadow-sm': dark
      ? '0 1px 2px rgba(0,0,0,0.5), 0 1px 0 rgba(255,255,255,0.065) inset'
      : '0 1px 2px rgba(15,23,42,0.06), 0 0 0 1px rgba(15,23,42,0.04)',
    '--shadow-card': dark
      ? '0 10px 30px rgba(0,0,0,0.5), 0 1px 0 rgba(255,255,255,0.08) inset'
      : '0 1px 3px rgba(15,23,42,0.05), 0 10px 26px rgba(15,23,42,0.05)',
    '--shadow-dialog': dark
      ? '0 32px 96px rgba(0,0,0,0.74), 0 1px 0 rgba(255,255,255,0.11) inset'
      : '0 24px 72px rgba(15,23,42,0.16), 0 0 0 1px rgba(15,23,42,0.07)',
    '--ok': dark ? '#4ade80' : '#16a34a',
    '--warn': dark ? '#fbbf24' : '#d97706',
    '--err': dark ? '#f87171' : '#dc2626',
    '--checker-a': dark ? '#1f2228' : '#f1f3f5',
    '--checker-b': dark ? '#262a31' : '#e6e9ee',
    '--mono-invert': dark ? 'invert(1) brightness(1.08)' : 'none',
    '--app-font': fontStack,
    'color-scheme': dark ? 'dark' : 'light'
  };
}

const DEFAULT_STUDIO_ICONS: Record<string, string> = {
  higgsfield: 'higgsfield.ico',
  flow: 'flow.png',
  symphony: 'symphony.svg',
  tiktok: 'tiktok-studio.png',
  capcut: 'capcut.ico',
  clipscript: 'clipscript.png',
  shop: 'tiktok-shop.png',
  shopee: 'shopee.png'
};

const LEGACY_ICON_UPGRADES: Record<string, Record<string, string>> = {
  symphony: { 'symphony.ico': 'symphony.svg' },
  tiktok: { 'tiktok.ico': 'tiktok-studio.png' },
  shop: { 'tiktok.ico': 'tiktok-shop.png' }
};

export function studioIconSrc(studioId: string, icon?: string | null): string | null {
  const upgraded = icon && LEGACY_ICON_UPGRADES[studioId]?.[icon] ? LEGACY_ICON_UPGRADES[studioId][icon] : icon;
  const file = upgraded || DEFAULT_STUDIO_ICONS[studioId] || null;
  return file ? `../assets/${file}` : null;
}
