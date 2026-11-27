// @vitest-environment jsdom
import '@testing-library/jest-dom';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Project, ProjectGameplaySettings } from '@vn-engine/shared-types';
import { ProjectSettingsModal } from '../../src/components/studio/ProjectSettingsModal';

// TASK-APPLY-SETTINGS Pha 1, AC-05: modal hiển thị giây/%/chars/s và lưu ms/0–1.
const createProject = (gameplaySettings?: ProjectGameplaySettings): Project => ({
  id: 'proj-gameplay-settings',
  title: 'Gameplay Settings Project',
  version: 1,
  ownerId: 'user-1',
  defaultLanguage: 'vi',
  updatedAt: 1700000000000,
  assets: [],
  variables: [],
  uiScreens: [],
  customScripts: [],
  displaySettings: { width: 1920, height: 1080, orientation: 'landscape', lockAspectRatio: true },
  ...(gameplaySettings ? { gameplaySettings } : {}),
  files: [{ id: 'file-1', name: 'main.vns', content: 'scene start {}\n', order: 0, version: 1 }],
});

const canonicalGameplay: ProjectGameplaySettings = {
  unmetChoiceDisplay: 'disabled',
  textSpeed: 40,
  autoForwardDelay: 2000,
  defaultVolumes: { master: 1, bgm: 0.8, sfx: 0.9, voice: 1 },
};

function openGameplayTab(project: Project) {
  const onSave = vi.fn();
  const view = render(
    <ProjectSettingsModal isOpen={true} project={project} onClose={vi.fn()} onSave={onSave} />,
  );
  fireEvent.click(screen.getByTestId('tab-settings-gameplay'));
  return { onSave, container: view.container };
}

function getRange(container: HTMLElement, id: string): HTMLInputElement {
  const el = container.querySelector<HTMLInputElement>(`#${id}`);
  if (!el) throw new Error(`slider #${id} is not rendered`);
  return el;
}

function savedGameplay(onSave: ReturnType<typeof vi.fn>): ProjectGameplaySettings | undefined {
  fireEvent.click(screen.getByTestId('btn-save-settings'));
  expect(onSave).toHaveBeenCalledTimes(1);
  return (onSave.mock.calls[0]![0] as Project).gameplaySettings;
}

describe('TASK-APPLY-SETTINGS: ProjectSettingsModal Gameplay tab (AC-05)', () => {
  describe('TC-10: auto-forward delay is shown in seconds and saved in ms', () => {
    it('TC-10: a project with delay 2000 ms shows "2 s"', () => {
      openGameplayTab(createProject(canonicalGameplay));

      expect(screen.getByText('2 s')).toBeInTheDocument();
      expect(screen.queryByText('2000 s')).not.toBeInTheDocument();
      expect(screen.getByTestId('slider-settings-autoforward-delay')).toHaveValue('2');
    });

    it('TC-10: the delay slider spans 0.5 to 5 seconds in 0.5 steps', () => {
      openGameplayTab(createProject(canonicalGameplay));

      const slider = screen.getByTestId('slider-settings-autoforward-delay');
      expect(slider).toHaveAttribute('min', '0.5');
      expect(slider).toHaveAttribute('max', '5');
      expect(slider).toHaveAttribute('step', '0.5');
    });

    it('TC-10: moving the slider to 3.5 shows "3.5 s" and saves 3500 ms', () => {
      const { onSave } = openGameplayTab(createProject(canonicalGameplay));

      fireEvent.change(screen.getByTestId('slider-settings-autoforward-delay'), {
        target: { value: '3.5' },
      });
      expect(screen.getByText('3.5 s')).toBeInTheDocument();

      expect(savedGameplay(onSave)?.autoForwardDelay).toBe(3500);
    });

    it('TC-10: a legacy project storing delay 3 (seconds) shows "3 s" and saves 3000 ms', () => {
      const { onSave } = openGameplayTab(
        createProject({ ...canonicalGameplay, autoForwardDelay: 3 }),
      );

      expect(screen.getByText('3 s')).toBeInTheDocument();
      fireEvent.change(screen.getByTestId('slider-settings-text-speed'), {
        target: { value: '50' },
      });

      expect(savedGameplay(onSave)?.autoForwardDelay).toBe(3000);
    });

    it("TC-10: a project without gameplay settings shows the §4 defaults ('disabled', 2 s)", () => {
      openGameplayTab(createProject());

      expect(screen.getByTestId('select-settings-unmet-choice')).toHaveValue('disabled');
      expect(screen.getByText('2 s')).toBeInTheDocument();
      expect(screen.getByText('40 chars/s')).toBeInTheDocument();
    });
  });

  describe('TC-11: volumes in percent, text speed in chars/s', () => {
    it('TC-11: renders four volume sliders 0 to 100 in steps of 5', () => {
      const { container } = openGameplayTab(createProject(canonicalGameplay));

      for (const id of [
        'defaultVolumeMaster',
        'defaultVolumeBgm',
        'defaultVolumeSfx',
        'defaultVolumeVoice',
      ]) {
        const slider = getRange(container, id);
        expect(slider).toHaveAttribute('type', 'range');
        expect(slider).toHaveAttribute('min', '0');
        expect(slider).toHaveAttribute('max', '100');
        expect(slider).toHaveAttribute('step', '5');
      }
    });

    it('TC-11: bgm 0.8 shows "80%"; the other channels show their percent', () => {
      const { container } = openGameplayTab(createProject(canonicalGameplay));

      expect(screen.getByText('80%')).toBeInTheDocument();
      expect(screen.getByText('90%')).toBeInTheDocument();
      expect(screen.getAllByText('100%')).toHaveLength(2);
      expect(getRange(container, 'defaultVolumeBgm')).toHaveValue('80');
      expect(getRange(container, 'defaultVolumeMaster')).toHaveValue('100');
    });

    it('TC-11: changing bgm to 50 shows "50%" and saves 0.5', () => {
      const { onSave, container } = openGameplayTab(createProject(canonicalGameplay));

      fireEvent.change(getRange(container, 'defaultVolumeBgm'), { target: { value: '50' } });
      expect(screen.getByText('50%')).toBeInTheDocument();

      expect(savedGameplay(onSave)?.defaultVolumes).toEqual({
        master: 1,
        bgm: 0.5,
        sfx: 0.9,
        voice: 1,
      });
    });

    it('TC-11: a legacy project storing bgm 80 (percent) shows "80%" and saves 0.8', () => {
      const { onSave, container } = openGameplayTab(
        createProject({
          ...canonicalGameplay,
          defaultVolumes: { master: 100, bgm: 80, sfx: 90, voice: 100 },
        }),
      );

      expect(getRange(container, 'defaultVolumeBgm')).toHaveValue('80');
      fireEvent.change(getRange(container, 'defaultVolumeVoice'), { target: { value: '70' } });

      expect(savedGameplay(onSave)?.defaultVolumes).toEqual({
        master: 1,
        bgm: 0.8,
        sfx: 0.9,
        voice: 0.7,
      });
    });

    it('TC-11: text speed is labelled "<n> chars/s" on a 20 to 100 slider', () => {
      const { onSave } = openGameplayTab(createProject(canonicalGameplay));

      expect(screen.getByText('40 chars/s')).toBeInTheDocument();
      expect(screen.queryByText(/ms\/char/)).not.toBeInTheDocument();

      const slider = screen.getByTestId('slider-settings-text-speed');
      expect(slider).toHaveAttribute('min', '20');
      expect(slider).toHaveAttribute('max', '100');

      fireEvent.change(slider, { target: { value: '65' } });
      expect(screen.getByText('65 chars/s')).toBeInTheDocument();
      expect(savedGameplay(onSave)?.textSpeed).toBe(65);
    });
  });
});
