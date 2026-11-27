/**
 * Persistent storage helpers (StorageManager.persist / persisted).
 *
 * Without persistence the browser keeps IndexedDB in "best-effort" mode and may evict
 * project data under storage pressure. Both functions never throw: any missing API or
 * rejected promise maps to 'unsupported'.
 */

export type PersistenceStatus = 'persisted' | 'denied' | 'unsupported';

/** The part of StorageManager this service needs; injectable for tests. */
export interface PersistableStorage {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

/** Reads navigator.storage at call time so it is safe without a navigator (Node, workers). */
function defaultStorage(): PersistableStorage | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as { storage?: PersistableStorage }).storage;
}

/** Reports whether storage is persistent. Only calls persisted(), so it never prompts. */
export async function getPersistentStorageStatus(
  storage: PersistableStorage | undefined = defaultStorage(),
): Promise<PersistenceStatus> {
  if (typeof storage?.persisted !== 'function') return 'unsupported';
  try {
    return (await storage.persisted()) ? 'persisted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

/** Requests persistent storage unless it is already granted. */
export async function requestPersistentStorage(
  storage: PersistableStorage | undefined = defaultStorage(),
): Promise<PersistenceStatus> {
  if (typeof storage?.persisted !== 'function' || typeof storage.persist !== 'function') {
    return 'unsupported';
  }
  try {
    if (await storage.persisted()) return 'persisted';
    return (await storage.persist()) ? 'persisted' : 'denied';
  } catch {
    return 'unsupported';
  }
}
