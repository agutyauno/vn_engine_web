import React, { useEffect, useRef, useState } from 'react';
import type { ProjectSummary } from '../../core/contracts/repository';
import {
  CopyIcon,
  DownloadIcon,
  ImageIcon,
  MoreHorizontalIcon,
  SettingsIcon,
  TrashIcon,
} from '../common/Icons';

export interface ProjectCardProps {
  project: ProjectSummary;
  onOpen: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onSettings?: (id: string) => void;
  onExportZip?: (id: string) => void;
  getAssetBlob?: (projectId: string, assetId: string) => Promise<Blob | null>;
}

const CHECKER_PATTERN_STYLE: React.CSSProperties = {
  backgroundImage:
    'linear-gradient(45deg, var(--tf-checker-b) 25%, transparent 25%), linear-gradient(-45deg, var(--tf-checker-b) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, var(--tf-checker-b) 75%), linear-gradient(-45deg, transparent 75%, var(--tf-checker-b) 75%)',
  backgroundSize: '14px 14px',
  backgroundPosition: '0 0, 0 7px, 7px -7px, -7px 0',
};

function useCoverImageUrl(
  projectId: string,
  coverAssetId: string | undefined,
  getAssetBlob?: (projectId: string, assetId: string) => Promise<Blob | null>,
): string | null {
  const [coverUrl, setCoverUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!coverAssetId || !getAssetBlob) {
      setCoverUrl(null);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setCoverUrl(null);

    void getAssetBlob(projectId, coverAssetId)
      .then(blob => {
        if (cancelled || !blob) return;
        if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
        const url = URL.createObjectURL(blob);
        if (cancelled) {
          if (typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(url);
          }
          return;
        }
        createdUrl = url;
        setCoverUrl(url);
      })
      .catch(() => {
        if (!cancelled) setCoverUrl(null);
      });

    return () => {
      cancelled = true;
      if (createdUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [projectId, coverAssetId, getAssetBlob]);

  return coverUrl;
}

export const ProjectCard: React.FC<ProjectCardProps> = ({
  project,
  onOpen,
  onDuplicate,
  onDelete,
  onSettings,
  onExportZip,
  getAssetBlob,
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuWrapperRef = useRef<HTMLDivElement>(null);

  const coverUrl = useCoverImageUrl(project.id, project.coverAssetId, getAssetBlob);

  useEffect(() => {
    if (!isMenuOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsMenuOpen(false);
      }
    };

    const handleOutsidePointer = (e: Event) => {
      const target = e.target;
      if (
        menuWrapperRef.current &&
        target instanceof Node &&
        !menuWrapperRef.current.contains(target)
      ) {
        setIsMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('mousedown', handleOutsidePointer);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('mousedown', handleOutsidePointer);
    };
  }, [isMenuOpen]);

  const resolutionText = `${project.canvasWidth}×${project.canvasHeight}`;
  const formattedDate = new Date(project.updatedAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const moreActionsLabel = `More actions for ${project.title}`;

  return (
    <article
      data-testid={`card-project-${project.id}`}
      className="relative flex flex-col rounded-[12px] border border-tf-border-strong bg-tf-card transition-all duration-150 hover:-translate-y-0.5 hover:border-tf-apricot"
    >
      <button
        type="button"
        onClick={() => onOpen(project.id)}
        aria-label={project.title ? `Open ${project.title}` : 'Open project'}
        className="relative block aspect-video w-full overflow-hidden rounded-t-[11px] border-0 border-b border-tf-border-strong bg-tf-sidetab p-0 cursor-pointer"
      >
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={project.title ? `${project.title} cover` : 'Project cover'}
            className="h-full w-full object-cover"
          />
        ) : (
          <div
            style={CHECKER_PATTERN_STYLE}
            className="flex h-full w-full items-center justify-center bg-tf-checker-a text-tf-muted"
          >
            <ImageIcon size={28} aria-hidden="true" />
          </div>
        )}
      </button>

      <div className="flex flex-1 flex-col gap-2 px-3.5 py-[13px]">
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpen(project.id)}
            className="min-w-0 truncate border-none bg-transparent p-0 text-left text-tf-lg font-bold text-tf-ink hover:text-tf-apricot-fg cursor-pointer transition-colors"
          >
            {project.title}
          </button>
          <span className="inline-flex shrink-0 items-center rounded-full border border-tf-neutral-bd bg-tf-neutral-bg px-[7px] py-[2px] font-tf-mono text-tf-xs font-bold leading-tight text-tf-neutral-fg tabular-nums whitespace-nowrap">
            {resolutionText}
          </span>
        </div>

        <p className="m-0 line-clamp-2 text-tf-xs leading-snug text-tf-muted">
          {project.description || 'No description provided.'}
        </p>

        <div className="text-tf-xs text-tf-ink-2 tabular-nums">
          {project.scriptCount} {project.scriptCount === 1 ? 'script' : 'scripts'} ·{' '}
          {project.assetCount} assets · Edited {formattedDate}
        </div>

        <div className="relative mt-auto flex items-center gap-1.5 pt-1">
          <button
            type="button"
            data-testid={`btn-open-project-${project.id}`}
            onClick={() => onOpen(project.id)}
            className="inline-flex h-6 flex-1 items-center justify-center rounded-[6px] border border-tf-apricot bg-tf-apricot px-2 text-tf-xs font-semibold text-tf-apricot-on hover:border-tf-apricot-hover hover:bg-tf-apricot-hover cursor-pointer transition-colors whitespace-nowrap"
          >
            Open Studio
          </button>

          <div ref={menuWrapperRef} className="relative shrink-0">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              aria-label={moreActionsLabel}
              title="More actions"
              onClick={() => setIsMenuOpen(prev => !prev)}
              className="inline-flex h-6 w-[26px] items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card p-0 text-tf-ink hover:border-tf-ink-2 hover:bg-tf-hover cursor-pointer transition-colors"
            >
              <MoreHorizontalIcon size={13} aria-hidden="true" />
            </button>

            {isMenuOpen && (
              <div
                role="menu"
                className="absolute bottom-[30px] right-0 z-25 flex w-[196px] flex-col gap-0.5 rounded-[9px] border border-tf-border-strong bg-tf-canvas p-1 shadow-tf-float"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid={`btn-settings-project-${project.id}`}
                  onClick={() => {
                    setIsMenuOpen(false);
                    onSettings?.(project.id);
                  }}
                  className="flex h-7 w-full items-center gap-[7px] rounded-[6px] border-none bg-transparent px-[9px] text-left text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover cursor-pointer"
                >
                  <SettingsIcon size={13} aria-hidden="true" className="shrink-0" />
                  <span>Project Settings</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid={`btn-duplicate-project-${project.id}`}
                  onClick={() => {
                    setIsMenuOpen(false);
                    onDuplicate(project.id);
                  }}
                  className="flex h-7 w-full items-center gap-[7px] rounded-[6px] border-none bg-transparent px-[9px] text-left text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover cursor-pointer"
                >
                  <CopyIcon size={13} aria-hidden="true" className="shrink-0" />
                  <span>Duplicate Project</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid={`btn-export-project-${project.id}`}
                  onClick={() => {
                    setIsMenuOpen(false);
                    onExportZip?.(project.id);
                  }}
                  className="flex h-7 w-full items-center gap-[7px] rounded-[6px] border-none bg-transparent px-[9px] text-left text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover cursor-pointer"
                >
                  <DownloadIcon size={13} aria-hidden="true" className="shrink-0" />
                  <span>Back up project</span>
                </button>

                <div role="separator" className="mx-1 my-[3px] h-px bg-tf-border" />

                <button
                  type="button"
                  role="menuitem"
                  data-testid={`btn-delete-project-${project.id}`}
                  onClick={() => {
                    setIsMenuOpen(false);
                    onDelete(project.id);
                  }}
                  className="is-danger flex h-7 w-full items-center gap-[7px] rounded-[6px] border-none bg-transparent px-[9px] text-left text-tf-sm font-semibold text-tf-danger-fg hover:bg-tf-danger-bg cursor-pointer"
                >
                  <TrashIcon size={13} aria-hidden="true" className="shrink-0" />
                  <span>Delete Project</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};
