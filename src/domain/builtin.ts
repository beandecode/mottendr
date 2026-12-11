import { normalizeHeadword } from './headword';
import { initialState } from './seed';
import { ensureTasks } from './learning';
import { validateLinks } from './validation';
import { snapshot } from './draft';
import { packEntries, packVersion } from './pack';
import type { AppState } from './types';
import { isDemo } from '../app/demo';

export const CURRENT_COLLECTION = 'word-list';
// Stable collection IDs keep this collection independent of all legacy words and progress.
export function installCurrentCollection(state: AppState, at = Date.now()): boolean {
  if (state.installedCollections?.some((c) => c.id === CURRENT_COLLECTION)) return false;
  const entries = [...packEntries().values()].map((e) => structuredClone(e)),
    ids = new Set(state.entries.map((e) => e.id));
  validateLinks(entries);
  // The build checks the pack against pack-manifest.json; the count changes as entries are
  // retired or added (3,361 → 3,360 when ouvre merged into ouvrir), so only require some.
  if (!entries.length) throw new Error('INVALID_BUILTIN_COLLECTION');
  const previousSession = snapshot(state.session);
  state.entries.push(...entries.filter((e) => !ids.has(e.id)));
  state.installedCollections ??= [];
  state.installedCollections.push({
    id: CURRENT_COLLECTION,
    version: packVersion(),
    at,
    previousSession,
  });
  state.session = null;
  // The public demo opens in English (owner, 2026-11-17); Settings switches to Chinese.
  state.prefs.mode = isDemo ? 'enOnly' : 'zhOnly';
  ensureTasks(state, 'recognition', at);
  return true;
}
export function freshLearningState(at = Date.now()) {
  const state = initialState(at);
  state.entries = [];
  state.tasks = [];
  state.events = [];
  state.importBatches = [];
  state.prefs.speechEngine = 'browser';
  state.prefs.voice = '';
  installCurrentCollection(state, at);
  return state;
}

export function upgradeCurrentCollection(state: AppState, at = Date.now()): boolean {
  let changed = false;
  for (const entry of state.entries)
    if (normalizeHeadword(entry)) {
      entry.contentVersion++;
      entry.updatedAt = at;
      changed = true;
    }
  return changed;
}

// "Replace" restore: the backup's data takes over, keeping the stored revision.
// Install the built-in collection if needed and normalize entry headwords.
export function replaceWithBackup(d: AppState, data: AppState) {
  const incoming = structuredClone(data);
  incoming.revision = d.revision;
  delete d.installedCollections;
  Object.assign(d, incoming);
  installCurrentCollection(d);
  upgradeCurrentCollection(d);
}
