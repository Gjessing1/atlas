import { resolveInaturOffer } from '@atlas/core';
import type { TrackRecord } from '@atlas/storage';
import { useCallback } from 'react';

import type { ImportOptions, UserData } from './useUserData.js';

/**
 * Save the area an Inatur permit covers, given its link or number, in the folder the user
 * chose. Null when the folder or the area could not be saved; rejects when the offer could
 * not be read.
 */
export function useSavePermit<TFile>(
  origin: string,
  data: Pick<UserData<TFile>, 'createCollection' | 'savePermitArea'>,
): (input: string, options?: ImportOptions) => Promise<TrackRecord | null> {
  return useCallback(
    async (input, options) => {
      const area = await resolveInaturOffer(origin, input);
      let collectionId = options?.collectionId ?? null;
      if (options?.newCollection) {
        const collection = await data.createCollection(
          options.newCollection.name,
          options.newCollection.parentId ?? null,
        );
        if (!collection) return null;
        collectionId = collection.id;
      }
      return data.savePermitArea(area, collectionId);
    },
    [origin, data],
  );
}
