import { daylightFeatures, daylightFrameTimes, type DaylightCollection } from '@atlas/conditions';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface DaylightController {
  /** Whether the day/night layer is switched on. */
  on: boolean;
  /** The instants on offer: now, then every quarter hour for a day. */
  frames: number[];
  frameIndex: number;
  /** The instant drawn. */
  timeMs: number;
  /** "Now", as last refreshed (once a minute while on). */
  nowMs: number;
  /** Whether the selection is pinned to now, and so moves with it. */
  followingNow: boolean;
  playing: boolean;
  /** The bands, sunset line and sun for `timeMs`; null while off. */
  features: DaylightCollection | null;
  selectFrame: (index: number) => void;
  goToNow: () => void;
  togglePlaying: () => void;
}

export interface DaylightOptions {
  /** Test seam. */
  now?: () => number;
}

/** A step of play: the whole day takes ~24 s, slow enough to watch dawn cross Europe. */
const STEP_MS = 250;
/** Play rests on the last frame for this many steps before looping. */
const END_HOLD_STEPS = 4;
/** Following now, the shadow is redrawn this often (it moves ~¼° of longitude a minute). */
const NOW_REFRESH_MS = 60_000;

/**
 * The day/night layer's timeline, shared by web and Android: what instant is
 * drawn, playing it forward, and the geometry for that instant.
 *
 * Shaped like the weather timeline on purpose — follows now until scrubbed,
 * plays and loops, jumps back to now — so the two docks read the same. Unlike
 * the weather there is nothing to fetch or wait for: every frame is arithmetic
 * (`daylightFeatures`), so play never waits for a frame to be ready and it
 * all works offline.
 */
export function useDaylight(on: boolean, options: DaylightOptions = {}): DaylightController {
  const clock = useRef(options.now ?? Date.now);
  clock.current = options.now ?? Date.now;
  const [nowMs, setNowMs] = useState(() => clock.current());
  /** Chosen instant; null follows now. */
  const [selectedMs, setSelectedMs] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!on) {
      setPlaying(false);
      setSelectedMs(null);
      return;
    }
    setNowMs(clock.current());
    const timer = setInterval(() => setNowMs(clock.current()), NOW_REFRESH_MS);
    return () => clearInterval(timer);
  }, [on]);

  const frames = useMemo(() => daylightFrameTimes(nowMs), [nowMs]);
  const frameIndex = useMemo(() => {
    if (selectedMs === null) return 0;
    let best = 0;
    for (let i = 1; i < frames.length; i++) {
      if (Math.abs(frames[i]! - selectedMs) < Math.abs(frames[best]! - selectedMs)) best = i;
    }
    return best;
  }, [frames, selectedMs]);
  const timeMs = frames[frameIndex]!;

  const state = useRef({ frames, index: frameIndex, hold: 0 });
  state.current.frames = frames;
  state.current.index = frameIndex;
  useEffect(() => {
    if (!playing || !on) return;
    state.current.hold = 0;
    const timer = setInterval(() => {
      const s = state.current;
      if (s.index >= s.frames.length - 1) {
        if (s.hold < END_HOLD_STEPS) {
          s.hold += 1;
          return;
        }
        s.hold = 0;
        s.index = 0;
      } else {
        s.index += 1;
      }
      setSelectedMs(s.frames[s.index]!);
    }, STEP_MS);
    return () => clearInterval(timer);
  }, [playing, on]);

  const selectFrame = useCallback((index: number) => {
    const all = state.current.frames;
    if (all.length === 0) return;
    const clamped = Math.max(0, Math.min(index, all.length - 1));
    // Back on the first frame is back on now, which keeps moving.
    setSelectedMs(clamped === 0 ? null : all[clamped]!);
  }, []);
  const goToNow = useCallback(() => {
    setPlaying(false);
    setSelectedMs(null);
  }, []);
  const togglePlaying = useCallback(() => setPlaying((current) => !current), []);

  const features = useMemo(() => (on ? daylightFeatures(timeMs) : null), [on, timeMs]);

  return {
    on,
    frames,
    frameIndex,
    timeMs,
    nowMs,
    followingNow: selectedMs === null,
    playing: on && playing,
    features,
    selectFrame,
    goToNow,
    togglePlaying,
  };
}
