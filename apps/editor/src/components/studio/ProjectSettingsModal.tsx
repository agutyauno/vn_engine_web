import React, { useCallback, useId, useMemo, useRef, useState } from 'react';
import type {
  Project,
  ProjectDisplaySettings,
  ProjectEditorSettings,
  ProjectGameplaySettings,
  ProjectTitleSettings,
} from '@vn-engine/shared-types';
import { CheckIcon, CloseIcon, SettingsIcon } from '../common/Icons';
import { Modal } from '../common/Modal';
import { useModalDialog } from '../../hooks/useModalDialog';
import { normalizeProjectTitleSettings } from '../../core/utils/titleSettings';
import {
  DEFAULT_PROJECT_DISPLAY_SETTINGS,
  normalizeDisplaySettings,
  normalizeGameplaySettings,
} from '../../core/utils/projectSettings';
import {
  BrandingSettingsPanel,
  DisplaySettingsPanel,
  EditorSettingsPanel,
  GeneralSettingsPanel,
  GameplaySettingsPanel,
} from './ProjectSettingsPanels';

export interface ProjectSettingsModalProps {
  isOpen: boolean;
  project: Project;
  onClose: () => void;
  onSave: (updatedSettings: Project) => void;
}

export type SettingsTab = 'general' | 'display' | 'editor' | 'gameplay' | 'branding';

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'branding', label: 'Branding' },
  { id: 'display', label: 'Display & Canvas' },
  { id: 'editor', label: 'Editor & Auto-save' },
  { id: 'gameplay', label: 'Gameplay' },
];

export const setTitleSetting = (
  prev: Project,
  key: keyof ProjectTitleSettings,
  id: string | undefined,
): Project => {
  const currentSettings: ProjectTitleSettings = { ...(prev.titleSettings ?? {}) };

  if (id !== undefined) {
    currentSettings[key] = id;
  } else {
    delete currentSettings[key];
  }

  return normalizeProjectTitleSettings(prev, currentSettings);
};

function readDisplaySettings(project: Project): ProjectDisplaySettings {
  return {
    width: project.displaySettings?.width ?? DEFAULT_PROJECT_DISPLAY_SETTINGS.width,
    height: project.displaySettings?.height ?? DEFAULT_PROJECT_DISPLAY_SETTINGS.height,
    orientation:
      project.displaySettings?.orientation ?? DEFAULT_PROJECT_DISPLAY_SETTINGS.orientation,
    lockAspectRatio:
      project.displaySettings?.lockAspectRatio ?? DEFAULT_PROJECT_DISPLAY_SETTINGS.lockAspectRatio,
  };
}

function readEditorSettings(project: Project): ProjectEditorSettings {
  return {
    autoSave: project.editorSettings?.autoSave ?? true,
    autoSaveDebounceMs: project.editorSettings?.autoSaveDebounceMs ?? 1000,
    requireExplicitSceneEndings: project.editorSettings?.requireExplicitSceneEndings ?? false,
  };
}

function isSettingsDirty(current: Project, initial: Project): boolean {
  if (current.title !== initial.title) return true;
  if ((current.author ?? '') !== (initial.author ?? '')) return true;
  if ((current.gameVersion ?? '') !== (initial.gameVersion ?? '')) return true;
  if ((current.description ?? '') !== (initial.description ?? '')) return true;

  const defaultEntry = initial.files?.[0]?.name ?? 'main.vns';
  if ((current.entryScene || defaultEntry) !== (initial.entryScene || defaultEntry)) return true;

  const curTitle = current.titleSettings;
  const initTitle = initial.titleSettings;
  if (curTitle?.logoAssetId !== initTitle?.logoAssetId) return true;
  if (curTitle?.backgroundAssetId !== initTitle?.backgroundAssetId) return true;
  if (curTitle?.bgmAssetId !== initTitle?.bgmAssetId) return true;
  if ((curTitle?.credits ?? '') !== (initTitle?.credits ?? '')) return true;

  const curDisplay = normalizeDisplaySettings(readDisplaySettings(current));
  const initDisplay = normalizeDisplaySettings(readDisplaySettings(initial));
  if (
    curDisplay.width !== initDisplay.width ||
    curDisplay.height !== initDisplay.height ||
    curDisplay.orientation !== initDisplay.orientation ||
    curDisplay.lockAspectRatio !== initDisplay.lockAspectRatio
  ) {
    return true;
  }

  const curEditor = readEditorSettings(current);
  const initEditor = readEditorSettings(initial);
  if (
    curEditor.autoSave !== initEditor.autoSave ||
    curEditor.autoSaveDebounceMs !== initEditor.autoSaveDebounceMs ||
    curEditor.requireExplicitSceneEndings !== initEditor.requireExplicitSceneEndings
  ) {
    return true;
  }

  const curGameplay = normalizeGameplaySettings(current.gameplaySettings);
  const initGameplay = normalizeGameplaySettings(initial.gameplaySettings);
  if (
    curGameplay.unmetChoiceDisplay !== initGameplay.unmetChoiceDisplay ||
    curGameplay.textSpeed !== initGameplay.textSpeed ||
    curGameplay.autoForwardDelay !== initGameplay.autoForwardDelay ||
    curGameplay.defaultVolumes.master !== initGameplay.defaultVolumes.master ||
    curGameplay.defaultVolumes.bgm !== initGameplay.defaultVolumes.bgm ||
    curGameplay.defaultVolumes.sfx !== initGameplay.defaultVolumes.sfx ||
    curGameplay.defaultVolumes.voice !== initGameplay.defaultVolumes.voice
  ) {
    return true;
  }

  return false;
}

function buildSavedProject(data: Project): Project {
  const {
    author: _omittedAuthor,
    gameVersion: _omittedVersion,
    titleSettings: rawTitle,
    ...rest
  } = data;
  void _omittedAuthor;
  void _omittedVersion;

  const trimmedAuthor = data.author?.trim() ?? '';
  const trimmedGameVersion = data.gameVersion?.trim() ?? '';
  const trimmedCredits = rawTitle?.credits?.trim() ?? '';

  const nextTitleSettings: ProjectTitleSettings | undefined = rawTitle
    ? {
        ...(rawTitle.logoAssetId !== undefined ? { logoAssetId: rawTitle.logoAssetId } : {}),
        ...(rawTitle.backgroundAssetId !== undefined
          ? { backgroundAssetId: rawTitle.backgroundAssetId }
          : {}),
        ...(rawTitle.bgmAssetId !== undefined ? { bgmAssetId: rawTitle.bgmAssetId } : {}),
        ...(trimmedCredits !== '' ? { credits: trimmedCredits } : {}),
      }
    : undefined;

  const nextProject: Project = {
    ...rest,
    ...(trimmedAuthor !== '' ? { author: trimmedAuthor } : {}),
    ...(trimmedGameVersion !== '' ? { gameVersion: trimmedGameVersion } : {}),
  };

  return normalizeProjectTitleSettings(nextProject, nextTitleSettings);
}

export const ProjectSettingsModal: React.FC<ProjectSettingsModalProps> = ({
  isOpen,
  project,
  onClose,
  onSave,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [formData, setFormData] = useState<Project>(project);
  const [initialProject, setInitialProject] = useState<Project>(project);
  const [isDiscardConfirmOpen, setIsDiscardConfirmOpen] = useState(false);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setFormData(project);
      setInitialProject(project);
      setActiveTab('general');
      setIsDiscardConfirmOpen(false);
    }
  }

  const titleId = useId();
  const keepEditingBtnRef = useRef<HTMLButtonElement>(null);

  const isDirty = useMemo(
    () => isSettingsDirty(formData, initialProject),
    [formData, initialProject],
  );

  const handleRequestClose = useCallback(() => {
    if (isDirty) {
      setIsDiscardConfirmOpen(true);
      return;
    }
    onClose();
  }, [isDirty, onClose]);

  const handleKeepEditing = useCallback(() => {
    setIsDiscardConfirmOpen(false);
  }, []);

  const handleConfirmDiscard = useCallback(() => {
    setIsDiscardConfirmOpen(false);
    onClose();
  }, [onClose]);

  const dialogRef = useModalDialog<HTMLDivElement>({
    isOpen,
    onClose: handleRequestClose,
    initialFocus: 'first',
  });

  if (!isOpen) return null;

  // Project không có tiêu đề không sao lưu/khôi phục được
  const isTitleBlank = formData.title.trim() === '';

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isTitleBlank) return;
    onSave(buildSavedProject(formData));
  };

  const currentDisplay = readDisplaySettings(formData);
  const currentEditor = readEditorSettings(formData);
  // Dựng từ dữ liệu đã chuẩn hoá: dự án cũ (giây, phần trăm) hiển thị và lưu theo đơn vị chuẩn.
  const currentGameplay = normalizeGameplaySettings(formData.gameplaySettings);

  const updateGameplay = (patch: Partial<ProjectGameplaySettings>) => {
    setFormData(prev => ({
      ...prev,
      gameplaySettings: { ...normalizeGameplaySettings(prev.gameplaySettings), ...patch },
    }));
  };

  const updateVolume = (
    channel: keyof ProjectGameplaySettings['defaultVolumes'],
    percent: number,
  ) => {
    updateGameplay({
      defaultVolumes: { ...currentGameplay.defaultVolumes, [channel]: percent / 100 },
    });
  };

  const setResolutionPreset = (w: number, h: number, orient: 'landscape' | 'portrait') => {
    setFormData(prev => ({
      ...prev,
      displaySettings: {
        width: w,
        height: h,
        orientation: orient,
        lockAspectRatio: prev.displaySettings?.lockAspectRatio ?? true,
      },
    }));
  };

  return (
    <>
      <div className="fixed inset-0 z-60 flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-5 select-none">
        <div
          ref={dialogRef}
          data-testid="modal-project-settings"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="flex h-[540px] max-h-[88vh] w-full max-w-[780px] flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden outline-none"
        >
          {/* Modal Header */}
          <div
            data-tf-surface="header"
            className="flex items-center justify-between gap-3 border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink shrink-0"
          >
            <div className="flex items-center gap-2">
              <SettingsIcon
                size={16}
                aria-hidden="true"
                className="shrink-0 text-tf-header-muted"
              />
              <h2 id={titleId} className="m-0 text-tf-lg font-bold leading-snug">
                Project Settings
              </h2>
            </div>

            <button
              type="button"
              data-testid="btn-close-settings"
              aria-label="Close"
              title="Close"
              onClick={handleRequestClose}
              className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-[7px] border border-transparent bg-transparent text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink cursor-pointer transition-colors"
            >
              <CloseIcon size={16} aria-hidden="true" />
            </button>
          </div>

          {/* Modal Body: Left Tab Navigator + Right Tab Content */}
          <div className="flex flex-1 min-h-0">
            <nav
              aria-label="Settings tabs"
              className="flex w-[180px] shrink-0 flex-col gap-1 border-r border-tf-border-strong bg-tf-sidetab p-3"
            >
              {SETTINGS_TABS.map(tab => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`tab-settings-${tab.id}`}
                    onClick={() => setActiveTab(tab.id)}
                    className={`w-full rounded-[7px] border px-2.5 py-[7px] text-left text-tf-sm font-semibold cursor-pointer transition-colors ${
                      isActive
                        ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                        : 'border-transparent bg-transparent text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>

            <div className="flex-1 overflow-y-auto p-[18px]">
              {activeTab === 'general' && (
                <GeneralSettingsPanel
                  formData={formData}
                  isTitleBlank={isTitleBlank}
                  setFormData={setFormData}
                />
              )}

              {activeTab === 'branding' && (
                <BrandingSettingsPanel
                  formData={formData}
                  setFormData={setFormData}
                  onTitleAssetChange={(key, id) =>
                    setFormData(prev => setTitleSetting(prev, key, id))
                  }
                />
              )}

              {activeTab === 'display' && (
                <DisplaySettingsPanel
                  currentDisplay={currentDisplay}
                  onSelectPreset={setResolutionPreset}
                  onUpdateDisplay={patch =>
                    setFormData(prev => ({
                      ...prev,
                      displaySettings: { ...readDisplaySettings(prev), ...patch },
                    }))
                  }
                />
              )}

              {activeTab === 'editor' && (
                <EditorSettingsPanel
                  currentEditor={currentEditor}
                  onUpdateEditor={patch =>
                    setFormData(prev => ({
                      ...prev,
                      editorSettings: { ...readEditorSettings(prev), ...patch },
                    }))
                  }
                />
              )}

              {activeTab === 'gameplay' && (
                <GameplaySettingsPanel
                  currentGameplay={currentGameplay}
                  onUpdateGameplay={updateGameplay}
                  onUpdateVolume={updateVolume}
                />
              )}
            </div>
          </div>

          {/* Modal Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3 shrink-0">
            <button
              type="button"
              onClick={handleRequestClose}
              className="h-8 rounded-[7px] border border-tf-border-strong bg-tf-card px-3 text-tf-sm font-semibold text-tf-ink hover:border-tf-ink-2 hover:bg-tf-hover cursor-pointer transition-colors"
            >
              Cancel
            </button>

            <button
              type="button"
              data-testid="btn-save-settings"
              onClick={handleSubmit}
              disabled={isTitleBlank}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-tf-apricot bg-tf-apricot px-3.5 text-tf-sm font-bold text-tf-apricot-on hover:border-tf-apricot-hover hover:bg-tf-apricot-hover disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer transition-colors"
            >
              <CheckIcon size={13} aria-hidden="true" />
              <span>Save Settings</span>
            </button>
          </div>
        </div>
      </div>

      <Modal
        isOpen={isDiscardConfirmOpen}
        title="Discard changes?"
        onClose={handleKeepEditing}
        initialFocus={keepEditingBtnRef}
        size="sm"
        testId="modal-discard-settings-changes"
        footer={
          <>
            <button
              ref={keepEditingBtnRef}
              type="button"
              onClick={handleKeepEditing}
              className="h-8 rounded-[7px] border border-tf-border-strong bg-tf-card px-3 text-tf-sm font-semibold text-tf-ink hover:border-tf-ink-2 hover:bg-tf-hover cursor-pointer transition-colors"
            >
              Keep Editing
            </button>
            <button
              type="button"
              onClick={handleConfirmDiscard}
              className="h-8 rounded-[7px] border border-tf-danger bg-tf-danger px-3 text-tf-sm font-bold text-tf-danger-on hover:opacity-90 cursor-pointer transition-colors"
            >
              Discard
            </button>
          </>
        }
      >
        <p className="m-0 text-tf-sm leading-relaxed text-tf-ink-2">
          You have unsaved changes in Project Settings. Discard them and close?
        </p>
      </Modal>
    </>
  );
};
