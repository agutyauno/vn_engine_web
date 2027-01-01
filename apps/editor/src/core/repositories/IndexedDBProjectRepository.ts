import type { Project, ScriptFile } from '@vn-engine/shared-types';
import {
  LegacyAssetFormatError,
  type ProjectRepository,
  type ProjectSummary,
  type CreateProjectParams,
  type StorageEstimate,
  type AssetBlobRecord,
} from '../contracts/repository';
import { isCurrentAssetRef } from '../utils/assetFormat';
import { resolveGameId } from '../utils/gameId';
import { DEFAULT_PROJECT_GAMEPLAY_SETTINGS } from '../utils/projectSettings';

const DEFAULT_DB_NAME = 'vn_engine_studio_db';
const DB_VERSION = 2;
const PROJECTS = 'projects';
/** v2: khoá [projectId, assetId]. */
const ASSET_BLOBS = 'project_asset_blobs';
/** v1: khoá chỉ theo assetId, làm các project ghi đè file của nhau. */
const LEGACY_ASSET_BLOBS = 'asset_blobs';

interface LegacyAssetBlobRecord {
  id: string;
  blob: Blob;
  sizeBytes: number;
  mimeType: string;
  updatedAt: number;
}

/** Mọi khoá [projectId, *] của một project. */
function projectBlobRange(projectId: string): IDBKeyRange {
  return IDBKeyRange.bound([projectId], [projectId, []]);
}

function toBlobRecord(projectId: string, assetId: string, blob: Blob): AssetBlobRecord {
  return {
    projectId,
    assetId,
    blob,
    sizeBytes: blob.size,
    mimeType: blob.type || 'application/octet-stream',
    updatedAt: Date.now(),
  };
}

function transactionDone(tx: IDBTransaction, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error(message));
    tx.onerror = () => reject(tx.error || new Error(message));
  });
}

/**
 * Chạy trong transaction nâng cấp: chép file của store v1 sang từng project đang tham chiếu rồi
 * xoá store cũ. Blob không project nào dùng bị bỏ. Lỗi giữa chừng làm cả lần nâng cấp bị huỷ.
 */
function migrateLegacyAssetBlobs(db: IDBDatabase, tx: IDBTransaction): void {
  const projectsRequest = tx.objectStore(PROJECTS).getAll();
  projectsRequest.onsuccess = () => {
    const blobsRequest = tx.objectStore(LEGACY_ASSET_BLOBS).getAll();
    blobsRequest.onsuccess = () => {
      const legacy = new Map(
        (blobsRequest.result as LegacyAssetBlobRecord[]).map(record => [record.id, record]),
      );
      const target = tx.objectStore(ASSET_BLOBS);
      for (const project of projectsRequest.result as Project[]) {
        for (const asset of project.assets || []) {
          const record = legacy.get(asset.id);
          if (record?.blob) {
            target.put(toBlobRecord(project.id, asset.id, record.blob));
          }
        }
      }
      db.deleteObjectStore(LEGACY_ASSET_BLOBS);
    };
  };
}

export class IndexedDBProjectRepository implements ProjectRepository {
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

        if (!db.objectStoreNames.contains(PROJECTS)) {
          const projectStore = db.createObjectStore(PROJECTS, { keyPath: 'id' });
          projectStore.createIndex('by_title', 'title', { unique: false });
          projectStore.createIndex('by_updatedAt', 'updatedAt', { unique: false });
        }

        if (!db.objectStoreNames.contains(ASSET_BLOBS)) {
          db.createObjectStore(ASSET_BLOBS, { keyPath: ['projectId', 'assetId'] });
        }

        if (db.objectStoreNames.contains(LEGACY_ASSET_BLOBS) && request.transaction) {
          migrateLegacyAssetBlobs(db, request.transaction);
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
            'Project storage needs an upgrade. Close other TaleForge Studio tabs and reload.',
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

  async listProjects(): Promise<ProjectSummary[]> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('projects', 'readonly');
      const store = tx.objectStore('projects');
      const request = store.getAll();

      request.onsuccess = () => {
        const projects: Project[] = request.result || [];
        const summaries: ProjectSummary[] = projects.map(p => {
          const bgId = p.titleSettings?.backgroundAssetId;
          const coverAsset =
            bgId && p.assets
              ? p.assets.find(a => a.id === bgId && a.category === 'background')
              : undefined;

          return {
            id: p.id,
            title: p.title,
            description: p.description,
            updatedAt: p.updatedAt || Date.now(),
            canvasWidth: p.displaySettings?.width || 1920,
            canvasHeight: p.displaySettings?.height || 1080,
            orientation: p.displaySettings?.orientation || 'landscape',
            scriptCount: p.files?.length || 0,
            assetCount: p.assets?.length || 0,
            totalSizeBytes:
              typeof Blob !== 'undefined'
                ? new Blob([JSON.stringify(p)]).size
                : JSON.stringify(p).length,
            ...(coverAsset ? { coverAssetId: coverAsset.id } : {}),
          };
        });

        // Sắp xếp theo ngày cập nhật mới nhất trước
        summaries.sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(summaries);
      };

      request.onerror = () => {
        reject(request.error || new Error('Failed to list projects'));
      };
    });
  }

  async getProject(id: string): Promise<Project | null> {
    const db = await this.getDB();
    const project = await new Promise<Project | null>((resolve, reject) => {
      const tx = db.transaction('projects', 'readonly');
      const store = tx.objectStore('projects');
      const request = store.get(id);

      request.onsuccess = () => {
        resolve(request.result || null);
      };

      request.onerror = () => {
        reject(request.error || new Error(`Failed to get project ${id}`));
      };
    });

    if (!project || !project.assets || project.assets.length === 0) {
      return project;
    }

    for (const asset of project.assets) {
      if (!isCurrentAssetRef(asset)) {
        throw new LegacyAssetFormatError();
      }
    }

    // Automatically hydrate storageUrl for local assets with binary blobs in asset_blobs
    try {
      const tx = db.transaction(ASSET_BLOBS, 'readonly');
      const blobStore = tx.objectStore(ASSET_BLOBS);

      await Promise.all(
        project.assets.map(async asset => {
          try {
            const blobRecord = await new Promise<AssetBlobRecord | undefined>(resolve => {
              const req = blobStore.get([project.id, asset.id]);
              req.onsuccess = () => resolve(req.result as AssetBlobRecord | undefined);
              req.onerror = () => resolve(undefined);
            });

            if (
              blobRecord?.blob &&
              typeof URL !== 'undefined' &&
              typeof URL.createObjectURL === 'function'
            ) {
              asset.storageUrl = URL.createObjectURL(blobRecord.blob);
            }
          } catch {
            // Keep existing storageUrl on error
          }
        }),
      );
    } catch {
      // Return project as-is if asset_blobs transaction fails
    }

    return project;
  }

  async createProject(params: CreateProjectParams): Promise<Project> {
    const db = await this.getDB();
    const id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `proj_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const now = Date.now();

    const defaultScript: ScriptFile = {
      id:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `file_${Date.now()}`,
      name: 'main.vns',
      content: `# Main visual novel script: ${params.title}\n\nscene start {\n  narrator: "Welcome to ${params.title}."\n}`,
      order: 0,
      version: 1,
    };

    const newProject: Project = {
      id,
      title: params.title,
      description: params.description,
      version: 1,
      ownerId: 'local-author',
      defaultLanguage: 'vi',
      entryScene: 'start',
      updatedAt: now,
      displaySettings: params.displaySettings,
      gameplaySettings: {
        ...DEFAULT_PROJECT_GAMEPLAY_SETTINGS,
        defaultVolumes: { ...DEFAULT_PROJECT_GAMEPLAY_SETTINGS.defaultVolumes },
        ...params.gameplaySettings,
      },
      editorSettings: {
        autoSave: true,
        autoSaveDebounceMs: 1000,
        ...params.editorSettings,
      },
      files: [defaultScript],
      variables: [],
      assets: [],
      uiScreens: [],
      customScripts: [],
    };

    return new Promise((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const request = store.put(newProject);

      request.onsuccess = () => {
        resolve(newProject);
      };

      request.onerror = () => {
        reject(request.error || new Error('Failed to create project'));
      };
    });
  }

  async updateProject(project: Project): Promise<void> {
    const db = await this.getDB();
    const updated = {
      ...project,
      updatedAt: Date.now(),
    };

    return new Promise((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const request = store.put(updated);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        reject(request.error || new Error(`Failed to update project ${project.id}`));
      };
    });
  }

  async deleteProject(id: string): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction([PROJECTS, ASSET_BLOBS], 'readwrite');
    const done = transactionDone(tx, `Failed to delete project ${id}`);
    tx.objectStore(PROJECTS).delete(id);
    tx.objectStore(ASSET_BLOBS).delete(projectBlobRange(id));
    return done;
  }

  async duplicateProject(id: string, newTitle: string): Promise<Project> {
    const original = await this.getProject(id);
    if (!original) {
      throw new Error(`Project not found: ${id}`);
    }

    const newId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `proj_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const now = Date.now();

    const clonedProject: Project = {
      ...original,
      id: newId,
      // Bản sao vẫn là cùng một game: giữ mã để save của người chơi tiếp tục dùng được
      gameId: resolveGameId(original),
      title: newTitle,
      updatedAt: now,
      version: 1,
      files: (original.files || []).map(f => ({
        ...f,
        id:
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `file_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      })),
      assets: (original.assets || []).map(a => ({ ...a })),
      variables: (original.variables || []).map(v => ({ ...v })),
    };

    const db = await this.getDB();
    const tx = db.transaction([PROJECTS, ASSET_BLOBS], 'readwrite');
    const done = transactionDone(tx, `Failed to duplicate project ${id}`);
    tx.objectStore(PROJECTS).put(clonedProject);
    const blobStore = tx.objectStore(ASSET_BLOBS);
    const blobsRequest = blobStore.getAll(projectBlobRange(id));
    blobsRequest.onsuccess = () => {
      for (const record of blobsRequest.result as AssetBlobRecord[]) {
        blobStore.put({ ...record, projectId: newId });
      }
    };
    await done;
    return clonedProject;
  }

  async createProjectWithAssets(project: Project, blobs: ReadonlyMap<string, Blob>): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction([PROJECTS, ASSET_BLOBS], 'readwrite');
    const done = transactionDone(tx, `Failed to create project ${project.id}`);
    try {
      // add() thất bại nếu ID đã tồn tại, nên không bao giờ ghi đè project có sẵn
      tx.objectStore(PROJECTS).add(project);
      const blobStore = tx.objectStore(ASSET_BLOBS);
      for (const [assetId, blob] of blobs) {
        blobStore.put(toBlobRecord(project.id, assetId, blob));
      }
    } catch (err) {
      done.catch(() => undefined);
      tx.abort();
      throw err;
    }
    return done;
  }

  async saveProjectWithAssetRenames(
    project: Project,
    renames: ReadonlyArray<{ from: string; to: string }>,
  ): Promise<void> {
    const db = await this.getDB();
    const updated: Project = {
      ...project,
      updatedAt: Date.now(),
    };

    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction([PROJECTS, ASSET_BLOBS], 'readwrite');
      let settled = false;

      const fail = (err: unknown): void => {
        if (settled) return;
        settled = true;
        try {
          tx.abort();
        } catch {
          // Transaction may already be aborted or completed
        }
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      tx.oncomplete = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      tx.onabort = () => {
        if (!settled) {
          settled = true;
          reject(tx.error || new Error(`Failed to save project ${project.id} with asset renames`));
        }
      };
      tx.onerror = () => {
        if (!settled) {
          settled = true;
          reject(tx.error || new Error(`Failed to save project ${project.id} with asset renames`));
        }
      };

      try {
        const projectStore = tx.objectStore(PROJECTS);
        const blobStore = tx.objectStore(ASSET_BLOBS);

        if (renames.length === 0) {
          projectStore.put(updated);
          return;
        }

        let remaining = renames.length;
        for (const { from, to } of renames) {
          if (from === to) {
            remaining -= 1;
            if (remaining === 0) {
              projectStore.put(updated);
            }
            continue;
          }

          const getReq = blobStore.get([project.id, from]);
          getReq.onsuccess = () => {
            if (settled) return;
            try {
              const record = getReq.result as AssetBlobRecord | undefined;
              if (record) {
                blobStore.put({ ...record, assetId: to });
                blobStore.delete([project.id, from]);
              }
              remaining -= 1;
              if (remaining === 0) {
                projectStore.put(updated);
              }
            } catch (err) {
              fail(err);
            }
          };
          getReq.onerror = () => {
            fail(getReq.error || new Error(`Failed to read asset blob ${from}`));
          };
        }
      } catch (err) {
        fail(err);
      }
    });
  }

  async saveProjectWithAssetDeletions(
    project: Project,
    assetIds: readonly string[],
  ): Promise<void> {
    const db = await this.getDB();
    const updated: Project = {
      ...project,
      updatedAt: Date.now(),
    };

    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction([PROJECTS, ASSET_BLOBS], 'readwrite');
      let settled = false;

      const fail = (err: unknown): void => {
        if (settled) return;
        settled = true;
        try {
          tx.abort();
        } catch {
          // Transaction may already be aborted or completed
        }
        reject(err instanceof Error ? err : new Error(String(err)));
      };

      tx.oncomplete = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      tx.onabort = () => {
        if (!settled) {
          settled = true;
          reject(
            tx.error || new Error(`Failed to save project ${project.id} with asset deletions`),
          );
        }
      };
      tx.onerror = () => {
        if (!settled) {
          settled = true;
          reject(
            tx.error || new Error(`Failed to save project ${project.id} with asset deletions`),
          );
        }
      };

      try {
        const projectStore = tx.objectStore(PROJECTS);
        const blobStore = tx.objectStore(ASSET_BLOBS);

        for (const assetId of assetIds) {
          blobStore.delete([project.id, assetId]);
        }
        projectStore.put(updated);
      } catch (err) {
        fail(err);
      }
    });
  }

  async getAssetBlob(projectId: string, assetId: string): Promise<Blob | null> {
    const db = await this.getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(ASSET_BLOBS, 'readonly');
      const request = tx.objectStore(ASSET_BLOBS).get([projectId, assetId]);

      request.onsuccess = () => {
        const record = request.result as AssetBlobRecord | undefined;
        resolve(record ? record.blob : null);
      };

      request.onerror = () => {
        reject(request.error || new Error(`Failed to get blob ${assetId}`));
      };
    });
  }

  async saveAssetBlob(projectId: string, assetId: string, blob: Blob): Promise<void> {
    const db = await this.getDB();
    const tx = db.transaction(ASSET_BLOBS, 'readwrite');
    const done = transactionDone(tx, `Failed to save blob ${assetId}`);
    tx.objectStore(ASSET_BLOBS).put(toBlobRecord(projectId, assetId, blob));
    return done;
  }

  async getStorageUsage(): Promise<StorageEstimate> {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
      try {
        const estimate = await navigator.storage.estimate();
        return {
          usedBytes: estimate.usage || 0,
          quotaBytes: estimate.quota || 1073741824, // Mặc định 1GB nếu quota không xác định
        };
      } catch {
        // Fallback bên dưới
      }
    }

    // Fallback: Ước lượng dựa trên dung lượng JSON của các projects + dung lượng asset_blobs
    const summaries = await this.listProjects();
    const projectsBytes = summaries.reduce((acc, curr) => acc + curr.totalSizeBytes, 0);

    let blobsBytes = 0;
    try {
      const db = await this.getDB();
      blobsBytes = await new Promise<number>(resolve => {
        const tx = db.transaction(ASSET_BLOBS, 'readonly');
        const store = tx.objectStore(ASSET_BLOBS);
        const req = store.getAll();
        req.onsuccess = () => {
          const records = (req.result || []) as AssetBlobRecord[];
          const sum = records.reduce(
            (acc, curr) => acc + (curr.sizeBytes || curr.blob?.size || 0),
            0,
          );
          resolve(sum);
        };
        req.onerror = () => resolve(0);
      });
    } catch {
      blobsBytes = 0;
    }

    return {
      usedBytes: projectsBytes + blobsBytes,
      quotaBytes: 1073741824, // 1GB quota
    };
  }
}
