import { tr } from '@atlas/core';
import type { SearchShortcuts, SearchShortcutSlot } from '@atlas/app-hooks';
import type { PlaceRecord } from '@atlas/storage';
import { useRef, useState } from 'react';
import { AccessibilityInfo, PanResponder, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { LucideIcon } from '../ui/LucideIcon';
import { Pressable } from '../ui/Pressable';
import { theme } from '../ui/theme';
import { TOUCH_TARGET } from '../ui/touchTarget';
import { SearchShortcutEditor } from './SearchShortcutEditor';

/** Sideways travel that means a drag rather than an unsteady tap, dp. */
const DRAG_START = 6;

/**
 * Four saved places, one tap from the empty search box. Bare glyphs in the
 * accent colour: the row belongs to the search card, not on top of it.
 *
 * A long press puts the whole row in edit mode, where a slot is dragged to
 * reorder or tapped to edit. One long press cannot mean both, and in a mode of
 * their own neither gesture needs a hold.
 */
export function SearchShortcutRow({
  shortcuts,
  places,
  editing,
  onEditingChange,
  bottomInset,
  onOpen,
  afterKeyboard,
}: {
  shortcuts: SearchShortcuts;
  places: PlaceRecord[];
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  bottomInset: number;
  onOpen: (place: PlaceRecord) => void;
  /** Runs its argument once the keyboard is gone, so the editor opens at full height. */
  afterKeyboard: (open: () => void) => void;
}) {
  const [slotOpen, setSlotOpen] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; dx: number } | null>(null);
  const width = useRef(0);
  const { slots, loaded } = shortcuts;

  // The responders outlive a render, so what they read must be current.
  const live = useRef({ editing, drag, move: shortcuts.move });
  live.current = { editing, drag, move: shortcuts.move };
  const setLiveDrag = (next: typeof drag) => {
    live.current.drag = next;
    setDrag(next);
  };
  const responders = useRef(
    slots.map((_, from) =>
      PanResponder.create({
        // Captured from the slot's own Pressable, which then drops its press.
        onMoveShouldSetPanResponderCapture: (_event, { dx }) =>
          live.current.editing && Math.abs(dx) > DRAG_START,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => setLiveDrag({ from, to: from, dx: 0 }),
        onPanResponderMove: (_event, { dx }) => {
          const step = width.current / slots.length;
          if (!step) return;
          const to = Math.max(0, Math.min(slots.length - 1, from + Math.round(dx / step)));
          setLiveDrag({ from, to, dx });
        },
        onPanResponderRelease: () => {
          const dropped = live.current.drag;
          setLiveDrag(null);
          if (dropped) live.current.move(dropped.from, dropped.to);
        },
        onPanResponderTerminate: () => setLiveDrag(null),
      }),
    ),
  ).current;

  /** The dragged slot follows the finger; those it passes step aside. */
  const offset = (index: number): number => {
    if (!drag) return 0;
    if (index === drag.from) return drag.dx;
    const step = width.current / slots.length;
    if (drag.from < index && index <= drag.to) return -step;
    if (drag.to <= index && index < drag.from) return step;
    return 0;
  };

  const moveBy = (index: number, step: -1 | 1) => {
    shortcuts.move(index, index + step);
    AccessibilityInfo.announceForAccessibility(
      tr('Moved to position {index} of {count}', { index: index + step + 1, count: slots.length }),
    );
  };

  const labelFor = (slot: SearchShortcutSlot | null) => {
    if (!slot) return tr('Add a shortcut');
    return editing
      ? tr('Edit the {name} shortcut', { name: slot.name })
      : tr('Show {name} on the map', { name: slot.name });
  };
  // Dragging needs sight and a steady finger; these are the same moves by name.
  const movesFor = (index: number) => [
    ...(index > 0 ? [{ name: 'left', label: tr('Move left') }] : []),
    ...(index < slots.length - 1 ? [{ name: 'right', label: tr('Move right') }] : []),
  ];

  return (
    <>
      <View style={styles.divider} />
      <View
        style={[styles.row, editing && styles.rowEditing]}
        onLayout={(event) => (width.current = event.nativeEvent.layout.width)}
        testID="search-shortcuts"
      >
        {/* The row keeps its height while the choices load, but draws none:
            four plus signs flashing before the real icons look like data loss. */}
        {loaded
          ? slots.map((slot, index) => (
              <View
                key={index}
                {...responders[index]!.panHandlers}
                style={[
                  styles.slot,
                  { transform: [{ translateX: offset(index) }] },
                  drag?.from === index && styles.dragged,
                ]}
              >
                <Pressable
                  style={({ pressed }) => [
                    styles.button,
                    editing && styles.buttonEditing,
                    pressed && styles.pressed,
                  ]}
                  onPress={
                    slot && !editing
                      ? () => onOpen(slot.place)
                      : () => afterKeyboard(() => setSlotOpen(index))
                  }
                  // Always set: dropping it once editing starts would turn the
                  // release of this very long press into a tap on the slot.
                  onLongPress={() => onEditingChange(true)}
                  accessibilityLabel={labelFor(slot)}
                  accessibilityHint={
                    slot && !editing ? tr('Long press to edit the shortcuts') : undefined
                  }
                  accessibilityValue={
                    editing
                      ? {
                          text: tr('Position {index} of {count}', {
                            index: index + 1,
                            count: slots.length,
                          }),
                        }
                      : undefined
                  }
                  accessibilityActions={slot && editing ? movesFor(index) : undefined}
                  onAccessibilityAction={({ nativeEvent }) =>
                    moveBy(index, nativeEvent.actionName === 'left' ? -1 : 1)
                  }
                  testID={`search-shortcut-${index}`}
                >
                  {slot ? <LucideIcon id={slot.icon} color={theme.accent} /> : <PlusIcon />}
                </Pressable>
              </View>
            ))
          : null}
      </View>
      {editing ? (
        <View style={styles.editBar}>
          <Text style={styles.hint}>{tr('Drag to reorder, tap to edit')}</Text>
          <Pressable
            style={styles.done}
            onPress={() => onEditingChange(false)}
            accessibilityLabel={tr('Finish editing shortcuts')}
            testID="search-shortcuts-done"
          >
            <Text style={styles.doneText}>{tr('Done')}</Text>
          </Pressable>
        </View>
      ) : null}
      {slotOpen === null ? null : (
        <SearchShortcutEditor
          shortcuts={shortcuts}
          index={slotOpen}
          places={places}
          bottomInset={bottomInset}
          onClose={() => setSlotOpen(null)}
        />
      )}
    </>
  );
}

function PlusIcon() {
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24">
      <Path d="M5 12h14M12 5v14" stroke={theme.icon} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 10,
    backgroundColor: theme.border,
    opacity: 0.25,
  },
  row: { flexDirection: 'row', minHeight: TOUCH_TARGET },
  rowEditing: { marginTop: 6 },
  slot: { flex: 1 },
  dragged: { zIndex: 1, opacity: 0.8 },
  button: {
    height: TOUCH_TARGET,
    marginHorizontal: 4,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Only while editing: it shows what can be picked up, and that the mode is on.
  buttonEditing: { backgroundColor: theme.accentFaint },
  pressed: { opacity: 0.45 },
  editBar: { flexDirection: 'row', alignItems: 'center', paddingLeft: 14 },
  hint: { flex: 1, fontSize: 12, color: theme.textMuted },
  done: { minHeight: TOUCH_TARGET, paddingHorizontal: 14, justifyContent: 'center' },
  doneText: { fontSize: 14, fontWeight: '700', color: theme.accent },
});
