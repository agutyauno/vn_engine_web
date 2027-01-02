// @vitest-environment jsdom
// ============================================================================
// TASK-route-map-seek, Phase D, TC-29 (AC-10, AC-08): "Run from cursor" sends a
// HOT_RELOAD_PROGRAM payload with `line`, the `fileId` of the file shown in Monaco and
// `startMode: 'scene'`, and no `preserveState` (a targeted jump recomputes variables along the
// route). With every tab closed, `fileId` falls back to the first file of the project, the same
// rule as `currentActiveFileId` in StudioWorkspacePage.
// The payload is read from a spy on PreviewBridge.prototype.hotReload (before the bridge merges it
// into pendingProgram), like studio_preview_runner.test.tsx TC-07.
// ============================================================================
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { render, screen, waitFor, cleanup, act, fireEvent, within } from '@testing-library/react';
import type { Instruction, Project, ScriptFile } from '@vn-engine/shared-types';
import { buildRouteMap } from '@vn-engine/dsl-compiler';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { PreviewBridge } from '../src/core/services/previewBridge';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
import type { HotReloadPayload } from '../src/core/stores/livePreviewStore';
import { useRouteMapStore, type RoutePin } from '../src/core/stores/routeMapStore';
import { toRouteWaypoints } from '../src/core/services/routePins';
import { setupTestStore } from './testStoreHelpers';

// TC-31b: buildRouteMap is wrapped so one test can make every call throw (no routeMap in the
// compile result); every other test runs the real implementation.
const routeMapFailure = vi.hoisted(() => ({ enabled: false }));
vi.mock('@vn-engine/dsl-compiler', async importOriginal => {
  const actual = await importOriginal<typeof import('@vn-engine/dsl-compiler')>();
  return {
    ...actual,
    buildRouteMap: (...args: Parameters<typeof actual.buildRouteMap>) => {
      if (routeMapFailure.enabled) {
        throw new Error('TC-31b: buildRouteMap failed');
      }
      return actual.buildRouteMap(...args);
    },
  };
});

const PROJECT_ID = 'proj-run-from-cursor';

function makeProject(): Project {
  const files: ScriptFile[] = [
    {
      id: 'file-1',
      name: 'main.vns',
      order: 0,
      version: 1,
      content: 'scene intro {\n  "Intro line"\n  goto chapter2\n}\n',
    },
    {
      id: 'file-2',
      name: 'chapter2.vns',
      order: 1,
      version: 1,
      content: 'scene chapter2 {\n  "Chapter two line"\n  end\n}\n',
    },
  ];

  return {
    id: PROJECT_ID,
    title: 'Run From Cursor Project',
    version: 1,
    ownerId: 'author-tdd',
    defaultLanguage: 'en',
    updatedAt: 1000,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: {
      width: 1920,
      height: 1080,
      orientation: 'landscape',
      lockAspectRatio: true,
    },
    editorSettings: {
      autoSave: false,
      autoSaveDebounceMs: 1000,
    },
    files,
    assets: [],
  };
}

function createMockRepository(initialProject: Project): ProjectRepository {
  let proj: Project = JSON.parse(JSON.stringify(initialProject)) as Project;
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi
      .fn()
      .mockImplementation(async (id: string) =>
        id === proj.id ? (JSON.parse(JSON.stringify(proj)) as Project) : null,
      ),
    createProject: vi.fn().mockResolvedValue(proj),
    updateProject: vi.fn().mockImplementation(async (updated: Project) => {
      proj = JSON.parse(JSON.stringify(updated)) as Project;
    }),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    duplicateProject: vi.fn().mockResolvedValue(proj),
    getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 1024, quotaBytes: 1000000 }),
    getAssetBlob: vi.fn().mockResolvedValue(null),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

describe('TC-29: "Run from cursor" payload carries line + fileId, no preserveState (TASK-route-map-seek)', () => {
  let hotReloadSpy: MockInstance<(payload: HotReloadPayload) => void>;

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    setupTestStore();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    vi.spyOn(window, 'open').mockImplementation(
      () => ({ closed: false, focus: vi.fn(), postMessage: vi.fn() }) as unknown as Window,
    );
    hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');
  });

  afterEach(() => {
    cleanup();
    setupTestStore();
    vi.restoreAllMocks();
  });

  /** Payloads sent by Play or "Run from cursor" (they carry startMode); auto-recompiles do not. */
  function launchPayloads(): HotReloadPayload[] {
    return hotReloadSpy.mock.calls
      .map(([payload]) => payload)
      .filter(payload => payload.startMode !== undefined);
  }

  async function renderStudio(): Promise<void> {
    const project = makeProject();
    render(
      <StudioWorkspacePage
        projectId={PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });
  }

  async function runFromCursor(): Promise<HotReloadPayload> {
    fireEvent.click(screen.getByTestId('btn-header-run-cursor'));
    await waitFor(() => {
      expect(launchPayloads()).toHaveLength(1);
    });
    const payload = launchPayloads()[0];
    if (!payload) throw new Error('no run-from-cursor payload was sent');
    return payload;
  }

  it('TC-29: file-2 shown in Monaco -> payload has line, fileId "file-2", startMode "scene", no preserveState', async () => {
    await renderStudio();
    act(() => {
      useEditorUIStore.getState().selectTab('file-2');
    });
    expect(useEditorUIStore.getState().activeFileId).toBe('file-2');

    const payload = await runFromCursor();

    expect(payload).toHaveProperty('line', 1);
    expect(payload).toHaveProperty('fileId', 'file-2');
    expect(payload).toHaveProperty('startMode', 'scene');
    expect(payload).not.toHaveProperty('preserveState');
    expect(payload).not.toHaveProperty('restart');
  });

  it('TC-29: every tab closed (activeFileId null) -> fileId falls back to the first project file', async () => {
    await renderStudio();
    act(() => {
      useEditorUIStore.getState().selectTab('file-2');
      useEditorUIStore.getState().closeTab('file-1');
      useEditorUIStore.getState().closeTab('file-2');
    });
    expect(useEditorUIStore.getState().openFileIds).toEqual([]);
    expect(useEditorUIStore.getState().activeFileId).toBeNull();

    const payload = await runFromCursor();

    expect(payload).toHaveProperty('line', 1);
    expect(payload).toHaveProperty('fileId', 'file-1');
    expect(payload).toHaveProperty('startMode', 'scene');
    expect(payload).not.toHaveProperty('preserveState');
  });
});

// ============================================================================
// TASK-route-map-ui, Phase G, TC-31 (AC-14, 4.2.6 step 1): "Run from cursor" and the Outline
// "Run to <scene>" button send routeWaypoints only when the scene of the target
// (findSceneAtLine for the cursor, the scene name for the Outline) is the scene selected on the
// Route Map and at least one pin exists. The waypoints are recomputed from a RouteMap built on
// the very program that is sent, so they are checked against instruction indices of
// payload.program.
// ============================================================================

function makeRouteProject(): Project {
  const project = makeProject();
  return {
    ...project,
    id: ROUTE_PROJECT_ID,
    files: [
      {
        id: 'file-1',
        name: 'main.vns',
        order: 0,
        version: 1,
        content: [
          'scene intro {', // 1
          '  "Intro line"', // 2
          '  choice {', // 3
          '    "Left": goto left', // 4
          '    "Right": goto chapter2', // 5
          '  }', // 6
          '}', // 7
          '', // 8
          'scene left {', // 9
          '  "Left line"', // 10
          '  goto chapter2', // 11
          '}', // 12
          '',
        ].join('\n'),
      },
      {
        id: 'file-2',
        name: 'chapter2.vns',
        order: 1,
        version: 1,
        content: 'scene chapter2 {\n  "Chapter two line"\n  end\n}\n',
      },
    ],
  };
}

const ROUTE_PROJECT_ID = 'proj-run-route-waypoints';
const PIN_CHOICE_LEFT: RoutePin = { type: 'edge', edgeId: 'intro|choice|left|0' };
const PIN_SCENE_LEFT: RoutePin = { type: 'scene', scene: 'left' };

/** Index of the CHOICE whose options include `targetScene`, read from the program that was sent. */
function choiceIndexIn(program: Instruction[], targetScene: string): number {
  const index = program.findIndex(
    ins => ins.type === 'CHOICE' && ins.choices.some(c => c.targetScene === targetScene),
  );
  if (index < 0) throw new Error(`CHOICE to ${targetScene} not found in the sent program`);
  return index;
}

function sceneIndexIn(program: Instruction[], name: string): number {
  const index = program.findIndex(ins => ins.type === 'SCENE' && ins.name === name);
  if (index < 0) throw new Error(`SCENE ${name} not found in the sent program`);
  return index;
}

describe('TC-31: route waypoints in "Run from cursor" and Outline "Run to <scene>" (TASK-route-map-ui)', () => {
  let hotReloadSpy: MockInstance<(payload: HotReloadPayload) => void>;

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    setupTestStore();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    vi.spyOn(window, 'open').mockImplementation(
      () => ({ closed: false, focus: vi.fn(), postMessage: vi.fn() }) as unknown as Window,
    );
    hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');
  });

  afterEach(() => {
    cleanup();
    setupTestStore();
    vi.restoreAllMocks();
  });

  function launchPayloads(): HotReloadPayload[] {
    return hotReloadSpy.mock.calls
      .map(([payload]) => payload)
      .filter(payload => payload.startMode !== undefined);
  }

  async function renderRouteStudio(): Promise<void> {
    const project = makeRouteProject();
    render(
      <StudioWorkspacePage
        projectId={ROUTE_PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });
  }

  /** Selects a scene and sets the pins after the project is open (opening a project resets them). */
  let expectedSelection: { scene: string | null; pins: RoutePin[] } = { scene: null, pins: [] };

  function setRouteSelection(selectedScene: string, pins: RoutePin[]): void {
    expectedSelection = { scene: selectedScene, pins };
    act(() => {
      const store = useRouteMapStore.getState();
      store.select(selectedScene);
      store.clearPins();
      for (const pin of pins) store.togglePin(pin);
    });
    expect(useRouteMapStore.getState().selectedScene).toBe(selectedScene);
    expect(useRouteMapStore.getState().pins).toEqual(pins);
  }

  async function waitForLaunch(): Promise<HotReloadPayload> {
    await waitFor(() => {
      expect(launchPayloads()).toHaveLength(1);
    });
    const payload = launchPayloads()[0];
    if (!payload) throw new Error('no launch payload was sent');
    // The compile done by the launch must not have dropped the selection or the pins (AC-12),
    // otherwise the routeWaypoints checks below would test nothing.
    expect(useRouteMapStore.getState().map).not.toBeNull();
    expect(useRouteMapStore.getState().selectedScene).toBe(expectedSelection.scene);
    expect(useRouteMapStore.getState().pins).toEqual(expectedSelection.pins);
    return payload;
  }

  async function runFromCursorOn(fileId: string): Promise<HotReloadPayload> {
    act(() => {
      useEditorUIStore.getState().selectTab(fileId);
    });
    fireEvent.click(screen.getByTestId('btn-header-run-cursor'));
    return waitForLaunch();
  }

  async function runOutlineScene(fileId: string, sceneName: string): Promise<HotReloadPayload> {
    act(() => {
      useEditorUIStore.getState().selectTab(fileId);
    });
    const region = screen.getByRole('region', { name: 'Scene Outline' });
    await waitFor(() => {
      expect(within(region).getByTestId(`outline-row-${sceneName}`)).toBeInTheDocument();
    });
    fireEvent.click(
      within(within(region).getByTestId(`outline-row-${sceneName}`)).getByRole('button', {
        name: /Run/,
      }),
    );
    return waitForLaunch();
  }

  it('TC-31: cursor inside the selected scene with pins -> routeWaypoints match the sent program', async () => {
    await renderRouteStudio();
    // Cursor line 1 of chapter2.vns -> findSceneAtLine gives chapter2.
    setRouteSelection('chapter2', [PIN_CHOICE_LEFT, PIN_SCENE_LEFT]);

    const payload = await runFromCursorOn('file-2');

    expect(payload).toHaveProperty('line', 1);
    expect(payload).toHaveProperty('fileId', 'file-2');
    expect(payload).toHaveProperty('startMode', 'scene');
    const program = payload.program;
    const choiceAt = choiceIndexIn(program, 'left');
    const leftAt = sceneIndexIn(program, 'left');
    expect(payload).toHaveProperty('routeWaypoints', [
      { instructionIndex: choiceAt, optionIndex: 0 },
      { instructionIndex: leftAt },
    ]);
  });

  it('TC-31: cursor in a scene other than the selected one -> no routeWaypoints field', async () => {
    await renderRouteStudio();
    setRouteSelection('left', [PIN_CHOICE_LEFT]);

    const payload = await runFromCursorOn('file-2');

    expect(payload).toHaveProperty('line', 1);
    expect(payload).toHaveProperty('startMode', 'scene');
    expect(payload).not.toHaveProperty('routeWaypoints');
  });

  it('TC-31: cursor inside the selected scene but no pins -> no routeWaypoints field', async () => {
    await renderRouteStudio();
    setRouteSelection('chapter2', []);

    const payload = await runFromCursorOn('file-2');

    expect(payload).toHaveProperty('line', 1);
    expect(payload).not.toHaveProperty('routeWaypoints');
  });

  it('TC-31: Outline "Run to <scene>" on the selected scene with pins -> routeWaypoints match the sent program', async () => {
    await renderRouteStudio();
    setRouteSelection('left', [PIN_CHOICE_LEFT]);

    const payload = await runOutlineScene('file-1', 'left');

    expect(payload).toHaveProperty('scene', 'left');
    expect(payload).toHaveProperty('startMode', 'scene');
    const choiceAt = choiceIndexIn(payload.program, 'left');
    expect(payload.program[choiceAt]?.type).toBe('CHOICE');
    expect(payload).toHaveProperty('routeWaypoints', [
      { instructionIndex: choiceAt, optionIndex: 0 },
    ]);
  });

  it('TC-31: Outline "Run to <scene>" on another scene -> no routeWaypoints field', async () => {
    await renderRouteStudio();
    setRouteSelection('left', [PIN_CHOICE_LEFT]);

    const payload = await runOutlineScene('file-1', 'intro');

    expect(payload).toHaveProperty('scene', 'intro');
    expect(payload).not.toHaveProperty('routeWaypoints');
  });

  it('TC-31: Outline "Run to <scene>" on the selected scene without pins -> no routeWaypoints field', async () => {
    await renderRouteStudio();
    setRouteSelection('left', []);

    const payload = await runOutlineScene('file-1', 'left');

    expect(payload).toHaveProperty('scene', 'left');
    expect(payload).not.toHaveProperty('routeWaypoints');
  });
});

// ============================================================================
// TASK-route-map-ui, Phase G, TC-31b (AC-14, 4.2.6 step 1): the waypoints come from
// compileResult.routeMap of the very compile that is sent. When that compile has no routeMap
// (buildRouteMap throws), the run still happens with its navigation fields, without
// routeWaypoints. Every buildRouteMap call throws in these tests, so the Route Map store never
// gets a map; the selection and pins set by hand stay (apply without a map keeps them).
// ============================================================================

describe('TC-31b: no routeMap in the compile result -> run without routeWaypoints (TASK-route-map-ui)', () => {
  let hotReloadSpy: MockInstance<(payload: HotReloadPayload) => void>;

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    setupTestStore();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    vi.spyOn(window, 'open').mockImplementation(
      () => ({ closed: false, focus: vi.fn(), postMessage: vi.fn() }) as unknown as Window,
    );
    hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');
    routeMapFailure.enabled = true;
  });

  afterEach(() => {
    routeMapFailure.enabled = false;
    cleanup();
    setupTestStore();
    vi.restoreAllMocks();
  });

  function launchPayloads(): HotReloadPayload[] {
    return hotReloadSpy.mock.calls
      .map(([payload]) => payload)
      .filter(payload => payload.startMode !== undefined);
  }

  async function renderRouteStudio(): Promise<void> {
    const project = makeRouteProject();
    render(
      <StudioWorkspacePage
        projectId={ROUTE_PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });
  }

  function setRouteSelection(selectedScene: string, pins: RoutePin[]): void {
    act(() => {
      const store = useRouteMapStore.getState();
      store.select(selectedScene);
      store.clearPins();
      for (const pin of pins) store.togglePin(pin);
    });
  }

  /** The AC-14 conditions hold (target scene selected, pins exist) but no map was ever built. */
  function expectSelectionWithoutMap(selectedScene: string, pins: RoutePin[]): void {
    const state = useRouteMapStore.getState();
    expect(state.map).toBeNull();
    expect(state.selectedScene).toBe(selectedScene);
    expect(state.pins).toEqual(pins);
  }

  async function waitForLaunch(): Promise<HotReloadPayload> {
    await waitFor(() => {
      expect(launchPayloads()).toHaveLength(1);
    });
    const payload = launchPayloads()[0];
    if (!payload) throw new Error('no launch payload was sent');
    return payload;
  }

  it('TC-31b: "Run from cursor" in the selected scene with pins, buildRouteMap throws -> line/fileId sent, no routeWaypoints', async () => {
    await renderRouteStudio();
    setRouteSelection('chapter2', [PIN_CHOICE_LEFT, PIN_SCENE_LEFT]);
    act(() => {
      useEditorUIStore.getState().selectTab('file-2');
    });
    expectSelectionWithoutMap('chapter2', [PIN_CHOICE_LEFT, PIN_SCENE_LEFT]);

    fireEvent.click(screen.getByTestId('btn-header-run-cursor'));
    const payload = await waitForLaunch();

    expect(payload).toHaveProperty('line', 1);
    expect(payload).toHaveProperty('fileId', 'file-2');
    expect(payload).toHaveProperty('startMode', 'scene');
    expect(payload).not.toHaveProperty('routeWaypoints');
    expectSelectionWithoutMap('chapter2', [PIN_CHOICE_LEFT, PIN_SCENE_LEFT]);
  });

  it('TC-31b: Outline "Run to <scene>" on the selected scene with pins, buildRouteMap throws -> scene sent, no routeWaypoints', async () => {
    await renderRouteStudio();
    setRouteSelection('left', [PIN_CHOICE_LEFT]);
    act(() => {
      useEditorUIStore.getState().selectTab('file-1');
    });
    expectSelectionWithoutMap('left', [PIN_CHOICE_LEFT]);

    const region = screen.getByRole('region', { name: 'Scene Outline' });
    await waitFor(() => {
      expect(within(region).getByTestId('outline-row-left')).toBeInTheDocument();
    });
    fireEvent.click(
      within(within(region).getByTestId('outline-row-left')).getByRole('button', {
        name: /Run/,
      }),
    );
    const payload = await waitForLaunch();

    expect(payload).toHaveProperty('scene', 'left');
    expect(payload).toHaveProperty('startMode', 'scene');
    expect(payload).not.toHaveProperty('routeWaypoints');
    expectSelectionWithoutMap('left', [PIN_CHOICE_LEFT]);
  });
});

// ============================================================================
// TASK-route-map-ui, Phase I2, TC-38 (AC-14): "Run to Scene" in the Route Map inspector runs to
// the selected scene (payload `scene`) and sends the waypoints of the pins, computed from the
// route map of the very program that is sent.
// ============================================================================

describe('TC-38: Route Map "Run to Scene" sends the selected scene and the pin waypoints (TASK-route-map-ui)', () => {
  let hotReloadSpy: MockInstance<(payload: HotReloadPayload) => void>;

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: 1920,
      configurable: true,
      writable: true,
    });
    setupTestStore();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    vi.spyOn(window, 'open').mockImplementation(
      () => ({ closed: false, focus: vi.fn(), postMessage: vi.fn() }) as unknown as Window,
    );
    hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');
  });

  afterEach(() => {
    cleanup();
    setupTestStore();
    vi.restoreAllMocks();
  });

  function launchPayloads(): HotReloadPayload[] {
    return hotReloadSpy.mock.calls
      .map(([payload]) => payload)
      .filter(payload => payload.startMode !== undefined);
  }

  async function openRouteMap(): Promise<HTMLElement> {
    const project = makeRouteProject();
    render(
      <StudioWorkspacePage
        projectId={ROUTE_PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });
    const modes = screen.getByRole('group', { name: 'Workspace layout mode' });
    fireEvent.click(within(modes).getByRole('button', { name: 'Route Map' }));
    const pane = await screen.findByTestId('route-map-pane');
    await waitFor(() => {
      expect(pane.querySelector('[data-scene="left"]')).not.toBeNull();
    });
    return pane;
  }

  it('TC-38: Run to Scene with a pin -> payload scene = selected scene, routeWaypoints = toRouteWaypoints(map, pins)', async () => {
    const pane = await openRouteMap();

    const left = pane.querySelector<HTMLElement>('[data-scene="left"]');
    if (!left) throw new Error('no left node');
    fireEvent.click(left);
    expect(useRouteMapStore.getState().selectedScene).toBe('left');
    act(() => {
      useRouteMapStore.getState().togglePin(PIN_CHOICE_LEFT);
    });
    expect(useRouteMapStore.getState().pins).toEqual([PIN_CHOICE_LEFT]);

    fireEvent.click(within(pane).getByRole('button', { name: 'Run to Scene' }));

    await waitFor(() => {
      expect(launchPayloads()).toHaveLength(1);
    });
    const payload = launchPayloads()[0];
    if (!payload) throw new Error('no launch payload was sent');

    expect(payload).toHaveProperty('scene', 'left');
    expect(payload).toHaveProperty('startMode', 'scene');
    const expected = toRouteWaypoints(buildRouteMap(payload.program), [PIN_CHOICE_LEFT]);
    expect(expected).toEqual([
      { instructionIndex: choiceIndexIn(payload.program, 'left'), optionIndex: 0 },
    ]);
    expect(payload).toHaveProperty('routeWaypoints', expected);
    // The launch compile kept the selection and the pin (AC-12).
    expect(useRouteMapStore.getState().selectedScene).toBe('left');
    expect(useRouteMapStore.getState().pins).toEqual([PIN_CHOICE_LEFT]);
  });
});
