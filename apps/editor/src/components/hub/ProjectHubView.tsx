import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import type { Project } from '@vn-engine/shared-types';
import {
  ProjectRepository,
  DraftSnapshotRepository,
  ProjectSummary,
  CreateProjectParams,
} from '../../core/contracts/repository';
import { AlertCircleIcon, FileTextIcon, FolderIcon, InfoIcon, SearchIcon } from '../common/Icons';
import {
  BACKUP_LIMITS,
  buildProjectBackup,
  parseProjectBackup,
} from '../../core/services/projectBackup';
import { backupFileName, triggerFileDownload } from '../../core/utils/download';
import {
  getPersistentStorageStatus,
  type PersistenceStatus,
} from '../../core/services/storagePersistence';
import { useToastStore } from '../../core/stores/toastStore';
import { ProjectSettingsModal } from '../studio/ProjectSettingsModal';
import { ProjectCard } from './ProjectCard';
import { NewProjectModal } from './NewProjectModal';
import { DeleteConfirmModal } from './DeleteConfirmModal';

export interface ProjectHubViewProps {
  repository: ProjectRepository;
  draftSnapshotRepository?: DraftSnapshotRepository;
  onOpenProject: (projectId: string) => void;
}

export interface QuotaBadgeInfo {
  percentage: number;
  status: 'normal' | 'warning' | 'critical';
  color: 'green' | 'yellow' | 'red';
  text: string;
  badgeClass: string;
}

export const getQuotaBadgeInfo = (usedBytes: number, quotaBytes?: number): QuotaBadgeInfo => {
  if (!quotaBytes || quotaBytes <= 0) {
    return {
      percentage: 0,
      status: 'normal',
      color: 'green',
      text: 'Storage OK',
      badgeClass: 'border-tf-neutral-bd bg-tf-neutral-bg text-tf-neutral-fg',
    };
  }
  const percentage = (usedBytes / quotaBytes) * 100;
  if (percentage >= 90) {
    return {
      percentage,
      status: 'critical',
      color: 'red',
      text: 'Storage Almost Full',
      badgeClass: 'border-tf-danger-bd bg-tf-danger-bg text-tf-danger-fg',
    };
  }
  if (percentage >= 70) {
    return {
      percentage,
      status: 'warning',
      color: 'yellow',
      text: 'Storage High',
      badgeClass: 'border-tf-warning-bd bg-tf-warning-bg text-tf-warning-fg',
    };
  }
  return {
    percentage,
    status: 'normal',
    color: 'green',
    text: 'Storage OK',
    badgeClass: 'border-tf-neutral-bd bg-tf-neutral-bg text-tf-neutral-fg',
  };
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function revokeProjectBlobUrls(project: Project | null): void {
  if (!project?.assets || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') {
    return;
  }
  for (const asset of project.assets) {
    if (asset.storageUrl && asset.storageUrl.startsWith('blob:')) {
      URL.revokeObjectURL(asset.storageUrl);
    }
  }
}

export const ProjectHubView: React.FC<ProjectHubViewProps> = ({
  repository,
  draftSnapshotRepository,
  onOpenProject,
}) => {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [storageUsage, setStorageUsage] = useState<{
    usedBytes: number;
    quotaBytes?: number;
  } | null>(null);
  const [persistenceStatus, setPersistenceStatus] = useState<PersistenceStatus>('unsupported');

  // Modals state
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<ProjectSummary | null>(null);
  const [settingsProject, setSettingsProject] = useState<Project | null>(null);
  const settingsProjectRef = useRef<Project | null>(null);
  const isMountedRef = useRef(true);
  const settingsRequestSeqRef = useRef(0);

  const [isImporting, setIsImporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const [noticeMessage, setNoticeMessage] = useState<string | undefined>(undefined);
  const importInputRef = useRef<HTMLInputElement>(null);

  const loadProjects = useCallback(async () => {
    try {
      // `loading` chỉ true ở lần nạp đầu (giá trị khởi tạo); làm mới giữ nguyên lưới thẻ.
      const list = await repository.listProjects();
      setProjects(list);
      // getPersistentStorageStatus never throws, so it cannot break the project list.
      const [usage, persistence] = await Promise.all([
        repository.getStorageUsage(),
        getPersistentStorageStatus(),
      ]);
      setStorageUsage(usage);
      setPersistenceStatus(persistence);
    } finally {
      setLoading(false);
    }
  }, [repository]);

  const refreshProjectsSafely = useCallback(async () => {
    try {
      await loadProjects();
    } catch {
      // Giữ danh sách cũ khi làm mới thất bại; AC-T02 không có toast cho đường này.
    }
  }, [loadProjects]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      revokeProjectBlobUrls(settingsProjectRef.current);
      settingsProjectRef.current = null;
    };
  }, []);

  const closeSettingsModal = useCallback(() => {
    const current = settingsProjectRef.current;
    settingsProjectRef.current = null;
    setSettingsProject(null);
    revokeProjectBlobUrls(current);
  }, []);

  const handleOpenProjectSettings = useCallback(
    async (id: string) => {
      const requestId = ++settingsRequestSeqRef.current;
      try {
        const loaded = await repository.getProject(id);
        if (!isMountedRef.current || requestId !== settingsRequestSeqRef.current) {
          revokeProjectBlobUrls(loaded);
          return;
        }
        if (!loaded) {
          useToastStore.getState().show({
            variant: 'error',
            message: 'Failed to load project settings.',
          });
          return;
        }
        if (settingsProjectRef.current) {
          revokeProjectBlobUrls(settingsProjectRef.current);
        }
        settingsProjectRef.current = loaded;
        setSettingsProject(loaded);
      } catch {
        if (!isMountedRef.current || requestId !== settingsRequestSeqRef.current) {
          return;
        }
        useToastStore.getState().show({
          variant: 'error',
          message: 'Failed to load project settings.',
        });
      }
    },
    [repository],
  );

  const handleSaveProjectSettings = useCallback(
    async (updated: Project) => {
      try {
        await repository.updateProject(updated);
      } catch {
        useToastStore.getState().show({
          variant: 'error',
          message: 'Failed to save project settings.',
        });
        return;
      }
      closeSettingsModal();
      useToastStore.getState().show({
        variant: 'success',
        message: 'Project settings saved',
      });
      await refreshProjectsSafely();
    },
    [repository, closeSettingsModal, refreshProjectsSafely],
  );

  const handleCreateProject = async (params: CreateProjectParams) => {
    const created = await repository.createProject(params);
    await loadProjects();
    onOpenProject(created.id);
  };

  const handleDuplicateProject = async (id: string) => {
    const original = projects.find(p => p.id === id);
    const originalTitle = original?.title ?? 'Project';
    const newTitle = original ? `Copy of ${original.title}` : 'Copy of Project';
    try {
      await repository.duplicateProject(id, newTitle);
    } catch {
      useToastStore.getState().show({
        variant: 'error',
        message: 'Failed to duplicate project.',
      });
      return;
    }
    useToastStore.getState().show({
      variant: 'success',
      message: `Duplicated '${originalTitle}'`,
    });
    await refreshProjectsSafely();
  };

  const handleDeleteConfirm = async () => {
    if (!projectToDelete) return;
    const deletedId = projectToDelete.id;
    const deletedTitle = projectToDelete.title;
    try {
      await repository.deleteProject(deletedId);
    } catch {
      setProjectToDelete(null);
      useToastStore.getState().show({
        variant: 'error',
        message: 'Failed to delete project.',
      });
      return;
    }
    if (draftSnapshotRepository) {
      try {
        await draftSnapshotRepository.deleteSnapshot(deletedId);
      } catch {
        // Lỗi xoá nháp không chặn luồng xoá dự án
      }
    }
    setProjectToDelete(null);
    useToastStore.getState().show({
      variant: 'success',
      message: `Deleted project '${deletedTitle}'`,
    });
    await refreshProjectsSafely();
  };

  const clearMessages = () => {
    setErrorMessage(undefined);
    setNoticeMessage(undefined);
  };

  const describeError = (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? `${fallback} ${err.message}` : fallback;

  const handleBackupProject = async (id: string) => {
    clearMessages();
    try {
      const project = await repository.getProject(id);
      if (!project) throw new Error('Project not found.');
      const { zip, warnings } = await buildProjectBackup({
        project,
        getAssetBlob: assetId => repository.getAssetBlob(id, assetId),
      });
      triggerFileDownload(
        new Blob([new Uint8Array(zip)], { type: 'application/zip' }),
        backupFileName(project.title),
      );
      if (warnings.length > 0) setNoticeMessage(warnings.join('\n'));
    } catch (err) {
      console.error('Failed to back up project:', err);
      setErrorMessage(describeError(err, 'Could not back up the project.'));
    }
  };

  const handleImportFile = async (file: File) => {
    clearMessages();
    setIsImporting(true);
    try {
      // Kiểm tra kích thước trước khi đọc cả file vào bộ nhớ
      if (file.size > BACKUP_LIMITS.maxArchiveBytes) {
        setErrorMessage('The backup file is too large.');
        return;
      }
      const existing = await repository.listProjects();
      const result = await parseProjectBackup(new Uint8Array(await file.arrayBuffer()), {
        newProjectId: crypto.randomUUID(),
        existingTitles: existing.map(p => p.title),
      });
      if (!result.ok) {
        setErrorMessage(result.message);
        return;
      }
      await repository.createProjectWithAssets(result.project, result.blobs);
      await loadProjects();
      setNoticeMessage(
        [`Project "${result.project.title}" imported.`, ...result.warnings].join('\n'),
      );
    } catch (err) {
      console.error('Failed to import project:', err);
      setErrorMessage(describeError(err, 'Could not import the project.'));
    } finally {
      setIsImporting(false);
    }
  };

  const handleGetAssetBlob = useCallback(
    (projectId: string, assetId: string) => repository.getAssetBlob(projectId, assetId),
    [repository],
  );

  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => b.updatedAt - a.updatedAt),
    [projects],
  );

  const isSearching = Boolean(searchQuery.trim());

  const filteredProjects = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return sortedProjects;
    const query = trimmed.toLowerCase();
    return sortedProjects.filter(
      p =>
        p.title.toLowerCase().includes(query) ||
        (p.description && p.description.toLowerCase().includes(query)),
    );
  }, [sortedProjects, searchQuery]);

  const rawStoragePercent =
    storageUsage?.quotaBytes && storageUsage.quotaBytes > 0
      ? (storageUsage.usedBytes / storageUsage.quotaBytes) * 100
      : 0;
  const clampedStoragePercent = Math.max(0, Math.min(100, rawStoragePercent));
  const roundedStoragePercent = Math.round(clampedStoragePercent * 10) / 10;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-tf-tray text-tf-ink">
      {/* Top Navigation Bar */}
      <header
        id="hub-header"
        data-tf-surface="header"
        className="flex min-h-[58px] shrink-0 items-center justify-between gap-4 border-b border-tf-header-border bg-tf-header px-6 py-2 text-tf-header-ink"
      >
        <div className="flex items-center gap-2.5">
          <div className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] bg-tf-apricot-header text-tf-apricot-header-ink">
            <FileTextIcon size={18} aria-hidden="true" />
          </div>
          <span className="text-tf-xl font-bold tracking-tight">TaleForge</span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex w-[240px] items-center">
            <SearchIcon
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute left-[9px] text-tf-header-muted"
            />
            <input
              type="text"
              id="hub-search-input"
              data-testid="input-project-search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search projects..."
              aria-label="Search projects"
              className="h-[30px] w-full rounded-[7px] border border-tf-header-border bg-tf-header-surface pl-7 pr-[9px] text-tf-sm text-tf-header-ink placeholder:text-tf-header-muted focus:outline-none"
            />
          </div>

          <input
            ref={importInputRef}
            type="file"
            accept=".zip,application/zip"
            data-testid="input-import-project"
            className="hidden"
            aria-hidden="true"
            tabIndex={-1}
            onChange={e => {
              const file = e.target.files?.[0];
              // Cho phép chọn lại đúng file đó ở lần sau
              e.target.value = '';
              if (file) void handleImportFile(file);
            }}
          />

          <button
            type="button"
            data-testid="btn-import-project"
            onClick={() => importInputRef.current?.click()}
            disabled={isImporting}
            className="inline-flex h-[30px] items-center justify-center gap-1.5 rounded-[7px] border border-tf-header-border bg-tf-header-surface px-[11px] text-tf-sm font-semibold text-tf-header-ink hover:border-tf-header-ink hover:bg-tf-header-hover disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer transition-colors whitespace-nowrap"
          >
            {isImporting ? 'Importing...' : 'Import (.zip)'}
          </button>

          <button
            type="button"
            id="btn-new-project"
            data-testid="btn-new-project"
            onClick={() => setIsNewModalOpen(true)}
            className="inline-flex h-[30px] items-center justify-center gap-1.5 rounded-[7px] border border-tf-apricot-header bg-tf-apricot-header px-[11px] text-tf-sm font-bold text-tf-apricot-header-ink hover:border-tf-apricot-header-hover hover:bg-tf-apricot-header-hover cursor-pointer transition-colors whitespace-nowrap"
          >
            + New Project
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 overflow-y-auto bg-tf-tray p-6">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-[18px]">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2.5 rounded-[9px] border border-tf-danger-bd bg-tf-danger-bg px-3 py-2.5 text-tf-sm leading-snug text-tf-danger-fg"
            >
              <div className="flex min-w-0 items-start gap-[9px]">
                <AlertCircleIcon size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span className="whitespace-pre-line">{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage(undefined)}
                aria-label="Dismiss message"
                className="inline-flex h-6 shrink-0 items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card px-2 text-tf-xs font-semibold text-tf-ink hover:border-tf-ink-2 hover:bg-tf-hover cursor-pointer transition-colors"
              >
                Dismiss
              </button>
            </div>
          )}

          {noticeMessage && (
            <div
              role="status"
              className="flex items-start justify-between gap-2.5 rounded-[9px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2.5 text-tf-sm leading-snug text-tf-warning-fg"
            >
              <div className="flex min-w-0 items-start gap-[9px]">
                <InfoIcon size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span className="whitespace-pre-line">{noticeMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setNoticeMessage(undefined)}
                aria-label="Dismiss message"
                className="inline-flex h-6 shrink-0 items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card px-2 text-tf-xs font-semibold text-tf-ink hover:border-tf-ink-2 hover:bg-tf-hover cursor-pointer transition-colors"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Summary Strip + Persistent Storage Line */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-3.5 rounded-[12px] border border-tf-border-strong bg-tf-sidetab px-4 py-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <strong className="text-tf-lg text-tf-ink">Projects</strong>
                <span className="text-tf-xs text-tf-muted tabular-nums">
                  {loading
                    ? 'Loading...'
                    : `Showing ${filteredProjects.length} of ${projects.length} projects`}
                </span>
              </div>

              {storageUsage && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <div
                    role="progressbar"
                    aria-label="Local storage usage"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={roundedStoragePercent}
                    title={`IndexedDB usage (${roundedStoragePercent}%)`}
                    className="h-[7px] w-[120px] overflow-hidden rounded-full border border-tf-border-strong bg-tf-canvas"
                  >
                    <div
                      className="h-full min-w-[4px] bg-tf-ink-2"
                      style={{ width: `${clampedStoragePercent}%` }}
                    />
                  </div>
                  <span className="inline-flex items-center rounded-full border border-tf-neutral-bd bg-tf-neutral-bg px-[7px] py-[2px] font-tf-mono text-tf-xs font-bold leading-tight text-tf-neutral-fg tabular-nums whitespace-nowrap">
                    {formatBytes(storageUsage.usedBytes)}
                    {storageUsage.quotaBytes && storageUsage.quotaBytes > 0
                      ? ` / ${formatBytes(storageUsage.quotaBytes)}`
                      : ''}{' '}
                    · Local
                  </span>
                </div>
              )}
            </div>

            {persistenceStatus !== 'unsupported' && (
              <div className="px-1">
                <span
                  data-testid="hub-persistence-status"
                  data-persistence={persistenceStatus}
                  title={
                    persistenceStatus === 'persisted'
                      ? 'The browser will not clear project data automatically.'
                      : 'The browser may clear project data when storage runs low. Back up projects as ZIP regularly.'
                  }
                  className={`text-tf-xs ${
                    persistenceStatus === 'persisted'
                      ? 'text-tf-muted'
                      : 'font-semibold text-tf-warning-fg'
                  }`}
                >
                  {persistenceStatus === 'persisted'
                    ? 'Persistent storage: on'
                    : 'Persistent storage: off'}
                </span>
              </div>
            )}
          </div>

          {/* Projects Grid or Empty / Loading State */}
          {loading ? (
            <div className="px-5 py-12 text-center text-tf-base font-semibold text-tf-muted">
              Loading projects...
            </div>
          ) : filteredProjects.length === 0 ? (
            <div
              data-testid="empty-projects-state"
              className="flex flex-col items-center justify-center gap-2.5 rounded-[12px] border-[1.5px] border-dashed border-tf-border-strong bg-tf-card px-5 py-10 text-center"
            >
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-tf-border-strong bg-tf-sidetab text-tf-ink-2">
                <FolderIcon size={22} aria-hidden="true" />
              </div>
              <h3 className="m-0 text-tf-lg font-bold text-tf-ink">No projects found</h3>
              <p className="m-0 max-w-[340px] text-tf-sm text-tf-muted">
                {isSearching
                  ? 'No projects match your current search query. Try typing something else.'
                  : 'Get started by creating your very first visual novel project.'}
              </p>
              {isSearching ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="inline-flex h-6 items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card px-2 text-tf-xs font-semibold text-tf-ink hover:border-tf-ink-2 hover:bg-tf-hover cursor-pointer transition-colors"
                >
                  Clear search
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setIsNewModalOpen(true)}
                  className="inline-flex h-6 items-center justify-center rounded-[6px] border border-tf-apricot bg-tf-apricot px-2 text-tf-xs font-semibold text-tf-apricot-on hover:border-tf-apricot-hover hover:bg-tf-apricot-hover cursor-pointer transition-colors"
                >
                  + Create First Project
                </button>
              )}
            </div>
          ) : (
            <div
              data-testid="projects-grid"
              className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4"
            >
              {filteredProjects.map(p => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  onOpen={onOpenProject}
                  onSettings={id => void handleOpenProjectSettings(id)}
                  onDuplicate={id => void handleDuplicateProject(id)}
                  onExportZip={projectId => void handleBackupProject(projectId)}
                  onDelete={id => {
                    const target = projects.find(item => item.id === id);
                    if (target) setProjectToDelete(target);
                  }}
                  getAssetBlob={handleGetAssetBlob}
                />
              ))}
            </div>
          )}
        </div>
      </main>

      {/* Modals */}
      <NewProjectModal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        onCreate={handleCreateProject}
      />

      <DeleteConfirmModal
        isOpen={!!projectToDelete}
        project={projectToDelete}
        projectName={projectToDelete?.title ?? ''}
        onClose={() => setProjectToDelete(null)}
        onConfirm={handleDeleteConfirm}
      />

      {settingsProject && (
        <ProjectSettingsModal
          isOpen={true}
          project={settingsProject}
          onClose={closeSettingsModal}
          onSave={updated => void handleSaveProjectSettings(updated)}
        />
      )}
    </div>
  );
};
