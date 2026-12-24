import { tr } from '@atlas/core';
import type { BBox } from '@atlas/core';

import { PromptModal } from '../ui/PromptModal';
import type { ChartOffline } from './useChartOffline';
import type { KeepOffline } from './useKeepOffline';
import type { RegionDrawing } from './useRegionDrawing';

/** Asks for the name of the area about to be kept, or the region just drawn. */
export function RegionPrompts({
  keep,
  chart,
  drawing,
  onBuild,
}: {
  keep: KeepOffline;
  chart: ChartOffline;
  drawing: RegionDrawing;
  onBuild: (name: string, bbox: BBox) => void;
}) {
  const { naming, endNaming } = drawing;
  return (
    <>
      <PromptModal
        visible={keep.naming}
        title={tr('Keep this area offline')}
        placeholder={tr('e.g. Elgvaldet')}
        confirmLabel={tr('Keep')}
        onCancel={keep.cancel}
        onConfirm={keep.confirm}
      />
      <PromptModal
        visible={chart.naming}
        title={tr('Keep this area’s chart offline')}
        placeholder={tr('e.g. Hvaler')}
        confirmLabel={tr('Keep')}
        onCancel={chart.cancel}
        onConfirm={chart.confirm}
      />
      <PromptModal
        visible={naming !== null}
        title={tr('Name offline region')}
        placeholder={tr('e.g. Jotunheimen trip')}
        confirmLabel={tr('Queue build')}
        onCancel={endNaming}
        onConfirm={(value) => {
          if (!naming) return;
          endNaming();
          onBuild(value.trim() || tr('Custom offline region'), naming);
        }}
      />
    </>
  );
}
