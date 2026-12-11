import type { AppState } from './types';
import { object, validateStateV2 } from './validation';
import { stripCollectionTags } from './collections';
import { packEntries } from './pack';
import { stateFromBackup } from './user-data';
export const FONT_SCALES = [0.85, 1, 1.15, 1.3];
// Stored and restored states go through the same validation and normalization.
export function loadStoredState(value: unknown): AppState {
  const state = validateStateV2(value);
  stripCollectionTags(state);
  return state;
}
export function migrateState(value: unknown): AppState {
  if (!object(value)) throw new Error('INVALID_FILE');
  if (value.schemaVersion !== 3) throw new Error('UNSUPPORTED_VERSION');
  return loadStoredState(stateFromBackup(value, packEntries()));
}
