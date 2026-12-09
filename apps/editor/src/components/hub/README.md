# Project Hub Components

## Overview

Project Hub subsystem for TaleForge Studio. Serves as the landing view for managing multiple visual novel projects, browsing projects with search filtering, tracking IndexedDB storage quota usage, creating new projects with canvas aspect ratio presets, duplicating projects, backing up and importing projects as ZIP files, and safe project deletion with typed title verification.

## Interface

- `ProjectHubView`: Root dashboard view component for listing and managing projects
- `ProjectHubViewProps`: Props interface (`repository: ProjectRepository`, `draftSnapshotRepository?: DraftSnapshotRepository`, `onOpenProject: (projectId: string) => void`)
- `ProjectCard`: Card component for individual project metadata and action shortcuts
- `ProjectCardProps`: Props interface (`project`, `onOpen`, `onDuplicate`, `onDelete`, `onSettings`, `onExportZip`, `getAssetBlob?`); actions sit in a card menu, the cover shows the project's `coverAssetId` image (checker placeholder when missing)
- `NewProjectModal`: Modal dialog for creating projects with preset or custom resolutions
- `NewProjectModalProps`: Props interface (`isOpen`, `isSubmitting`, `onClose`, `onCreate`, `onSubmit`)
- `DeleteConfirmModal`: Safe deletion confirmation modal requiring exact title matching
- `DeleteConfirmModalProps`: Props interface (`isOpen`, `projectName`, `project`, `isDeleting`, `onClose`, `onConfirm`)
- `getQuotaBadgeInfo(usedBytes: number, quotaBytes?: number): QuotaBadgeInfo`: Helper calculating storage status badge class and percentage
- `PRESET_RESOLUTIONS`: Preset dictionary for 16:9, 9:16, and 4:3 canvas aspect ratios
- `AspectPreset`: Type union `'16:9' | '9:16' | '4:3' | 'custom'`
- `QuotaBadgeInfo`: Interface for quota metadata

## Invariants

- Import (`btn-import-project`, `input-import-project`) always creates a new project and never changes an existing one; invalid files show an English message in `role="alert"`, warnings and success in `role="status"`.
- The card action `onExportZip` is labelled "Back up project" and downloads `<slug>_backup.zip`.
- The quota badge (`hub-quota-badge`) contains `hub-persistence-status` (`data-persistence="persisted" | "denied"`, text `Persistent storage: on` / `Persistent storage: off`, with an explanatory `title`; the off title recommends regular ZIP backups). It is not rendered when the status is `'unsupported'`.
- The Hub only reads the persistence status (`getPersistentStorageStatus`) in parallel with `getStorageUsage()` and never calls `persist()`; that read never throws, so it cannot break the project list.
- Project deletion requires typing the exact project title before confirmation is enabled.
- Project name must be between 1 and 60 characters and non-empty.
- Custom canvas resolutions must enforce minimum dimensions (320x240) and maximum limits (3840x2160).
- `DeleteConfirmModal` and `NewProjectModal` use the shared `Modal` frame (focus trap, Escape closes unless busy, focus returns to the opener).
- Settings opens `ProjectSettingsModal` from the card menu; a successful write shows a success toast even if refreshing the list fails afterwards, and late `getProject` results for a closed or replaced request are ignored.

## Side Effects

- Asynchronously queries and mutates projects and storage usage via `ProjectRepository` (IndexedDB), and best-effort deletes any emergency draft via `draftSnapshotRepository?.deleteSnapshot` after confirming project deletion without failing on draft errors.
- Interacts with browser storage quota API via `repository.getStorageUsage()`.
- Reads `navigator.storage.persisted()` on every project list load.

## Verification

- Run: `pnpm --filter @vn-engine/editor test`
