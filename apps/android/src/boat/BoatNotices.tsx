import { tr } from '@atlas/core';
import type { BoatNotice } from '@atlas/navigation';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Glyph } from '../ui/LucideIcon';
import { BoatIconButton, BoatText, useBoatColors } from './boatParts';

/** More than this would hide the water the notices are about. */
const SHOWN = 2;

/** A notice that got worse, or is now about something else, is a new one. */
const keyOf = ({ id, level, title }: BoatNotice) => `${id}|${level}|${title}`;

/** What to know now, worded by the shared rules; each can be put away until it comes back. */
export function BoatNotices({ notices }: { notices: readonly BoatNotice[] }) {
  const colors = useBoatColors();
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  // Put away for as long as it lasts: the next shoal has to be seen again.
  useEffect(() => {
    const now = new Set(notices.map(keyOf));
    setSeen((before) => {
      const kept = [...before].filter((key) => now.has(key));
      return kept.length === before.size ? before : new Set(kept);
    });
  }, [notices]);
  const shown = notices.filter((notice) => !seen.has(keyOf(notice))).slice(0, SHOWN);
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
          label={tr('Put away: {title}', { title: notice.title })}
          onPress={() => setSeen((now) => new Set(now).add(keyOf(notice)))}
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
