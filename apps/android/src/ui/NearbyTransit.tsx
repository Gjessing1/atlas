import { tr } from '@atlas/core';
import type { NearbyTransit, NearbyTransitRoute } from '@atlas/app-hooks';
import {
  departureInLabel,
  departureIsLive,
  entryRun,
  headingArrow,
  laterDeparturesLabel,
  nearbyStatusLabel,
  norwayClock,
  SERVICE_FALLBACK_COLOUR,
  serviceEntryLabel,
  serviceEntryNote,
  stopWalkLabel,
  TRANSIT_MODE_LABEL,
  transitNotices,
  type TransitDeparture,
  type TransitDepartureStop,
  type TransitLine,
  type TransitNotice,
  type TransitServiceCall,
  type TransitServiceEntry,
  type TransitStopGroup,
} from '@atlas/transit';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BottomSheet, SHEET_RADIUS, type BottomSheetHandle, type SheetSnap } from './BottomSheet';
import { Glyph, LucideIcon } from './LucideIcon';
import { useCardColors } from './PlaceCardParts';
import { Pressable } from './Pressable';
import { theme } from './theme';

function LineBadge({ line }: { line: TransitLine }) {
  const colors = useCardColors();
  return (
    <View style={[styles.badge, { backgroundColor: line.colour ?? colors.onTonal }]}>
      <Text
        style={[
          styles.badgeText,
          { color: line.colour ? (line.textColour ?? '#fff') : colors.tonal },
        ]}
        numberOfLines={1}
      >
        {line.publicCode}
      </Text>
    </View>
  );
}

/** The dot is the whole difference between a live time and a scheduled one. */
function LiveTime({ text, live }: { text: string; live: boolean }) {
  const colors = useCardColors();
  return (
    <View style={styles.time}>
      {live ? <View style={[styles.liveDot, { backgroundColor: colors.live }]} /> : null}
      <Text style={[styles.timeText, live && { color: colors.live }]}>{text}</Text>
    </View>
  );
}

const timeOf = (departure: TransitDeparture, { nowMs, stale }: NearbyTransit) => (
  <LiveTime
    text={departureInLabel(departure.expectedDepartureMs, nowMs)}
    live={departureIsLive(departure, stale)}
  />
);

function NoticeText({ notice }: { notice: TransitNotice }) {
  const colors = useCardColors();
  const { situation } = notice;
  const { url } = situation;
  return (
    <View style={styles.notice}>
      <Text style={styles.noticeTitle}>{situation.summary}</Text>
      {[situation.description, situation.advice].map((text) =>
        text ? (
          <Text key={text} style={[styles.noticeBody, { color: colors.onSurfaceVariant }]}>
            {text}
          </Text>
        ) : null,
      )}
      {url ? (
        <Pressable
          style={styles.noticeLink}
          accessibilityRole="link"
          onPress={() => void Linking.openURL(url)}
        >
          <Text style={styles.link}>{tr('More from the operator ↗')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** One line in one direction. The icon opens the notice; the rest opens the route. */
function ServiceRow({
  entry,
  nearby,
  testID,
}: {
  entry: TransitServiceEntry;
  nearby: NearbyTransit;
  testID: string;
}) {
  const colors = useCardColors();
  const [reading, setReading] = useState(false);
  const { nowMs, stale } = nearby;
  const notices = transitNotices(entry.departures);
  const arrow = headingArrow(entryRun(entry));
  const note = serviceEntryNote(entry);
  const later = laterDeparturesLabel(entry, nowMs);
  return (
    <View>
      <View style={styles.row}>
        <Pressable
          style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}
          accessibilityLabel={serviceEntryLabel(entry, nowMs, stale)}
          onPress={() => nearby.openRoute(entry)}
          testID={testID}
        >
          <LineBadge line={entry.line} />
          <View style={styles.rowText}>
            <View style={styles.towards}>
              {arrow ? (
                <View style={{ transform: [{ rotate: `${arrow.degrees}deg` }] }}>
                  <Glyph name="arrow-up" size={17} color={colors.onSurfaceVariant} />
                </View>
              ) : null}
              <Text style={[styles.destination, styles.rowText]} numberOfLines={1}>
                {entry.destination}
              </Text>
            </View>
            {/* Wraps rather than cut a stop's name short: the via tells two rows apart. */}
            {note ? (
              <Text style={[styles.sub, { color: colors.onSurfaceVariant }]}>{note}</Text>
            ) : null}
          </View>
          <View style={styles.times}>
            {entry.next ? (
              timeOf(entry.next, nearby)
            ) : (
              <Text style={[styles.timeText, styles.cancelled]}>{tr('Cancelled')}</Text>
            )}
            {later ? (
              <Text style={[styles.later, { color: colors.onSurfaceVariant }]}>{later}</Text>
            ) : null}
          </View>
        </Pressable>
        {notices.length > 0 ? (
          <Pressable
            style={styles.noticeButton}
            accessibilityLabel={tr('Service notice for line {publicCode}', {
              publicCode: entry.line.publicCode,
            })}
            accessibilityState={{ expanded: reading }}
            onPress={() => setReading(!reading)}
          >
            <LucideIcon
              id="triangle-exclamation-point"
              size={18}
              color={notices[0]!.active ? theme.warning : colors.onSurfaceVariant}
            />
          </Pressable>
        ) : null}
      </View>
      {reading ? notices.map((notice) => <NoticeText key={notice.key} notice={notice} />) : null}
    </View>
  );
}

function StopSection({
  group,
  nearby,
  idPrefix,
  onShow,
  onTop,
}: {
  group: TransitStopGroup;
  nearby: NearbyTransit;
  /** Tells the card's rows from the full list's, which can both be mounted. */
  idPrefix: string;
  /** Show the stop on the map; only the full list has it drawn there. */
  onShow?: () => void;
  /** Where the section starts in the list. */
  onTop?: (y: number) => void;
}) {
  const colors = useCardColors();
  const { stop } = group;
  const walk = stopWalkLabel(stop);
  const heading = (
    <>
      <Text style={styles.stopName} numberOfLines={1} accessibilityRole="header">
        {stop.name}
      </Text>
      {walk ? <Text style={[styles.small, { color: colors.onSurfaceVariant }]}>{walk}</Text> : null}
    </>
  );
  return (
    <View
      onLayout={onTop && (({ nativeEvent }) => onTop(nativeEvent.layout.y))}
      onTouchStart={onShow && (() => nearby.highlightStop(stop.id))}
    >
      {onShow ? (
        <Pressable
          style={[styles.stopHead, styles.stopButton]}
          accessibilityLabel={[stop.name, walk].filter(Boolean).join(', ')}
          accessibilityHint={tr('Shows the stop on the map')}
          onPress={() => {
            // A screen reader's press comes without a touch.
            nearby.highlightStop(stop.id);
            onShow();
          }}
          testID={`transit-stop-${stop.name}`}
        >
          {/* The stop's marker on the map, ringed when that one is. */}
          <View style={styles.stopMark}>
            {/* Its own view: Android squares a rounded view that gains its colour later. */}
            {nearby.highlighted === stop.id ? <View style={styles.stopRing} /> : null}
            <View style={styles.stopDot} />
          </View>
          {heading}
        </Pressable>
      ) : (
        <View style={styles.stopHead}>{heading}</View>
      )}
      <View style={[styles.rows, { backgroundColor: colors.container }]}>
        {group.entries.map((entry) => (
          <ServiceRow
            key={entry.key}
            entry={entry}
            nearby={nearby}
            testID={`${idPrefix}-${entry.line.publicCode}-${entry.destination}`}
          />
        ))}
      </View>
    </View>
  );
}

function Note({ children }: { children: ReactNode }) {
  const colors = useCardColors();
  return <Text style={[styles.small, { color: colors.onSurfaceVariant }]}>{children}</Text>;
}

function TextButton({
  label,
  disabled,
  chevron = false,
  onPress,
  testID,
}: {
  label: string;
  disabled?: boolean;
  chevron?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.textButton, (pressed || disabled) && styles.pressed]}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      <Text style={styles.link}>{label}</Text>
      {chevron ? <Glyph name="chevron-right" color={theme.accent} size={18} /> : null}
    </Pressable>
  );
}

function StatusLine({ nearby }: { nearby: NearbyTransit }) {
  return (
    <View>
      <Note>{nearbyStatusLabel(nearby.updatedMs, nearby.stale)}</Note>
      {nearby.stale ? <TextButton label={tr('Try again')} onPress={nearby.refresh} /> : null}
    </View>
  );
}

/** Loading, failed or empty: what stands where the rows will be. */
function EmptyState({ nearby }: { nearby: NearbyTransit }) {
  if (nearby.groups === null) {
    return nearby.error ? (
      <View>
        <Note>{nearby.error}</Note>
        <TextButton label={tr('Try again')} onPress={nearby.refresh} />
      </View>
    ) : (
      <Note>{tr('Looking up departures…')}</Note>
    );
  }
  return (
    <Note>
      {nearby.groups.length === 0
        ? tr('No public transport stop within 1.5 km.')
        : tr('Nothing leaves nearby in the next three hours.')}
    </Note>
  );
}

/** The few rows inside the place card, which does the scrolling. */
export function NearbyDepartures({ nearby }: { nearby: NearbyTransit }) {
  const { compact, groups } = nearby;
  return (
    <View style={styles.section} testID="nearby-departures">
      {compact.length > 0 ? (
        compact.map((group) => (
          <StopSection
            key={group.stop.id}
            group={group}
            nearby={nearby}
            idPrefix="nearby-service"
          />
        ))
      ) : (
        <EmptyState nearby={nearby} />
      )}
      {groups && groups.length > 0 ? (
        <TextButton
          label={tr('View all departures')}
          chevron
          onPress={nearby.showAll}
          testID="nearby-view-all"
        />
      ) : null}
      {groups ? <StatusLine nearby={nearby} /> : null}
    </View>
  );
}

function SheetHead({
  title,
  subtitle,
  badge,
  backLabel,
  onBack,
  testID,
}: {
  title: string;
  subtitle: string;
  badge?: ReactNode;
  backLabel: string;
  onBack: () => void;
  testID: string;
}) {
  const colors = useCardColors();
  return (
    <View style={styles.head}>
      <Pressable
        style={styles.back}
        accessibilityLabel={backLabel}
        onPress={onBack}
        testID={testID}
      >
        <Glyph name="chevron-left" size={26} color={colors.onSurfaceVariant} />
      </Pressable>
      {badge}
      <View style={styles.rowText}>
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        <Text style={[styles.small, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
    </View>
  );
}

function CallRow({
  call,
  index,
  last,
  selected,
  colour,
  onPress,
  onLayout,
}: {
  call: TransitServiceCall;
  index: number;
  last: boolean;
  selected: boolean;
  colour: string;
  onPress: () => void;
  onLayout: (y: number) => void;
}) {
  const colors = useCardColors();
  const first = index === 0;
  const note = call.cancelled
    ? tr('Not served')
    : first
      ? [
          tr('Board here'),
          call.quay.publicCode && tr('platform {code}', { code: call.quay.publicCode }),
        ]
          .filter(Boolean)
          .join(', ')
      : call.alighting
        ? null
        : tr('Pick-up only');
  return (
    <View onLayout={({ nativeEvent }) => onLayout(nativeEvent.layout.y)}>
      <Pressable
        style={[styles.call, selected && { backgroundColor: colors.container }]}
        accessibilityState={{ selected }}
        onPress={onPress}
        testID={`transit-call-${index}`}
      >
        <View style={styles.rail}>
          <View style={[styles.railPart, { backgroundColor: first ? 'transparent' : colour }]} />
          <View style={[styles.railPart, { backgroundColor: last ? 'transparent' : colour }]} />
          <View
            style={[
              styles.railDot,
              { borderColor: colour, backgroundColor: first ? colour : '#fff' },
            ]}
          />
        </View>
        <View style={styles.rowText}>
          <Text
            style={[
              styles.destination,
              selected && styles.selected,
              call.cancelled && styles.cancelled,
            ]}
            numberOfLines={1}
          >
            {call.name}
          </Text>
          {note ? (
            <Text style={[styles.sub, { color: colors.onSurfaceVariant }]}>{note}</Text>
          ) : null}
        </View>
        <LiveTime
          text={norwayClock(first ? call.expectedDepartureMs : call.expectedArrivalMs)}
          live={call.realtime}
        />
      </Pressable>
    </View>
  );
}

function RouteNotice({ notice }: { notice: TransitNotice }) {
  const colors = useCardColors();
  const [open, setOpen] = useState(false);
  return (
    <View style={[styles.rows, { backgroundColor: colors.container }]}>
      <Pressable
        style={styles.routeNotice}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
      >
        <LucideIcon
          id="triangle-exclamation-point"
          size={18}
          color={notice.active ? theme.warning : colors.onSurfaceVariant}
        />
        <Text style={[styles.noticeBody, styles.rowText, styles.onSurface]} numberOfLines={1}>
          {notice.situation.summary}
        </Text>
        <Glyph
          name={open ? 'chevron-up' : 'chevron-down'}
          color={colors.onSurfaceVariant}
          size={18}
        />
      </Pressable>
      {open ? <NoticeText notice={notice} /> : null}
    </View>
  );
}

function RouteDetail({
  nearby,
  detail,
  onShowStop,
  onReveal,
}: {
  nearby: NearbyTransit;
  detail: NearbyTransitRoute;
  onShowStop: (call: TransitServiceCall) => void;
  /** Scroll so this offset into the content shows. */
  onReveal: (y: number) => void;
}) {
  const colors = useCardColors();
  const { nowMs } = nearby;
  const { entry, departure, route, walk, selectedStop } = detail;
  const notices = transitNotices([departure, ...(route?.calls ?? [])]);
  const runs = entry.departures.includes(departure)
    ? entry.departures
    : [departure, ...entry.departures];
  const walkText = walk
    ? stopWalkLabel({ ...entry.stop, distanceM: walk.distanceM })
    : stopWalkLabel(entry.stop);
  const listTop = useRef(0);
  const callTops = useRef<number[]>([]);
  const reveal = useRef(onReveal);
  reveal.current = onReveal;
  // Chosen on the map: bring its row into the sheet.
  useEffect(() => {
    if (selectedStop === null) return;
    const top = callTops.current[selectedStop];
    if (top !== undefined) reveal.current(listTop.current + top);
  }, [selectedStop]);
  return (
    <View style={styles.section}>
      <View style={styles.runs}>
        {runs.map((run, index) => {
          const chosen = run === departure;
          return (
            <Pressable
              key={run.id}
              style={[
                styles.run,
                chosen && { backgroundColor: colors.tonal, borderColor: colors.tonal },
                run.cancelled && styles.pressed,
              ]}
              disabled={run.cancelled}
              accessibilityState={{ selected: chosen, disabled: run.cancelled }}
              onPress={() => nearby.selectDeparture(run)}
              testID={`transit-run-${index}`}
            >
              {run.cancelled ? (
                <Text style={[styles.timeText, styles.cancelled]}>{tr('Cancelled')}</Text>
              ) : run.expectedDepartureMs < nowMs - 30_000 ? (
                <Text style={styles.timeText}>
                  {tr('Left {norwayClock}', { norwayClock: norwayClock(run.expectedDepartureMs) })}
                </Text>
              ) : (
                timeOf(run, nearby)
              )}
            </Pressable>
          );
        })}
      </View>
      {walkText ? <Note>{tr('{walkText} to the stop', { walkText })}</Note> : null}
      {notices.map((notice) => (
        <RouteNotice key={notice.key} notice={notice} />
      ))}
      {detail.loading ? <Note>{tr('Looking up the route…')}</Note> : null}
      {detail.error ? <Note>{detail.error}</Note> : null}
      {route && !route.shapes.some(Boolean) ? (
        <Note>
          {tr(
            'The operator has not published this route’s line, so only its stops are on the map.',
          )}
        </Note>
      ) : null}
      {route ? (
        <>
          <TextButton
            label={detail.whole ? tr('Show where to board') : tr('Show the whole route')}
            onPress={() => nearby.setWhole(!detail.whole)}
            testID="transit-whole-route"
          />
          <View onLayout={({ nativeEvent }) => (listTop.current = nativeEvent.layout.y)}>
            {route.calls.map((call, index) => (
              <CallRow
                key={call.position}
                call={call}
                index={index}
                last={index === route.calls.length - 1}
                selected={selectedStop === index}
                colour={entry.line.colour ?? theme.accent}
                onLayout={(y) => (callTops.current[index] = y)}
                onPress={() => {
                  nearby.selectStop(index);
                  onShowStop(call);
                }}
              />
            ))}
          </View>
        </>
      ) : null}
      <StatusLine nearby={nearby} />
    </View>
  );
}

/**
 * Every stop's departures, and one service's route over it. The list stays
 * mounted under the route, so going back finds it scrolled where it was.
 */
export function TransitSheets({
  nearby,
  placeName,
  bottomInset,
  dockWidth,
  onShowStop,
  onRouteCover,
  onShowNearbyStop,
  onListCover,
}: {
  nearby: NearbyTransit;
  placeName: string;
  bottomInset: number;
  dockWidth?: number;
  onShowStop: (call: TransitServiceCall) => void;
  /** How much of the bottom the route's sheet covers, for framing the map. */
  onRouteCover: (height: number) => void;
  onShowNearbyStop: (stop: TransitDepartureStop) => void;
  /** The same for the list's sheet. */
  onListCover: (height: number) => void;
}) {
  const { route, back, revealed } = nearby;
  const list = useRef<BottomSheetHandle>(null);
  const listSnap = useRef<SheetSnap>('half');
  const listScroll = useRef<ScrollView>(null);
  const stopTops = useRef(new Map<string, number>());
  // Picked on the map: bring its departures to the top of the list.
  useEffect(() => {
    if (!revealed) return;
    // A sheet down at its header has nowhere to scroll them to.
    if (listSnap.current === 'peek') list.current?.snapTo('half');
    const top = stopTops.current.get(revealed.stopId);
    if (top !== undefined) listScroll.current?.scrollTo({ y: top, animated: true });
  }, [revealed]);
  const scroll = useRef<ScrollView>(null);
  const sheet = useRef<BottomSheetHandle>(null);
  const docked =
    dockWidth === undefined
      ? undefined
      : { right: undefined, width: dockWidth, borderTopRightRadius: SHEET_RADIUS };
  const goBack = () => {
    back();
    return true;
  };
  const groups = nearby.groups ?? [];
  const served = groups.filter((group) => group.entries.length > 0);
  const quiet = groups.filter((group) => group.entries.length === 0);
  return (
    <>
      <BottomSheet
        ref={list}
        visible={nearby.allOpen}
        hidden={nearby.view === 'route'}
        mode="map"
        initialSnap="half"
        onSnapChange={(snap) => (listSnap.current = snap)}
        onCoverChange={onListCover}
        onClose={back}
        onBack={goBack}
        bottomInset={bottomInset}
        sheetStyle={docked}
        testID="transit-all-sheet"
      >
        <SheetHead
          title={tr('Departures nearby')}
          subtitle={tr('Around {placeName}', { placeName })}
          backLabel={tr('Back to {placeName}', { placeName })}
          onBack={back}
          testID="transit-all-back"
        />
        <ScrollView ref={listScroll} style={styles.scroll} testID="transit-all-scroll">
          <View style={styles.section}>
            {served.length > 0 ? (
              served.map((group) => (
                <StopSection
                  key={group.stop.id}
                  group={group}
                  nearby={nearby}
                  idPrefix="transit-service"
                  onTop={(y) => stopTops.current.set(group.stop.id, y)}
                  onShow={() => {
                    // A full sheet hides the map the stop is about to be shown on.
                    if (listSnap.current === 'full') list.current?.snapTo('half');
                    onShowNearbyStop(group.stop);
                  }}
                />
              ))
            ) : (
              <EmptyState nearby={nearby} />
            )}
            {served.length > 0 && quiet.length > 0 ? (
              <Note>
                {tr('Nothing in the next three hours from ')}
                {quiet.map(({ stop }) => stop.name).join(', ')}.
              </Note>
            ) : null}
            {nearby.loadMore ? (
              <TextButton
                label={nearby.loading ? tr('Looking for more stops…') : tr('Show more stops')}
                disabled={nearby.loading}
                onPress={nearby.loadMore}
                testID="transit-more-stops"
              />
            ) : null}
            {nearby.groups ? <StatusLine nearby={nearby} /> : null}
          </View>
        </ScrollView>
      </BottomSheet>
      {route ? (
        <BottomSheet
          ref={sheet}
          visible
          mode="map"
          initialSnap="half"
          onClose={back}
          onBack={goBack}
          bottomInset={bottomInset}
          sheetStyle={docked}
          onCoverChange={onRouteCover}
          testID="transit-route-sheet"
        >
          <SheetHead
            title={route.entry.destination}
            subtitle={[
              TRANSIT_MODE_LABEL[route.entry.mode],
              tr('from {name}', { name: route.entry.stop.name }),
              route.departure.quay.publicCode &&
                tr('platform {code}', { code: route.departure.quay.publicCode }),
            ]
              .filter(Boolean)
              .join(' · ')}
            badge={<LineBadge line={route.entry.line} />}
            backLabel={
              nearby.allOpen
                ? tr('Back to all departures')
                : tr('Back to {placeName}', { placeName })
            }
            onBack={back}
            testID="transit-route-back"
          />
          <ScrollView ref={scroll} style={styles.scroll} testID="transit-route-scroll">
            <RouteDetail
              nearby={nearby}
              detail={route}
              onShowStop={(call) => {
                // A full sheet hides the map the stop is about to be shown on.
                sheet.current?.snapTo('half');
                onShowStop(call);
              }}
              onReveal={(y) => scroll.current?.scrollTo({ y: Math.max(0, y - 60), animated: true })}
            />
          </ScrollView>
        </BottomSheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: 12, paddingTop: 4, paddingBottom: 12 },
  stopHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  stopButton: { alignItems: 'center', minHeight: 48, marginBottom: 0 },
  stopMark: { padding: 4 },
  stopRing: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(112, 72, 201, 0.3)',
  },
  stopDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: SERVICE_FALLBACK_COLOUR,
  },
  stopName: { flex: 1, color: theme.text, fontSize: 15, fontWeight: '600' },
  small: { fontSize: 13 },
  rows: { borderRadius: 16, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  rowMain: {
    flex: 1,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  rowText: { flex: 1, minWidth: 0 },
  badge: {
    minWidth: 40,
    maxWidth: 68,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    alignItems: 'center',
  },
  badgeText: { fontSize: 14, fontWeight: '700' },
  destination: { color: theme.text, fontSize: 15 },
  selected: { fontWeight: '700' },
  sub: { fontSize: 13 },
  towards: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  times: { alignItems: 'flex-end' },
  later: { fontSize: 13, fontVariant: ['tabular-nums'] },
  time: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  timeText: { color: theme.text, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  cancelled: { color: theme.danger },
  noticeButton: { width: 48, marginLeft: -10, alignItems: 'center', justifyContent: 'center' },
  notice: { paddingHorizontal: 14, paddingBottom: 10, gap: 4 },
  noticeTitle: { color: theme.text, fontSize: 14, fontWeight: '600' },
  noticeBody: { fontSize: 14 },
  onSurface: { color: theme.text },
  noticeLink: { minHeight: 44, justifyContent: 'center' },
  routeNotice: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
  },
  link: { color: theme.accent, fontSize: 15, fontWeight: '600' },
  textButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: -12, marginBottom: 4 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { color: theme.text, fontSize: 19, fontWeight: '600' },
  scroll: { flex: 1 },
  runs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  run: {
    minHeight: 48,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
  },
  call: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingRight: 8,
    borderRadius: 10,
  },
  rail: { width: 22, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  railPart: { width: 4, flex: 1 },
  railDot: { position: 'absolute', width: 12, height: 12, borderRadius: 6, borderWidth: 2.5 },
  pressed: { opacity: 0.6 },
});
