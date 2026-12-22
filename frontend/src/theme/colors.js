// frontend/src/theme/colors.js
// The one place for the app's colors. Tailwind (brand-*, accent-*, surface-*),
// the charts and the logo all read from here. Emails have the same colors in
// backend/src/modules/email/emailTheme.js.

export const BRAND = {
  50: '#f4f2ff',
  100: '#ebe6ff',
  200: '#d8d0ff',
  300: '#bbacff',
  400: '#987dfb',
  500: '#7a54f0',
  600: '#5f38dc',
  700: '#4f2bbb',
  800: '#422698',
  900: '#37227a',
  950: '#1d1247',
};

// Amber highlight: logo and the active menu item. Not for warnings.
export const ACCENT = { 300: '#ffd27a', 400: '#ffb930', 500: '#f59f0a' };

export const SURFACE = {
  50: '#f8fafc',
  100: '#f1f5f9',
  200: '#e2e8f0',
  300: '#cbd5e1',
  400: '#94a3b8',
  500: '#64748b',
  600: '#475569',
  700: '#334155',
  800: '#1e293b',
  900: '#0f172a',
  950: '#020617',
};

// Categorical chart colors, in a fixed order. Checked for color blindness:
// neighbours stay distinct, and the first three work in any combination.
export const SERIES = ['#5f38dc', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#257de0', '#ec4647'];

export const CHART = {
  primary: SERIES[0],
  second: SERIES[2],
  third: SERIES[1],
  // The same measure in the previous period
  primaryLight: '#bbacff',
  secondLight: '#a7f3d0',
  thirdLight: '#fbc9ae',
};
