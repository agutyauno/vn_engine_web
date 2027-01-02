# Core Utilities

## Overview

Core utility functions for asset validation, slugification, and file extension checks.

## Interface

- `DEFAULT_PROJECT_DISPLAY_SETTINGS`, `DEFAULT_PROJECT_GAMEPLAY_SETTINGS` (`projectSettings.ts`): The single source of project Display/Gameplay defaults (1920×1080 landscape, lock on; `'disabled'`, 40 chars/s, 2000 ms, volumes master 1 / bgm 0.8 / sfx 0.9 / voice 1). Frozen.
- `normalizeDisplaySettings(input?: unknown): ProjectDisplaySettings`, `normalizeGameplaySettings(input?: unknown): ProjectGameplaySettings`: Normalize stored settings to the canonical units (textSpeed chars/s 20–100, autoForwardDelay ms 500–5000, volumes 0–1, width 320–3840 / height 240–2160 rounded). Legacy values are converted first: a finite delay `<= 10` is seconds (×1000), a volume `> 1` is percent (÷100). Missing, wrong-typed or non-finite fields take that field's default; `orientation` is recomputed (`height > width` → portrait).
- `resolveGameId(project)`, `GAME_ID_PATTERN`: Effective game id (`gameId ?? id`) used as the published bundle identity
- `removeDiacritics(text)` (`text.ts`): drops accents (`Đêm` → `Dem`) from precomposed and combining characters and recomposes the rest, so Korean or Japanese text is unchanged; used by `fileSlug`, `slugifyAssetId` and `suggestAssetFromFileName` before they replace characters
- `fileSlug(title)`, `backupFileName(title)`, `triggerFileDownload(blob, filename)`: Download helpers shared by the Hub and the Studio
- `isIgnoredImportPath(relativePath: string): boolean`, `filterFolderFiles(files: ReadonlyArray<File>): File[]`, `collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]>` (`folderImport.ts`): Folder import helpers (AC-29). System files (`.DS_Store`, `Thumbs.db`, `desktop.ini`, any dot-prefixed file or folder) are dropped for files that carry `webkitRelativePath`. `collectDroppedFiles` reads `webkitGetAsEntry()` synchronously, walks dropped folders recursively (calling `readEntries` until empty), sets `webkitRelativePath` from `fullPath` on each File, skips entries the browser fails to read, and falls back to `dataTransfer.files` when entries are unavailable.
- `suggestAssetFromFileName(fileName: string, context?: AssetImportContext): AssetSuggestion` (`assetImport.ts`): Suggests asset `id`, `category`, `ext`, and `needsReview` flag from filename and optional import context (`sprite` or `relativePath` for `sprites/<sprite>/` folders); returns `{ ok: false, error: 'unsupported_extension', ext }` for unsupported extensions.
- `isCurrentAssetRef(asset: unknown): boolean` (`assetFormat.ts`): True only for an object matching the current `AssetRef` shape (one of the 6 categories, non-empty `ext`, id passing `validateAssetId`); used to reject legacy projects and backups with "This project uses an outdated asset format." (AC-32)
- `formatAssetIdError(error, id, category, pool): string` (`assetIdMessages.ts`): English message for an `AssetIdError` from `validateAssetId`, naming the reserved segment or the conflicting asset; shared by the import, edit and rename dialogs
- `assetEditHelpers.ts`: `MediaGroup` (`'image'` = background/sprite/ui, `'audio'` = bgm/sfx/voice), `getMediaGroup(category)`, `IMAGE_CATEGORIES`/`AUDIO_CATEGORIES` and `getCategoryOptionsForGroup(group)` (a category can change only within its group), `IMAGE_ACCEPT`/`AUDIO_ACCEPT`, `extractLowerExt(fileName)`, `formatFileSize(bytes)`, `formatAssetInfoLine(ext, sizeBytes, group, dimensions)` (`PNG · 860 KB[ · W×H]`), `validateReplacementFile(file, expectedGroup, category)` for "Change File"
- `generateDslSnippet(asset: Pick<AssetRef, 'id' | 'category'>): string | null` (`dslSnippetGenerator.ts`): Generates DSL insertion snippet (`background <id>`, `show <id>`, `play music|sound|voice <id>`) without quotes, or `null` for `ui`.
- `validateAssetFile(file: File, activeTab?: string): AssetFileValidationResult`: Validates MIME type and file extension, determining asset category and suggested identifier
- `slugifyAssetId(fileName: string): string`: Converts filename into a clean, DSL-compliant identifier handle (lowercase alphanumeric and underscores, prepending underscore if starting with a digit)
- `IMAGE_EXTENSIONS` (`assetImport.ts`, re-exported by `assetValidation.ts`): Allowed image file extension list (`png`, `jpg`, `jpeg`, `webp`, `avif`, `svg`)
- `AUDIO_EXTENSIONS` (`assetImport.ts`, re-exported by `assetValidation.ts`): Allowed audio file extension list (`mp3`, `wav`, `ogg`, `m4a`, `aac`, `flac`)
- `ALLOWED_IMAGE_MIME`, `ALLOWED_AUDIO_MIME`: Allowed MIME type lists
- `AssetFileValidationResult`: Return type interface for validation
- `TitleAssetRole`: Discriminated union of title screen asset roles (`'logo' | 'background' | 'bgm'`)
- `TITLE_ROLE_LABELS`: Mapping of title asset roles to human-readable UI labels
- `getTitleRoleLabel(role: TitleAssetRole): string`: Returns display string for title role
- `getTitleAssetRoles(project: Project, assetId: string): TitleAssetRole[]`: Returns array of roles an asset holds in `titleSettings` in strict order (`logo`, `background`, `bgm`)
- `formatTitleAssetRoles(roles: TitleAssetRole[]): string`: Formats array of roles into comma-delimited UI text
- `normalizeProjectTitleSettings(project: Project, titleSettings?: ProjectTitleSettings): Project`: Normalizes project title settings, omitting undefined keys and dropping empty `titleSettings` property via destructuring
- `removeAssetFromTitleSettings(project: Project, assetId: string): Project`: Pure immutability helper removing an asset ID from all title settings roles and dropping the property if empty

- `resolveEntryFileId(project: Project, sceneIndex: SceneIndex | null): string | null` (`entryFile.ts`): entry script id; empty `entryScene` → `main.vns`, else the file whose name matches `entryScene` (with or without `.vns`, case-insensitive), else the file declaring that scene in `sceneIndex`, else `null`
- `resolveEntrySceneName(project: Pick<Project, 'entryScene' | 'files'>, program: Instruction[]): string | undefined` (`entryScene.ts`): pure helper resolving the entry scene name from `project.entryScene` (scene name present in `program`, or `.vns` file name → first scene declared in that file, including names that start with a digit), returning `undefined` when absent or unresolvable

## Invariants

- Generated asset IDs must begin with a letter or underscore and contain only lowercase alphanumeric characters and underscores (`/^[a-zA-Z_][a-zA-Z0-9_]*$/`).
- Unsupported file types immediately fail validation with user-friendly error messages.
- `normalizeDisplaySettings` / `normalizeGameplaySettings` never throw, never mutate their input, read only own known keys (unknown keys and `__proto__` are dropped) and always return a fresh object, including a fresh `defaultVolumes`.
- `removeAssetFromTitleSettings` and `normalizeProjectTitleSettings` return new immutable project instances and never assign `undefined` to `titleSettings` (property is completely dropped if empty).

## Side Effects

- Calculation functions are pure; only `triggerFileDownload` touches the DOM (temporary anchor and object URL).

## Verification

- Run: `pnpm --filter @vn-engine/editor test`
