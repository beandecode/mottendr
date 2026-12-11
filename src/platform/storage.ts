import { isDemo } from '../app/demo';
import type { AppState, Entry } from '../domain/types';
import { fullRewrite, type StateChanges } from '../domain/changes';
import { packEntries } from '../domain/pack';
import { resolveEntry, splitEntry } from '../domain/layers';
import { assembleLayer, metaOf, type Meta } from '../domain/user-data';
import type { Annotation, ContentLogRecord, ContentPatchDoc, Issue } from '../domain/user-layer';
export class ConflictError extends Error {
  constructor() {
    super('DATA_CHANGED');
  }
}
class UnsupportedStorageLayoutError extends Error {
  constructor() {
    super('UNSUPPORTED_STORAGE_LAYOUT');
  }
}
export interface StorageProvider {
  read(): Promise<AppState | null>;
  // Without `changes` the whole state is written; with them only the listed records.
  // `backupAs` keeps the state being replaced under that key, in the same transaction.
  save(
    state: AppState,
    expectedRevision: number | null,
    changes?: StateChanges,
    backupAs?: string,
  ): Promise<AppState>;
}

// Layout (IndexedDB version 5):
// - meta: 'current' = everything except the lists; 'entryOrder' = entry ids in order
// - tasks, events, issues, contentLog: one record per item, with its array position
// - built-in entries are not stored: only contentPatches and annotations that differ from
//   the built-in pack; userEntries holds the learner's own entries whole
// - state: backups
type ListName = 'tasks' | 'events' | 'issues' | 'contentLog';
const lists: ListName[] = ['tasks', 'events', 'issues', 'contentLog'];
const layerStores = ['contentPatches', 'annotations', 'userEntries'];
const stores = ['state', 'meta', ...lists, ...layerStores];
interface ListRecord<T> {
  id: string;
  seq: number;
  value: T;
}
const ordered = <T>(records: ListRecord<T>[]) =>
  records.sort((a, b) => a.seq - b.seq).map((r) => r.value);
// Detect pre-baseline layouts without loading their data. Reads must fail so startup
// offers the raw database export instead of treating the database as a fresh install.
function hasLayeredState(meta: unknown, order: unknown, singleRecordCount: number) {
  if (meta && order) return true;
  if (meta !== undefined || order !== undefined || singleRecordCount)
    throw new UnsupportedStorageLayoutError();
  return false;
}

interface Raw {
  meta?: Meta;
  order?: string[];
  singleRecordCount: number;
  tasks: ListRecord<AppState['tasks'][number]>[];
  events: ListRecord<AppState['events'][number]>[];
  issues: ListRecord<Issue>[];
  contentLog: ListRecord<ContentLogRecord>[];
  patches: ContentPatchDoc[];
  annotations: Annotation[];
  userEntries: Entry[];
}
// Issues every read in `tx`; `done` runs once the last one has completed.
function readAll(tx: IDBTransaction, done: (raw: Raw) => void) {
  const store = (name: string) => tx.objectStore(name);
  const requests = {
    meta: store('meta').get('current'),
    order: store('meta').get('entryOrder'),
    singleRecord: store('state').count('current'),
    tasks: store('tasks').getAll(),
    events: store('events').getAll(),
    issues: store('issues').getAll(),
    contentLog: store('contentLog').getAll(),
    patches: store('contentPatches').getAll(),
    annotations: store('annotations').getAll(),
    userEntries: store('userEntries').getAll(),
  };
  requests.userEntries.onsuccess = () =>
    done({
      meta: requests.meta.result,
      order: requests.order.result,
      singleRecordCount: requests.singleRecord.result,
      tasks: requests.tasks.result,
      events: requests.events.result,
      issues: requests.issues.result,
      contentLog: requests.contentLog.result,
      patches: requests.patches.result,
      annotations: requests.annotations.result,
      userEntries: requests.userEntries.result,
    });
}
// `stale`: edits based on an older pack require a full rewrite.
function assemble(
  raw: Raw,
  pack: ReadonlyMap<string, Entry>,
): { value: AppState | null; stale: boolean } {
  if (!hasLayeredState(raw.meta, raw.order, raw.singleRecordCount))
    return { value: null, stale: false };
  const tasks = ordered(raw.tasks),
    events = ordered(raw.events);
  const { state, stale } = assembleLayer(
    {
      meta: raw.meta!,
      entryOrder: raw.order!,
      tasks,
      events,
      contentPatches: raw.patches,
      annotations: raw.annotations,
      userEntries: raw.userEntries,
      issues: ordered(raw.issues),
      contentLog: ordered(raw.contentLog),
    },
    pack,
  );
  return { value: state, stale };
}

// The queued writes of one transaction, whichever store backs it. `key` is the record's key
// (its `id` for the list and layer stores).
export interface RecordWriter {
  put(store: string, value: unknown, key: string): void;
  delete(store: string, key: string): void;
  clear(store: string): void;
}
// Emits the writes that bring the stored layers up to date with `result`.
function writeLayers(
  out: RecordWriter,
  pack: ReadonlyMap<string, Entry>,
  result: AppState,
  plan: StateChanges,
  storedOrderLength: number | undefined,
) {
  out.put('meta', metaOf(result), 'current');
  for (const name of lists) {
    const list = (result[name] ?? []) as { id: string }[];
    const put = (i: number) =>
      out.put(name, { id: list[i].id, seq: i, value: list[i] }, list[i].id);
    if (plan[name].rewrite) {
      out.clear(name);
      list.forEach((_, i) => put(i));
    } else plan[name].indexes.forEach(put);
  }
  const [patches, annotations, own] = layerStores;
  // A full write also normalizes: built-in entries without content edits drop their
  // per-entry metadata, and `result` is updated to read back exactly as stored.
  const full = plan.entries.rewrite;
  const writeEntry = (i: number) => {
    const entry = result.entries[i],
      builtIn = pack.get(entry.id);
    if (!builtIn) {
      out.put(own, entry, entry.id);
      return;
    }
    let { doc, annotation } = splitEntry(builtIn, entry);
    if (full && doc && !doc.patches.length) doc = null;
    if (doc) out.put(patches, doc, entry.id);
    else out.delete(patches, entry.id);
    if (annotation) out.put(annotations, annotation, entry.id);
    else out.delete(annotations, entry.id);
    if (full) {
      const resolved = resolveEntry(builtIn, doc, annotation).entry;
      result.entries[i] = resolved === builtIn ? structuredClone(builtIn) : resolved;
    }
  };
  if (full) {
    // `result` is our own object, but its entries array may be the shared, frozen one.
    result.entries = [...result.entries];
    for (const name of layerStores) out.clear(name);
    result.entries.forEach((_, i) => writeEntry(i));
  } else plan.entries.indexes.forEach(writeEntry);
  if (full || result.entries.length !== storedOrderLength)
    out.put(
      'meta',
      result.entries.map((e) => e.id),
      'entryOrder',
    );
}

// The demo build keeps its data in its own database, so the older app's data on the same address is never read or changed.
export const LOCAL_DB_NAME = isDemo ? 'mottendr-demo-v1' : 'mots-local-v1';

export class IndexedDbStorage implements StorageProvider {
  private connection?: Promise<IDBDatabase>;
  // Set by read(): the data holds edits based on an older pack,
  // and the next save should be a full one that brings it up to date.
  needsFullSave = false;
  constructor(
    private name = LOCAL_DB_NAME,
    private pack: ReadonlyMap<string, Entry> = packEntries(),
  ) {}
  private db() {
    return (this.connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(this.name, 5);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('state')) db.createObjectStore('state');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        for (const name of [...lists, ...layerStores])
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      };
      r.onsuccess = () => {
        r.result.onversionchange = () => r.result.close();
        resolve(r.result);
      };
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('STORAGE_BLOCKED'));
    }));
  }
  private readKey<T>(key: string): Promise<T | null> {
    return this.db().then(
      (db) =>
        new Promise<T | null>((resolve, reject) => {
          const tx = db.transaction('state', 'readonly'),
            r = tx.objectStore('state').get(key);
          tx.oncomplete = () => resolve(r.result ?? null);
          tx.onabort = () => reject(tx.error);
        }),
    );
  }
  async read() {
    const db = await this.db();
    return new Promise<AppState | null>((resolve, reject) => {
      const tx = db.transaction(stores, 'readonly');
      let raw: Raw;
      readAll(tx, (r) => (raw = r));
      tx.oncomplete = () => {
        try {
          const { value, stale } = assemble(raw, this.pack);
          this.needsFullSave = stale;
          resolve(value);
        } catch (e) {
          reject(e);
        }
      };
      tx.onabort = () => reject(tx.error);
    });
  }
  // The data a "replace" restore overwrote (see RestorePreview).
  readRestoreBackup() {
    return this.readKey<AppState>('before-restore');
  }
  async save(
    state: AppState,
    expectedRevision: number | null,
    changes?: StateChanges,
    backupAs?: string,
  ) {
    const db = await this.db();
    return new Promise<AppState>((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite'),
        backups = tx.objectStore('state'),
        metaStore = tx.objectStore('meta');
      let failure: Error | null = null,
        incrementalWrite = false,
        result: AppState;
      const metaRead = metaStore.get('current'),
        orderRead = metaStore.get('entryOrder'),
        singleRecord = backups.count('current');
      singleRecord.onsuccess = () => {
        const meta = metaRead.result as Meta | undefined,
          order = orderRead.result as string[] | undefined;
        let layered: boolean;
        try {
          layered = hasLayeredState(meta, order, singleRecord.result);
        } catch (e) {
          failure = e as Error;
          tx.abort();
          return;
        }
        const revision = meta?.revision ?? null;
        if (revision !== expectedRevision) {
          failure = new ConflictError();
          tx.abort();
          return;
        }
        const incremental = !!changes && layered;
        incrementalWrite = incremental;
        // A full write returns an independent copy as it will read back; an incremental
        // write returns the caller's (immutable, structurally shared) state.
        result = {
          ...(incremental ? state : structuredClone(state)),
          revision: (revision ?? 0) + 1,
        };
        const write = () => this.write(tx, result, incremental ? changes! : fullRewrite, order);
        if (!layered || !backupAs) {
          write();
          return;
        }
        // A replace restore needs the complete previous state as a backup.
        readAll(tx, (raw) => {
          const previous = assemble(raw, this.pack).value;
          backups.put(previous, backupAs);
          write();
        });
      };
      tx.oncomplete = () => {
        if (!incrementalWrite) this.needsFullSave = false;
        resolve(result);
      };
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('SAVE_FAILED'));
    });
  }
  private write(
    tx: IDBTransaction,
    result: AppState,
    plan: StateChanges,
    storedOrder: string[] | undefined,
  ) {
    const writer: RecordWriter = {
      put: (store, value, key) => {
        const target = tx.objectStore(store);
        if (target.keyPath === null) target.put(value, key);
        else target.put(value);
      },
      delete: (store, key) => void tx.objectStore(store).delete(key),
      clear: (store) => void tx.objectStore(store).clear(),
    };
    writeLayers(writer, this.pack, result, plan, storedOrder?.length);
  }
}

// IndexedDB in the browser. A page opened from a file where
// IndexedDB is unavailable runs in memory and says so; HTTP storage errors stay visible.
export class PortableStorage implements StorageProvider {
  private chosen?: IndexedDbStorage | 'memory';
  private memory: AppState | null = null;
  persistence: 'persistent' | 'memory' = 'persistent';
  private async select() {
    if (this.chosen) return this.chosen;
    const indexed = new IndexedDbStorage();
    try {
      await indexed.read();
      return (this.chosen = indexed);
    } catch (e) {
      if (e instanceof UnsupportedStorageLayoutError || globalThis.location?.protocol !== 'file:')
        throw e;
      this.persistence = 'memory';
      return (this.chosen = 'memory');
    }
  }
  get needsFullSave() {
    return !!this.chosen && this.chosen !== 'memory' && this.chosen.needsFullSave;
  }
  async read(): Promise<AppState | null> {
    const provider = await this.select();
    if (provider === 'memory') return structuredClone(this.memory);
    return provider.read();
  }
  async readRestoreBackup(): Promise<AppState | null> {
    const provider = await this.select();
    return provider === 'memory' ? null : provider.readRestoreBackup();
  }
  async save(
    state: AppState,
    expectedRevision: number | null,
    changes?: StateChanges,
    backupAs?: string,
  ): Promise<AppState> {
    const provider = await this.select();
    if (provider !== 'memory') return provider.save(state, expectedRevision, changes, backupAs);
    if ((this.memory?.revision ?? null) !== expectedRevision) throw new ConflictError();
    const result = { ...structuredClone(state), revision: (this.memory?.revision ?? 0) + 1 };
    this.memory = structuredClone(result);
    return result;
  }
}

// Every record of the local database as plain JSON, for rescuing data that cannot be opened.
export async function dumpLocalDatabase(name = LOCAL_DB_NAME): Promise<string> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(name);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const names = [...db.objectStoreNames],
    out: Record<string, { key: unknown; value: unknown }[]> = {};
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(names, 'readonly'),
      requests = names.map((n) => {
        const store = tx.objectStore(n);
        return { n, values: store.getAll(), keys: store.getAllKeys() };
      });
    tx.oncomplete = () => {
      for (const { n, values, keys } of requests)
        out[n] = (values.result as unknown[]).map((value, i) => ({ key: keys.result[i], value }));
      resolve();
    };
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
  db.close();
  return JSON.stringify({ database: name, version: db.version, stores: out });
}
