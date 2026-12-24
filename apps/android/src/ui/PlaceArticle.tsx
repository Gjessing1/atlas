import { tr } from '@atlas/core';
import type { PlaceContent } from '@atlas/core';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Pressable } from './Pressable';

import { theme } from './theme';

/**
 * The Wikipedia "W" — the same mark on the article head and on every nearby
 * row, so "there is something to read here" reads as one thing across the card.
 */
export function WikiBadge() {
  return (
    <View style={styles.wikiBadge}>
      <Text style={styles.wikiBadgeText}>W</Text>
    </View>
  );
}

/**
 * One article summary as a sheet shows it: source, a link out, the lead text.
 * Shared by the destination card and the satellite sheet, so an article reads
 * the same whichever thing on the map it is about.
 */
export function PlaceArticle({ article }: { article: PlaceContent }) {
  return (
    <View style={styles.article}>
      <View style={styles.articleHead}>
        <View style={styles.articleSourceRow}>
          <WikiBadge />
          <Text style={styles.articleSource}>
            {article.source === 'wikipedia' ? 'Wikipedia' : 'Wikivoyage'}
            {article.offline ? tr(' · offline') : ''}
          </Text>
        </View>
        <Pressable onPress={() => void Linking.openURL(article.url)}>
          <Text style={styles.articleLink}>{tr('Read article')}</Text>
        </Pressable>
      </View>
      <Text style={styles.articleText}>{article.extract}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  article: { marginBottom: 10 },
  articleHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  articleSourceRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  articleSource: { color: theme.textMuted, fontWeight: '800', fontSize: 12 },
  articleLink: { color: theme.accent, fontWeight: '700', fontSize: 12 },
  articleText: { color: theme.text, fontSize: 13, lineHeight: 18, marginTop: 4 },
  wikiBadge: {
    width: 15,
    height: 15,
    borderRadius: 3,
    backgroundColor: theme.icon,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wikiBadgeText: { color: theme.surface, fontSize: 10, fontWeight: '900' },
});
