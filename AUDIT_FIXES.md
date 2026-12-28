# Link Tracker — audit fixes

This revision contains targeted reliability and performance fixes without changing the Supabase schema or the existing dHash format.

## Changes

- Kept the image-processing Web Worker and made its lifecycle safer: message errors and long-running jobs are handled, pending jobs are rejected on worker failure, and the worker is recreated after a timeout.
- Kept the IndexedDB cache capped at 50 MiB. Cache eviction only removes local derived thumbnails/hash records; it never deletes source image rows or thumbnails from Supabase.
- Made the cache status explicitly report when IndexedDB is unavailable.
- Removed the artificial 50,000-active-image cap from hash metadata loading. Supabase rows are read in pages of 1,000 until the final page, so duplicate checks are not silently truncated at that threshold.
- Fixed invalid nested button markup in the image toolbar.
- Added cleanup for the CSV export object URL.
- Ensured the fallback image decoder releases its temporary image source after creating the hash and thumbnail.
- Made manual hash refresh report failed Supabase metadata, trash, or archive reads rather than silently presenting stale data as refreshed. Failed trash reads preserve the last known list instead of showing an empty trash. Realtime metadata refreshes now stop when the source read fails.

## Safety boundaries

- No Supabase tables, columns, RLS policies, or records were changed.
- No automatic deletion of image records or source image data was added.
- The 50 MiB limit applies only to local IndexedDB-derived cache entries.
- The existing 64-bit dHash algorithm and threshold semantics were preserved.

## Validation performed

- `node --check` on the main scripts, worker, profile script, and extension scripts.
- HTML structural scan: no duplicate IDs and no nested buttons in `index.html`.
- Static verification that Worker creation, IndexedDB opening, cache clearing handler, object URL cleanup, paginated metadata reads, and failed-read handling are present.

A live browser test against the user's Supabase project is still required for end-to-end verification.
