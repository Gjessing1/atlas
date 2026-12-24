import { identifyPictureCredit, identifyPictureLabel, type IdentifyPicture, tr } from '@atlas/core';
import { useState } from 'react';
import {
  FlatList,
  Image,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Glyph } from './LucideIcon';
import { Pressable } from './Pressable';
import { theme } from './theme';

/** One picture of an answer over the whole screen; swipe for the next. */
function PictureViewer({
  pictures,
  first,
  onClose,
}: {
  pictures: readonly IdentifyPicture[];
  first: number;
  onClose: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(first);
  const picture = pictures[index];
  if (!picture) return null;
  const credit = identifyPictureCredit(picture);
  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.screen} testID="picture-viewer">
        <FlatList
          // Pages are as wide as the window, so a rotation starts the list again.
          key={width}
          data={pictures}
          keyExtractor={(item) => item.url}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={index}
          getItemLayout={(_, at) => ({ length: width, offset: width * at, index: at })}
          // Originals are a megabyte each: only the neighbours are fetched ahead.
          initialNumToRender={1}
          windowSize={3}
          onMomentumScrollEnd={({ nativeEvent }) =>
            setIndex(Math.round(nativeEvent.contentOffset.x / width))
          }
          renderItem={({ item }) => (
            <View style={{ width, height }}>
              {/* The thumbnail, already on the card, holds the place while the original loads. */}
              <Image
                source={{ uri: item.thumbUrl }}
                style={StyleSheet.absoluteFill}
                resizeMode="contain"
              />
              <Image
                source={{ uri: item.url }}
                style={StyleSheet.absoluteFill}
                resizeMode="contain"
                accessible
                accessibilityLabel={identifyPictureLabel(item)}
              />
            </View>
          )}
        />
        <View
          style={[
            styles.foot,
            {
              paddingBottom: insets.bottom + 12,
              paddingLeft: insets.left + 16,
              paddingRight: insets.right + 16,
            },
          ]}
        >
          <View style={styles.titleRow}>
            <Text style={styles.title}>{picture.title}</Text>
            {pictures.length > 1 ? (
              <Text style={styles.words}>
                {tr('{index} of {count}', { index: index + 1, count: pictures.length })}
              </Text>
            ) : null}
          </View>
          {picture.caption ? <Text style={styles.words}>{picture.caption}</Text> : null}
          <View style={styles.titleRow}>
            <Text style={[styles.words, styles.credit]} testID="picture-credit">
              {credit ?? ''}
            </Text>
            <Pressable
              accessibilityRole="link"
              style={styles.original}
              onPress={() => void Linking.openURL(picture.url)}
            >
              <Text style={styles.originalText}>{tr('Open original ↗')}</Text>
            </Pressable>
          </View>
        </View>
        <Pressable
          style={[styles.close, { top: insets.top + 8, right: insets.right + 12 }]}
          accessibilityLabel={tr('Close picture')}
          onPress={onClose}
          testID="picture-close"
        >
          <Glyph name="x" size={24} color="#fff" />
        </Pressable>
      </View>
    </Modal>
  );
}

/** The pictures that came with an answer: thumbnails, and the viewer they open. */
export function PictureStrip({ pictures }: { pictures: readonly IdentifyPicture[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (pictures.length === 0) return null;
  return (
    <>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.strip}
        testID="destination-pictures"
      >
        {pictures.map((picture, index) => (
          <Pressable
            key={picture.url}
            accessibilityRole="imagebutton"
            accessibilityLabel={identifyPictureLabel(picture)}
            style={styles.tile}
            onPress={() => setOpen(index)}
            testID={`destination-picture-${index}`}
          >
            <Image source={{ uri: picture.thumbUrl }} style={styles.thumb} resizeMode="cover" />
            <Text style={styles.day}>{picture.day}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {open !== null ? (
        <PictureViewer pictures={pictures} first={open} onClose={() => setOpen(null)} />
      ) : null}
    </>
  );
}

/** What the strip adds to a card's height, for a sheet that sizes its opening by it. */
export const PICTURE_STRIP_HEIGHT = 84 + 12;

const SCRIM = 'rgba(0,0,0,0.62)';

const styles = StyleSheet.create({
  strip: { marginTop: 12, flexGrow: 0 },
  tile: { marginRight: 6, borderRadius: 8, overflow: 'hidden' },
  thumb: { width: 116, height: 84, backgroundColor: theme.surfaceMuted },
  day: {
    position: 'absolute',
    right: 3,
    bottom: 3,
    paddingHorizontal: 4,
    borderRadius: 4,
    backgroundColor: SCRIM,
    color: '#fff',
    fontSize: 10,
    fontWeight: '700',
  },
  screen: { flex: 1, backgroundColor: '#000' },
  foot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 12,
    gap: 2,
    backgroundColor: SCRIM,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { flex: 1, color: '#fff', fontSize: 14, fontWeight: '700' },
  words: { color: '#fff', fontSize: 13 },
  credit: { flex: 1 },
  original: { minHeight: 44, justifyContent: 'center' },
  originalText: { color: '#fff', fontSize: 13, textDecorationLine: 'underline' },
  close: {
    position: 'absolute',
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: SCRIM,
  },
});
