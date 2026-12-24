import { tr } from '@atlas/core';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, PanResponder, StyleSheet, Text, View } from 'react-native';

import { theme } from './theme';

/**
 * Long-lists drag-to-arrange without native gesture libs (keeps the feature
 * OTA-updatable): each row supports holding to grab it; Reorder reveals handles; while a
 * row is held, the rows in between shift out of its way, and releasing calls
 * `onMove` with the crossed sibling and edge. The enclosing ScrollView must
 * freeze while a drag is live — hence `onDragActive`.
 */
export function ReorderableList<T>({
  items,
  showHandles = true,
  holdToDrag = false,
  keyOf,
  labelOf,
  renderRow,
  onMove,
  onDragActive,
  onDropAt,
}: {
  items: T[];
  showHandles?: boolean;
  holdToDrag?: boolean;
  keyOf: (item: T) => string;
  /** What a screen reader calls the row its handle moves. */
  labelOf?: (item: T) => string;
  /** Render one row; place `handle` where the drag grip should sit. */
  renderRow: (item: T, handle: React.ReactNode) => React.ReactNode;
  /** A sibling row was crossed; the shared collection model resolves the move. */
  onMove: (item: T, target: T, zone: 'before' | 'after') => void;
  /** Fires on drag start/end — disable the outer ScrollView (and close editors). */
  onDragActive: (active: boolean) => void;
  /**
   * Optional cross-list drop target. Receives the dragged item and absolute
   * screen Y; return true when the parent handled it (for example place →
   * folder), suppressing the ordinary within-list reorder.
   */
  onDropAt?: (item: T, pageY: number) => boolean;
}) {
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armed = useRef<string | null>(null);
  const touch = useRef({ x: 0, y: 0 });
  const clearHold = () => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
  };
  useEffect(
    () => () => {
      if (hold.current) clearTimeout(hold.current);
    },
    [],
  );
  // Measured row heights by index (rows include any expanded editor below them).
  const heightsRef = useRef<number[]>([]);
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number } | null>(null);
  const dragRef = useRef(drag);
  dragRef.current = drag;

  // Latest items/callbacks for the long-lived responders (created once per row key).
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const onDragActiveRef = useRef(onDragActive);
  onDragActiveRef.current = onDragActive;
  const onDropAtRef = useRef(onDropAt);
  onDropAtRef.current = onDropAt;

  /** The slot the dragged row should take: each midpoint its centre crosses is one step. */
  const targetIndex = (from: number, dy: number): number => {
    const heights = heightsRef.current;
    const n = itemsRef.current.length;
    const mids: number[] = [];
    let y = 0;
    for (let i = 0; i < n; i++) {
      mids.push(y + (heights[i] ?? 0) / 2);
      y += heights[i] ?? 0;
    }
    const center = (mids[from] ?? 0) + dy;
    let to = from;
    if (dy > 0) {
      for (let i = from + 1; i < n; i++) if (center > (mids[i] ?? Infinity)) to = i;
    } else {
      for (let i = from - 1; i >= 0; i--) if (center < (mids[i] ?? -Infinity)) to = i;
    }
    return to;
  };

  const respondersRef = useRef(new Map<string, ReturnType<typeof PanResponder.create>>());
  const responderFor = (key: string) => {
    let responder = respondersRef.current.get(key);
    if (!responder) {
      responder = PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponderCapture: () => armed.current === key,
        onMoveShouldSetPanResponder: () => armed.current === key,
        onPanResponderGrant: () => {
          const from = itemsRef.current.findIndex((it) => keyOf(it) === key);
          if (from < 0) return;
          onDragActiveRef.current(true);
          setDrag({ from, to: from, dy: 0 });
        },
        onPanResponderMove: (_e, g) => {
          const cur = dragRef.current;
          if (!cur) return;
          setDrag({ from: cur.from, to: targetIndex(cur.from, g.dy), dy: g.dy });
        },
        onPanResponderRelease: (_event, gesture) => {
          const cur = dragRef.current;
          armed.current = null;
          clearHold();
          setDrag(null);
          onDragActiveRef.current(false);
          const item = itemsRef.current.find((candidate) => keyOf(candidate) === key);
          if (item && onDropAtRef.current?.(item, gesture.moveY)) return;
          if (!cur || cur.to === cur.from) return;
          const target = itemsRef.current[cur.to];
          if (item && target) {
            onMoveRef.current(item, target, cur.to < cur.from ? 'before' : 'after');
          }
        },
        onPanResponderTerminate: () => {
          armed.current = null;
          clearHold();
          setDrag(null);
          onDragActiveRef.current(false);
        },
      });
      respondersRef.current.set(key, responder);
    }
    return responder;
  };

  /** The neighbour a screen-reader move crosses, or undefined at either end of the list. */
  const moveBy = (index: number, step: -1 | 1) => {
    const item = items[index];
    const target = items[index + step];
    if (!item || !target) return;
    onMove(item, target, step < 0 ? 'before' : 'after');
    AccessibilityInfo.announceForAccessibility(
      tr('Moved to position {index} of {count}', { index: index + step + 1, count: items.length }),
    );
  };

  const shiftFor = (index: number): number => {
    if (!drag || index === drag.from) return 0;
    const draggedHeight = heightsRef.current[drag.from] ?? 0;
    if (drag.from < index && index <= drag.to) return -draggedHeight;
    if (drag.to <= index && index < drag.from) return draggedHeight;
    return 0;
  };

  return (
    <View>
      {items.map((item, index) => {
        const key = keyOf(item);
        const isDragged = drag?.from === index;
        return (
          <View
            key={key}
            {...responderFor(key).panHandlers}
            onStartShouldSetResponder={() => false}
            onTouchStart={(e) => {
              if (!holdToDrag) return;
              clearHold();
              touch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
              hold.current = setTimeout(() => {
                armed.current = key;
                const from = itemsRef.current.findIndex((it) => keyOf(it) === key);
                if (from < 0) return;
                onDragActiveRef.current(true);
                setDrag({ from, to: from, dy: 0 });
              }, 450);
            }}
            onTouchMove={(e) => {
              if (
                !armed.current &&
                Math.hypot(
                  e.nativeEvent.pageX - touch.current.x,
                  e.nativeEvent.pageY - touch.current.y,
                ) > 8
              )
                clearHold();
            }}
            onTouchCancel={() => {
              clearHold();
              armed.current = null;
              setDrag(null);
              onDragActiveRef.current(false);
            }}
            onTouchEnd={() => {
              clearHold();
              if (armed.current && !dragRef.current?.dy) {
                armed.current = null;
                setDrag(null);
                onDragActiveRef.current(false);
              }
            }}
            onLayout={(e) => {
              heightsRef.current[index] = e.nativeEvent.layout.height;
            }}
            style={[
              { transform: [{ translateY: isDragged ? drag.dy : shiftFor(index) }] },
              isDragged ? styles.dragged : null,
            ]}
          >
            {renderRow(
              item,
              showHandles ? (
                <View
                  {...responderFor(key).panHandlers}
                  style={styles.handle}
                  // Dragging needs sight and a steady finger. TalkBack and Switch
                  // Access get the same move as named actions on the handle.
                  accessible
                  accessibilityRole="adjustable"
                  accessibilityLabel={tr('Reorder {name}', { name: labelOf?.(item) ?? '' })}
                  accessibilityValue={{
                    text: tr('Position {index} of {count}', {
                      index: index + 1,
                      count: items.length,
                    }),
                  }}
                  accessibilityActions={[
                    ...(index > 0
                      ? [
                          { name: 'moveUp', label: tr('Move up') },
                          { name: 'decrement', label: tr('Move up') },
                        ]
                      : []),
                    ...(index < items.length - 1
                      ? [
                          { name: 'moveDown', label: tr('Move down') },
                          { name: 'increment', label: tr('Move down') },
                        ]
                      : []),
                  ]}
                  onAccessibilityAction={({ nativeEvent: { actionName } }) =>
                    moveBy(index, actionName === 'moveUp' || actionName === 'decrement' ? -1 : 1)
                  }
                  testID={`drag-${key}`}
                >
                  <Text style={styles.handleText}>⠿</Text>
                </View>
              ) : null,
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  dragged: {
    zIndex: 10,
    elevation: 4,
    backgroundColor: theme.surface,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  handle: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleText: { fontSize: 18, color: theme.textMuted, fontWeight: '700' },
});
