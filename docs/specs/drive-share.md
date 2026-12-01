# Drive with share links (BLK-081, Project Hub PH-240)

Approved in chat 2026-11-30 ("ship it").

## Story
As the owner, I want AutoDealer's Files drive as a block, so any app can add a private file drive with share links without copying code.

## Acceptance criteria
1. Server: `driveRouter({ store, filesDir, user, maxBytes })` covers every route AutoDealer had (list, folders, upload, rename/move, trash/restore/purge, download, preview), with its security rules: bytes never served statically, no SVG inline, preview locked down, 30-day trash, missing bytes reported as missing instead of crashing.
2. Stores: `pgDriveStore(pool, {tables})` on configurable table names (defaults = AutoDealer's drive_folders / drive_files plus drive_shares, no data move), `sqliteDriveStore(db)`, `memoryDriveStore()`, `driveSchemaSql()`, `driveSqliteSchemaSql()`.
3. Share links: Share on a file or folder makes a random-token link (`?share=<token>`), optional expiry, list of active links, Remove. Opens only for someone signed in; revoked, expired or trashed links say so.
4. UI: `<Drive>` built on existing blocks (Button, MenuButton, Modal, SortTh/useSort, EmptyState, usePasteFiles, toasts); 390px and 1280px, light and dark.
5. Tests per criterion, a demo tab, minor version (0.75.0).

## Not doing
Public links for people who aren't signed in, passwords on links, per-folder permissions, Google Drive storage, file versions. "Signed-in only" links are deep links with expiry and revoke, because every signed-in person already sees every file; per-person sharing is a later story if wanted.

## Later
AutoDealer switches its Files tab to the block in its own story (BACKLOG 4).
