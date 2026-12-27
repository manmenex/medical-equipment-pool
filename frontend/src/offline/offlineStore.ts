import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from "idb";

// PR25E S2 (docs/design/PR25D_OFFLINE_OPERATION_PLAN.md sections 7.1, 8, 12.2,
// 15 #18): the IndexedDB client store. No UI, no sync loop (S3), no snapshot
// fetching (S4). This module only persists:
//   meta     device_id, device_seq counter, snapshot bookkeeping
//   outbox   per-user queued operations, ordered by device_seq
//   journal  acked/discarded operations, kept 48 h from ack
//   ref_*    reference snapshot rows (wiped on logout)

export const DB_NAME = "mep-offline";
/** Bump together with a new entry in MIGRATIONS. */
export const DB_VERSION = 1;
/** meta key prefix for per-page snapshot ETag bookkeeping (S4). */
export const SNAPSHOT_PAGE_PREFIX = "snapshot_page:";
export const MAX_OUTBOX_OPS = 500;
export const JOURNAL_RETENTION_MS = 48 * 60 * 60 * 1000;

export const REF_STORES = [
  "ref_equipment",
  "ref_wards",
  "ref_departments",
  "ref_locations",
  "ref_open_tx",
] as const;
export type RefStoreName = (typeof REF_STORES)[number];

export type OutboxState = "pending" | "sending" | "held" | "conflict" | "rejected";

/**
 * Roadmap PR29 (D1): an AES-GCM encrypted patient HN (base64 iv + ciphertext)
 * with a per-device non-extractable key (src/offline/hnVault.ts). It lives on
 * the outbox row, never inside `envelope`, is removed when the server
 * acknowledges the op (applied/duplicate -> journal), answers conflict or
 * rejected, or the operator discards it, and is never copied to the journal.
 */
export interface HnBlob {
  v: 1;
  iv: string;
  ct: string;
}

export interface OutboxRecord {
  op_id: string;
  user_id: string;
  device_seq: number;
  state: OutboxState;
  attempt_count: number;
  last_error_code: string | null;
  blocked_by: string | null;
  created_at: number;
  envelope: Record<string, unknown>;
  /**
   * PR25E S4 (design 9.8): local-only staleness marker. The sync envelope is
   * strict (`extra="forbid"`), so this is NOT sent; the server derives its own
   * `stale_context` once B2c lands. Optional: rows written before S4 lack it.
   */
  stale_context?: boolean;
  snapshot_age_s?: number | null;
  /** Roadmap PR29: encrypted patient HN of a queued dispatch (see HnBlob). */
  hn_enc?: HnBlob;
}

export interface JournalRecord {
  op_id: string;
  user_id: string;
  device_seq: number;
  kind: "acked" | "discarded";
  envelope: Record<string, unknown>;
  result: Record<string, unknown> | null;
  acked_at: number;
}

interface MetaRecord {
  name: string;
  value: unknown;
}

interface OfflineDB extends DBSchema {
  meta: { key: string; value: MetaRecord };
  outbox: {
    key: string;
    value: OutboxRecord;
    indexes: { by_user: string; by_seq: number };
  };
  journal: {
    key: string;
    value: JournalRecord;
    indexes: { by_user: string; by_acked_at: number };
  };
  ref_equipment: { key: string; value: { id: string } & Record<string, unknown> };
  ref_wards: { key: string; value: { id: string } & Record<string, unknown> };
  ref_departments: { key: string; value: { id: string } & Record<string, unknown> };
  ref_locations: { key: string; value: { id: string } & Record<string, unknown> };
  ref_open_tx: { key: string; value: { id: string } & Record<string, unknown> };
}

export type OfflineStoreErrorCode =
  | "STORAGE_UNAVAILABLE"
  | "QUOTA_EXCEEDED"
  | "QUEUE_FULL"
  | "STORE_TOO_NEW"
  | "NOT_FOUND"
  | "STORAGE_ERROR";

export class OfflineStoreError extends Error {
  readonly code: OfflineStoreErrorCode;
  constructor(code: OfflineStoreErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    if (options && "cause" in options) (this as { cause?: unknown }).cause = options.cause;
    this.name = "OfflineStoreError";
    this.code = code;
  }
}

type Upgrade = (db: IDBPDatabase<OfflineDB>) => void;

// Forward-only upgrade steps, index = target version - 1. The outbox is
// migrated forward, never dropped (design section 13). Each step must be
// able to run on a database that is at exactly the previous version.
const MIGRATIONS: Upgrade[] = [
  // v1: initial schema (from empty).
  (db) => {
    db.createObjectStore("meta", { keyPath: "name" });
    const outbox = db.createObjectStore("outbox", { keyPath: "op_id" });
    outbox.createIndex("by_user", "user_id");
    outbox.createIndex("by_seq", "device_seq");
    const journal = db.createObjectStore("journal", { keyPath: "op_id" });
    journal.createIndex("by_user", "user_id");
    journal.createIndex("by_acked_at", "acked_at");
    for (const name of REF_STORES) db.createObjectStore(name, { keyPath: "id" });
  },
];

/** Number of migration steps; must equal DB_VERSION (asserted in tests). */
export const MIGRATION_COUNT = MIGRATIONS.length;

let dbPromise: Promise<IDBPDatabase<OfflineDB>> | null = null;

function classify(error: unknown, fallback = "Offline storage failed"): OfflineStoreError {
  if (error instanceof OfflineStoreError) return error;
  const name = (error as { name?: string } | null)?.name;
  if (name === "QuotaExceededError") {
    return new OfflineStoreError("QUOTA_EXCEEDED", "Device storage is full", { cause: error });
  }
  if (name === "VersionError") {
    return new OfflineStoreError(
      "STORE_TOO_NEW",
      "Offline data was written by a newer app version; reload to update",
      { cause: error },
    );
  }
  if (name === "SecurityError" || name === "InvalidStateError" || name === "UnknownError") {
    return new OfflineStoreError("STORAGE_UNAVAILABLE", "Offline storage is unavailable", { cause: error });
  }
  return new OfflineStoreError("STORAGE_ERROR", fallback, { cause: error });
}

export function openOfflineDb(): Promise<IDBPDatabase<OfflineDB>> {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new OfflineStoreError("STORAGE_UNAVAILABLE", "IndexedDB is not available"));
  }
  const p = openDB<OfflineDB>(DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion, newVersion) {
      for (let v = oldVersion; v < (newVersion ?? DB_VERSION); v++) MIGRATIONS[v](db);
    },
    blocked() {
      /* another tab holds an older connection; open resolves when it closes */
    },
    terminated() {
      dbPromise = null;
    },
  }).then((db) => {
    // Let a newer tab upgrade: close our connection and reopen lazily.
    db.addEventListener("versionchange", () => {
      db.close();
      dbPromise = null;
    });
    return db;
  });
  dbPromise = p.catch((e) => {
    dbPromise = null;
    throw classify(e);
  });
  return dbPromise;
}

/**
 * PR25E S6: rows still to be delivered (pending / sending / held) for ANY user
 * on this device. Used to decide whether an app update may reload the page.
 */
export async function listAllActiveOutboxCount(): Promise<number> {
  return guarded(async (db) => {
    const rows = await db.getAll("outbox");
    return rows.filter((r) => r.state === "pending" || r.state === "sending" || r.state === "held").length;
  });
}

/** Close the cached connection (tests, "reload" simulation). */
export async function closeOfflineDb(): Promise<void> {
  const p = dbPromise;
  dbPromise = null;
  if (p) (await p.catch(() => null))?.close();
}

/** "Remove all data from this device" (design 12.2): drops everything incl. device_id. */
export async function deleteOfflineDb(): Promise<void> {
  await closeOfflineDb();
  try {
    await deleteDB(DB_NAME);
  } catch (e) {
    throw classify(e);
  }
}

async function guarded<T>(fn: (db: IDBPDatabase<OfflineDB>) => Promise<T>): Promise<T> {
  try {
    return await fn(await openOfflineDb());
  } catch (e) {
    throw classify(e);
  }
}

function newUuid(): string {
  return globalThis.crypto.randomUUID();
}

export async function getMeta<T = unknown>(name: string): Promise<T | undefined> {
  return guarded(async (db) => (await db.get("meta", name))?.value as T | undefined);
}

export async function setMeta(name: string, value: unknown): Promise<void> {
  return guarded(async (db) => {
    await db.put("meta", { name, value });
  });
}

/** Atomically store `value` only when `name` is unset; returns the value that is stored afterwards. */
export async function putMetaIfAbsent(name: string, value: unknown): Promise<unknown> {
  return guarded(async (db) => {
    const tx = db.transaction("meta", "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    const existing = await tx.store.get(name);
    if (existing) {
      await tx.done;
      return existing.value;
    }
    await tx.store.put({ name, value });
    await tx.done;
    return value;
  });
}

/** Stable per-browser-profile id; created on first call. */
export async function getDeviceId(): Promise<string> {
  return guarded(async (db) => {
    const tx = db.transaction("meta", "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    let rec = await tx.store.get("device_id");
    if (!rec) {
      rec = { name: "device_id", value: newUuid() };
      await tx.store.put(rec);
    }
    await tx.done;
    return rec.value as string;
  });
}

export interface EnqueueInput {
  /** Defaults to a fresh UUID v4. */
  op_id?: string;
  /** Business body of the envelope (op_type, dispatch/receipt, times ...). */
  body: Record<string, unknown>;
  /** Local-only annotations (never part of the envelope). */
  local?: { stale_context?: boolean; snapshot_age_s?: number | null };
  /** Roadmap PR29: encrypted patient HN for a dispatch (never put plaintext in `body`). */
  hn_enc?: HnBlob;
}

/**
 * Atomically: enforce the device cap, bump device_seq, create device_id if
 * needed, and write the outbox row (design 7.2). Throws QUEUE_FULL at the cap
 * and QUOTA_EXCEEDED when the browser refuses the write; in both cases
 * nothing is written and device_seq is not consumed.
 */
export async function enqueueOperation(
  userId: string,
  input: EnqueueInput,
  now: number = Date.now(),
): Promise<OutboxRecord> {
  return guarded(async (db) => {
    const tx = db.transaction(["meta", "outbox"], "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    try {
      const count = await tx.objectStore("outbox").count();
      if (count >= MAX_OUTBOX_OPS) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new OfflineStoreError(
          "QUEUE_FULL",
          `Offline queue is full (${MAX_OUTBOX_OPS}); use paper and enter later`,
        );
      }
      const meta = tx.objectStore("meta");
      let deviceId = (await meta.get("device_id"))?.value as string | undefined;
      if (!deviceId) {
        deviceId = newUuid();
        await meta.put({ name: "device_id", value: deviceId });
      }
      const seq = (((await meta.get("device_seq"))?.value as number | undefined) ?? 0) + 1;
      await meta.put({ name: "device_seq", value: seq });
      const op_id = input.op_id ?? newUuid();
      const record: OutboxRecord = {
        op_id,
        user_id: userId,
        device_seq: seq,
        state: "pending",
        attempt_count: 0,
        last_error_code: null,
        blocked_by: null,
        created_at: now,
        envelope: { ...input.body, op_id, device_id: deviceId, device_seq: seq },
        ...(input.local?.stale_context !== undefined ? { stale_context: input.local.stale_context } : {}),
        ...(input.local?.snapshot_age_s !== undefined ? { snapshot_age_s: input.local.snapshot_age_s } : {}),
        ...(input.hn_enc ? { hn_enc: input.hn_enc } : {}),
      };
      await tx.objectStore("outbox").add(record);
      await tx.done;
      return record;
    } catch (e) {
      try {
        tx.abort();
      } catch {
        /* already finished/aborted */
      }
      throw e;
    }
  });
}

/** The user's outbox rows in device_seq order. Never returns other users' rows. */
export async function listOutbox(userId: string): Promise<OutboxRecord[]> {
  return guarded(async (db) => {
    const rows = await db.getAllFromIndex("outbox", "by_user", userId);
    return rows.sort((a, b) => a.device_seq - b.device_seq);
  });
}

/**
 * PR25E S5b (design 8.3): rows left on this device by users OTHER than
 * `currentUserId`. Only the explicit adoption action may read these; callers
 * must not display more than type / BCM / time / count.
 */
export async function listOtherUsersOutbox(currentUserId: string): Promise<OutboxRecord[]> {
  return guarded(async (db) => {
    const rows = await db.getAll("outbox");
    return rows.filter((r) => r.user_id !== currentUserId).sort((a, b) => a.device_seq - b.device_seq);
  });
}

const USER_NAMES_KEY = "user_names";

/** Remember a display name so another user can see whose items are left (design 8.3). Best effort. */
export async function rememberUserName(userId: string, fullName: string): Promise<void> {
  try {
    const names = (await getMeta<Record<string, string>>(USER_NAMES_KEY)) ?? {};
    if (names[userId] === fullName) return;
    await setMeta(USER_NAMES_KEY, { ...names, [userId]: fullName });
  } catch {
    /* names are a convenience only */
  }
}

export async function getUserNames(): Promise<Record<string, string>> {
  try {
    return (await getMeta<Record<string, string>>(USER_NAMES_KEY)) ?? {};
  } catch {
    return {};
  }
}

/** The user's sendable ops (state `pending`) in device_seq order. */
export async function listSendable(userId: string): Promise<OutboxRecord[]> {
  return (await listOutbox(userId)).filter((r) => r.state === "pending");
}

/** Count of this device's outbox rows across all users (the cap basis) and for one user. */
export async function countOutbox(userId?: string): Promise<number> {
  return guarded(async (db) =>
    userId === undefined ? db.count("outbox") : db.countFromIndex("outbox", "by_user", userId),
  );
}

export interface OutboxPatch {
  state?: OutboxState;
  attempt_count?: number;
  last_error_code?: string | null;
  blocked_by?: string | null;
}

export async function updateOutbox(userId: string, opId: string, patch: OutboxPatch): Promise<OutboxRecord> {
  return guarded(async (db) => {
    const tx = db.transaction("outbox", "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    const rec = await tx.store.get(opId);
    if (!rec || rec.user_id !== userId) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new OfflineStoreError("NOT_FOUND", "Operation not found for this user");
    }
    const next = { ...rec, ...patch };
    // Roadmap PR29: once the server has answered conflict/rejected the HN is
    // no longer needed (the ledger never keeps it); drop it from the device.
    if (patch.state === "conflict" || patch.state === "rejected") delete next.hn_enc;
    await tx.store.put(next);
    await tx.done;
    return next;
  });
}

async function moveToJournal(
  userId: string,
  opId: string,
  kind: JournalRecord["kind"],
  result: Record<string, unknown> | null,
  now: number,
): Promise<JournalRecord> {
  return guarded(async (db) => {
    const tx = db.transaction(["outbox", "journal"], "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    const rec = await tx.objectStore("outbox").get(opId);
    if (!rec || rec.user_id !== userId) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new OfflineStoreError("NOT_FOUND", "Operation not found for this user");
    }
    const entry: JournalRecord = {
      op_id: rec.op_id,
      user_id: rec.user_id,
      device_seq: rec.device_seq,
      kind,
      envelope: rec.envelope,
      result,
      acked_at: now,
    };
    await tx.objectStore("journal").put(entry);
    await tx.objectStore("outbox").delete(opId);
    await tx.done;
    return entry;
  });
}

/** Server acked (`applied` or `duplicate`): outbox -> journal, atomically. */
export function ackOperation(
  userId: string,
  opId: string,
  result: Record<string, unknown>,
  now: number = Date.now(),
): Promise<JournalRecord> {
  return moveToJournal(userId, opId, "acked", result, now);
}

/** Operator discards their own queued op (local only; journaled as `discarded`). */
export function discardOperation(userId: string, opId: string, now: number = Date.now()): Promise<JournalRecord> {
  return moveToJournal(userId, opId, "discarded", null, now);
}

/** The user's journal rows still inside the 48 h window, newest first. */
export async function listJournal(userId: string, now: number = Date.now()): Promise<JournalRecord[]> {
  return guarded(async (db) => {
    const rows = await db.getAllFromIndex("journal", "by_user", userId);
    return rows
      .filter((r) => now - r.acked_at <= JOURNAL_RETENTION_MS)
      .sort((a, b) => b.acked_at - a.acked_at);
  });
}

/** Delete journal rows older than 48 h from ack (all users). Returns count removed. */
export async function pruneJournal(now: number = Date.now()): Promise<number> {
  return guarded(async (db) => {
    const tx = db.transaction("journal", "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    const range = IDBKeyRange.upperBound(now - JOURNAL_RETENTION_MS, true);
    let removed = 0;
    let cursor = await tx.store.index("by_acked_at").openCursor(range);
    while (cursor) {
      await cursor.delete();
      removed++;
      cursor = await cursor.continue();
    }
    await tx.done;
    return removed;
  });
}

// ---- reference snapshot store -------------------------------------------

/** Replace the whole contents of one ref store atomically. */
export async function replaceRefs(
  store: RefStoreName,
  rows: Array<{ id: string } & Record<string, unknown>>,
): Promise<void> {
  return guarded(async (db) => {
    const tx = db.transaction(store, "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    await tx.store.clear();
    for (const row of rows) await tx.store.put(row);
    await tx.done;
  });
}

/** Upsert rows by id without touching other rows (snapshot pages, design 6.5). */
export async function upsertRefs(
  store: RefStoreName,
  rows: Array<{ id: string } & Record<string, unknown>>,
): Promise<void> {
  return guarded(async (db) => {
    const tx = db.transaction(store, "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    for (const row of rows) await tx.store.put(row);
    await tx.done;
  });
}

/** Delete every row whose id is not in `keep`. Returns the number removed. */
export async function pruneRefsExcept(store: RefStoreName, keep: ReadonlySet<string>): Promise<number> {
  return guarded(async (db) => {
    const tx = db.transaction(store, "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    let removed = 0;
    let cursor = await tx.store.openCursor();
    while (cursor) {
      if (!keep.has(cursor.key as string)) {
        await cursor.delete();
        removed++;
      }
      cursor = await cursor.continue();
    }
    await tx.done;
    return removed;
  });
}

/**
 * Envelopes of ops that are still unsent (pending/sending/held) for ALL users
 * on this device, with no user attribution. Used only by the local
 * double-entry guard, which must not reveal whose entry it is (design 8.1).
 */
export async function listActiveEnvelopes(): Promise<Array<Record<string, unknown>>> {
  return guarded(async (db) => {
    const rows = await db.getAll("outbox");
    return rows
      .filter((r) => r.state === "pending" || r.state === "sending" || r.state === "held")
      .map((r) => r.envelope);
  });
}

export async function listRefs(store: RefStoreName): Promise<Array<{ id: string } & Record<string, unknown>>> {
  return guarded((db) => db.getAll(store));
}

export async function getRef(store: RefStoreName, id: string) {
  return guarded((db) => db.get(store, id));
}

/**
 * Logout wipe (design 8.2 / 12.2): clears every ref_* store and snapshot
 * bookkeeping. Deliberately KEEPS outbox, journal, device_id and device_seq:
 * unsynced operations are real equipment movements and must survive logout.
 */
export async function wipeOnLogout(): Promise<void> {
  return guarded(async (db) => {
    const tx = db.transaction([...REF_STORES, "meta"], "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    for (const name of REF_STORES) await tx.objectStore(name).clear();
    const meta = tx.objectStore("meta");
    await meta.delete("last_snapshot_at");
    // S4: per-page ETag bookkeeping must go with the rows, otherwise a later
    // 304 would "confirm" pages whose rows were just wiped.
    let cursor = await meta.openCursor();
    while (cursor) {
      if (String(cursor.key).startsWith(SNAPSHOT_PAGE_PREFIX)) await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  });
}

/** A dispatch or receipt the server has accepted from this device. */
export type SavedMovement =
  | {
      type: "dispatch";
      transaction_id: string;
      equipment_id: string;
      ward_id: string | null;
      borrowed_at: string;
      checks?: { kind: string; cuffs?: unknown } | null;
    }
  | { type: "receipt"; transaction_id: string; outcome: "usable" | "defective" }
  /** A correction (undo, void, ...): the device's state as the server now reports it. */
  | { type: "state"; equipment_id: string; status: string; closed_transaction_id?: string };

/**
 * Put accepted dispatches/receipts into the offline copy at once, so losing the network
 * right after a save does not bring back the state from before it. The remembered page
 * ETags of both sections are dropped: the next refresh must read the rows in full.
 * Devices that are not in the copy (never cached, or wiped at logout) are left out.
 */
export async function applySavedMovements(moves: SavedMovement[]): Promise<void> {
  if (moves.length === 0) return;
  return guarded(async (db) => {
    const tx = db.transaction(["ref_equipment", "ref_open_tx", "meta"], "readwrite");
    tx.done.catch(() => undefined); // failures surface via the awaited operations
    const equipment = tx.objectStore("ref_equipment");
    const open = tx.objectStore("ref_open_tx");
    for (const m of moves) {
      if (m.type === "dispatch") {
        const eq = await equipment.get(m.equipment_id);
        if (!eq) continue;
        for (const t of await open.getAll()) if (t.equipment_id === m.equipment_id) await open.delete(t.id);
        await open.put({
          id: m.transaction_id,
          equipment_id: m.equipment_id,
          ward_id: m.ward_id,
          borrowed_at: m.borrowed_at,
          checklist_kind: m.checks?.kind ?? null,
          cuffs_issued: m.checks?.kind === "cryo_cuff" ? (m.checks.cuffs ?? null) : null,
        });
        await equipment.put({ ...eq, status: "issued_to_ward" });
      } else if (m.type === "state") {
        const eq = await equipment.get(m.equipment_id);
        if (!eq) continue;
        // Undoing a re-dispatch reopens an earlier transaction: this one must not be received.
        if (m.closed_transaction_id) await open.delete(m.closed_transaction_id);
        if (m.status !== "issued_to_ward") {
          for (const t of await open.getAll()) if (t.equipment_id === m.equipment_id) await open.delete(t.id);
        }
        await equipment.put({ ...eq, status: m.status });
      } else {
        const t = await open.get(m.transaction_id);
        if (!t) continue; // unknown or already closed here: the refresh decides
        await open.delete(t.id);
        const eq = await equipment.get(String(t.equipment_id));
        if (eq) await equipment.put({ ...eq, status: m.outcome === "defective" ? "unavailable_defective" : "available_at_pool" });
      }
    }
    const meta = tx.objectStore("meta");
    let cursor = await meta.openCursor();
    while (cursor) {
      const key = String(cursor.key);
      if (key.startsWith(`${SNAPSHOT_PAGE_PREFIX}equipment:`) || key.startsWith(`${SNAPSHOT_PAGE_PREFIX}open_transactions:`)) await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  });
}
