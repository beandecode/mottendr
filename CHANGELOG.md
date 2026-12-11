# Changelog

What changed in this public web demo since it was published, newest first. The iPhone app is developed in a private
repository; its milestones are listed briefly for context.

## 2026-12-11

- **Compatibility baseline.** Data written by the current apps is the starting point for every future format change;
  support for pre-release data was removed. Backups must be the current layered format (schema 3); older whole-state
  files are refused before anything changes. The "backup made before the last restore" export now writes that format too.
- Removed the old upgrade paths: the schema-1 reader, the two oldest browser-storage layouts (now reported as a storage
  error with a raw export instead of being converted), the pre-release content patches, and two one-time preference
  conversions. The current word list and dictionary are unchanged (checked by hashing the generated content before and
  after).
- Tests that used old backup files now use current ones; a separate stored-state loader keeps start-up and cross-tab
  reloads independent of the backup-file rules.

## 2026-11-23

- The introduction video in the READMEs and the case study.
- The dictionary shows Retry when it cannot load.

## 2026-11-18

- A leaner demo: the retired iOS web-shell bridge, the Mac-only voice service and the iPhone parity files were removed
  from the public code (speech uses the browser's voices).

## 2026-11-17

- First public version: the web demo (300 words, a 500-headword dictionary, its own local database), CI with a status
  badge, English by default for new visitors.

## iPhone app (private repository)

- A native SwiftUI rewrite that shares the content pack and the data formats with this demo; the shared rules are kept
  in step by golden files produced from the TypeScript code.
- Since the demo was published: release checks (Dynamic Type, Reduce Motion, dark mode, stress cases), a first-run guide
  with a two-word demo on the real study card, a "Back to card" button in the study details, portrait only on
  phone-sized screens, and the same compatibility baseline as above. App Store release is in preparation.
