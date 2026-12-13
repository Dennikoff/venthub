import { MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { duration, font, icon, radius, space, useColors } from './theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

export const tap = () => Haptics.selectionAsync().catch(() => undefined);

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const c = useColors();
  return (
    <View style={[styles.card, { backgroundColor: c.card, borderColor: c.border }, style]}>{children}</View>
  );
}

export function Label({ children }: { children: ReactNode }) {
  const c = useColors();
  return <Text style={[styles.label, { color: c.muted }]}>{children}</Text>;
}

/** Round icon button, 48pt hit area. */
export function IconButton(props: {
  name: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      onPress={() => {
        tap();
        props.onPress();
      }}
      style={({ pressed }) => [
        styles.iconButton,
        {
          backgroundColor: pressed ? c.border : c.cardRaised,
          borderColor: c.border,
          opacity: props.disabled ? 0.38 : 1,
        },
      ]}
    >
      <MaterialCommunityIcons name={props.name} size={icon.md} color={c.foreground} />
    </Pressable>
  );
}

/** Small status chip: icon + text so state is never conveyed by color alone. */
export function Pill({ name, text, color }: { name: IconName; text: string; color: string }) {
  const c = useColors();
  return (
    <View style={[styles.pill, { borderColor: c.border, backgroundColor: c.cardRaised }]}>
      <MaterialCommunityIcons name={name} size={icon.sm} color={color} accessibilityElementsHidden />
      <Text style={[styles.pillText, { color: c.foreground }]}>{text}</Text>
    </View>
  );
}

/** Discrete level bar (e.g. fan speed in 10 % steps). */
export function LevelBar({ value, max, color }: { value: number; max: number; color: string }) {
  const c = useColors();
  const steps = 10;
  const filled = Math.round((value / max) * steps);
  return (
    <View style={styles.levelRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: steps }, (_, i) => (
        <View key={i} style={[styles.levelTick, { backgroundColor: i < filled ? color : c.track }]} />
      ))}
    </View>
  );
}

/** Progress for start / purge countdowns; animates with transform only. */
export function Countdown({ remaining, total, color }: { remaining: number; total: number; color: string }) {
  const c = useColors();
  const [progress] = useState(() => new Animated.Value(0));
  const target = total > 0 ? Math.min(1, Math.max(0, 1 - remaining / total)) : 0;
  useEffect(() => {
    Animated.timing(progress, { toValue: target, duration: duration.state, useNativeDriver: true }).start();
  }, [target, progress]);
  return (
    <View style={[styles.track, { backgroundColor: c.track }]}>
      <Animated.View
        style={[
          styles.trackFill,
          {
            backgroundColor: color,
            transformOrigin: 'left',
            transform: [{ scaleX: progress.interpolate({ inputRange: [0, 1], outputRange: [0.001, 1] }) }],
          },
        ]}
      />
    </View>
  );
}

/** Setting row with −/+ controls; exposed to VoiceOver as one adjustable element. */
export function Stepper(props: {
  icon: IconName;
  title: string;
  value: string;
  a11yValue: string;
  canDec: boolean;
  canInc: boolean;
  disabled?: boolean;
  onDec: () => void;
  onInc: () => void;
  footer?: ReactNode;
}) {
  const c = useColors();
  return (
    <Card>
      <View
        style={styles.stepperRow}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={props.title}
        accessibilityValue={{ text: props.a11yValue }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          if (props.disabled) return;
          if (e.nativeEvent.actionName === 'increment' && props.canInc) props.onInc();
          if (e.nativeEvent.actionName === 'decrement' && props.canDec) props.onDec();
        }}
      >
        <View style={styles.stepperText}>
          <View style={styles.row}>
            <MaterialCommunityIcons name={props.icon} size={icon.sm} color={c.muted} />
            <Label>{props.title}</Label>
          </View>
          <Text style={[styles.stepperValue, { color: c.foreground }]}>{props.value}</Text>
        </View>
        <View style={[styles.row, { gap: space.sm }]}>
          <IconButton name="minus" label={`${props.title}: уменьшить`} disabled={props.disabled || !props.canDec} onPress={props.onDec} />
          <IconButton name="plus" label={`${props.title}: увеличить`} disabled={props.disabled || !props.canInc} onPress={props.onInc} />
        </View>
      </View>
      {props.footer ? <View style={{ marginTop: space.md }}>{props.footer}</View> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs + 2 },
  label: { fontFamily: font.medium, fontSize: 15 },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 2,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: space.md - 4,
    paddingVertical: space.xs + 2,
  },
  pillText: { fontFamily: font.medium, fontSize: 14 },
  levelRow: { flexDirection: 'row', gap: space.xs },
  levelTick: { flex: 1, height: 6, borderRadius: 3 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  trackFill: { ...StyleSheet.absoluteFill, borderRadius: 3 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepperText: { gap: space.xs },
  stepperValue: { fontFamily: font.semibold, fontSize: 28, fontVariant: ['tabular-nums'] },
});
