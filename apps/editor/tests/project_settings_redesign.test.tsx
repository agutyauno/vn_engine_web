// @vitest-environment jsdom
// TASK-editor-ui-redesign, Pha 7 - Project Settings: TC-21 (AC-20), TC-22 (AC-21), TC-23 (AC-22, AC-M05, AC-24).
// renameAssetsInTitleSettings (projectStore) keeping credits is covered by
// tests/stores/project_store_revert.test.ts (TC-22, Pha 6a).
import '@testing-library/jest-dom';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import { ProjectSettingsModal } from '../src/components/studio/ProjectSettingsModal';
import {
  normalizeProjectTitleSettings,
  removeAssetFromTitleSettings,
} from '../src/core/utils/titleSettings';

const ASSETS: AssetRef[] = [
  { id: 'img_logo', ext: 'png', category: 'ui', storageUrl: 'blob:logo', sizeBytes: 10 },
  { id: 'img_bg', ext: 'png', category: 'background', storageUrl: 'blob:bg', sizeBytes: 10 },
  { id: 'aud_theme', ext: 'mp3', category: 'bgm', storageUrl: 'blob:theme', sizeBytes: 10 },
];

const createProject = (overrides: Partial<Project> = {}): Project => ({
  id: 'proj-settings-redesign',
  title: 'Redesign Project',
  description: 'A test project.',
  version: 1,
  ownerId: 'user-1',
  defaultLanguage: 'en',
  entryScene: 'main.vns',
  updatedAt: 1700000000000,
  assets: ASSETS,
  variables: [],
  uiScreens: [],
  customScripts: [],
  displaySettings: { width: 1920, height: 1080, orientation: 'landscape', lockAspectRatio: true },
  editorSettings: { autoSave: true, autoSaveDebounceMs: 1000 },
  files: [{ id: 'file-1', name: 'main.vns', content: 'scene start {}\n', order: 0, version: 1 }],
  ...overrides,
});

function renderSettings(project: Project = createProject()) {
  const onClose = vi.fn();
  const onSave = vi.fn();
  const view = render(
    <ProjectSettingsModal isOpen={true} project={project} onClose={onClose} onSave={onSave} />,
  );
  return { onClose, onSave, ...view };
}

const openBranding = () => fireEvent.click(screen.getByTestId('tab-settings-branding'));
const openGeneral = () => fireEvent.click(screen.getByTestId('tab-settings-general'));

const authorInput = () => screen.getByLabelText('Author') as HTMLInputElement;
const gameVersionInput = () => screen.getByLabelText('Game Version') as HTMLInputElement;
const creditsInput = () => screen.getByLabelText('Credits') as HTMLTextAreaElement;

const lastSaved = (onSave: ReturnType<typeof vi.fn>): Project => {
  expect(onSave).toHaveBeenCalledTimes(1);
  return onSave.mock.calls[0]?.[0] as Project;
};

const pressEscape = () => fireEvent.keyDown(document, { key: 'Escape' });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TC-21: Project Settings layout (AC-20)', () => {
  it('TC-21: shows the five vertical tabs in order and the Cancel / Save Settings footer', () => {
    renderSettings();
    const tabIds = ['general', 'branding', 'display', 'editor', 'gameplay'];
    const names = tabIds.map(id => screen.getByTestId(`tab-settings-${id}`).textContent?.trim());
    expect(names).toEqual([
      'General',
      'Branding',
      'Display & Canvas',
      'Editor & Auto-save',
      'Gameplay',
    ]);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save Settings/ })).toBeInTheDocument();
  });

  it('TC-21: General has "Author" (maxLength 100, placeholder "Your name or studio")', () => {
    renderSettings();
    const input = authorInput();
    expect(input.tagName).toBe('INPUT');
    expect(input.maxLength).toBe(100);
    expect(input).toHaveAttribute('placeholder', 'Your name or studio');
  });

  it('TC-21: General has "Game Version" (maxLength 32, placeholder "1.0.0") with its hint', () => {
    renderSettings();
    const input = gameVersionInput();
    expect(input.tagName).toBe('INPUT');
    expect(input.maxLength).toBe(32);
    expect(input).toHaveAttribute('placeholder', '1.0.0');
    expect(screen.getByText('Shown on the title screen and in the credits.')).toBeInTheDocument();
  });

  it('TC-21: General keeps "Project Title", "Description" and "Entry Scene" with its hint', () => {
    renderSettings();
    expect(screen.getByTestId('input-settings-title')).toBeInTheDocument();
    expect(screen.getByTestId('input-settings-description')).toBeInTheDocument();
    expect(screen.getByTestId('select-settings-entry-scene')).toBeInTheDocument();
    expect(
      screen.getByText('The starting script file loaded when the story begins.'),
    ).toBeInTheDocument();
  });

  it('TC-21: Branding has a "Credits" textarea with a three-line placeholder and its hint, no "New" badge', () => {
    renderSettings();
    openBranding();
    const credits = creditsInput();
    expect(credits.tagName).toBe('TEXTAREA');
    expect(credits.getAttribute('placeholder')).toBe('Written by ...\nArt by ...\nMusic by ...');
    expect(
      screen.getByText('Shown on the Credits / About screen in the game.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('New')).not.toBeInTheDocument();
  });

  it('TC-21: Branding keeps Title Screen Preview, Logo, Background and Title Music pickers', () => {
    renderSettings();
    openBranding();
    expect(screen.getByText('Title Screen Preview')).toBeInTheDocument();
    expect(within(screen.getByTestId('branding-field-logo')).getByText('Logo')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('branding-field-background')).getByText('Background'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('branding-field-bgm')).getByText('Title Music'),
    ).toBeInTheDocument();
  });

  it('TC-21: blank title disables Save Settings and shows "Project title is required."', () => {
    const { onSave } = renderSettings();
    fireEvent.change(screen.getByTestId('input-settings-title'), { target: { value: '   ' } });
    const save = screen.getByTestId('btn-save-settings');
    expect(save).toBeDisabled();
    expect(screen.getByText('Project title is required.')).toBeInTheDocument();
    fireEvent.click(save);
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('TC-22: saving author, gameVersion and credits (AC-21)', () => {
  it('TC-22: trims author and gameVersion, trims only the ends of credits (inner newline kept)', () => {
    const { onSave } = renderSettings();
    fireEvent.change(authorInput(), { target: { value: '  Alice  ' } });
    fireEvent.change(gameVersionInput(), { target: { value: ' 1.2.0 ' } });
    openBranding();
    fireEvent.change(creditsInput(), { target: { value: 'Written by A\nArt by B  ' } });
    fireEvent.click(screen.getByTestId('btn-save-settings'));

    const saved = lastSaved(onSave);
    expect(saved.author).toBe('Alice');
    expect(saved.gameVersion).toBe('1.2.0');
    expect(saved.titleSettings?.credits).toBe('Written by A\nArt by B');
  });

  it('TC-22: whitespace-only values remove author, gameVersion and credits from the object', () => {
    const { onSave } = renderSettings(
      createProject({
        author: 'Alice',
        gameVersion: '1.2.0',
        titleSettings: { credits: 'Written by A' },
      }),
    );
    fireEvent.change(authorInput(), { target: { value: '   ' } });
    fireEvent.change(gameVersionInput(), { target: { value: ' \t ' } });
    openBranding();
    fireEvent.change(creditsInput(), { target: { value: '  \n  ' } });
    fireEvent.click(screen.getByTestId('btn-save-settings'));

    const saved = lastSaved(onSave);
    expect('author' in saved).toBe(false);
    expect('gameVersion' in saved).toBe(false);
    expect(saved.titleSettings === undefined || !('credits' in saved.titleSettings)).toBe(true);
  });

  it('TC-22: reopening Settings with the saved project shows the saved values', () => {
    const { onSave, onClose, rerender } = renderSettings();
    fireEvent.change(authorInput(), { target: { value: '  Alice  ' } });
    fireEvent.change(gameVersionInput(), { target: { value: ' 1.2.0 ' } });
    openBranding();
    fireEvent.change(creditsInput(), { target: { value: 'Written by A\nArt by B  ' } });
    fireEvent.click(screen.getByTestId('btn-save-settings'));
    const saved = lastSaved(onSave);

    rerender(
      <ProjectSettingsModal isOpen={false} project={saved} onClose={onClose} onSave={onSave} />,
    );
    rerender(
      <ProjectSettingsModal isOpen={true} project={saved} onClose={onClose} onSave={onSave} />,
    );

    openGeneral();
    expect(authorInput().value).toBe('Alice');
    expect(gameVersionInput().value).toBe('1.2.0');
    openBranding();
    expect(creditsInput().value).toBe('Written by A\nArt by B');
  });

  it('TC-22: choosing and clearing Logo, Background and Title Music keeps credits in onSave', () => {
    const credits = 'Written by A\nArt by B';
    const { onSave } = renderSettings(createProject({ titleSettings: { credits } }));
    openBranding();

    const pickAndClear = (fieldTestId: string, optionId: string) => {
      const field = screen.getByTestId(fieldTestId);
      fireEvent.click(within(field).getByTestId('asset-picker-select'));
      fireEvent.click(screen.getByTestId(`asset-option-${optionId}`));
      expect(screen.queryByTestId('asset-selector-search')).not.toBeInTheDocument();
      fireEvent.click(within(screen.getByTestId(fieldTestId)).getByTestId('asset-picker-clear'));
    };

    pickAndClear('branding-field-logo', 'img_logo');
    pickAndClear('branding-field-background', 'img_bg');
    pickAndClear('branding-field-bgm', 'aud_theme');

    // One picked value left in place as well, so both paths (set and delete) are exercised.
    fireEvent.click(
      within(screen.getByTestId('branding-field-background')).getByTestId('asset-picker-select'),
    );
    fireEvent.click(screen.getByTestId('asset-option-img_bg'));

    fireEvent.click(screen.getByTestId('btn-save-settings'));
    const saved = lastSaved(onSave);
    expect(saved.titleSettings).toEqual({ backgroundAssetId: 'img_bg', credits });
  });

  it('TC-22: normalizeProjectTitleSettings keeps credits (alone or with asset ids)', () => {
    const project = createProject();
    expect(normalizeProjectTitleSettings(project, { credits: 'C' }).titleSettings).toEqual({
      credits: 'C',
    });
    expect(
      normalizeProjectTitleSettings(project, { logoAssetId: 'img_logo', credits: 'C' })
        .titleSettings,
    ).toEqual({ logoAssetId: 'img_logo', credits: 'C' });
  });

  it('TC-22: removeAssetFromTitleSettings keeps credits when the removed asset was the only id', () => {
    const credits = 'Written by A\nArt by B';
    const project = createProject({ titleSettings: { logoAssetId: 'img_logo', credits } });
    const next = removeAssetFromTitleSettings(project, 'img_logo');
    expect(next.titleSettings).toEqual({ credits });
  });

  it('TC-22: removeAssetFromTitleSettings keeps credits and the other ids', () => {
    const credits = 'Music by C';
    const project = createProject({
      titleSettings: { logoAssetId: 'img_logo', backgroundAssetId: 'img_bg', credits },
    });
    const next = removeAssetFromTitleSettings(project, 'img_bg');
    expect(next.titleSettings).toEqual({ logoAssetId: 'img_logo', credits });
  });
});

describe('TC-23: closing Settings (AC-22, AC-M05, AC-24)', () => {
  const closeTriggers: ReadonlyArray<readonly [string, () => void]> = [
    ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['X (Close)', () => fireEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Escape', pressEscape],
  ];

  it.each(closeTriggers)(
    'TC-23: unchanged form - %s calls onClose once without a Discard prompt',
    (_label, trigger) => {
      const { onClose, onSave } = renderSettings();
      trigger();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onSave).not.toHaveBeenCalled();
      expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
    },
  );

  it.each(closeTriggers)(
    'TC-23: changed form - %s shows "Discard changes?" with focus on "Keep Editing"',
    (_label, trigger) => {
      const { onClose } = renderSettings();
      fireEvent.change(screen.getByTestId('input-settings-description'), {
        target: { value: 'Edited description' },
      });
      trigger();

      const confirm = screen.getByRole('dialog', { name: 'Discard changes?' });
      expect(confirm).toHaveAttribute('aria-modal', 'true');
      expect(within(confirm).getByRole('button', { name: 'Keep Editing' })).toHaveFocus();
      expect(within(confirm).getByRole('button', { name: 'Discard' })).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it('TC-23: "Keep Editing" returns to the form with the edited value kept', () => {
    const { onClose, onSave } = renderSettings();
    fireEvent.change(screen.getByTestId('input-settings-description'), {
      target: { value: 'Edited description' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }));

    expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
    expect(screen.getByTestId('modal-project-settings')).toBeInTheDocument();
    expect(screen.getByTestId('input-settings-description')).toHaveValue('Edited description');
    expect(onClose).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('TC-23: Escape inside "Discard changes?" returns to the form with the edited value kept', () => {
    const { onClose } = renderSettings();
    fireEvent.change(screen.getByTestId('input-settings-description'), {
      target: { value: 'Edited description' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Discard changes?')).toBeInTheDocument();

    pressEscape();

    expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
    expect(screen.getByTestId('input-settings-description')).toHaveValue('Edited description');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-23: "Discard" calls onClose once and never onSave', () => {
    const { onClose, onSave } = renderSettings();
    fireEvent.change(screen.getByTestId('input-settings-description'), {
      target: { value: 'Edited description' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('TC-23: Escape with AssetSelectorModal open closes only the selector; focus returns to the picker, next Escape closes Settings', () => {
    const { onClose } = renderSettings();
    openBranding();
    const selectBtn = within(screen.getByTestId('branding-field-logo')).getByTestId(
      'asset-picker-select',
    );
    selectBtn.focus();
    fireEvent.click(selectBtn);
    expect(screen.getByTestId('asset-selector-search')).toBeInTheDocument();

    pressEscape();

    expect(screen.queryByTestId('asset-selector-search')).not.toBeInTheDocument();
    expect(screen.getByTestId('modal-project-settings')).toBeInTheDocument();
    expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(selectBtn).toHaveFocus();

    // Form is still unchanged, so the next Escape (now owned by Settings) closes it right away.
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('TC-23: Settings dialog has a11y attributes and aria-labelledby points to "Project Settings"', () => {
    renderSettings();
    const dialog = screen.getByRole('dialog', { name: 'Project Settings' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('TC-23: clicking the backdrop does not close Settings', () => {
    const { onClose } = renderSettings();
    const dialog = screen.getByRole('dialog', { name: 'Project Settings' });
    const backdrop = dialog.parentElement;
    if (!backdrop) throw new Error('Settings dialog has no backdrop parent');
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
  });
});

// Form reset only when Settings opens (AC-22 compares against the data "lúc mở"): a new project
// object arriving while the modal is open (e.g. auto-save finishing in Studio) must not wipe the
// edits. This is also what made hub_project_settings flaky under load (mount effect re-seeding
// the form after the first keystroke).
describe('TC-22/TC-23: form keeps edits while open', () => {
  it('TC-23: a new project object while open keeps the edited value and still asks to discard', () => {
    const project = createProject();
    const { onClose, onSave, rerender } = renderSettings(project);
    fireEvent.change(screen.getByTestId('input-settings-description'), {
      target: { value: 'Edited description' },
    });

    rerender(
      <ProjectSettingsModal
        isOpen={true}
        project={{ ...structuredClone(project), updatedAt: (project.updatedAt ?? 0) + 1 }}
        onClose={onClose}
        onSave={onSave}
      />,
    );

    expect(screen.getByTestId('input-settings-description')).toHaveValue('Edited description');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('TC-22: closing and reopening with another project shows that project', () => {
    const project = createProject();
    const { onClose, onSave, rerender } = renderSettings(project);
    fireEvent.change(screen.getByTestId('input-settings-description'), {
      target: { value: 'Edited description' },
    });
    const other = createProject({ description: 'Other description' });

    rerender(
      <ProjectSettingsModal isOpen={false} project={other} onClose={onClose} onSave={onSave} />,
    );
    rerender(
      <ProjectSettingsModal isOpen={true} project={other} onClose={onClose} onSave={onSave} />,
    );

    expect(screen.getByTestId('input-settings-description')).toHaveValue('Other description');
  });
});

// Task: docs/tasks/TASK-scene-endings.md, Phase 3 (AC-14).
describe('TC-25: "Require explicit scene endings" (TASK-scene-endings)', () => {
  const openEditor = () => fireEvent.click(screen.getByTestId('tab-settings-editor'));
  const endingsCheckbox = () => screen.getByTestId('checkbox-settings-explicit-endings');
  const cancel = () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  const withEndings = (requireExplicitSceneEndings: boolean) =>
    createProject({
      editorSettings: { autoSave: false, autoSaveDebounceMs: 2500, requireExplicitSceneEndings },
    });

  it('TC-25: the Editor tab has the checkbox with its label and description, off by default', () => {
    renderSettings();
    openEditor();

    expect(endingsCheckbox()).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Require explicit scene endings/ })).toBe(
      endingsCheckbox(),
    );
    expect(screen.getByText('Require explicit scene endings')).toBeInTheDocument();
    expect(
      screen.getByText('Report an error when a scene can finish without goto, end or return'),
    ).toBeInTheDocument();
  });

  it.each([true, false])('TC-25: shows the value stored in the project (%s)', value => {
    renderSettings(withEndings(value));
    openEditor();
    expect(endingsCheckbox()).toHaveProperty('checked', value);
  });

  it('TC-25: checking it and saving stores true and keeps the Auto-save settings', () => {
    const { onSave } = renderSettings(
      createProject({ editorSettings: { autoSave: false, autoSaveDebounceMs: 2500 } }),
    );
    openEditor();
    fireEvent.click(endingsCheckbox());
    expect(endingsCheckbox()).toBeChecked();
    fireEvent.click(screen.getByTestId('btn-save-settings'));

    expect(lastSaved(onSave).editorSettings).toEqual({
      autoSave: false,
      autoSaveDebounceMs: 2500,
      requireExplicitSceneEndings: true,
    });
  });

  it('TC-25: unchecking it and saving turns it off', () => {
    const { onSave } = renderSettings(withEndings(true));
    openEditor();
    fireEvent.click(endingsCheckbox());
    fireEvent.click(screen.getByTestId('btn-save-settings'));

    const saved = lastSaved(onSave).editorSettings;
    expect(saved).toMatchObject({ autoSave: false, autoSaveDebounceMs: 2500 });
    expect(saved?.requireExplicitSceneEndings).not.toBe(true);
  });

  it('TC-25: changing an Auto-save setting keeps it on', () => {
    const { onSave } = renderSettings(withEndings(true));
    openEditor();
    fireEvent.click(screen.getByTestId('checkbox-settings-autosave'));
    fireEvent.click(screen.getByTestId('btn-save-settings'));

    expect(lastSaved(onSave).editorSettings).toEqual({
      autoSave: true,
      autoSaveDebounceMs: 2500,
      requireExplicitSceneEndings: true,
    });
  });

  it.each([true, false])(
    'TC-25: changing it from %s and closing asks about unsaved changes',
    value => {
      const { onClose } = renderSettings(withEndings(value));
      openEditor();
      fireEvent.click(endingsCheckbox());
      cancel();

      expect(screen.getByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
      expect(onClose).not.toHaveBeenCalled();
    },
  );

  it('TC-25: checking and unchecking it leaves nothing to discard', () => {
    // No stored value: absent and off are the same.
    const { onClose } = renderSettings();
    openEditor();
    fireEvent.click(endingsCheckbox());
    fireEvent.click(endingsCheckbox());
    expect(endingsCheckbox()).not.toBeChecked();
    cancel();

    expect(screen.queryByText('Discard changes?')).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
