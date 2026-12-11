import type { LegacyEntry as Entry } from './types';
const obj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const integer = (v: unknown, lo = 0, hi = Number.MAX_SAFE_INTEGER) =>
  num(v) && Number.isInteger(v) && Number(v) >= lo && Number(v) <= hi;
const str = (v: unknown, max = 20_000) => typeof v === 'string' && v.length <= max;
const assert = (v: unknown): void => {
  if (!v) throw new Error('INVALID_FILE');
};
export function validateLegacyEntry(v: unknown): asserts v is Entry {
  assert(obj(v));
  const e = v as Entry;
  for (const k of ['id', 'word', 'ipa', 'pos', 'example', 'source', 'note'] as const)
    assert(str(e[k]));
  assert(e.id.trim() && e.word.trim() && e.word.length <= 500 && ['', 'm', 'f'].includes(e.gender));
  for (const locale of ['zh', 'en'] as const) {
    assert(obj(e[locale]));
    for (const k of ['short', 'detail', 'exampleTranslation', 'irregularNote'] as const)
      assert(str(e[locale][k]));
  }
  assert(e.zh.short.trim() || e.en.short.trim());
  assert(Array.isArray(e.tags) && e.tags.length <= 100 && e.tags.every((t) => str(t, 200)));
  for (const k of ['favorite', 'suspended', 'archived', 'irregular'] as const)
    assert(typeof e[k] === 'boolean');
  assert(
    ['zh', 'en'].includes(e.noteLanguage) &&
      ['sample', 'user', 'imported'].includes(e.sourceStatus),
  );
  assert(integer(e.createdAt) && integer(e.contentVersion, 1));
  if (e.importBatchId !== undefined) assert(str(e.importBatchId));
  if (e.localizedNotes !== undefined) {
    assert(obj(e.localizedNotes));
    for (const key of Object.keys(e.localizedNotes))
      assert(['zh', 'en'].includes(key) && str(e.localizedNotes[key as 'zh' | 'en']));
  }
}
