// Copied from typed/server/drive.d.ts by `npm run types`. Edit that file, not this one.
// Hand-written types for @mn/blocks/server/drive. They win over the generated ones for the names they declare
// (scripts/types.mjs); everything else in the entry is generated from the source.
// First written in Project Hub (web/src/blocks.d.ts) and moved here (BLK-107).

type Router = any; // an Express router
type Request = any; // an Express request
export interface DriveStore { tree(): Promise<unknown> }
export function isDriveDoc(name: string): boolean;
export function driveRouter(o: { store: DriveStore; filesDir: string; user?: (req: Request) => string | null | undefined; maxBytes?: number; retentionDays?: number; rootName?: string; /** For tests: the clock. */ now?: () => Date; onError?: (err: unknown, req: Request) => void }): Router;
export function sqliteDriveStore(db: unknown, o?: { prefix?: string; tables?: { folders?: string; files?: string; shares?: string } }): DriveStore;
export function purgeDriveTrash(o: { store: DriveStore; filesDir: string; retentionDays?: number; now?: () => Date; log?: Pick<Console, "log" | "warn" | "error"> }): Promise<{ folders: number; files: number }>;
