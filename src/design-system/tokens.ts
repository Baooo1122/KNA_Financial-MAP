/**
 * KNA Finance Hub V2.4 — TypeScript Design Token Registry
 * Single source of truth mirroring src/styles/tokens.css for JS/TS components & Recharts.
 */

export const KNA_COLORS = {
  brand: {
    navyDeep: '#1A2060',
    navy: '#232B78',
    navyHover: '#2D3791',
    navyTint: '#EEF1F9',
    navySoft: '#F4F6FC',
    skyDeep: '#0F5E88',
    skyHover: '#1577AA',
    sky: '#1D95D1',
    skyTint: '#DFF1FB',
    skySoft: '#EDF7FD',
    amberDeep: '#9A4A10',
    amberHover: '#C6722B',
    amber: '#DF8B42',
    amberTint: '#FDE9D5',
    amberSoft: '#FEF6EE',
  },
  surface: {
    canvas: '#F7F9FC',
    card: '#FFFFFF',
    subtle: '#F8FAFC',
    muted: '#EEF1F9',
    hover: '#F1F5FB',
  },
  border: {
    subtle: '#E6EBF7',
    default: '#DCE2F2',
    strong: '#C5CFE8',
    focus: '#1577AA',
  },
  ink: {
    primary: '#111827',
    heading: '#232B78',
    secondary: '#475569',
    muted: '#64748B',
    onBrand: '#FFFFFF',
  },
  status: {
    success: {
      text: '#15803D',
      icon: '#16A34A',
      bg: '#F0FDF4',
      border: 'rgba(22, 163, 74, 0.28)',
    },
    warning: {
      text: '#9A4A10',
      icon: '#C6722B',
      bg: '#FEF6EE',
      border: 'rgba(223, 139, 66, 0.42)',
    },
    danger: {
      text: '#991B1B',
      icon: '#DC2626',
      bg: '#FEF2F2',
      border: 'rgba(220, 38, 38, 0.30)',
    },
    info: {
      text: '#0F5E88',
      icon: '#1577AA',
      bg: '#EDF7FD',
      border: 'rgba(29, 149, 209, 0.32)',
    },
    neutral: {
      text: '#475569',
      icon: '#64748B',
      bg: '#F1F5F9',
      border: '#DCE2F2',
    },
  },
} as const;

export const KNA_TYPOGRAPHY = {
  fonts: {
    display: '"Lora", Georgia, Cambria, "Times New Roman", serif',
    sans: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  },
  scale: {
    pageTitle: '22px',
    sectionTitle: '16px',
    cardTitle: '14px',
    body: '14px',
    ui: '12px',
    caption: '11px',
    kpiLg: '24px',
    kpiMd: '20px',
  },
} as const;

export const KNA_RADIUS = {
  xs: '4px',
  sm: '6px',
  md: '8px',
  lg: '12px',
} as const;

export const KNA_SPACING = {
  1: '4px',
  2: '8px',
  3: '12px',
  4: '16px',
  5: '20px',
  6: '24px',
  8: '32px',
} as const;

export const KNA_MOTION = {
  fastMs: 120,
  normalMs: 180,
  easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
} as const;

export const KNA_Z_INDEX = {
  base: 0,
  sticky: 20,
  header: 30,
  dropdown: 40,
  drawer: 45,
  modal: 50,
  toast: 60,
} as const;

export type SemanticTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'brand';
