import { tr } from '@atlas/core';
import type { AnchorReadiness, AnchorSettings } from '../../modules/anchorwatch';

/** Where a fix-it button leads: one of the module's switches, or a system page of its own. */
export type AnchorFix = AnchorSettings | 'sound' | 'batterySaver';

export interface AnchorIssue {
  id: string;
  /** `stop`: the watch cannot do its job. `warn`: it can, less well. */
  level: 'stop' | 'warn';
  text: string;
  action: string;
  fix: AnchorFix;
}

/**
 * What would keep the alarm from waking anybody, worst first, each with the way
 * to fix it (docs/BOAT.md B17). Said before the user goes to sleep, because
 * afterwards there is nobody to read it.
 */
export function anchorIssues(
  readiness: AnchorReadiness | null,
  volume: { level: number; max: number } | null,
): AnchorIssue[] {
  const issues: AnchorIssue[] = [];
  const add = (
    id: string,
    level: AnchorIssue['level'],
    text: string,
    action: string,
    fix: AnchorFix,
  ) => issues.push({ id, level, text, action, fix });
  if (readiness && !readiness.gps)
    add('gps', 'stop', tr('Location is switched off on this phone.'), tr('Turn it on'), 'location');
  if (volume && volume.level <= 0)
    add(
      'volume',
      'stop',
      tr('Alarm sound is off. You would not hear it.'),
      tr('Turn it up'),
      'sound',
    );
  if (readiness?.backgroundRestricted)
    add(
      'background',
      'stop',
      tr('Atlas is not allowed to run in the background, which ends the watch.'),
      tr('Allow it'),
      'app',
    );
  if (readiness?.batterySaverStopsGps)
    add(
      'saver',
      'stop',
      tr('Battery saver turns positions off with the screen.'),
      tr('Battery saver'),
      'batterySaver',
    );
  if (volume && volume.level > 0 && volume.level < volume.max / 2)
    add('volume', 'warn', tr('Alarm sound is low.'), tr('Turn it up'), 'sound');
  if (readiness && !readiness.notifications)
    add(
      'notifications',
      'warn',
      tr('Notifications are off: the alarm sounds, but shows no button to silence it.'),
      tr('Allow them'),
      'notifications',
    );
  if (readiness && !readiness.fullScreen)
    add(
      'screen',
      'warn',
      tr('The alarm will not light up the screen.'),
      tr('Allow it'),
      'fullScreen',
    );
  if (readiness?.batteryOptimised)
    add(
      'battery',
      'warn',
      tr('Some phones end the watch at night to save battery. Set Atlas to “Not optimised”.'),
      tr('Battery settings'),
      'battery',
    );
  return issues;
}
