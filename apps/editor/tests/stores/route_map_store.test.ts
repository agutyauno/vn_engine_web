// @vitest-environment jsdom
// apps/editor/tests/stores/route_map_store.test.ts
// Task: docs/tasks/TASK-route-map-ui.md, Phase F2 (store and project sync).
// AC-07 (status ready/stale/empty, layout object kept while the structure key is unchanged),
// AC-07a (entryScene change recompiles at once), AC-07b (store side), AC-11 (pins and selection
// cleared on open/close project), AC-12 (pin reconciliation + toast), 4.1 (routeMapStore, RoutePin),
// 4.2.3 steps 2-4. TC-29, TC-29b (store part).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type {
  Instruction,
  Project,
  RouteMap,
  RouteMapEdge,
  RouteMapNode,
} from '@vn-engine/shared-types';
import { useRouteMapStore, type RoutePin } from '../../src/core/stores/routeMapStore';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { useToastStore } from '../../src/core/stores/toastStore';
import { useCompilerPipeline } from '../../src/hooks/useCompilerPipeline';
import { layoutRouteMap, type RouteLayout } from '../../src/core/services/routeLayout';
import type { CompileOutput, CompilerService } from '../../src/core/services/compilerService';
import type { PreviewBridge } from '../../src/core/services/previewBridge';
import { setupTestStore } from '../testStoreHelpers';

// ---------------------------------------------------------------------------
// Fixtures: hand-built route maps.
// Base map: start --choice "Go on"--> middle, start --choice "Leave"--> ending,
//           middle --goto--> ending.
// ---------------------------------------------------------------------------

function node(name: string, line: number, sceneIndex: number, isEntry = false): RouteMapNode {
  return {
    name,
    displayName: name,
    fileId: 'file-main',
    line,
    sceneIndex,
    isEntry,
    hasEnd: name === 'ending',
    reachable: true,
  };
}

function choiceEdge(to: string, label: string, optionIndex: number): RouteMapEdge {
  return {
    id: `start|choice|${to}|0`,
    from: 'start',
    to,
    kind: 'choice',
    label,
    branchCost: 1,
    sourceIndex: 2,
    optionIndex,
    action: 'goto',
    pinnable: true,
  };
}

const GOTO_MIDDLE_ENDING: RouteMapEdge = {
  id: 'middle|goto|ending|0',
  from: 'middle',
  to: 'ending',
  kind: 'goto',
  branchCost: 0,
  sourceIndex: 6,
  pinnable: true,
};

const EDGE_START_MIDDLE = 'start|choice|middle|0';
const EDGE_START_ENDING = 'start|choice|ending|0';

/** `lineShift` moves middle/ending down; `labelSuffix` changes choice labels. Structure stays the same. */
function baseMap(lineShift = 0, labelSuffix = ''): RouteMap {
  return {
    entryScene: 'start',
    nodes: [
      node('start', 1, 0, true),
      node('middle', 8 + lineShift, 5),
      node('ending', 14 + lineShift, 9),
    ],
    edges: [
      choiceEdge('middle', `Go on${labelSuffix}`, 0),
      choiceEdge('ending', `Leave${labelSuffix}`, 1),
      GOTO_MIDDLE_ENDING,
    ],
  };
}

/** The "Leave" choice is gone (edge start|choice|ending|0 removed); all scenes remain. */
function mapWithoutLeaveChoice(): RouteMap {
  return {
    entryScene: 'start',
    nodes: [node('start', 1, 0, true), node('middle', 8, 4), node('ending', 13, 8)],
    edges: [choiceEdge('middle', 'Go on', 0), GOTO_MIDDLE_ENDING],
  };
}

/** Scene `ending` and every edge to it are gone. */
function mapWithoutEnding(): RouteMap {
  return {
    entryScene: 'start',
    nodes: [node('start', 1, 0, true), node('middle', 8, 4)],
    edges: [choiceEdge('middle', 'Go on', 0)],
  };
}

const PROGRAM: Instruction[] = [{ type: 'SCENE', name: 'start' } as unknown as Instruction];

function okOutput(routeMap: RouteMap, routeLayout: RouteLayout, requestId = 1): CompileOutput {
  return {
    requestId,
    success: true,
    bytecode: PROGRAM,
    diagnostics: [],
    routeMap,
    routeLayout,
  };
}

function failedOutput(requestId = 1): CompileOutput {
  return { requestId, success: false, bytecode: undefined, diagnostics: [] };
}

/** Compile succeeded but building the route map threw (AC-07b): no routeMap/routeLayout. */
function okOutputWithoutRoute(requestId = 1): CompileOutput {
  return { requestId, success: true, bytecode: PROGRAM, diagnostics: [] };
}

function applyMap(map: RouteMap): RouteLayout {
  const layout = layoutRouteMap(map);
  useRouteMapStore.getState().apply(okOutput(map, layout));
  return layout;
}

const scenePin = (scene: string): RoutePin => ({ type: 'scene', scene });
const edgePin = (edgeId: string): RoutePin => ({ type: 'edge', edgeId });

function toastMessages(): string[] {
  return useToastStore.getState().toasts.map(t => t.message);
}

function makeProject(id: string, entryScene = 'start'): Project {
  return {
    id,
    title: `Project ${id}`,
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    entryScene,
    files: [
      {
        id: 'file-main',
        name: 'main.vns',
        content: 'scene start {\n  "Hello"\n}\n',
        order: 0,
        version: 1,
      },
    ],
    assets: [],
    variables: [],
    uiScreens: [],
    customScripts: [],
  };
}

function seedPinsAndSelection(): void {
  applyMap(baseMap());
  const store = useRouteMapStore.getState();
  store.togglePin(scenePin('middle'));
  store.togglePin(edgePin(EDGE_START_ENDING));
  store.select('ending');
  expect(useRouteMapStore.getState().pins).toHaveLength(2);
  expect(useRouteMapStore.getState().selectedScene).toBe('ending');
}

function expectRouteStateCleared(): void {
  const state = useRouteMapStore.getState();
  expect(state.pins).toEqual([]);
  expect(state.selectedScene).toBeNull();
  expect(state.map ?? null).toBeNull();
  expect(state.layout ?? null).toBeNull();
  expect(state.status).toBe('empty');
}

beforeEach(() => {
  setupTestStore();
  useRouteMapStore.getState().reset();
  useToastStore.setState({ toasts: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ===========================================================================
// TC-29: routeMapStore.apply status and layout identity (AC-07).
// ===========================================================================
describe('TC-29: routeMapStore.apply status and layout', () => {
  it('TC-29: starts empty; a failed compile with no map ever applied stays empty', () => {
    expect(useRouteMapStore.getState().status).toBe('empty');

    useRouteMapStore.getState().apply(failedOutput());

    const state = useRouteMapStore.getState();
    expect(state.status).toBe('empty');
    expect(state.map ?? null).toBeNull();
    expect(state.layout ?? null).toBeNull();
  });

  it('TC-29: an output with a route map makes the store ready with that map and layout', () => {
    const map = baseMap();
    const layout = layoutRouteMap(map);

    useRouteMapStore.getState().apply(okOutput(map, layout));

    const state = useRouteMapStore.getState();
    expect(state.status).toBe('ready');
    expect(state.map).toBe(map);
    expect(state.layout).toBe(layout);
  });

  it('TC-29: an output without a map after a successful one is stale and keeps the old map and layout', () => {
    const map = baseMap();
    const layout = applyMap(map);

    useRouteMapStore.getState().apply(failedOutput(2));

    const state = useRouteMapStore.getState();
    expect(state.status).toBe('stale');
    expect(state.map).toBe(map);
    expect(state.layout).toBe(layout);

    const next = baseMap(1);
    const nextLayout = layoutRouteMap(next);
    useRouteMapStore.getState().apply(okOutput(next, nextLayout, 3));
    expect(useRouteMapStore.getState().status).toBe('ready');
    expect(useRouteMapStore.getState().map).toBe(next);
  });

  it('TC-29: same structure key with a copied layout keeps the first layout object; the map is the new one', () => {
    const first = baseMap();
    const firstLayout = layoutRouteMap(first);
    useRouteMapStore.getState().apply(okOutput(first, firstLayout, 1));

    // Same structure, new lines and labels; the layout arrives as a copy (postMessage clone).
    const second = baseMap(2, '!');
    const copiedLayout = structuredClone(firstLayout);
    expect(copiedLayout).not.toBe(firstLayout);
    useRouteMapStore.getState().apply(okOutput(second, copiedLayout, 2));

    const state = useRouteMapStore.getState();
    expect(state.status).toBe('ready');
    expect(state.layout).toBe(firstLayout);
    expect(state.map).toBe(second);
    expect(state.map?.nodes.find(n => n.name === 'middle')?.line).toBe(10);
  });

  it('TC-29: a different structure key replaces the layout', () => {
    const firstLayout = applyMap(baseMap());

    const changed = mapWithoutLeaveChoice();
    const changedLayout = layoutRouteMap(changed);
    useRouteMapStore.getState().apply(okOutput(changed, changedLayout, 2));

    const state = useRouteMapStore.getState();
    expect(state.layout).toBe(changedLayout);
    expect(state.layout).not.toBe(firstLayout);
    expect(state.map).toBe(changed);
  });

  it('TC-29: a different entryScene with the same nodes and edges replaces the layout', () => {
    const firstLayout = applyMap(baseMap());

    const reentered: RouteMap = { ...baseMap(), entryScene: 'middle' };
    const reenteredLayout = layoutRouteMap(reentered);
    useRouteMapStore.getState().apply(okOutput(reentered, reenteredLayout, 2));

    expect(useRouteMapStore.getState().layout).toBe(reenteredLayout);
    expect(useRouteMapStore.getState().layout).not.toBe(firstLayout);
  });
});

// ===========================================================================
// TC-29: pins and selection after a new map (AC-12).
// ===========================================================================
describe('TC-29: pins and selection are reconciled when a new map is applied', () => {
  it('TC-29: an edge pin whose id is gone is dropped, the rest keep their order, one toast is shown', () => {
    applyMap(baseMap());
    const store = useRouteMapStore.getState();
    store.togglePin(edgePin(EDGE_START_MIDDLE));
    store.togglePin(edgePin(EDGE_START_ENDING));
    store.togglePin(scenePin('middle'));
    expect(useRouteMapStore.getState().pins).toEqual([
      edgePin(EDGE_START_MIDDLE),
      edgePin(EDGE_START_ENDING),
      scenePin('middle'),
    ]);

    applyMap(mapWithoutLeaveChoice());

    expect(useRouteMapStore.getState().pins).toEqual([
      edgePin(EDGE_START_MIDDLE),
      scenePin('middle'),
    ]);
    expect(toastMessages()).toContain('1 pinned step(s) removed because the script changed.');
  });

  it('TC-29: a scene pin whose scene is gone and an edge pin to it are dropped; the toast counts both', () => {
    applyMap(baseMap());
    const store = useRouteMapStore.getState();
    store.togglePin(scenePin('ending'));
    store.togglePin(scenePin('middle'));
    store.togglePin(edgePin(EDGE_START_ENDING));
    store.togglePin(scenePin('start'));

    applyMap(mapWithoutEnding());

    expect(useRouteMapStore.getState().pins).toEqual([scenePin('middle'), scenePin('start')]);
    expect(toastMessages()).toContain('2 pinned step(s) removed because the script changed.');
  });

  it('TC-29: no toast when every pin survives', () => {
    applyMap(baseMap());
    const store = useRouteMapStore.getState();
    store.togglePin(scenePin('middle'));
    store.togglePin(edgePin(EDGE_START_ENDING));

    applyMap(baseMap(3, ' (edited)'));

    expect(useRouteMapStore.getState().pins).toEqual([
      scenePin('middle'),
      edgePin(EDGE_START_ENDING),
    ]);
    expect(toastMessages().some(m => m.includes('pinned step(s) removed'))).toBe(false);
  });

  it('TC-29: the selected scene is cleared when it is gone, kept when it remains', () => {
    applyMap(baseMap());
    useRouteMapStore.getState().select('middle');

    applyMap(mapWithoutEnding());
    expect(useRouteMapStore.getState().selectedScene).toBe('middle');

    applyMap(baseMap());
    useRouteMapStore.getState().select('ending');
    applyMap(mapWithoutEnding());
    expect(useRouteMapStore.getState().selectedScene).toBeNull();
  });

  it('TC-29: an output without a map keeps pins and selection (nothing to reconcile against)', () => {
    seedPinsAndSelection();

    useRouteMapStore.getState().apply(failedOutput(2));

    expect(useRouteMapStore.getState().pins).toEqual([
      scenePin('middle'),
      edgePin(EDGE_START_ENDING),
    ]);
    expect(useRouteMapStore.getState().selectedScene).toBe('ending');
    expect(toastMessages().some(m => m.includes('pinned step(s) removed'))).toBe(false);
  });

  it('TC-29: reset() clears pins, selection and map', () => {
    seedPinsAndSelection();

    useRouteMapStore.getState().reset();

    expectRouteStateCleared();
  });
});

// ===========================================================================
// TC-29b (store part): a successful compile without route fields (AC-07b).
// ===========================================================================
describe('TC-29b: routeMapStore.apply with a successful compile that has no route map', () => {
  it('TC-29b: status becomes stale and the old map and layout are kept', () => {
    const map = baseMap();
    const layout = applyMap(map);

    useRouteMapStore.getState().apply(okOutputWithoutRoute(2));

    const state = useRouteMapStore.getState();
    expect(state.status).toBe('stale');
    expect(state.map).toBe(map);
    expect(state.layout).toBe(layout);
  });

  it('TC-29b: with no map ever applied the status stays empty', () => {
    useRouteMapStore.getState().apply(okOutputWithoutRoute(1));

    expect(useRouteMapStore.getState().status).toBe('empty');
  });
});

// ===========================================================================
// TC-29: opening or closing a project clears pins, selection and map (AC-11, 4.2.3 step 3).
// ===========================================================================
describe('TC-29: projectStore open/close resets the route map store', () => {
  it('TC-29: initProject with another project clears pins, selection and map', () => {
    useProjectStore.getState().initProject(makeProject('proj-a'));
    seedPinsAndSelection();

    useProjectStore.getState().initProject(makeProject('proj-b'));

    expectRouteStateCleared();
  });

  it('TC-29: initProject with the same id as the open project (reopen after Back to Hub) still clears', () => {
    const project = makeProject('proj-a');
    useProjectStore.getState().initProject(project);
    seedPinsAndSelection();

    useProjectStore.getState().initProject({ ...project });

    expectRouteStateCleared();
  });

  it('TC-29: clearProject clears pins, selection and map', () => {
    useProjectStore.getState().initProject(makeProject('proj-a'));
    seedPinsAndSelection();

    useProjectStore.getState().clearProject();

    expectRouteStateCleared();
  });
});

// ===========================================================================
// TC-29: useCompilerPipeline follows project.entryScene (AC-07a, 4.2.3 steps 2 and 4).
// ===========================================================================
describe('TC-29: useCompilerPipeline and the route map', () => {
  let compile: ReturnType<typeof vi.fn>;
  let compilerService: CompilerService;
  let previewBridge: PreviewBridge;
  let requestId: number;

  beforeEach(() => {
    requestId = 0;
    const map = baseMap();
    const layout = layoutRouteMap(map);
    compile = vi.fn().mockImplementation(() => {
      requestId += 1;
      return Promise.resolve(okOutput(map, layout, requestId));
    });
    compilerService = {
      compile,
      terminate: vi.fn(),
      getLatestRequestId: vi.fn(() => requestId),
    } as unknown as CompilerService;
    previewBridge = {
      hotReload: vi.fn(),
      sendVariable: vi.fn(),
      handleMessage: vi.fn(),
      dispose: vi.fn(),
    } as unknown as PreviewBridge;
  });

  function renderPipeline(): void {
    renderHook(() =>
      useCompilerPipeline({
        compilerService,
        previewBridge,
        // Long debounce: an immediate recompile cannot come from the debounced files path.
        debounceMs: 60_000,
      }),
    );
  }

  it('TC-29: the first compile passes project.entryScene to compile()', async () => {
    useProjectStore.getState().initProject(makeProject('proj-entry', 'start'));
    renderPipeline();

    await waitFor(() => expect(compile).toHaveBeenCalledTimes(1));
    expect(compile.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ entryScene: 'start' }));
  });

  it('TC-29: changing only project.entryScene recompiles at once with the new entryScene', async () => {
    const project = makeProject('proj-entry', 'start');
    useProjectStore.getState().initProject(project);
    renderPipeline();
    await waitFor(() => expect(compile).toHaveBeenCalledTimes(1));

    act(() => {
      useProjectStore.setState({ project: { ...project, entryScene: 'chapter2.vns' } });
    });

    await waitFor(() => expect(compile).toHaveBeenCalledTimes(2));
    expect(compile.mock.calls[1]?.[0]).toBe(project.files);
    expect(compile.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({ entryScene: 'chapter2.vns' }),
    );
  });

  it('TC-29: a pipeline compile with a route map reaches routeMapStore', async () => {
    useProjectStore.getState().initProject(makeProject('proj-entry', 'start'));
    renderPipeline();

    await waitFor(() => expect(useRouteMapStore.getState().status).toBe('ready'));
    expect(useRouteMapStore.getState().map?.entryScene).toBe('start');
  });
});
