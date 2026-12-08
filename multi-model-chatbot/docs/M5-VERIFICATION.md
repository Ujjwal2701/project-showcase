# M5 local conversation lifecycle

Implemented only M5. IndexedDB database `multi-model-chat-history`, schema version 2, contains an allowlisted workspace snapshot. Provider credentials and profile configuration are never part of that snapshot. Dates, drafts, message states, retry context and provider/model provenance are preserved. No cloud sync was added.

- [x] Create, reload, message/draft search, date grouping, rename, delete and JSON export/import round trips (automated).
- [x] Version 1 individual-thread store migrates atomically, retaining the old store. Version 1 exports receive missing timestamps. M4 had no persistent chat database, so closed M4 tab contents cannot be recovered.
- [x] Interrupted queued/streaming replies restore as failed with partial text intact; no automatic resend.
- [x] 10 MB import/export limit; strict format/version, field types, dates, message limits, duplicate IDs and provenance validation. Imports merge under fresh IDs; existing drafts are kept.
- [x] Credentials excluded with allowlisted serialization; credential-bearing provenance URLs rejected. User-entered chat text is exported verbatim and should not contain secrets.
- [x] Imported Markdown uses the same safe renderer: raw HTML skipped, only HTTP(S) links, remote image loading disabled, safe external link attributes.
- [x] Recoverable storage errors with retry and backup export; failed transactions preserve committed data. Optimistic revision checks prevent silent cross-tab overwrites.
- [x] Browser preview: welcome draft survives reload; New chat preserves prior draft; open/rename/search saved draft verified.
- [ ] Physical Android device and browser eviction/quota behavior not tested. Transaction-abort and unavailable-storage paths are simulated.

Usage: history sidebar opens saved conversations; Rename, Export and Delete are above the conversation. Delete requires confirmation. Settings → Data controls exports all conversations and imports JSON backups. Wait for “Saved on this device” before closing. Browser/site-data clearing removes local history; keep backups. IndexedDB is browser-profile local, not per-account cloud storage or encrypted chat storage.

Provider live testing remains not tested from M4. This milestone changes no provider protocol behavior.
