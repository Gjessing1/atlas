import type { Ref } from 'react';
import {
  Pressable as NativePressable,
  StyleSheet,
  type PressableProps,
  type PressableStateCallbackType,
  type View,
} from 'react-native';
import { touchTarget } from './touchTarget';

const RESTING: PressableStateCallbackType = { pressed: false };

/**
 * React Native's Pressable with the accessibility baseline built in. Import this
 * one, never the stock component (accessibility.test.ts checks):
 *
 * - It is announced as a button. The stock one has no role, so TalkBack reads a
 *   control as plain text and never says it can be pressed. Pass another role
 *   where the control is a switch, tab or radio.
 * - It is tall enough to press (touchTarget.ts). A control that passes its own
 *   `hitSlop` has decided that for itself and is left alone.
 */
export function Pressable({ ref, style, ...props }: PressableProps & { ref?: Ref<View> }) {
  const target =
    'hitSlop' in props
      ? {}
      : touchTarget(StyleSheet.flatten(typeof style === 'function' ? style(RESTING) : style) ?? {});
  return (
    <NativePressable
      ref={ref}
      accessibilityRole="button"
      hitSlop={target.hitSlop}
      {...props}
      style={
        typeof style === 'function'
          ? (state) => [target.style, style(state)]
          : [target.style, style]
      }
    />
  );
}
