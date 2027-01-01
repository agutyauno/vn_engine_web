# Core Repositories

## Overview

Data access and persistence implementations for TaleForge Studio. Provides the concrete `IndexedDBProjectRepository` providing browser-local client-side persistence for projects and binary asset blobs.

## Interface

- `IndexedDBProjectRepository`: Concrete class implementing `ProjectRepository`
  - `constructor(dbName?: string)`: Initializes repository with database name (default: `vn_engine_studio_db`)
  - `listProjects(): Promise<ProjectSummary[]>`
  - `getProject(id: string): Promise<Project | null>`
  - `createProject(params: CreateProjectParams): Promise<Project>`
  - `updateProject(project: Project): Promise<void>`
  - `deleteProject(id: string): Promise<void>`
  - `duplicateProject(id: string, newTitle: string): Promise<Project>`
  - `getAssetBlob(projectId: string, assetId: string): Promise<Blob | null>`
  - `saveAssetBlob(projectId: string, assetId: string, blob: Blob): Promise<void>`
  - `createProjectWithAssets(project: Project, blobs: ReadonlyMap<string, Blob>): Promise<void>`: Writes a new project and its files in one transaction; rejects an existing id and writes nothing on failure
  - `saveProjectWithAssetRenames(project: Project, renames: ReadonlyArray<{ from: string; to: string }>): Promise<void>`: Moves asset blob keys and persists the updated project in one transaction; aborts and leaves storage unchanged on failure
  - `saveProjectWithAssetDeletions(project: Project, assetIds: readonly string[]): Promise<void>`: Deletes the files of the assets and persists the updated project in one transaction; aborts and leaves storage unchanged on failure
  - `getStorageUsage(): Promise<StorageEstimate>`
  - `close(): Promise<void>`
- `IndexedDBDraftSnapshotRepository`: Concrete class implementing `DraftSnapshotRepository`
  - `constructor(dbName?: string)`: Initializes draft repository with database name (default: `vn_engine_studio_drafts`)
  - `getSnapshot(projectId: string): Promise<DraftSnapshot | null>`
  - `saveSnapshot(snapshot: DraftSnapshot): Promise<void>`
  - `deleteSnapshot(projectId: string): Promise<void>`
  - `close(): Promise<void>`

## Invariants

- Database version 2 contains two object stores: `projects` (keyPath: `id`) and `project_asset_blobs` (keyPath: `[projectId, assetId]`). Two projects may use the same asset id without sharing a file.
- Upgrading from version 1 (global `asset_blobs` keyed by asset id) copies each file to every project that references it, drops unreferenced files and deletes the old store. A connection closes itself on `versionchange`; a blocked upgrade rejects with a message asking to close other tabs.
- A duplicate keeps the game id of its source, so both count as the same game for player saves.
- `duplicateProject` copies the files of the source project and `deleteProject` removes only that project's files, each in the same transaction as the project record.
- `createProject` fills `gameplaySettings` from `DEFAULT_PROJECT_GAMEPLAY_SETTINGS` (copied) and then merges the caller's partial `gameplaySettings` over it.
- Project updates automatically refresh `updatedAt` with the current millisecond timestamp.
- `saveProjectWithAssetRenames` updates blob keys (`put` under `to`, `delete` `from`, skipping missing blobs) and puts the project (with refreshed `updatedAt`) in a single `[projects, project_asset_blobs]` transaction; any error aborts the transaction and rejects.
- `saveProjectWithAssetDeletions` deletes the blobs (ids without a file are skipped) and puts the project (with refreshed `updatedAt`) in a single `[projects, project_asset_blobs]` transaction; any error aborts the transaction and rejects.
- `getProject` validates every asset (`category` in the 6 valid categories, non-empty string `ext`, and `validateAssetId(id, category, []) === null`) before blob hydration and throws `LegacyAssetFormatError` without modifying storage when invalid.
- Projects are listed sorted by `updatedAt` descending.
- `IndexedDBDraftSnapshotRepository` uses a separate database (`vn_engine_studio_drafts`, version 1) with object store `draft_snapshots` (keyPath: `projectId`), closes and resets on `versionchange`, returns `null` when absent, and resolves `saveSnapshot`/`deleteSnapshot` only after the transaction completes.
- Both `IndexedDBProjectRepository` and `IndexedDBDraftSnapshotRepository` deduplicate concurrent `indexedDB.open` calls by caching the in-flight open promise and clearing it on error so later calls can retry.

## Side Effects

- Creates, reads, updates, and deletes records in browser IndexedDB.
- Calls `navigator.storage.estimate()` to inspect storage usage and quota.

## Verification

- Run: `pnpm --filter @vn-engine/editor test`
