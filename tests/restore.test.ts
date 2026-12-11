import { describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { backupText } from '../src/app/download';
import { freshLearningState, replaceWithBackup } from '../src/domain/builtin';
import { validateBackup } from '../src/domain/import-export';
import { beginSession } from '../src/domain/learning';
import { applyOperation } from '../src/domain/mutation';
import { loadStoredState } from '../src/domain/migration';
import { IndexedDbStorage } from '../src/platform/storage';

// These tests write the whole collection to IndexedDB. Alone they take about 2 s, but in a full
// parallel run they can pass vitest's 5 s default, so this file allows 20 s.
vi.setConfig({ testTimeout: 20_000 });

const at = new Date('2026-10-15T10:00:00Z').getTime();

// A v3 backup with a study session in progress, restored with "replace" into a newly installed app.
describe('replace restore', () => {
  const oldApp = freshLearningState(at);
  beginSession(oldApp, 'recognition', at);
  const backupFile = backupText(oldApp);

  it('restores the backup and keeps the replaced data in storage', async () => {
    const db = new IndexedDbStorage('restore-replace');
    const before = await db.save(freshLearningState(at + 1), null);
    const data = validateBackup(JSON.parse(backupFile));
    const result = applyOperation(before, (d) => replaceWithBackup(d, data))!;
    await db.save(result.next, before.revision, result.changes, 'before-restore');
    const read = loadStoredState(await db.read());
    expect(read.session).toEqual(oldApp.session);
    expect(read.tasks.map((t) => t.id)).toEqual(oldApp.tasks.map((t) => t.id));
    const kept = (await db.readRestoreBackup())!;
    expect(kept.schemaVersion).toBe(2);
    expect(kept.revision).toBe(before.revision);
    expect(kept.session).toEqual(before.session);
    const exported = JSON.parse(backupText(kept));
    expect(exported.schemaVersion).toBe(3);
    expect(validateBackup(exported)).toEqual(before);
  });
  it('exports an existing whole-state before-restore record as a restorable v3 file', async () => {
    const name = 'restore-existing';
    const db = new IndexedDbStorage(name);
    await db.read();
    const previous = structuredClone(oldApp);
    previous.revision = 5;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction('state', 'readwrite');
        tx.objectStore('state').put(previous, 'before-restore');
        tx.oncomplete = () => {
          request.result.close();
          resolve();
        };
        tx.onabort = () => reject(tx.error);
      };
    });
    const kept = (await db.readRestoreBackup())!;
    expect(kept).toEqual(previous);
    const exported = JSON.parse(backupText(kept));
    expect(exported).toMatchObject({ schemaVersion: 3, meta: { schemaVersion: 2 } });
    expect(validateBackup(exported)).toEqual(previous);
  });
  it('keeps no restore backup for ordinary saves', async () => {
    const db = new IndexedDbStorage('restore-none');
    const first = await db.save(freshLearningState(at), null);
    const next = applyOperation(first, (d) => {
      d.prefs.newLimit = 7;
    })!;
    await db.save(next.next, first.revision, next.changes);
    expect(await db.readRestoreBackup()).toBeFalsy();
  });
});
