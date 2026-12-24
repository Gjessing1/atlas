import { tr } from '@atlas/core';
import { StyleSheet, View } from 'react-native';

import { Glyph } from '../ui/LucideIcon';
import type { AnchorIssue } from './anchorIssues';
import {
  Ask,
  BoatButton,
  BoatIconButton,
  BoatText,
  Reading,
  READINGS,
  Strip,
  useBoatColors,
} from './boatParts';
import type { AnchorDraft, AnchorWatchView } from './useAnchorWatch';

/** Setting the circle: where, how wide, and whether the alarm would be heard (B15, B17). */
export function AnchorSetup({ anchor, draft }: { anchor: AnchorWatchView; draft: AnchorDraft }) {
  const colors = useBoatColors();
  return (
    <>
      <BoatText bold size={22}>
        {draft.adjusting ? tr('Adjust anchor watch') : tr('Anchor watch')}
      </BoatText>
      <BoatText quiet testID="anchor-where">
        {draft.at
          ? tr('Tap the map where the anchor lies.')
          : tr('Waiting for a position. Or tap the map where the anchor lies.')}
      </BoatText>
      <View style={styles.row}>
        <BoatIconButton
          label={tr('Smaller circle')}
          onPress={() => anchor.stepRadius(-1)}
          testID="anchor-radius-down"
        >
          <View style={[styles.minus, { backgroundColor: colors.ink }]} />
        </BoatIconButton>
        <View style={styles.radius}>
          <Reading
            label={tr('Alarm outside')}
            value={`${draft.radiusM} m`}
            size={40}
            testID="anchor-radius"
          />
        </View>
        <BoatIconButton
          label={tr('Wider circle')}
          onPress={() => anchor.stepRadius(1)}
          testID="anchor-radius-up"
        >
          <Glyph name="plus" size={30} color={colors.ink} />
        </BoatIconButton>
      </View>
      <BoatText quiet size={15}>
        {tr('Count the line you let out and the length of the boat.')}
      </BoatText>
      {anchor.error ? (
        <Strip level="danger" testID="anchor-error">
          {anchor.error}
        </Strip>
      ) : null}
      {anchor.issues.map((issue) => (
        <Issue key={issue.id} issue={issue} onFix={() => anchor.fix(issue)} />
      ))}
      <BoatButton
        onPress={anchor.testAlarm}
        disabled={anchor.testing}
        label={tr('Test alarm. Sounds the real alarm for three seconds.')}
        testID="anchor-test"
      >
        {anchor.testing ? tr('Sounding…') : tr('Test alarm')}
      </BoatButton>
    </>
  );
}

function Issue({ issue, onFix }: { issue: AnchorIssue; onFix: () => void }) {
  const colors = useBoatColors();
  return (
    <View
      style={[
        styles.issue,
        { borderColor: issue.level === 'stop' ? colors.dangerInk : colors.line },
      ]}
      testID={`anchor-issue-${issue.id}`}
    >
      <BoatText bold={issue.level === 'stop'}>{issue.text}</BoatText>
      <BoatButton onPress={onFix} testID={`anchor-fix-${issue.id}`}>
        {issue.action}
      </BoatButton>
    </View>
  );
}

/** The watch as it is: how far off, and what is wrong, in the shared words (B16). */
export function AnchorRunning({ anchor }: { anchor: AnchorWatchView }) {
  const colors = useBoatColors();
  const { words, status } = anchor;
  if (!words || !status) return null;
  return (
    <>
      <View accessibilityLiveRegion={words.level === 'alarm' ? 'assertive' : 'polite'}>
        {words.level === 'alarm' ? (
          <Strip level="danger" testID="anchor-title">
            {words.title}
          </Strip>
        ) : (
          <BoatText
            bold
            size={22}
            color={words.level === 'ok' ? colors.ok : colors.ink}
            testID="anchor-title"
          >
            {words.title}
          </BoatText>
        )}
      </View>
      {!status.endedBySystem ? (
        <View style={READINGS}>
          <Reading
            label={tr('From the anchor')}
            value={status.distanceM === null ? '–' : `${Math.round(status.distanceM)} m`}
            size={56}
            dim={status.alarm === 'lost' || status.alarm === 'coarse'}
            testID="anchor-distance"
          />
          <Reading label={tr('Alarm outside')} value={`${status.radiusM} m`} size={32} />
        </View>
      ) : null}
      {words.level !== 'ok' ? <BoatText testID="anchor-detail">{words.detail}</BoatText> : null}
      {words.notes.map((note) => (
        <BoatText key={note} bold>
          {note}
        </BoatText>
      ))}
      {anchor.error ? (
        <Strip level="danger" testID="anchor-error">
          {anchor.error}
        </Strip>
      ) : null}
      {status.alarm !== 'none' && !anchor.silenced && !status.endedBySystem ? (
        <BoatButton
          kind="danger"
          onPress={anchor.silence}
          disabled={anchor.busy}
          testID="anchor-silence"
        >
          {tr('Silence for 5 min')}
        </BoatButton>
      ) : null}
    </>
  );
}

export function AnchorStopAsk({ onKeep, onStop }: { onKeep: () => void; onStop: () => void }) {
  return (
    <Ask
      title={tr('Stop the anchor watch?')}
      detail={tr('No alarm will sound if the boat drifts.')}
      actions={[
        { label: tr('Keep watching'), kind: 'accent', onPress: onKeep, testID: 'anchor-stop-no' },
        { label: tr('Stop the watch'), kind: 'danger', onPress: onStop, testID: 'anchor-stop-yes' },
      ]}
    />
  );
}

/** The buttons under each of the anchor panel's views. */
export function AnchorFooter({
  anchor,
  onAskStop,
}: {
  anchor: AnchorWatchView;
  onAskStop: () => void;
}) {
  const { draft, status, busy } = anchor;
  if (draft) {
    return (
      <>
        <BoatButton grow onPress={anchor.cancel} testID="anchor-cancel">
          {tr('Cancel')}
        </BoatButton>
        <BoatButton
          grow
          kind="accent"
          onPress={anchor.save}
          disabled={busy || !draft.at}
          testID="anchor-start"
        >
          {busy ? tr('Starting…') : draft.adjusting ? tr('Save') : tr('Start')}
        </BoatButton>
      </>
    );
  }
  if (status?.endedBySystem) {
    return (
      <>
        <BoatButton grow onPress={anchor.acknowledge} disabled={busy} testID="anchor-acknowledge">
          {tr('OK')}
        </BoatButton>
        <BoatButton grow kind="accent" onPress={anchor.setAgain} testID="anchor-again">
          {tr('Set it again')}
        </BoatButton>
      </>
    );
  }
  return (
    <>
      <BoatButton grow onPress={onAskStop} disabled={busy} testID="anchor-stop">
        {tr('Stop')}
      </BoatButton>
      <BoatButton grow onPress={anchor.adjust} disabled={busy} testID="anchor-adjust">
        {tr('Adjust')}
      </BoatButton>
      <BoatButton
        grow
        onPress={anchor.hide}
        label={tr('Close. The watch goes on.')}
        testID="anchor-close"
      >
        {tr('Close')}
      </BoatButton>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  radius: { flex: 1, alignItems: 'center', flexDirection: 'row' },
  minus: { width: 22, height: 3, borderRadius: 2 },
  issue: { gap: 8, borderWidth: 1, borderRadius: 14, padding: 12 },
});
