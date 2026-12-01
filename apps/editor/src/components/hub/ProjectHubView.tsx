import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import {
  ProjectRepository,
  DraftSnapshotRepository,
  ProjectSummary,
  CreateProjectParams,
} from '../../core/contracts/repository';
import { PlusIcon, SearchIcon, FolderIcon, UploadIcon } from '../common/Icons';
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
      badgeClass: 'border-emerald-800 bg-emerald-950/40 text-emerald-400',
    };
  }
  const percentage = (usedBytes / quotaBytes) * 100;
  if (percentage >= 90) {
    return {
      percentage,
      status: 'critical',
      color: 'red',
      text: 'Storage Almost Full',
      badgeClass: 'border-rose-800 bg-rose-950/40 text-rose-400',
    };
  }
  if (percentage >= 70) {
    return {
      percentage,
      status: 'warning',
      color: 'yellow',
      text: 'Storage High',
      badgeClass: 'border-amber-800 bg-amber-950/40 text-amber-400',
    };
  }
  return {
    percentage,
    status: 'normal',
    color: 'green',
    text: 'Storage OK',
    badgeClass: 'border-emerald-800 bg-emerald-950/40 text-emerald-400',
  };
};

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

  const [isImporting, setIsImporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const [noticeMessage, setNoticeMessage] = useState<string | undefined>(undefined);
  const importInputRef = useRef<HTMLInputElement>(null);

  const loadProjects = useCallback(async () => {
    try {
      setLoading(true);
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

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const handleCreateProject = async (params: CreateProjectParams) => {
    const created = await repository.createProject(params);
    await loadProjects();
    onOpenProject(created.id);
  };

  const handleDuplicateProject = async (id: string) => {
    const original = projects.find(p => p.id === id);
    const newTitle = original ? `Copy of ${original.title}` : 'Copy of Project';
    await repository.duplicateProject(id, newTitle);
    await loadProjects();
  };

  const handleDeleteConfirm = async () => {
    if (!projectToDelete) return;
    const deletedId = projectToDelete.id;
    await repository.deleteProject(deletedId);
    if (draftSnapshotRepository) {
      try {
        await draftSnapshotRepository.deleteSnapshot(deletedId);
      } catch {
        // Lỗi xoá nháp không chặn luồng xoá dự án
      }
    }
    setProjectToDelete(null);
    await loadProjects();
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

  const filteredProjects = useMemo(() => {
    if (!searchQuery.trim()) return projects;
    const query = searchQuery.toLowerCase();
    return projects.filter(
      p =>
        p.title.toLowerCase().includes(query) ||
        (p.description && p.description.toLowerCase().includes(query)),
    );
  }, [projects, searchQuery]);

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col">
      {/* Top Navigation Bar */}
      <header
        id="hub-header"
        className="border-b border-neutral-800 bg-neutral-900/90 px-8 py-4 backdrop-blur"
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded border border-neutral-700 bg-neutral-800 text-white font-bold">
              TF
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">TaleForge Studio</h1>
              <p className="text-xs text-neutral-400">Project Management & Workspace Hub</p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            {storageUsage &&
              (() => {
                const quota = getQuotaBadgeInfo(storageUsage.usedBytes, storageUsage.quotaBytes);
                return (
                  <div
                    id="hub-quota-badge"
                    data-testid="hub-quota-badge"
                    data-status={quota.status}
                    data-color={quota.color}
                    className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${quota.badgeClass}`}
                  >
                    <span className="font-semibold">{quota.text}</span>
                    <span className="font-mono text-neutral-300">
                      {formatBytes(storageUsage.usedBytes)}
                      {storageUsage.quotaBytes && storageUsage.quotaBytes > 0
                        ? ` / ${formatBytes(storageUsage.quotaBytes)} (${Math.round(quota.percentage)}%)`
                        : ''}
                    </span>
                    {persistenceStatus !== 'unsupported' && (
                      <span
                        data-testid="hub-persistence-status"
                        data-persistence={persistenceStatus}
                        title={
                          persistenceStatus === 'persisted'
                            ? 'The browser will not clear project data automatically.'
                            : 'The browser may clear project data when storage runs low. Back up projects as ZIP regularly.'
                        }
                        className={`border-l border-current/30 pl-1.5 ${
                          persistenceStatus === 'persisted' ? 'text-neutral-300' : 'text-amber-400'
                        }`}
                      >
                        {persistenceStatus === 'persisted'
                          ? 'Persistent storage: on'
                          : 'Persistent storage: off'}
                      </span>
                    )}
                  </div>
                );
              })()}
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
              className="flex items-center gap-2 rounded border border-neutral-700 bg-neutral-900 px-4 py-2 text-sm font-semibold text-neutral-200 transition hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <UploadIcon size={16} />
              {isImporting ? 'Importing...' : 'Import'}
            </button>
            <button
              type="button"
              id="btn-new-project"
              data-testid="btn-new-project"
              onClick={() => setIsNewModalOpen(true)}
              className="flex items-center gap-2 rounded bg-white px-4 py-2 text-sm font-semibold text-neutral-950 transition hover:bg-neutral-200"
            >
              <PlusIcon size={16} />
              New Project
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-8 py-8">
        {errorMessage && (
          <div
            role="alert"
            className="mb-4 whitespace-pre-line rounded border border-red-800/60 bg-red-950/40 p-3 text-xs text-red-300"
          >
            {errorMessage}
          </div>
        )}
        {noticeMessage && (
          <div
            role="status"
            className="mb-4 whitespace-pre-line rounded border border-amber-800/60 bg-amber-950/30 p-3 text-xs text-amber-200"
          >
            {noticeMessage}
          </div>
        )}

        {/* Controls: Search and Counter */}
        <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="relative w-full max-w-md">
            <SearchIcon
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500"
            />
            <input
              type="text"
              id="hub-search-input"
              data-testid="input-project-search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search projects by name or description..."
              className="w-full rounded border border-neutral-800 bg-neutral-900 py-2 pl-9 pr-4 text-sm text-neutral-200 placeholder-neutral-500 focus:border-neutral-500 focus:outline-none"
            />
          </div>

          <div className="text-xs text-neutral-400">
            Showing{' '}
            <span className="font-semibold text-neutral-200">{filteredProjects.length}</span> of{' '}
            <span className="font-semibold text-neutral-200">{projects.length}</span> projects
          </div>
        </div>

        {/* Projects Grid or Empty State */}
        {loading ? (
          <div className="py-20 text-center text-sm text-neutral-500">Loading projects...</div>
        ) : filteredProjects.length === 0 ? (
          <div
            data-testid="empty-projects-state"
            className="flex flex-col items-center justify-center rounded-lg border border-dashed border-neutral-800 py-16 text-center"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-neutral-900 text-neutral-400">
              <FolderIcon size={24} />
            </div>
            <h3 className="mt-4 text-sm font-medium text-white">No projects found</h3>
            <p className="mt-1 text-xs text-neutral-400 max-w-sm">
              {searchQuery
                ? 'No projects match your current search query. Try typing something else.'
                : 'Get started by creating your very first visual novel project.'}
            </p>
            {!searchQuery && (
              <button
                type="button"
                onClick={() => setIsNewModalOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-700"
              >
                <PlusIcon size={14} />
                Create First Project
              </button>
            )}
          </div>
        ) : (
          <div
            data-testid="projects-grid"
            className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3"
          >
            {filteredProjects.map(p => (
              <ProjectCard
                key={p.id}
                project={p}
                onOpen={onOpenProject}
                onDuplicate={handleDuplicateProject}
                onExportZip={projectId => void handleBackupProject(projectId)}
                onDelete={id => {
                  const target = projects.find(item => item.id === id);
                  if (target) setProjectToDelete(target);
                }}
              />
            ))}
          </div>
        )}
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
    </div>
  );
};
