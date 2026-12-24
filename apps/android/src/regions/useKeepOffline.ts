import { tr } from '@atlas/core';
import type { PotentialTargetSelection, PotentialView } from '@atlas/app-hooks';
import type { BBox } from '@atlas/core';
import { useCallback, useMemo, useState } from 'react';
import { Alert } from 'react-native';

import type { PrimarySurfaceController } from '../ui/primarySurface';
import { requestPotentialPack, viewBbox } from './potentialPack';
import type { PackDownloadsController } from './usePackDownloads';

/**
 * "Keep this area offline". Offered only for a derived surface
 * that is switched on and has a settled viewport, because what it keeps is
 * the area on screen — and it reports "kept" instead once a downloaded pack
 * already carries this ground, since a second copy is never what was wanted.
 */
export function useKeepOffline(
  serverOrigin: string,
  derived: PotentialTargetSelection | null,
  viewport: PotentialView | null,
  viewKept: boolean,
  downloads: PackDownloadsController,
  primary: PrimarySurfaceController,
) {
  // The framed area, waiting for a name, and whether one is being packed.
  const [area, setArea] = useState<{ layer: string; target: string; bbox: BBox } | null>(null);
  const [busy, setBusy] = useState(false);
  const { close, openIfIdle } = primary;
  const controls = useMemo(() => {
    if (!derived || !viewport) return undefined;
    return {
      busy,
      kept: viewKept,
      onKeep: () => {
        // The sheet covers the map it is about to pack; close it so the naming
        // prompt sits over the area being kept.
        close('layers');
        setArea({
          layer: derived.layer,
          target: derived.target,
          bbox: viewBbox(viewport.bbox),
        });
      },
    };
  }, [derived, viewport, busy, viewKept, close]);

  const cancel = useCallback(() => setArea(null), []);
  const confirm = (name: string) => {
    if (!area) return;
    setArea(null);
    setBusy(true);
    void requestPotentialPack(serverOrigin, {
      name: name.trim() || tr('Offline area'),
      bbox: area.bbox,
      surfaces: [{ layer: area.layer, target: area.target }],
    })
      .then((manifest) => {
        // Straight into the same background download every pack uses,
        // and into the screen that shows its progress — unless the user
        // has opened something else while the pack was being prepared.
        downloads.start(manifest);
        openIfIdle({ kind: 'settings', section: 'offline' });
      })
      .catch((error: unknown) =>
        Alert.alert(
          tr('Keep this area offline'),
          error instanceof Error ? error.message : String(error),
        ),
      )
      .finally(() => setBusy(false));
  };
  return { controls, naming: area !== null, cancel, confirm };
}

export type KeepOffline = ReturnType<typeof useKeepOffline>;
