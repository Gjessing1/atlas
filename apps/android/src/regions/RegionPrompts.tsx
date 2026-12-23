import type { BBox } from '@atlas/core';

import { PromptModal } from '../ui/PromptModal';
import type { KeepOffline } from './useKeepOffline';
import type { RegionDrawing } from './useRegionDrawing';

/** Asks for the name of the area about to be kept, or the region just drawn. */
export function RegionPrompts({
  keep,
  drawing,
  onBuild,
}: {
  keep: KeepOffline;
  drawing: RegionDrawing;
  onBuild: (name: string, bbox: BBox) => void;
}) {
  const { naming, endNaming } = drawing;
  return (
    <>
      <PromptModal
        visible={keep.naming}
        title="Keep this area offline"
        placeholder="e.g. Elgvaldet"
        confirmLabel="Keep"
        onCancel={keep.cancel}
        onConfirm={keep.confirm}
      />
      <PromptModal
        visible={naming !== null}
        title="Name offline region"
        placeholder="e.g. Jotunheimen trip"
        confirmLabel="Queue build"
        onCancel={endNaming}
        onConfirm={(value) => {
          if (!naming) return;
          endNaming();
          onBuild(value.trim() || 'Custom offline region', naming);
        }}
      />
    </>
  );
}
