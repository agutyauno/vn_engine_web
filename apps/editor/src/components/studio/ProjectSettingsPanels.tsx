import React, { useId } from 'react';
import type {
  Project,
  ProjectDisplaySettings,
  ProjectEditorSettings,
  ProjectGameplaySettings,
  ProjectTitleSettings,
} from '@vn-engine/shared-types';
import { AssetPickerField } from './AssetPickerField';
import { normalizeProjectTitleSettings } from '../../core/utils/titleSettings';

type VolumeChannel = keyof ProjectGameplaySettings['defaultVolumes'];

const VOLUME_SLIDERS: ReadonlyArray<{ channel: VolumeChannel; id: string; label: string }> = [
  { channel: 'master', id: 'defaultVolumeMaster', label: 'Master Volume' },
  { channel: 'bgm', id: 'defaultVolumeBgm', label: 'Music (BGM) Volume' },
  { channel: 'sfx', id: 'defaultVolumeSfx', label: 'Sound Effects Volume' },
  { channel: 'voice', id: 'defaultVolumeVoice', label: 'Voice Volume' },
];

const DISPLAY_PRESETS: ReadonlyArray<{
  testId: string;
  label: string;
  sub: string;
  width: number;
  height: number;
  orientation: 'landscape' | 'portrait';
}> = [
  {
    testId: 'preset-1080p-landscape',
    label: '1080p Full HD',
    sub: '1920 × 1080 · 16:9 Landscape',
    width: 1920,
    height: 1080,
    orientation: 'landscape',
  },
  {
    testId: 'preset-720p-landscape',
    label: '720p HD',
    sub: '1280 × 720 · 16:9 Landscape',
    width: 1280,
    height: 720,
    orientation: 'landscape',
  },
  {
    testId: 'preset-portrait-mobile',
    label: 'Mobile Portrait',
    sub: '1080 × 1920 · 9:16 Portrait',
    width: 1080,
    height: 1920,
    orientation: 'portrait',
  },
  {
    testId: 'preset-retro-43',
    label: 'Retro 4:3',
    sub: '1024 × 768 · 4:3 Landscape',
    width: 1024,
    height: 768,
    orientation: 'landscape',
  },
];

/** 0–1 → phần trăm nguyên, tránh sai số dấu phẩy động (0.9 * 100). */
const toPercent = (volume: number): number => Math.round(volume * 100);

const FIELD_INPUT_CLASS =
  'h-8 w-full rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 text-tf-sm text-tf-ink placeholder:text-tf-muted focus:outline-none';
const FIELD_LABEL_CLASS = 'block text-tf-sm font-bold text-tf-ink-2';
const FIELD_HINT_CLASS = 'block text-tf-xs text-tf-muted';

export interface GeneralSettingsPanelProps {
  formData: Project;
  isTitleBlank: boolean;
  setFormData: React.Dispatch<React.SetStateAction<Project>>;
}

export const GeneralSettingsPanel: React.FC<GeneralSettingsPanelProps> = ({
  formData,
  isTitleBlank,
  setFormData,
}) => {
  const titleId = useId();
  const authorId = useId();
  const gameVersionId = useId();
  const descriptionId = useId();
  const entrySceneId = useId();

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1">
        <label htmlFor={titleId} className={FIELD_LABEL_CLASS}>
          Project Title
        </label>
        <input
          id={titleId}
          type="text"
          data-testid="input-settings-title"
          value={formData.title}
          onChange={e => setFormData(prev => ({ ...prev, title: e.target.value }))}
          aria-invalid={isTitleBlank}
          className={`h-8 w-full rounded-[6px] border bg-tf-canvas px-2.5 text-tf-sm text-tf-ink focus:outline-none ${
            isTitleBlank ? 'border-tf-danger' : 'border-tf-input-border'
          }`}
        />
        {isTitleBlank && (
          <p role="alert" className="m-0 text-tf-xs font-semibold text-tf-danger-fg">
            Project title is required.
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={authorId} className={FIELD_LABEL_CLASS}>
            Author
          </label>
          <input
            id={authorId}
            type="text"
            maxLength={100}
            placeholder="Your name or studio"
            value={formData.author ?? ''}
            onChange={e => setFormData(prev => ({ ...prev, author: e.target.value }))}
            className={FIELD_INPUT_CLASS}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={gameVersionId} className={FIELD_LABEL_CLASS}>
            Game Version
          </label>
          <input
            id={gameVersionId}
            type="text"
            maxLength={32}
            placeholder="1.0.0"
            value={formData.gameVersion ?? ''}
            onChange={e => setFormData(prev => ({ ...prev, gameVersion: e.target.value }))}
            className={`${FIELD_INPUT_CLASS} font-tf-mono`}
          />
          <span className={FIELD_HINT_CLASS}>Shown on the title screen and in the credits.</span>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={descriptionId} className={FIELD_LABEL_CLASS}>
          Description
        </label>
        <textarea
          id={descriptionId}
          rows={3}
          data-testid="input-settings-description"
          value={formData.description ?? ''}
          onChange={e => setFormData(prev => ({ ...prev, description: e.target.value }))}
          placeholder="Short summary of this visual novel..."
          className="w-full rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 py-2 text-tf-sm text-tf-ink placeholder:text-tf-muted focus:outline-none resize-y leading-relaxed"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={entrySceneId} className={FIELD_LABEL_CLASS}>
          Entry Scene
        </label>
        <select
          id={entrySceneId}
          data-testid="select-settings-entry-scene"
          value={formData.entryScene || (formData.files?.[0]?.name ?? 'main.vns')}
          onChange={e => setFormData(prev => ({ ...prev, entryScene: e.target.value }))}
          className={`${FIELD_INPUT_CLASS} font-tf-mono`}
        >
          {(formData.files || []).map(file => (
            <option key={file.id} value={file.name}>
              {file.name}
            </option>
          ))}
        </select>
        <span className={FIELD_HINT_CLASS}>
          The starting script file loaded when the story begins.
        </span>
      </div>
    </div>
  );
};

export interface BrandingSettingsPanelProps {
  formData: Project;
  setFormData: React.Dispatch<React.SetStateAction<Project>>;
  onTitleAssetChange: (key: keyof ProjectTitleSettings, id: string | undefined) => void;
}

export const BrandingSettingsPanel: React.FC<BrandingSettingsPanelProps> = ({
  formData,
  setFormData,
  onTitleAssetChange,
}) => {
  const creditsId = useId();

  const backgroundAsset = formData.titleSettings?.backgroundAssetId
    ? formData.assets?.find(
        a => a.id === formData.titleSettings?.backgroundAssetId && a.category === 'background',
      )
    : undefined;

  const logoAsset = formData.titleSettings?.logoAssetId
    ? formData.assets?.find(
        a => a.id === formData.titleSettings?.logoAssetId && a.category === 'ui',
      )
    : undefined;

  const previewBgUrl = backgroundAsset?.storageUrl
    ? backgroundAsset.storageUrl.replace(/["\\\r\n]/g, '')
    : undefined;

  const handleCreditsChange = (value: string) => {
    setFormData(prev => {
      const currentSettings: ProjectTitleSettings = { ...(prev.titleSettings ?? {}) };
      if (value !== '') {
        currentSettings.credits = value;
      } else {
        delete currentSettings.credits;
      }
      return normalizeProjectTitleSettings(prev, currentSettings);
    });
  };

  return (
    <div data-testid="settings-panel-branding" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span className={FIELD_LABEL_CLASS}>Title Screen Preview</span>
        <div
          data-testid="branding-title-preview"
          style={previewBgUrl ? { backgroundImage: `url("${previewBgUrl}")` } : undefined}
          className="relative flex aspect-video w-full max-w-[340px] items-center justify-center rounded-[9px] border border-tf-border-strong bg-tf-header text-tf-header-ink bg-cover bg-center overflow-hidden p-3"
        >
          {logoAsset ? (
            <img
              src={logoAsset.storageUrl}
              alt={formData.title}
              className="max-h-16 max-w-full object-contain"
            />
          ) : (
            <span className="max-w-full truncate px-4 text-center text-tf-lg font-bold text-tf-header-ink">
              {formData.title}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <div data-testid="branding-field-logo">
          <AssetPickerField
            label="Logo"
            category="ui"
            assets={formData.assets ?? []}
            value={formData.titleSettings?.logoAssetId}
            onChange={id => onTitleAssetChange('logoAssetId', id)}
          />
        </div>

        <div data-testid="branding-field-background">
          <AssetPickerField
            label="Background"
            category="background"
            assets={formData.assets ?? []}
            value={formData.titleSettings?.backgroundAssetId}
            onChange={id => onTitleAssetChange('backgroundAssetId', id)}
          />
        </div>

        <div data-testid="branding-field-bgm">
          <AssetPickerField
            label="Title Music"
            category="bgm"
            assets={formData.assets ?? []}
            value={formData.titleSettings?.bgmAssetId}
            onChange={id => onTitleAssetChange('bgmAssetId', id)}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor={creditsId} className={FIELD_LABEL_CLASS}>
          Credits
        </label>
        <textarea
          id={creditsId}
          rows={3}
          value={formData.titleSettings?.credits ?? ''}
          onChange={e => handleCreditsChange(e.target.value)}
          placeholder={'Written by ...\nArt by ...\nMusic by ...'}
          className="w-full rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 py-2 text-tf-sm text-tf-ink placeholder:text-tf-muted focus:outline-none resize-y leading-relaxed"
        />
        <span className={FIELD_HINT_CLASS}>Shown on the Credits / About screen in the game.</span>
      </div>
    </div>
  );
};

export interface DisplaySettingsPanelProps {
  currentDisplay: ProjectDisplaySettings;
  onSelectPreset: (width: number, height: number, orientation: 'landscape' | 'portrait') => void;
  onUpdateDisplay: (patch: Partial<ProjectDisplaySettings>) => void;
}

export const DisplaySettingsPanel: React.FC<DisplaySettingsPanelProps> = ({
  currentDisplay,
  onSelectPreset,
  onUpdateDisplay,
}) => {
  const widthId = useId();
  const heightId = useId();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span className={FIELD_LABEL_CLASS}>Resolution Presets</span>
        <div className="grid grid-cols-2 gap-2">
          {DISPLAY_PRESETS.map(preset => {
            const isSelected =
              currentDisplay.width === preset.width && currentDisplay.height === preset.height;
            return (
              <button
                key={preset.testId}
                type="button"
                data-testid={preset.testId}
                onClick={() => onSelectPreset(preset.width, preset.height, preset.orientation)}
                className={`flex flex-col items-start gap-0.5 rounded-[8px] border px-2.5 py-2 text-left cursor-pointer transition-colors ${
                  isSelected
                    ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                    : 'border-tf-border-strong bg-tf-sidetab text-tf-ink hover:bg-tf-hover'
                }`}
              >
                <span className="text-tf-sm font-bold">{preset.label}</span>
                <span className="text-tf-xs font-tf-mono text-tf-muted">{preset.sub}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={widthId} className={FIELD_LABEL_CLASS}>
            Canvas Width (px)
          </label>
          <input
            id={widthId}
            type="number"
            data-testid="input-settings-width"
            value={currentDisplay.width}
            onChange={e => onUpdateDisplay({ width: Number(e.target.value) || 1920 })}
            className={`${FIELD_INPUT_CLASS} font-tf-mono tabular-nums`}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={heightId} className={FIELD_LABEL_CLASS}>
            Canvas Height (px)
          </label>
          <input
            id={heightId}
            type="number"
            data-testid="input-settings-height"
            value={currentDisplay.height}
            onChange={e => onUpdateDisplay({ height: Number(e.target.value) || 1080 })}
            className={`${FIELD_INPUT_CLASS} font-tf-mono tabular-nums`}
          />
        </div>
      </div>

      <label
        htmlFor="lockAspectRatio"
        className="flex items-center gap-2 text-tf-sm text-tf-ink cursor-pointer"
      >
        <input
          type="checkbox"
          id="lockAspectRatio"
          data-testid="checkbox-settings-aspect-ratio"
          checked={currentDisplay.lockAspectRatio}
          onChange={e => onUpdateDisplay({ lockAspectRatio: e.target.checked })}
          className="h-[15px] w-[15px] accent-tf-apricot cursor-pointer"
        />
        <span>Lock aspect ratio during viewport scaling</span>
      </label>
    </div>
  );
};

export interface EditorSettingsPanelProps {
  currentEditor: ProjectEditorSettings;
  onUpdateEditor: (patch: Partial<ProjectEditorSettings>) => void;
}

export const EditorSettingsPanel: React.FC<EditorSettingsPanelProps> = ({
  currentEditor,
  onUpdateEditor,
}) => {
  const debounceId = useId();

  return (
    <div className="flex flex-col gap-3.5">
      <label className="flex items-center justify-between gap-3 rounded-[8px] border border-tf-border-strong bg-tf-sidetab px-3 py-2.5 cursor-pointer">
        <div>
          <span className="block text-tf-sm font-bold text-tf-ink">Auto-save Enabled</span>
          <span className="block text-tf-xs text-tf-muted">
            Automatically persist script changes after typing stops
          </span>
        </div>
        <input
          type="checkbox"
          data-testid="checkbox-settings-autosave"
          checked={currentEditor.autoSave}
          onChange={e => onUpdateEditor({ autoSave: e.target.checked })}
          className="h-[15px] w-[15px] shrink-0 accent-tf-apricot cursor-pointer"
        />
      </label>

      <div className="flex flex-col gap-1">
        <label htmlFor={debounceId} className={FIELD_LABEL_CLASS}>
          Auto-save Debounce Time (ms)
        </label>
        <input
          id={debounceId}
          type="number"
          min={300}
          max={5000}
          step={100}
          data-testid="input-settings-autosave-debounce"
          value={currentEditor.autoSaveDebounceMs}
          onChange={e => onUpdateEditor({ autoSaveDebounceMs: Number(e.target.value) || 1000 })}
          className={`${FIELD_INPUT_CLASS} font-tf-mono tabular-nums`}
        />
        <span className={`${FIELD_HINT_CLASS} font-tf-mono`}>
          Default: 1000ms (1 second). Range: 300ms – 5000ms.
        </span>
      </div>

      <label className="flex items-center justify-between gap-3 rounded-[8px] border border-tf-border-strong bg-tf-sidetab px-3 py-2.5 cursor-pointer">
        <div>
          <span className="block text-tf-sm font-bold text-tf-ink">
            Require explicit scene endings
          </span>
          <span className="block text-tf-xs text-tf-muted">
            Report an error when a scene can finish without goto, end or return
          </span>
        </div>
        <input
          type="checkbox"
          data-testid="checkbox-settings-explicit-endings"
          checked={currentEditor.requireExplicitSceneEndings === true}
          onChange={e => onUpdateEditor({ requireExplicitSceneEndings: e.target.checked })}
          className="h-[15px] w-[15px] shrink-0 accent-tf-apricot cursor-pointer"
        />
      </label>
    </div>
  );
};

export interface GameplaySettingsPanelProps {
  currentGameplay: ProjectGameplaySettings;
  onUpdateGameplay: (patch: Partial<ProjectGameplaySettings>) => void;
  onUpdateVolume: (channel: VolumeChannel, percent: number) => void;
}

export const GameplaySettingsPanel: React.FC<GameplaySettingsPanelProps> = ({
  currentGameplay,
  onUpdateGameplay,
  onUpdateVolume,
}) => {
  const unmetChoiceId = useId();
  const textSpeedId = useId();
  const autoForwardId = useId();
  const autoForwardDelaySeconds = currentGameplay.autoForwardDelay / 1000;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1">
        <label htmlFor={unmetChoiceId} className={FIELD_LABEL_CLASS}>
          Unmet Choice Display
        </label>
        <select
          id={unmetChoiceId}
          data-testid="select-settings-unmet-choice"
          value={currentGameplay.unmetChoiceDisplay}
          onChange={e =>
            onUpdateGameplay({
              unmetChoiceDisplay: e.target.value === 'hidden' ? 'hidden' : 'disabled',
            })
          }
          className={FIELD_INPUT_CLASS}
        >
          <option value="hidden">Hidden</option>
          <option value="disabled">Disabled</option>
        </select>
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={textSpeedId} className={FIELD_LABEL_CLASS}>
            Typewriter Text Speed
          </label>
          <span className="text-tf-xs font-tf-mono tabular-nums text-tf-muted">
            {`${currentGameplay.textSpeed} chars/s`}
          </span>
        </div>
        <input
          id={textSpeedId}
          type="range"
          min={20}
          max={100}
          step={1}
          data-testid="slider-settings-text-speed"
          value={currentGameplay.textSpeed}
          onChange={e => onUpdateGameplay({ textSpeed: Number(e.target.value) })}
          className="w-full accent-tf-apricot cursor-pointer"
        />
        <span className={FIELD_HINT_CLASS}>
          Characters typed per second: 20 to 100. Players can still change it.
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={autoForwardId} className={FIELD_LABEL_CLASS}>
            Auto-forward Delay
          </label>
          <span className="text-tf-xs font-tf-mono tabular-nums text-tf-muted">
            {`${autoForwardDelaySeconds} s`}
          </span>
        </div>
        <input
          id={autoForwardId}
          type="range"
          min={0.5}
          max={5}
          step={0.5}
          data-testid="slider-settings-autoforward-delay"
          value={autoForwardDelaySeconds}
          onChange={e =>
            onUpdateGameplay({
              autoForwardDelay: Math.round(Number(e.target.value) * 1000),
            })
          }
          className="w-full accent-tf-apricot cursor-pointer"
        />
        <span className={FIELD_HINT_CLASS}>
          Delay in seconds before advancing dialog in auto mode: 0.5 s to 5 s.
        </span>
      </div>

      <div className="h-px bg-tf-border" />

      <div className="flex flex-col gap-2.5">
        <span className={FIELD_LABEL_CLASS}>Default Volumes</span>
        {VOLUME_SLIDERS.map(({ channel, id, label }) => {
          const percent = toPercent(currentGameplay.defaultVolumes[channel]);
          return (
            <div key={channel} className="flex flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={id} className="text-tf-sm text-tf-ink-2">
                  {label}
                </label>
                <span className="text-tf-xs font-tf-mono tabular-nums text-tf-muted">
                  {`${percent}%`}
                </span>
              </div>
              <input
                type="range"
                id={id}
                min={0}
                max={100}
                step={5}
                value={percent}
                onChange={e => onUpdateVolume(channel, Number(e.target.value))}
                className="w-full accent-tf-apricot cursor-pointer"
              />
            </div>
          );
        })}
        <span className={FIELD_HINT_CLASS}>
          Starting volumes for new players. Players can still change them.
        </span>
      </div>
    </div>
  );
};
