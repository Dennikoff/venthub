import { useColorScheme } from 'react-native';

/**
 * Semantic tokens (ui-ux-pro-max "Pritochka" design system: dark slate + status green).
 * Text pairs are chosen for ≥4.5:1 contrast on their surfaces in both themes.
 */
const dark = {
  background: '#0F172A',
  card: '#1B2336',
  cardRaised: '#232D44',
  foreground: '#F8FAFC',
  muted: '#94A3B8',
  border: '#334155',
  accent: '#22C55E',
  onAccent: '#0F172A',
  warning: '#FBBF24',
  heat: '#FB923C',
  danger: '#F87171',
  idle: '#64748B',
  track: '#2B354D',
};

const light: typeof dark = {
  background: '#F1F5F9',
  card: '#FFFFFF',
  cardRaised: '#F8FAFC',
  foreground: '#0F172A',
  muted: '#475569',
  border: '#CBD5E1',
  accent: '#15803D',
  onAccent: '#FFFFFF',
  warning: '#B45309',
  heat: '#C2410C',
  danger: '#B91C1C',
  idle: '#64748B',
  track: '#E2E8F0',
};

export type Colors = typeof dark;

export const font = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  light: 'PlusJakartaSans_300Light',
};

export const space = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 };
export const radius = { md: 16, lg: 24, pill: 999 };
export const icon = { sm: 18, md: 24, lg: 28 };
export const duration = { press: 120, state: 250 };

export function useColors(): Colors {
  return useColorScheme() === 'light' ? light : dark;
}
