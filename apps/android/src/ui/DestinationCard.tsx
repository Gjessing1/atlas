import { elevationText, usePlaceFacts } from '@atlas/app-hooks';
import {
  fmtDistanceM,
  haversineM,
  identifyCardGroups,
  identifyCardImage,
  identifyCardLines,
  identifyCardPictures,
  identifyExpandLabel,
  identifyLinkLabel,
  identifyValueUrl,
  openingHoursComment,
  parseOpeningHours,
  placeLeadsWithMapFacts,
  websiteDisplayName,
  WIKIMEDIA_USER_AGENT,
  type NearbyPlaceArticle,
  type OverlayIdentifyGroup,
  type PlaceStand,
  type PoiCategoryId,
  type LatLng,
  tr,
} from '@atlas/core';
import { transitCoversPoint } from '@atlas/transit';
import type { PotentialExplainResponse, PotentialSpot } from '@atlas/potential';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Image, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { PlaceBadge } from './PlaceIcon';
import { Pressable } from './Pressable';

import { useNearbyPhotos, useNearbyPlaces } from '../place/useNearbyPlaces';
import { usePlaceContent } from '../place/usePlaceContent';
import type { LocalPack } from '../regions/packs';
import { useServerOrigin } from '../serverOrigin';
import { BottomSheet, SHEET_RADIUS, type BottomSheetHandle, type SheetSnap } from './BottomSheet';
import { copyToClipboard } from './clipboard';
import { Glyph } from './LucideIcon';
import { PICTURE_STRIP_HEIGHT, PictureStrip } from './PictureViewer';
import { PlaceArticle, WikiBadge } from './PlaceArticle';
import {
  ACTION_SIZE,
  CardAction,
  CardChip,
  CardGroup,
  CardRow,
  CardSection,
  SECTION_HEAD,
  useCardColors,
} from './PlaceCardParts';
import { PotentialAbsenceCard, PotentialExplainCard } from './PotentialExplainCard';
import { StandBlock } from './StandBlock';
import type { NearbyTransit } from '@atlas/app-hooks';
import { NearbyDepartures } from './NearbyTransit';
import { theme } from './theme';

/**
 * A Wikimedia image, asked for the way Wikimedia requires.
 *
 * `upload.wikimedia.org` rejects the image loader's stock `okhttp/…` user
 * agent with 403, which is why every Wikipedia thumbnail on Android rendered
 * as a black rectangle. The array form of `source` is deliberate: React
 * Native only forwards `headers` to the native loader for source *lists*.
 */
function wikimediaSource(uri: string) {
  return [{ uri, headers: { 'User-Agent': WIKIMEDIA_USER_AGENT } }];
}

export interface DestinationTarget {
  lat: number;
  lng: number;
  /** Label to show (search result name, place name, or coordinates). */
  name: string;
  /** Secondary line, e.g. a tapped POI's category ("Cafe · Restaurant"). */
  detail?: string;
  /** Connects a picked ranked spot to the shortlist it came from. */
  rankedSpotId?: string;
  /**
   * What kind of place this is, when a source said so — the category a Save keeps (see
   * `PlaceTarget.kind`). Not `detail`, which may be a search hit's location line.
   */
  kind?: string;
  poiCategoryId?: PoiCategoryId;
  /** Postal/street address for search hits and saved places. */
  address?: string;
  /** Search results / long-press points can be saved as a pin; saved places can't. */
  canSave?: boolean;
  /**
   * The user never named this spot — `name` is its coordinates, filled in so the
   * card has a heading. Saving it produces a pin called "59.9139, 10.7522", so
   * the editor opens on it straight afterwards to be named.
   */
  unnamed?: boolean;
  /** Set when the target is a saved place — enables the Edit action. */
  placeId?: string;
  /** Exact National Stop Register identity, when picked from Entur stop search. */
  transitStopId?: string;
  phone?: string;
  openingHours?: string;
  website?: string;
  osmUrl?: string;
  /** False when the basemap already draws the selected POI at this coordinate. */
  showMapMarker?: boolean;
  /**
   * What the visible overlays say sits here (tap-to-identify: a lake's surveyed
   * depth, a parcel's number). Arrives after the card opens — the network round
   * trip must not delay the actions.
   */
  identify?: OverlayIdentifyGroup[];
}

/** The day's light: how long it is, and when it starts and ends. */
function DaylightRows({
  light,
}: {
  light: NonNullable<ReturnType<typeof usePlaceFacts>['light']>;
}) {
  const colors = useCardColors();
  const muted = { color: colors.onSurfaceVariant };
  return (
    <View>
      <CardRow glyph="sun" label={tr('Daylight')} value={light.value} />
      {light.sunrise && light.sunset ? (
        <View style={styles.sunTimes}>
          {(
            [
              ['sunrise', tr('Sunrise'), light.sunrise],
              ['sunset', tr('Sunset'), light.sunset],
            ] as const
          ).map(([glyph, label, time]) => (
            <View key={glyph} style={styles.sunTime} accessible>
              <Glyph name={glyph} color={colors.onSurfaceVariant} />
              <View>
                <Text style={[styles.sunLabel, muted]}>{label}</Text>
                <Text style={styles.sunValue}>{time}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {light.note ? <Text style={[styles.sunNote, muted]}>{light.note}</Text> : null}
    </View>
  );
}

/**
 * Bottom card shown after a *place* is picked (search result, long-press, saved
 * place or favorite): what is here, and what can be done with it.
 *
 * Three zones. Above the divider, what the place is and the quick actions, as
 * icons only; that and the first heading below it is all the opening height
 * shows, so the map keeps the rest. Below it everything scrolls and carries its
 * words: the answers about this exact point, then location information, then
 * what is around it.
 *
 * It deliberately does **not** choose a travel mode. It used to, which meant
 * the app had two mode pickers with different visual languages — tiles here,
 * chips in the RoutePanel — and which one you got depended on whether you had
 * arrived from a map pin or from the menu button. Worse, the transit hand-off
 * threw the place's name away and the planner opened showing bare coordinates.
 * Now "Directions" opens the RoutePanel with this point already set as the
 * destination, and every mode decision lives there, in one place.
 */
export function DestinationCard({
  target,
  savedPlace,
  packs,
  potential,
  potentialAbsence,
  potentialNote,
  potentialTarget,
  lakeActions,
  rankedSpotPager,
  stand,
  standPreview,
  onDirections,
  onSave,
  onEdit,
  onShare,
  onWeather,
  onPickNearby,
  transit,
  onCancel,
  bottomInset = 0,
  dockWidth,
  onCoverChange,
  userAt,
}: {
  target: DestinationTarget;
  /**
   * The derived surface's reading of this spot, when one is on and has
   * something to say here (FISH-HUNT-ENGINE.md D4, "tap to explain"). Null covers every quiet
   * case — no derived layer, an unprepared cell, ground the model does not
   * read — because all three should leave the card unchanged.
   */
  potential?: PotentialExplainResponse | null;
  /** Why the surface has no estimate here, when that is more than "dry land". */
  potentialAbsence?: { readonly label: string; readonly text: string } | undefined;
  potentialNote?: string;
  /** Display name of the surface's target, e.g. "Brown trout". */
  potentialTarget?: string;
  /** What a tap on a scored lake can lead to. */
  lakeActions?: Pick<
    ComponentProps<typeof PotentialExplainCard>,
    'bite' | 'onBetter' | 'onLakeSpots' | 'access'
  >;
  rankedSpotPager?: {
    spot: PotentialSpot;
    saved: boolean;
    onList: () => void;
    onPrevious?: () => void;
    onNext?: () => void;
  };
  /**
   * The stand plan this pin was saved as, when it came from the Fish & Hunt
   * shortlist. Read from the saved place rather than from the live surface: it
   * is the decision the user recorded, and it must still read months later with
   * nothing derived and no network.
   */
  stand?: PlaceStand | null;
  standPreview?: boolean;
  /** Downloaded regions supply article text before the network is tried. */
  packs: LocalPack[];
  /** Open the route planner with this point as the destination. */
  onDirections: () => void;
  onSave?: () => void;
  /** The saved place at the target: its icon leads the title. */
  savedPlace?: { icon: string; color: string };
  /** Open the saved place's edit panel (only for targets with a placeId). */
  onEdit?: () => void;
  /** Share the point as a web #map= link via the OS share sheet. */
  onShare: () => void;
  /** Open the weather & conditions sheet for this point. */
  onWeather: () => void;
  /** Re-aim the card at a described place picked from the nearby list. */
  onPickNearby: (place: NearbyPlaceArticle) => void;
  /** Departures around this place; its sheets stand in front of the card. */
  transit: NearbyTransit;
  onCancel: () => void;
  bottomInset?: number;
  /**
   * Landscape: stand against the left edge at this width instead of across the
   * bottom. A sideways phone is shorter than the card, so a full-width one
   * leaves no map to show the place on.
   */
  dockWidth?: number;
  onCoverChange?: (height: number) => void;
  /** Ambient fix for POI distance; null is the normal no-fix state. */
  userAt?: LatLng | null;
}) {
  // Capped by the shared helper, so a chatty upstream is cut at the same place
  // on both clients rather than at whatever number each card happened to pick.
  const identify = identifyCardGroups(target.identify ?? []);
  const identifyPicture = identifyCardImage(identify);
  const pictures = identifyCardPictures(identify);
  // The block is 132 px — about six lines. More than that is clipped, and only
  // then is there anything for "Show more" to do.
  const identifyClipped = identifyCardLines(identify) > 6;
  const at = { lat: target.lat, lng: target.lng };
  const origin = useServerOrigin();
  const [reverseAddress, setReverseAddress] = useState<string | undefined>();
  useEffect(() => {
    setReverseAddress(undefined);
    if (target.address || !target.osmUrl) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ lat: String(target.lat), lon: String(target.lng) });
    void fetch(`${origin}/api/search/reverse?${params}`, { signal: controller.signal })
      .then(async (response) =>
        response.ok
          ? ((await response.json()) as { result?: { address?: string } | null }).result
          : null,
      )
      .then((result) => {
        if (result?.address) setReverseAddress(result.address);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [origin, target.address, target.lat, target.lng, target.osmUrl]);
  const address = target.address ?? reverseAddress;
  const websiteUrl = target.website
    ? /^https?:\/\//i.test(target.website)
      ? target.website
      : `https://${target.website}`
    : undefined;
  const websiteLabel = target.website ? websiteDisplayName(target.website) : undefined;
  const opening = parseOpeningHours(target.openingHours);
  const hoursComment = openingHoursComment(target.openingHours);
  const distance = userAt ? fmtDistanceM(haversineM(userAt, at)) : undefined;
  const facts = usePlaceFacts(origin, at);
  const content = usePlaceContent(packs, target.name, at);
  const [photosOpen, setPhotosOpen] = useState(false);
  // Photos are a deliberate feature beside Nearby places, not eager card
  // decoration. Nothing is downloaded until that action is opened.
  const photos = useNearbyPhotos(at, photosOpen);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  // Whether the overlay answers are opened out of their clipped box.
  const [identifyOpen, setIdentifyOpen] = useState(false);
  const [hoursOpen, setHoursOpen] = useState(false);
  const factsLead = placeLeadsWithMapFacts(target.poiCategoryId);
  const [moreOpen, setMoreOpen] = useState(factsLead);
  const nearby = useNearbyPlaces(packs, at, nearbyOpen);
  // Every point is a new question — a list left open from the previous card
  // would describe somewhere the user has already moved on from.
  useEffect(() => {
    setNearbyOpen(false);
    setPhotosOpen(false);
    setIdentifyOpen(false);
    setHoursOpen(false);
    // A peak opens with its elevation and daylight already showing; a cafe
    // leads with its hours and leaves them folded away.
    setMoreOpen(factsLead);
    body.current?.scrollTo({ y: 0, animated: false });
  }, [factsLead, target.lat, target.lng]);
  /**
   * Reading is a bigger sheet than tapping "Directions".
   *
   * The card opens peeked, which is right for a pin you tapped to route to —
   * but the moment the point is one the user is *reading about*, a peeked sheet
   * is a keyhole: opening the nearby list pushed the actions off it, and
   * picking a place from that list replaced the card with an article whose
   * first line was all that fit. Both gestures now raise the sheet themselves.
   */
  const sheet = useRef<BottomSheetHandle>(null);
  const body = useRef<ScrollView>(null);
  const [snap, setSnap] = useState<SheetSnap>('peek');
  const expand = () => {
    if (snap !== 'full') sheet.current?.snapTo('half');
  };
  /** Fold or unfold a section; at the opening height it is out of view, so show it instead. */
  const toggle = (open: boolean, setOpen: (open: boolean) => void) => () => {
    if (snap === 'peek') expand();
    setOpen(snap === 'peek' || !open);
  };
  /** Something opened by its chip lands under the chips, below the half sheet's edge. */
  const toggleNearby = (open: boolean, setOpen: (open: boolean) => void) => () => {
    if (!open) sheet.current?.snapTo('full');
    setOpen(!open);
  };
  // A single tap on Directions/Save/Edit hands the point off and closes the
  // card, but a fast second tap arrives before the card unmounts and used to
  // fire the action twice — adding the same stop, or saving the same pin,
  // twice. Latch on the first fire (reset when the card shows a new point) so
  // only the first tap counts. Weather/Share reopen the same sheet, so they
  // don't need it.
  const fired = useRef(false);
  useEffect(() => {
    fired.current = false;
  }, [target.lat, target.lng, target.placeId]);
  const once = (fn: () => void) => () => {
    if (fired.current) return;
    fired.current = true;
    fn();
  };

  const actions = (
    <View style={styles.actions}>
      <CardAction
        glyph="navigation"
        label={tr('Directions')}
        primary
        onPress={once(onDirections)}
        testID="destination-navigate"
      />
      {transitCoversPoint(at) ? (
        <CardAction
          glyph="train-front"
          label={tr('Departures')}
          expanded={transit.open}
          onPress={() => {
            if (!transit.open) sheet.current?.snapTo('full');
            body.current?.scrollTo({ y: 0, animated: false });
            transit.setOpen(!transit.open);
          }}
          testID="destination-departures"
        />
      ) : null}
      {target.canSave && onSave ? (
        <CardAction
          glyph="bookmark"
          label={tr('Save')}
          onPress={once(onSave)}
          testID="destination-save"
        />
      ) : null}
      {onEdit ? (
        <CardAction
          glyph="pencil"
          label={tr('Edit saved place')}
          onPress={once(onEdit)}
          testID="destination-edit"
        />
      ) : null}
      <CardAction
        glyph="share-2"
        label={tr('Share')}
        onPress={onShare}
        testID="destination-share"
      />
    </View>
  );

  const addressRow = address ? (
    <CardRow glyph="map-pin" label={tr('Address')} value={address} />
  ) : null;
  const hoursSection =
    opening || hoursComment ? (
      <CardSection
        title={tr('Opening hours')}
        value={opening?.todayHours ?? hoursComment ?? undefined}
        open={hoursOpen}
        hidden={snap === 'peek'}
        onToggle={opening ? toggle(hoursOpen, setHoursOpen) : undefined}
        testID="destination-opening-hours"
      >
        {opening ? (
          <CardGroup>
            {opening.weeklyHours.map((day) => (
              <View key={day.day} style={styles.dayRow}>
                <Text style={[styles.day, day.today && styles.today]}>
                  {day.today ? tr('Today') : day.label}
                </Text>
                <Text style={[styles.day, day.today && styles.today]}>{day.hours}</Text>
              </View>
            ))}
          </CardGroup>
        ) : null}
      </CardSection>
    ) : null;
  // Where a business is belongs with how to reach it; elsewhere the address is
  // one more fact about the location.
  const contactSection =
    websiteUrl || target.phone || (addressRow && !factsLead) ? (
      <CardSection title={tr('Contact')}>
        <CardGroup>
          {factsLead ? null : addressRow}
          {websiteUrl ? (
            <CardRow
              glyph="globe"
              label={tr('Website')}
              value={`${websiteLabel} ↗`}
              onPress={() => void Linking.openURL(websiteUrl)}
            />
          ) : null}
          {target.phone ? (
            <CardRow
              glyph="phone"
              label={tr('Phone')}
              value={target.phone}
              onPress={() => void Linking.openURL(`tel:${target.phone}`)}
            />
          ) : null}
        </CardGroup>
      </CardSection>
    ) : null;
  const locationSection = (
    <CardSection
      title={tr('Location information')}
      open={moreOpen}
      hidden={snap === 'peek'}
      onToggle={toggle(moreOpen, setMoreOpen)}
      testID="destination-location"
    >
      <CardGroup testID="destination-facts">
        {factsLead ? addressRow : null}
        {/* Beside the category when there is one: see the header. */}
        {distance && !target.detail ? (
          <CardRow glyph="ruler" label={tr('Distance')} value={distance} />
        ) : null}
        <CardRow glyph="mountain" label={tr('Elevation')} value={elevationText(facts.elevation)} />
        {facts.light ? <DaylightRows light={facts.light} /> : null}
        {target.osmUrl ? (
          <CardRow
            glyph="map"
            label={tr('Source')}
            value="OpenStreetMap ↗"
            onPress={() => void Linking.openURL(target.osmUrl!)}
          />
        ) : null}
      </CardGroup>
    </CardSection>
  );

  const colors = useCardColors();
  const muted = { color: colors.onSurfaceVariant };
  const renderHeader = (compact: boolean) => (
    <View style={[styles.header, compact && styles.compactHeader]}>
      {savedPlace ? (
        <View style={styles.badge}>
          <PlaceBadge icon={savedPlace.icon} color={savedPlace.color} size={36} />
        </View>
      ) : null}
      <View style={styles.titles}>
        <Text style={styles.name} numberOfLines={1}>
          {target.name}
        </Text>
        {!compact && target.detail ? (
          <Text style={[styles.detail, muted]} numberOfLines={1}>
            {[target.detail, distance].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        {!compact && opening ? (
          <Text style={[styles.status, opening.isOpen ? styles.statusOpen : styles.statusClosed]}>
            ● {opening.statusText}
            {opening.nextOpenOrClose ? ` · ${opening.nextOpenOrClose}` : ''}
          </Text>
        ) : null}
      </View>
      <Pressable
        style={styles.close}
        onPress={onCancel}
        accessibilityLabel={tr('Close place')}
        testID="destination-cancel"
      >
        <Glyph name="x" color={colors.onSurfaceVariant} size={24} />
      </Pressable>
    </View>
  );

  return (
    <BottomSheet
      ref={sheet}
      visible
      hidden={transit.view !== 'card'}
      mode="map"
      onClose={onCancel}
      initialSnap="peek"
      compact={{ height: 84, content: renderHeader(true) }}
      onSnapChange={setSnap}
      // The header, the actions and the first heading under the divider: every
      // term is something this card draws, and nothing fetched after it opens
      // may change them. An answer about this exact point is what the tap was
      // for, so it gets room of its own.
      peekHeight={
        28 +
        Math.max(48, 30 + (target.detail ? 18 : 0) + (opening ? 19 : 0)) +
        (8 + ACTION_SIZE) +
        (16 + 1) +
        SECTION_HEAD +
        (rankedSpotPager ? 50 : 0) +
        (potentialNote ? 22 : 0) +
        (identify.length > 0 ? 162 : 0) +
        (pictures.length > 0 ? PICTURE_STRIP_HEIGHT : 0) +
        (potential || rankedSpotPager ? 200 : potentialAbsence ? 90 : 0)
      }
      bottomInset={bottomInset}
      sheetStyle={
        dockWidth === undefined
          ? undefined
          : { right: undefined, width: dockWidth, borderTopRightRadius: SHEET_RADIUS }
      }
      onCoverChange={onCoverChange}
      testID="destination-sheet"
    >
      {renderHeader(false)}
      {actions}
      <View style={styles.divider} />
      <ScrollView
        ref={body}
        style={styles.body}
        // Pulling the contents up at the opening height asks for more card, not
        // for reading it through a slot one heading tall.
        onScroll={({ nativeEvent }) => {
          if (snap === 'peek' && nativeEvent.contentOffset.y > 8) expand();
        }}
        scrollEventThrottle={32}
        testID="destination-body"
      >
        {transit.open ? <NearbyDepartures nearby={transit} /> : null}
        {rankedSpotPager ? (
          <View style={styles.spotPager}>
            {[
              {
                id: 'list',
                label: rankedSpotPager.spot.stand ? tr('All stands') : tr('All spots'),
                onPress: rankedSpotPager.onList,
              },
              { id: 'previous', label: tr('Previous'), onPress: rankedSpotPager.onPrevious },
              { id: 'next', label: tr('Next'), onPress: rankedSpotPager.onNext },
            ].map(({ id, label, onPress }) => (
              <Pressable
                key={id}
                accessibilityRole="button"
                disabled={!onPress}
                onPress={onPress}
                style={styles.spotPagerButton}
                testID={`${rankedSpotPager.spot.stand ? 'ranked-stand' : 'fishing-spot'}-${id}`}
              >
                <Text style={[styles.spotPagerText, !onPress && styles.spotPagerDisabled]}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {potentialNote || rankedSpotPager?.saved ? (
          <Text style={[styles.detail, muted]}>
            {potentialNote ??
              (rankedSpotPager?.spot.stand
                ? tr('Saved stand shortlist')
                : tr('Saved fishing spot'))}
          </Text>
        ) : null}
        {/* Above the surface's own reading when this pin *is* a stand: the ground
        is context, but which way to face is what the user came back for. */}
        {stand ? (
          <StandBlock stand={stand} at={target} origin={origin} preview={standPreview} />
        ) : null}

        {/* Why the derived surface reads this spot the way it does. Above the
        overlays' own answers: the user tapped the water they were looking at. */}
        {potential && !rankedSpotPager?.spot.stand ? (
          <PotentialExplainCard
            data={potential}
            targetLabel={potentialTarget}
            at={{ lat: target.lat, lng: target.lng }}
            {...lakeActions}
          />
        ) : rankedSpotPager ? (
          <PotentialExplainCard spot={rankedSpotPager.spot} targetLabel={potentialTarget} />
        ) : potentialAbsence ? (
          <PotentialAbsenceCard {...potentialAbsence} />
        ) : null}

        {identify.length > 0 ? (
          // "What's here" from the visible overlays, cut short until asked for so a
          // chatty upstream does not bury the sections below it.
          <>
            {identifyPicture ? (
              // A road camera's latest still. Outside the 132 px scroll box,
              // which would crop it to a strip; a tap opens it full size.
              <Pressable
                onPress={() => void Linking.openURL(identifyPicture.url)}
                accessibilityRole="imagebutton"
                accessibilityLabel={identifyPicture.alt}
                style={styles.identifyImage}
                testID="destination-identify-image"
              >
                <Image
                  source={{ uri: identifyPicture.url }}
                  style={styles.identifyImageFill}
                  resizeMode="cover"
                />
                <Text style={styles.identifyImageCaption} numberOfLines={1}>
                  {identifyPicture.caption}
                </Text>
              </Pressable>
            ) : null}
            <PictureStrip pictures={pictures} />
            <View
              style={identifyOpen ? styles.identifyOpen : styles.identify}
              testID="destination-identify"
            >
              {identify.map((group, i) => (
                <View key={`${group.title}-${i}`} style={styles.identifyGroup}>
                  <Text style={styles.identifyTitle}>
                    {group.title}
                    {/* The first answer of an overlay is the one under the finger;
                      a distance here says this row is about a neighbour. */}
                    {group.distance ? (
                      <Text style={styles.identifyDistance}> {group.distance}</Text>
                    ) : null}
                  </Text>
                  {group.rows.map(([key, value]) => {
                    const url = identifyValueUrl(value);
                    return (
                      <View key={key} style={styles.identifyRow}>
                        <Text style={styles.identifyKey} numberOfLines={1}>
                          {key}
                        </Text>
                        {url ? (
                          // The register's own record: opened on a tap, copied on
                          // a long press — printed as text it was unusable.
                          <Text
                            style={[styles.identifyValue, styles.identifyLink]}
                            numberOfLines={1}
                            onPress={() => void Linking.openURL(url)}
                            onLongPress={() => copyToClipboard(url)}
                          >
                            {identifyLinkLabel(url)} ↗
                          </Text>
                        ) : (
                          <Text
                            style={styles.identifyValue}
                            // Clipped until the reader asks for it: a surveyor's
                            // field description is paragraphs long, and the sheet
                            // opens over the map.
                            numberOfLines={identifyOpen ? undefined : 2}
                            selectable
                          >
                            {value}
                          </Text>
                        )}
                      </View>
                    );
                  })}
                  {group.note ? <Text style={styles.identifyNote}>{group.note}</Text> : null}
                  {group.source ? (
                    <Text style={styles.identifyNote}>
                      {tr('Source: {source}', { source: group.source })}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
            {identifyClipped || identifyOpen ? (
              <Pressable
                onPress={() => {
                  setIdentifyOpen((open) => !open);
                  // Opening the answers over a peeked sheet is a keyhole, the
                  // same reason the nearby list raises it.
                  if (!identifyOpen) expand();
                }}
                hitSlop={8}
              >
                <Text style={styles.identifyMore}>{identifyExpandLabel(identifyOpen)}</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}

        {/* Ordered by kind, not by category: one rule in `@atlas/core` decides
        which half of the card this place is here for, and the other half
        follows below rather than being dropped. */}
        {factsLead ? (
          <>
            {locationSection}
            {hoursSection}
            {contactSection}
          </>
        ) : (
          <>
            {hoursSection}
            {contactSection}
            {locationSection}
          </>
        )}

        {/* Peers of one another, and outside the fold above: what is around a place
        is a different question from what the place is. Nothing loads until asked. */}
        <CardSection title={tr('Explore nearby')}>
          <View style={styles.chips}>
            <CardChip
              glyph="camera"
              text={tr('Photos')}
              label={tr('Photos nearby')}
              expanded={photosOpen}
              onPress={toggleNearby(photosOpen, setPhotosOpen)}
              testID="destination-photos-toggle"
            />
            <CardChip
              glyph="book-open"
              text="Wikipedia"
              label={tr('Nearby places')}
              expanded={nearbyOpen}
              onPress={toggleNearby(nearbyOpen, setNearbyOpen)}
              testID="destination-nearby-toggle"
            />
            <CardChip
              glyph="cloud-sun"
              text={tr('Weather')}
              label={tr('Weather')}
              onPress={onWeather}
              testID="destination-weather"
            />
          </View>
        </CardSection>
        {photosOpen ? (
          photos.status === 'loading' && !content.content.some((article) => article.image) ? (
            <Text style={[styles.contentLoading, muted]}>{tr('Looking for photos…')}</Text>
          ) : photos.photos.length === 0 && !content.content.some((article) => article.image) ? (
            <Text style={[styles.contentLoading, muted]}>{tr('No nearby photos found.')}</Text>
          ) : (
            <View style={styles.photos} testID="destination-photos">
              <Text style={[styles.sectionLabel, muted]}>Wikimedia Commons</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.photoStrip}
              >
                {content.content
                  .filter((article) => article.image)
                  .map((article) => (
                    <Pressable
                      key={article.url}
                      onPress={() => void Linking.openURL(article.url)}
                      style={styles.photoTile}
                      accessibilityLabel={article.title}
                    >
                      <Image
                        source={wikimediaSource(article.image!.url)}
                        style={styles.photo}
                        resizeMode="cover"
                      />
                      <Text style={styles.photoDistance}>{tr('Article')}</Text>
                    </Pressable>
                  ))}
                {photos.photos.map((photo) => (
                  <Pressable
                    key={photo.pageUrl}
                    onPress={() => void Linking.openURL(photo.pageUrl)}
                    style={styles.photoTile}
                    accessibilityLabel={`${photo.title}${photo.credit ? `, ${photo.credit}` : ''}`}
                  >
                    <Image
                      source={wikimediaSource(photo.url)}
                      style={styles.photo}
                      resizeMode="cover"
                    />
                    {photo.distanceM !== null ? (
                      <Text style={styles.photoDistance}>{fmtDistanceM(photo.distanceM)}</Text>
                    ) : null}
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )
        ) : null}

        {/* Described places around this spot — the question a name lookup cannot
          answer, since most POIs have no article of their own. */}
        {nearbyOpen ? (
          nearby.status === 'loading' ? (
            <Text style={[styles.contentLoading, muted]}>{tr('Looking around…')}</Text>
          ) : nearby.places.length === 0 ? (
            <Text style={[styles.contentLoading, muted]}>
              {tr('Nothing described within a couple of kilometres.')}
            </Text>
          ) : (
            <View style={styles.nearbyList} testID="destination-nearby">
              {nearby.places.map((place, index) => (
                <Pressable
                  key={place.url}
                  style={styles.nearbyRow}
                  onPress={() => {
                    onPickNearby(place);
                    sheet.current?.snapTo('half');
                  }}
                  testID={`destination-nearby-${index}`}
                >
                  {place.image ? (
                    <Image
                      source={wikimediaSource(place.image.url)}
                      style={styles.nearbyThumb}
                      resizeMode="cover"
                    />
                  ) : (
                    <View style={[styles.nearbyThumb, styles.nearbyThumbEmpty]} />
                  )}
                  <View style={styles.nearbyText}>
                    <View style={styles.nearbyTitleRow}>
                      <WikiBadge />
                      <Text style={styles.nearbyTitle} numberOfLines={1}>
                        {place.title}
                      </Text>
                    </View>
                    <Text style={[styles.nearbyExtract, muted]} numberOfLines={2}>
                      {tr('{distanceM} away · {extract}', {
                        distanceM: fmtDistanceM(place.distanceM),
                        extract: place.extract,
                      })}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          )
        ) : null}

        {/* The article arrives after the card has opened — from a pack or the
        network — so it goes last, where its arrival moves nothing under the
        user's thumb. */}
        {content.status === 'loading' ? (
          <Text style={[styles.contentLoading, muted]}>{tr('Looking up local guide…')}</Text>
        ) : null}
        {content.content.length > 0 ? (
          <View style={styles.content} testID="destination-content">
            {content.content.map((article) => (
              <PlaceArticle key={`${article.source}/${article.url}`} article={article} />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: 48, flexDirection: 'row', alignItems: 'flex-start' },
  compactHeader: { alignItems: 'center' },
  badge: { height: 48, justifyContent: 'center', marginRight: 12 },
  titles: { flex: 1, minHeight: 48, justifyContent: 'center' },
  name: { fontSize: 22, lineHeight: 28, fontWeight: '700', color: theme.text },
  detail: { fontSize: 13, lineHeight: 18 },
  spotPager: { flexDirection: 'row', gap: 8, marginTop: 6 },
  spotPagerButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  spotPagerText: { color: theme.accent, fontSize: 13, fontWeight: '700' },
  spotPagerDisabled: { color: theme.textMuted, opacity: 0.5 },
  status: { fontSize: 13, lineHeight: 18, fontWeight: '700' },
  statusOpen: { color: theme.success },
  statusClosed: { color: theme.danger },
  // The glyph lines up with the sheet's margin; the target reaches past it.
  close: {
    width: 48,
    height: 48,
    marginRight: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: { height: 1, marginTop: 16, backgroundColor: theme.outlineVariant },
  body: { flex: 1 },
  sunTimes: { flexDirection: 'row', paddingLeft: 32, paddingBottom: 12 },
  sunTime: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  sunLabel: { fontSize: 13 },
  sunValue: { color: theme.text, fontSize: 15, fontWeight: '700' },
  sunNote: { fontSize: 13, paddingLeft: 32, paddingBottom: 12 },
  dayRow: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  day: { color: theme.text, fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  today: { color: theme.accent, fontWeight: '800' },
  identify: { maxHeight: 132, marginTop: 12, overflow: 'hidden' },
  identifyImage: {
    marginTop: 12,
    width: '100%',
    aspectRatio: 4 / 3,
    maxHeight: 220,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: theme.surfaceMuted,
  },
  identifyImageFill: { width: '100%', height: '100%' },
  identifyImageCaption: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: 'rgba(0,0,0,0.55)',
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  identifyOpen: { marginTop: 12 },
  identifyMore: { color: theme.accent, fontSize: 12, fontWeight: '700', marginTop: 4 },
  identifyLink: { color: theme.accent, textDecorationLine: 'underline' },
  identifyGroup: { marginBottom: 8 },
  identifyTitle: { fontSize: 12, fontWeight: '800', color: theme.textMuted, marginBottom: 2 },
  identifyDistance: { fontWeight: '400' },
  identifyRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  identifyNote: { fontSize: 12, color: theme.textMuted, marginTop: 2 },
  identifyKey: { flexShrink: 1, fontSize: 13, color: theme.textMuted },
  identifyValue: { flex: 1, fontSize: 13, color: theme.text, fontWeight: '600' },
  contentLoading: { marginTop: 8, fontSize: 13 },
  content: { marginTop: 12 },
  sectionLabel: { fontWeight: '800', fontSize: 12 },
  photos: { marginTop: 8 },
  photoStrip: { marginTop: 6 },
  photoTile: { marginRight: 6, borderRadius: 8, overflow: 'hidden' },
  // A muted surface, never `border` (which is the *foreground* colour): an
  // image still loading should read as an empty slot, not a black hole.
  photo: { width: 116, height: 84, backgroundColor: theme.surfaceMuted },
  photoDistance: {
    position: 'absolute',
    right: 3,
    bottom: 3,
    paddingHorizontal: 4,
    borderRadius: 4,
    backgroundColor: 'rgba(0,0,0,0.62)',
    color: '#fff',
    fontSize: 10,
    fontWeight: '700',
  },
  nearbyList: { marginTop: 4 },
  nearbyRow: { flexDirection: 'row', gap: 8, paddingVertical: 6 },
  nearbyThumb: { width: 46, height: 46, borderRadius: 6, backgroundColor: theme.surfaceMuted },
  nearbyThumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  nearbyText: { flex: 1, minWidth: 0 },
  nearbyTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  nearbyTitle: { flexShrink: 1, color: theme.text, fontSize: 14, fontWeight: '700' },
  nearbyExtract: { fontSize: 11, lineHeight: 15, marginTop: 1 },
  actions: { flexDirection: 'row', gap: 14, marginTop: 8 },
});
