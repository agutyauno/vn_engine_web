import type { DraftSnapshot, DraftSnapshotRepository } from '../contracts/repository';

const DEFAULT_DB_NAME = 'vn_engine_studio_drafts';
const DB_VERSION = 1;
const DRAFT_SNAPSHOTS = 'draft_snapshots';

function transactionDone(tx: IDBTransaction, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error(message));
    tx.onerror = () => reject(tx.error || new Error(message));
  });
}

export class IndexedDBDraftSnapshotRepository implements DraftSnapshotRepository {
  private dbName: string;
  private dbInstance: IDBDatabase | null = null;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName: string = DEFAULT_DB_NAME) {
    this.dbName = dbName;
  }

  private getDB(): Promise<IDBDatabase> {
    if (this.dbInstance) {
      return Promise.resolve(this.dbInstance);
    }
    if (this.dbPromise) {
      return this.dbPromise;
    }

    let settled = false;
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(this.dbName, DB_VERSION);
      } catch (err) {
        settled = true;
        reject(err);
        return;
      }

      request.onupgradeneeded = event => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(DRAFT_SNAPSHOTS)) {
          db.createObjectStore(DRAFT_SNAPSHOTS, { keyPath: 'projectId' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        // Tab khác cần nâng cấp: đóng kết nối này để không chặn họ, lần gọi sau sẽ mở lại
        db.onversionchange = () => {
          db.close();
          if (this.dbInstance === db) this.dbInstance = null;
        };
        settled = true;
        if (this.dbPromise === promise) {
          this.dbPromise = null;
        }
        this.dbInstance = db;
        resolve(db);
      };

      request.onerror = () => {
        settled = true;
        if (this.dbPromise === promise) {
          this.dbPromise = null;
        }
        reject(request.error || new Error('Failed to open IndexedDB'));
      };

      request.onblocked = () => {
        settled = true;
        if (this.dbPromise === promise) {
          this.dbPromise = null;
        }
        reject(
          new Error(
            'Draft storage needs an upgrade. Close other TaleForge Studio tabs and reload.',
          ),
        );
      };
    });

    if (!settled) {
      this.dbPromise = promise;
    }
    return promise;
  }

  async close(): Promise<void> {
    this.dbPromise = null;
    if (this.dbInstance) {
      this.dbInstance.close();
      this.dbInstance = null;
    }
  }

  async getSnapshot(projectId: string): Promise<DraftSnapshot | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DRAFT_SNAPSHOTS, 'readonly');
      const request = tx.objectStore(DRAFT_SNAPSHOTS).get(projectId);

      request.onsuccess = () => {
        const record = request.result as DraftSnapshot | undefined;
        resolve(record ?? null);
      };

      request.onerror = () => {
        reject(request.error || new Error(`Failed to get draft snapshot ${projectId}`));
      };
    });
  }

  async saveSnapshot(snapshot: DraftSnapshot): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction(DRAFT_SNAPSHOTS, 'readwrite');
    const done = transactionDone(tx, `Failed to save draft snapshot ${snapshot.projectId}`);
    tx.objectStore(DRAFT_SNAPSHOTS).put(snapshot);
    return done;
  }

  async deleteSnapshot(projectId: string): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction(DRAFT_SNAPSHOTS, 'readwrite');
    const done = transactionDone(tx, `Failed to delete draft snapshot ${projectId}`);
    tx.objectStore(DRAFT_SNAPSHOTS).delete(projectId);
    return done;
  }
}
