import { trn, tr } from '@atlas/core';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from './Pressable';

import { MenuIcon, NavArrowIcon, SearchIcon } from './icons';
import { useSideInsets } from './insets';
import { theme } from './theme';

interface MenuClusterProps {
  bottomInset: number;
  onToggleMenu: () => void;
  /** Hides search + route planning (they make no sense mid-trip). */
  following: boolean;
  onOpenSearch: () => void;
  /** Follow the live position with no destination (nav's `exploring` phase). */
  onExplore: () => void;
  /** The profile is Boat: following the position is the boat screen (docs/BOAT.md B7). */
  boating?: boolean;
  /** Data sources raising alerts: badged here, since Settings lives behind the menu. */
  alertCount?: number;
}

/**
 * Bottom-left primary actions: menu, search and route planning. The menu's
 * destinations live in MainMenuSheet; this component is only the map launcher.
 */
export function MenuCluster({
  bottomInset,
  onToggleMenu,
  following,
  onOpenSearch,
  onExplore,
  boating = false,
  alertCount = 0,
}: MenuClusterProps) {
  // Landscape moves the system navigation bar to a side: start inside it.
  const side = useSideInsets();
  return (
    <View
      style={[styles.menuWrap, { bottom: bottomInset + 24, left: side.left + 12 }]}
      pointerEvents="box-none"
    >
      <View style={styles.bottomRow}>
        <Pressable
          style={styles.roundButton}
          onPress={onToggleMenu}
          hitSlop={2}
          testID="open-menu"
          accessibilityRole="button"
          accessibilityLabel={
            alertCount > 0
              ? `${tr('Menu')} — ${trn(alertCount, '{n} data source needs attention', '{n} data sources need attention')}`
              : tr('Menu')
          }
        >
          <MenuIcon />
          {alertCount > 0 ? (
            <View style={styles.badge} testID="status-alert-badge" pointerEvents="none">
              <Text style={styles.badgeText}>{alertCount}</Text>
            </View>
          ) : null}
        </Pressable>
        {!following ? (
          <Pressable
            style={styles.roundButton}
            onPress={onOpenSearch}
            accessibilityLabel={tr('Search')}
            hitSlop={2}
            testID="search-open"
          >
            <SearchIcon />
          </Pressable>
        ) : null}
        {/* Follow the live position with no destination. Route planning starts
          from Search or a picked place, so the idle toolbar stays focused on
          the six persistent map controls. */}
        {!following ? (
          <Pressable
            style={styles.roundButton}
            onPress={onExplore}
            hitSlop={2}
            accessibilityRole="button"
            accessibilityLabel={
              boating ? tr('Open the boat screen') : tr('Follow my position without a destination')
            }
            testID="follow-position"
          >
            <NavArrowIcon />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  menuWrap: { position: 'absolute' },
  bottomRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  roundButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.surface,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: theme.warning,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 5,
  },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '700' },
});
