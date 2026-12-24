import type { BoatNotice } from '@atlas/navigation';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Glyph } from '../ui/LucideIcon';
import { BoatIconButton, BoatText, useBoatColors } from './boatParts';

/** More than this would hide the water the notices are about. */
const SHOWN = 2;

/** What to know now, worded by the shared rules; each can be put away. */
export function BoatNotices({ notices }: { notices: readonly BoatNotice[] }) {
  const colors = useBoatColors();
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const shown = notices.filter((notice) => !seen.has(notice.id)).slice(0, SHOWN);
  return shown.map((notice) => {
    const danger = notice.level === 'danger';
    const [fill, ink] = danger
      ? [colors.danger, '#ffffff']
      : notice.level === 'warning'
        ? [colors.warning, '#1c1300']
        : [colors.panel, colors.ink];
    return (
      <View
        key={notice.id}
        style={[styles.notice, { backgroundColor: fill }]}
        accessibilityLiveRegion={danger ? 'assertive' : 'polite'}
        testID={`boat-notice-${notice.id}`}
      >
        <View style={styles.text}>
          <BoatText bold size={17} color={ink} lines={2}>
            {notice.title}
          </BoatText>
          {notice.detail ? (
            <BoatText size={15} color={ink} lines={3}>
              {notice.detail}
            </BoatText>
          ) : null}
        </View>
        <BoatIconButton
          label={`Put away: ${notice.title}`}
          onPress={() => setSeen((now) => new Set(now).add(notice.id))}
          testID={`boat-notice-close-${notice.id}`}
        >
          <Glyph name="x" size={26} color={colors.ink} />
        </BoatIconButton>
      </View>
    );
  });
}

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 18,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 8,
    elevation: 5,
  },
  text: { flex: 1 },
});
