import { tr } from '@atlas/core';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Animated,
  BackHandler,
  Keyboard,
  Modal,
  PanResponder,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Pressable } from './Pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { theme } from './theme';

export type SheetSnap = 'compact' | 'peek' | 'half' | 'full';

type SnapHeights = Record<SheetSnap, number>;

export interface BottomSheetProps {
  visible: boolean;
  /**
   * Out of sight under another sheet, but kept as it is: same height, contents and
   * scroll when it comes back. Map sheets only; Back passes it by.
   */
  hidden?: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Modal sheets dim and block the map; map sheets leave it interactive. */
  mode?: 'modal' | 'map';
  initialSnap?: SheetSnap;
  /** Visible sheet height at peek. */
  peekHeight?: number;
  /** A smaller resting position with its own content, in place of swipe-to-close. */
  compact?: { height: number; content: ReactNode };
  /** App-level fallback for Android builds that report a zero bottom inset. */
  bottomInset?: number;
  contentStyle?: StyleProp<ViewStyle>;
  sheetStyle?: StyleProp<ViewStyle>;
  testID?: string;
  onSnapChange?: (snap: SheetSnap) => void;
  /**
   * How much of the screen's bottom the sheet covers where it is coming to rest,
   * the system bar under it included. Reported as a move starts, so the map can
   * move with it; 0 once the sheet is gone.
   */
  onCoverChange?: (height: number) => void;
  /**
   * System Back, where it does something other than close: step up a level, or
   * return to the menu that opened the sheet. A map sheet may return false to leave
   * the press to the app — one that lives for as long as its layer is on has no
   * "closed" to go to, and consuming Back anyway traps it on the map.
   */
  onBack?: () => boolean;
}

export interface BottomSheetHandle {
  snapTo: (snap: SheetSnap) => void;
}

/** Material 3's extra-large corner, for every surface that rises from the bottom. */
export const SHEET_RADIUS = 28;

const STANDARD_SNAPS: readonly SheetSnap[] = ['peek', 'half', 'full'];
const COMPACT_SNAPS: readonly SheetSnap[] = ['compact', ...STANDARD_SNAPS];

function closestSnap(height: number, snaps: SnapHeights, order: readonly SheetSnap[]): SheetSnap {
  return order.reduce((best, candidate) =>
    Math.abs(snaps[candidate] - height) < Math.abs(snaps[best] - height) ? candidate : best,
  );
}

/**
 * One interaction model for every bottom surface in the Android app.
 *
 * Drag the handle to move between peek, half and full; tap it to progressively
 * expand (or return from full to half). A downward swipe from peek dismisses
 * unless the sheet has a compact position to rest at.
 * The sheet animates its actual height rather than translating a full-height
 * ScrollView below the viewport, so scrolling remains honest at every snap.
 */
export const BottomSheet = forwardRef<BottomSheetHandle, BottomSheetProps>(function BottomSheet(
  {
    visible,
    hidden = false,
    onClose,
    children,
    mode = 'modal',
    initialSnap = 'half',
    peekHeight = 168,
    compact,
    bottomInset = 0,
    contentStyle,
    sheetStyle,
    testID,
    onSnapChange,
    onCoverChange,
    onBack,
  },
  ref,
) {
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Seeded from the IME's current state: a sheet that opens while the keyboard
  // is still up (or closing) would otherwise sit underneath it until the next
  // show/hide event, which may never come.
  const [keyboardHeight, setKeyboardHeight] = useState(() =>
    Keyboard.isVisible() ? Math.max(0, Keyboard.metrics()?.height ?? 0) : 0,
  );
  const [isCompact, setIsCompact] = useState(initialSnap === 'compact');
  const safeBottom = Math.max(insets.bottom, bottomInset);
  // Edge-to-edge Android activities do not consistently resize the React
  // root even with adjustResize. Track the IME explicitly so inputs and their
  // results stay above it in search, route, settings and editor sheets.
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      setKeyboardHeight(Math.max(0, event.endCoordinates.height));
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  // Keep the entire sheet physically above three-button/gesture navigation.
  // Padding alone was not sufficient on devices whose translucent nav window
  // clips the composited modal after React Native has laid its children out.
  // React Native reports the keyboard's height without that bar, which the
  // keyboard also covers: leaving it out put a sheet's last control half under
  // the keyboard's edge.
  const sheetBottom = keyboardHeight + safeBottom;
  const availableHeight = Math.max(240, window.height - sheetBottom);
  const compactHeight = compact?.height;
  const snaps = useMemo<SnapHeights>(() => {
    // Leave a narrow strip above a fully-expanded sheet so it still reads as a
    // sheet, not a replacement screen. The top inset keeps it below cut-outs.
    const full = Math.max(240, availableHeight - Math.max(insets.top, 24) - 12);
    // A compact map dock can intentionally be shorter than an input sheet; 72
    // still leaves a 44+ dp control below the 28 dp drag affordance.
    const peek = Math.min(full, Math.max(72, peekHeight));
    const half = Math.min(full, Math.max(peek, Math.round(availableHeight * 0.56)));
    return { compact: Math.min(peek, compactHeight ?? peek), peek, half, full };
  }, [availableHeight, compactHeight, insets.top, peekHeight]);

  const animatedHeight = useRef(new Animated.Value(snaps[initialSnap])).current;
  const currentHeight = useRef(snaps[initialSnap]);
  const currentSnap = useRef<SheetSnap>(initialSnap);
  const dragStart = useRef(snaps[initialSnap]);
  const snapsRef = useRef(snaps);
  const orderRef = useRef(STANDARD_SNAPS);
  const visibleRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onSnapChangeRef = useRef(onSnapChange);
  const onCoverChangeRef = useRef(onCoverChange);
  const onBackRef = useRef(onBack);
  snapsRef.current = snaps;
  orderRef.current = compact ? COMPACT_SNAPS : STANDARD_SNAPS;
  onCloseRef.current = onClose;
  onSnapChangeRef.current = onSnapChange;
  onCoverChangeRef.current = onCoverChange;
  onBackRef.current = onBack;
  // A sheet squeezed by a keyboard on its way out is not where it will rest;
  // the snaps change again when the keyboard has gone, and that is reported.
  const reportCover = (snap: SheetSnap) => {
    if (keyboardHeight === 0) onCoverChangeRef.current?.(safeBottom + snapsRef.current[snap]);
  };
  const reportCoverRef = useRef(reportCover);
  reportCoverRef.current = reportCover;

  // Map-mode sheets are intentionally not React Native Modals, so Android
  // does not send them through Modal.onRequestClose. Consume Back here before
  // the activity is backgrounded; every bottom surface then has the same
  // close behavior without each owner growing its own BackHandler effect.
  const goBack = useCallback(() => {
    const back = onBackRef.current;
    if (back) return back();
    onCloseRef.current();
    return true;
  }, []);
  useEffect(() => {
    if (!visible || hidden || mode !== 'map') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => subscription.remove();
  }, [goBack, hidden, mode, visible]);

  // Geometry and callbacks are read through refs, so this one stays the same for good.
  const animateTo = useCallback(
    (snap: SheetSnap) => {
      const target = snapsRef.current[snap];
      currentSnap.current = snap;
      setIsCompact(snap === 'compact');
      onSnapChangeRef.current?.(snap);
      reportCoverRef.current(snap);
      Animated.spring(animatedHeight, {
        toValue: target,
        damping: 24,
        stiffness: 240,
        mass: 0.8,
        useNativeDriver: false,
      }).start(() => {
        currentHeight.current = target;
      });
    },
    [animatedHeight],
  );
  useImperativeHandle(ref, () => ({ snapTo: animateTo }));

  // Every fresh open starts at the surface's intentional disclosure level.
  // Dimension/safe-area changes keep an already-open sheet at the same snap.
  useEffect(() => {
    if (visible && !visibleRef.current) {
      currentSnap.current = initialSnap;
      setIsCompact(initialSnap === 'compact');
      currentHeight.current = snaps[initialSnap];
      animatedHeight.setValue(snaps[initialSnap]);
      reportCoverRef.current(initialSnap);
    } else if (visible) {
      animateTo(currentSnap.current);
    }
    visibleRef.current = visible;
  }, [animateTo, animatedHeight, initialSnap, snaps, visible]);
  useEffect(() => {
    if (!visible) return;
    return () => onCoverChangeRef.current?.(0);
  }, [visible]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dy) > 4 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderGrant: () => {
          animatedHeight.stopAnimation((value) => {
            dragStart.current = value;
            currentHeight.current = value;
          });
        },
        onPanResponderMove: (_event, gesture) => {
          const available = snapsRef.current;
          const lowest = orderRef.current[0];
          const next = Math.max(
            lowest === 'compact' ? available.compact : Math.round(available.peek * 0.55),
            Math.min(available.full, dragStart.current - gesture.dy),
          );
          currentHeight.current = next;
          animatedHeight.setValue(next);
        },
        onPanResponderRelease: (_event, gesture) => {
          const available = snapsRef.current;
          const order = orderRef.current;
          const projected = currentHeight.current - gesture.vy * 72;
          if (
            currentSnap.current === 'peek' &&
            (gesture.dy > 64 || projected < available.peek * 0.78)
          ) {
            if (order[0] === 'compact') animateTo('compact');
            else onCloseRef.current();
            return;
          }

          const from = closestSnap(currentHeight.current, available, order);
          const fromIndex = order.indexOf(from);
          const velocityIndex =
            gesture.vy < -0.55
              ? Math.min(order.length - 1, fromIndex + 1)
              : gesture.vy > 0.55
                ? Math.max(0, fromIndex - 1)
                : -1;
          animateTo(
            velocityIndex >= 0 ? order[velocityIndex]! : closestSnap(projected, available, order),
          );
        },
        onPanResponderTerminate: () =>
          animateTo(closestSnap(currentHeight.current, snapsRef.current, orderRef.current)),
        onPanResponderTerminationRequest: () => false,
      }),
    // The responder is stable; callbacks and geometry are read through refs.
    [animateTo, animatedHeight],
  );

  if (!visible) return null;

  const cycleSnap = () => {
    const order = orderRef.current;
    const index = order.indexOf(currentSnap.current);
    animateTo(currentSnap.current === 'full' ? 'half' : (order[index + 1] ?? 'full'));
  };

  const surface = (
    <Animated.View
      style={[styles.sheet, { bottom: sheetBottom, height: animatedHeight }, sheetStyle]}
      testID={testID}
    >
      <View style={styles.handleTouch} {...panResponder.panHandlers}>
        <Pressable
          style={styles.handleButton}
          onPress={cycleSnap}
          // The strip is 28 dp tall; reach into the content's empty top edge, where
          // any control of its own still wins the touch.
          hitSlop={{ bottom: 20, left: 24, right: 24 }}
          accessibilityRole="button"
          accessibilityLabel={tr('Resize sheet')}
          accessibilityHint={
            compact
              ? tr('Tap to expand or swipe down to collapse')
              : tr('Tap to expand; swipe down from the lowest position to close')
          }
          testID={testID ? `${testID}-handle` : undefined}
        >
          <View style={styles.handle} />
        </Pressable>
      </View>
      {/* Landscape puts the system navigation bar on a side of the screen, and
          the sheet spans the full width; indent the content past it so buttons
          at the sheet's edges stay visible and tappable (0 in portrait). */}
      <View
        style={[
          styles.content,
          { paddingBottom: 12, paddingLeft: 20 + insets.left, paddingRight: 20 + insets.right },
          contentStyle,
        ]}
      >
        {isCompact && compact ? compact.content : children}
      </View>
    </Animated.View>
  );

  // The sheet stops above the system navigation bar, so the strip behind that
  // bar would otherwise show the map (or the dimmed backdrop) through it. Paint
  // it in the sheet's colour so a full-width sheet reaches the screen edge. A
  // sheet given its own geometry (a floating dock) keeps the map beneath it.
  const navFill = sheetStyle ? null : (
    <View pointerEvents="none" style={[styles.navFill, { height: sheetBottom }]} />
  );

  if (mode === 'map') {
    return (
      <View
        // Transparent rather than `display: 'none'`, which lays the contents out at
        // no height and so forgets how far they were scrolled.
        style={[styles.mapLayer, hidden && styles.hidden]}
        pointerEvents={hidden ? 'none' : 'box-none'}
        importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      >
        {navFill}
        {surface}
      </View>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={goBack}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={tr('Close sheet')}
        />
        {navFill}
        {surface}
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  mapLayer: { position: 'absolute', inset: 0 },
  hidden: { opacity: 0 },
  backdrop: {
    flex: 1,
    backgroundColor: theme.backdrop,
    justifyContent: 'flex-end',
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    backgroundColor: theme.surface,
    borderTopLeftRadius: SHEET_RADIUS,
    borderTopRightRadius: SHEET_RADIUS,
    elevation: 16,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: -3 },
  },
  navFill: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.surface,
  },
  handleTouch: { height: 28, alignItems: 'center', justifyContent: 'center' },
  handleButton: {
    width: 64,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The text colour thinned out: solid, it was the darkest thing on the sheet.
  handle: { width: 32, height: 4, borderRadius: 2, backgroundColor: theme.handle, opacity: 0.4 },
  content: {
    flex: 1,
    overflow: 'hidden',
    paddingHorizontal: 20,
  },
});
