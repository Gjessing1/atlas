import { tr } from '@atlas/core';
import type { BoatDepth, DepthWatch } from '@atlas/app-hooks';
import { boatRoute, noticesInOrder } from '@atlas/navigation';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { DepthWatchSettings } from '../depth/DepthControls';
import type { DestinationTarget } from '../ui/DestinationCard';
import { NavArrowIcon } from '../ui/icons';
import type { ScreenInsets } from '../ui/insets';
import { LucideIcon } from '../ui/LucideIcon';
import { Pressable } from '../ui/Pressable';
import { AnchorChip } from './AnchorChip';
import { AnchorFooter, AnchorRunning, AnchorSetup, AnchorStopAsk } from './AnchorPanel';
import { BoatDock } from './BoatDock';
import { BoatNotices } from './BoatNotices';
import { BoatBody, BoatHead } from './BoatPanel';
import { Ask, BOAT_TOUCH, BoatButton, BoatText, MobButton, useBoatColors } from './boatParts';
import { BOAT_BOX, BOAT_COLOR, HULL_INNER_PATH, HULL_PATH } from './boatShape';
import { BoatTapCard } from './BoatTapCard';
import { MobBody, MobCalls, MobHead } from './MobPanel';
import type { BoatView } from './useBoatView';

export interface BoatScreenProps {
  view: BoatView;
  depth: BoatDepth;
  depthWatch: DepthWatch;
  insets: ScreenInsets;
  /** The spot last tapped on the chart. */
  target: DestinationTarget | null;
  onCloseTarget: () => void;
}

/** Everything the boat screen and the anchor watch draw over the map. */
export function BoatScreen({
  view,
  depth,
  depthWatch,
  insets,
  target,
  onCloseTarget,
}: BoatScreenProps) {
  const { boat, anchor, on, anchorOpen, owns, viewport, camera, ask, setAsk } = view;
  if (!owns) return null;
  const { map } = viewport;
  const { mob } = boat;
  const openHeight = map.bottom - map.top;
  const sides = { left: map.left + 12, right: insets.side.right + 12 };
  return (
    <>
      {camera.following ? <BoatMarker view={view} /> : null}
      {on ? (
        // Clear of the map credits' button in the corner.
        <View
          style={[styles.stack, { top: insets.top + 8, left: map.left + 60, right: sides.right }]}
          pointerEvents="box-none"
        >
          {anchorOpen ? null : <AnchorChip anchor={anchor} />}
          {mob ? null : <BoatNotices notices={noticesInOrder(boat.notices, depthWatch.notices)} />}
        </View>
      ) : null}
      <View
        style={[styles.stack, { bottom: viewportBottom(view), ...sides }]}
        pointerEvents="box-none"
      >
        <View style={styles.mapRow} pointerEvents="box-none">
          {camera.freed ? (
            <Floating>
              <BoatButton
                kind="accent"
                icon={<NavArrowIcon color="#ffffff" notchColor={BOAT_COLOR} />}
                onPress={camera.recentre}
                testID="boat-recentre"
              >
                {tr('Re-centre')}
              </BoatButton>
            </Floating>
          ) : (
            <View />
          )}
          {on && !anchorOpen ? (
            <Floating>
              <BoatButton
                onPress={() =>
                  boat.setOrientation(boat.orientation === 'course-up' ? 'north-up' : 'course-up')
                }
                label={
                  boat.orientation === 'course-up'
                    ? tr('Map turns with the course. Switch to north up.')
                    : tr('Map has north up. Switch to course up.')
                }
                testID="boat-orientation"
              >
                {boat.orientation === 'course-up' ? tr('Course up') : tr('North up')}
              </BoatButton>
            </Floating>
          ) : null}
        </View>
        {on && target && !anchorOpen && !mob ? (
          <BoatTapCard
            target={target}
            maxHeight={Math.max(120, Math.round(openHeight * 0.5))}
            onSteer={() => {
              // A route replaced by one tap on a wet screen is a route lost, so that is asked first.
              if (boat.route) setAsk('steer');
              else steerTo(boat, target, onCloseTarget);
            }}
            onClose={onCloseTarget}
          />
        ) : null}
      </View>
      <Panel
        view={view}
        depth={depth}
        depthWatch={depthWatch}
        bottomInset={insets.bottom}
        ask={ask === 'steer' && !target ? null : ask}
        setAsk={setAsk}
        target={target}
        onCloseTarget={onCloseTarget}
      />
    </>
  );
}

function steerTo(boat: BoatView['boat'], target: DestinationTarget, done: () => void) {
  boat.start(
    boatRoute([
      { pos: { lat: target.lat, lng: target.lng }, name: target.unnamed ? undefined : target.name },
    ]),
  );
  done();
}

const viewportBottom = ({ viewport }: BoatView) => viewport.coursePadding.bottom + 12;

/** Buttons on the map need an edge: their own colour can be the chart's. */
function Floating({ children }: { children: ReactNode }) {
  const colors = useBoatColors();
  return <View style={[styles.floating, { backgroundColor: colors.panel }]}>{children}</View>;
}

/** The boat where the camera holds it, bow along the course; a dot when that is unknown (B4). */
function BoatMarker({ view }: { view: BoatView }) {
  const { boat, viewport } = view;
  const centred = boat.mob !== null || boat.orientation === 'north-up';
  const { x, y } = centred ? viewport.centredAnchor : viewport.courseAnchor;
  const live = boat.status.state === 'live';
  const course = boat.fix?.courseDeg ?? null;
  const color = live ? BOAT_COLOR : '#6b7280';
  if (course === null) {
    return (
      <View
        pointerEvents="none"
        style={[styles.dot, { left: x - 13, top: y - 13, backgroundColor: color }]}
        testID="boat-marker-dot"
      />
    );
  }
  const turn = course - (boat.mapBearing ?? 0);
  return (
    <View
      pointerEvents="none"
      style={[
        styles.marker,
        {
          left: x - BOAT_BOX / 2,
          top: y - BOAT_BOX / 2,
          transform: [{ rotate: `${Math.round(turn)}deg` }],
        },
      ]}
      testID="boat-marker"
    >
      <Svg width={BOAT_BOX} height={BOAT_BOX} viewBox={`0 0 ${BOAT_BOX} ${BOAT_BOX}`}>
        <Path d={HULL_PATH} fill="#ffffff" />
        <Path d={HULL_INNER_PATH} fill={color} />
      </Svg>
    </View>
  );
}

/** What is looked for ahead, and the way to change it. A watch nobody can see is not trusted. */
function DepthLine({ watch, onOpen }: { watch: DepthWatch; onOpen: () => void }) {
  const colors = useBoatColors();
  if (!watch.line) return null;
  return (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [
        styles.depthLine,
        { borderColor: colors.line },
        pressed && styles.pressed,
      ]}
      accessibilityRole="button"
      accessibilityLabel={tr('Depth warnings. {line}. Change.', {
        line: [watch.line, watch.caveat].filter(Boolean).join('. '),
      })}
      testID="boat-depth-line"
    >
      <View style={styles.fill}>
        <BoatText size={15} lines={3}>
          {watch.line}
        </BoatText>
        {watch.caveat ? (
          <BoatText quiet size={13} lines={3}>
            {watch.caveat}
          </BoatText>
        ) : null}
      </View>
      <BoatText bold size={15} color={colors.accent}>
        {tr('Change')}
      </BoatText>
    </Pressable>
  );
}

function Panel({
  view,
  depth,
  depthWatch,
  bottomInset,
  ask,
  setAsk,
  target,
  onCloseTarget,
}: {
  view: BoatView;
  depth: BoatDepth;
  depthWatch: DepthWatch;
  bottomInset: number;
  ask: BoatView['ask'];
  setAsk: BoatView['setAsk'];
  target: DestinationTarget | null;
  onCloseTarget: () => void;
}) {
  const colors = useBoatColors();
  const { boat, anchor, on, anchorOpen, viewport, setDockHeight } = view;
  const { mob } = boat;
  const close = () => setAsk(null);
  const dock = { viewport, bottomInset, onHeight: setDockHeight };
  const mobButton = on ? <MobButton onPress={boat.markMob} /> : null;

  if (mob) {
    const alarm = anchor.status?.alarm !== 'none' && anchor.status !== null;
    return (
      <BoatDock
        {...dock}
        testID="boat-mob-panel"
        head={
          <>
            <MobHead mob={mob} />
            {ask === 'mob' ? (
              <Ask
                title={tr('End man overboard?')}
                detail={tr('The marked position is deleted.')}
                actions={[
                  {
                    label: tr('Keep going back'),
                    kind: 'accent',
                    onPress: close,
                    testID: 'boat-mob-end-no',
                  },
                  {
                    label: tr('End it'),
                    kind: 'danger',
                    onPress: boat.clearMob,
                    testID: 'boat-mob-end-yes',
                  },
                ]}
              />
            ) : null}
          </>
        }
        footer={
          ask === 'mob' ? null : (
            <>
              <MobCalls />
              <BoatButton onPress={() => setAsk('mob')} testID="boat-mob-end">
                {tr('End')}
              </BoatButton>
            </>
          )
        }
      >
        <MobBody boat={boat} mob={mob} />
        {alarm && !anchor.silenced ? (
          <BoatButton onPress={anchor.silence} testID="anchor-silence">
            {tr('Silence the anchor alarm')}
          </BoatButton>
        ) : null}
      </BoatDock>
    );
  }

  if (anchorOpen) {
    const { draft } = anchor;
    return (
      <BoatDock
        {...dock}
        testID="anchor-panel"
        head={on ? <BoatHead boat={boat} compact /> : undefined}
        footer={
          ask === 'anchor-stop' ? (
            <>
              <View style={styles.fill} />
              {mobButton}
            </>
          ) : (
            <>
              <AnchorFooter anchor={anchor} onAskStop={() => setAsk('anchor-stop')} />
              {mobButton}
            </>
          )
        }
      >
        {ask === 'anchor-stop' ? (
          <AnchorStopAsk onKeep={close} onStop={anchor.stop} />
        ) : draft ? (
          <AnchorSetup anchor={anchor} draft={draft} />
        ) : (
          <AnchorRunning anchor={anchor} />
        )}
      </BoatDock>
    );
  }

  const steering = boat.route !== null;
  return (
    <BoatDock
      {...dock}
      testID="boat-panel"
      head={<BoatHead boat={boat} />}
      footer={
        <>
          {ask === 'end' || ask === 'steer' ? (
            <View style={styles.fill} />
          ) : (
            <>
              <BoatButton
                grow
                onPress={() => setAsk('end')}
                label={tr('End the trip')}
                testID="boat-end"
              >
                {tr('End')}
              </BoatButton>
              {anchor.available ? (
                <BoatButton
                  grow
                  onPress={anchor.show}
                  label={anchor.status ? tr('Anchor watch, on') : tr('Anchor watch')}
                  icon={<LucideIcon id="anchor" size={22} color={colors.ink} />}
                  testID="boat-anchor"
                >
                  {tr('Anchor')}
                </BoatButton>
              ) : null}
            </>
          )}
          {mobButton}
        </>
      }
    >
      {ask === 'end' ? (
        <Ask
          title={steering ? tr('End the route?') : tr('End the trip?')}
          actions={[
            { label: tr('Keep going'), kind: 'accent', onPress: close, testID: 'boat-end-no' },
            ...(steering
              ? [
                  {
                    label: tr('End the route only'),
                    onPress: () => {
                      boat.endRoute();
                      close();
                    },
                    testID: 'boat-end-route',
                  },
                ]
              : []),
            { label: tr('End the trip'), onPress: boat.stop, testID: 'boat-end-yes' },
          ]}
        />
      ) : ask === 'steer' && target ? (
        <Ask
          title={tr('Steer for {name} instead?', {
            name: target.unnamed ? tr('this point') : target.name,
          })}
          detail={tr('The route you are steering ends.')}
          actions={[
            { label: tr('Keep my route'), kind: 'accent', onPress: close, testID: 'boat-steer-no' },
            {
              label: tr('Steer here'),
              onPress: () => {
                close();
                steerTo(boat, target, onCloseTarget);
              },
              testID: 'boat-steer-yes',
            },
          ]}
        />
      ) : ask === 'depth' ? (
        <>
          {/* Beside the heading: under the settings it is off the bottom of the panel. */}
          <View style={styles.settingsHead}>
            <BoatText bold size={20}>
              {tr('Shallow water')}
            </BoatText>
            <BoatButton kind="accent" onPress={close} testID="boat-depth-done">
              {tr('Done')}
            </BoatButton>
          </View>
          <DepthWatchSettings depth={depth} />
        </>
      ) : ask === 'trip' ? (
        <Ask
          title={tr('Set the trip to zero?')}
          actions={[
            { label: tr('Keep it'), kind: 'accent', onPress: close, testID: 'boat-trip-no' },
            {
              label: tr('Set to zero'),
              onPress: () => {
                boat.resetTrip();
                close();
              },
              testID: 'boat-trip-yes',
            },
          ]}
        />
      ) : (
        <>
          <DepthLine watch={depthWatch} onOpen={() => setAsk('depth')} />
          <BoatBody boat={boat} onTrip={() => setAsk('trip')} />
        </>
      )}
    </BoatDock>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  stack: { position: 'absolute', gap: 10 },
  mapRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 10,
  },
  settingsHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  depthLine: {
    minHeight: BOAT_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  pressed: { opacity: 0.7 },
  floating: { borderRadius: 16, elevation: 5 },
  dot: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 4,
    borderColor: '#ffffff',
    elevation: 4,
  },
  marker: { position: 'absolute', width: BOAT_BOX, height: BOAT_BOX },
});
