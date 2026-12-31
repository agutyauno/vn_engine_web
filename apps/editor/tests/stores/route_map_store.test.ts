// @vitest-environment jsdom
// apps/editor/tests/stores/route_map_store.test.ts
// Task: docs/tasks/TASK-route-map-elk-layout.md, Phase 1 (store part of TC-12..TC-17):
// apply() takes only { routeMap }, the layout arrives later through the layout queue.
// AC-12 (same key), AC-13 (different key), AC-14 (newest map wins), AC-15 (reset),
// AC-16 (failed compile while waiting), AC-17 (layout failure).
// TC-29 and TC-29b come from TASK-route-map-ui (status, pins and selection, open/close project,
// entryScene recompile) and keep their IDs; they now wait for the layout.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type {
  Instruction,
  Project,
  RouteMap,
  RouteMapEdge,
  RouteMapNode,
} from '@vn-engine/shared-types';
import {
  useRouteMapStore,
  type RouteMapStoreState,
  type RoutePin,
} from '../../src/core/stores/routeMapStore';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { useToastStore } from '../../src/core/stores/toastStore';
import { useCompilerPipeline } from '../../src/hooks/useCompilerPipeline';
import { layoutRouteMap, type RouteLayout } from '../../src/core/services/routeLayout';
import type { CompileOutput, CompilerService } from '../../src/core/services/compilerService';
import type { PreviewBridge } from '../../src/core/services/previewBridge';
import { setupTestStore } from '../testStoreHelpers';

// layoutRouteMap stays real; the mock counts calls and lets TC-17 make one call throw.
vi.mock('../../src/core/services/routeLayout', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/core/services/routeLayout')>();
  return { ...actual, layoutRouteMap: vi.fn(actual.layoutRouteMap) };
});
const layoutMock = vi.mocked(layoutRouteMap);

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

function okOutput(routeMap: RouteMap, requestId = 1): CompileOutput {
  return {
    requestId,
    success: true,
    bytecode: PROGRAM,
    diagnostics: [],
    routeMap,
  };
}

function failedOutput(requestId = 1): CompileOutput {
  return { requestId, success: false, bytecode: undefined, diagnostics: [] };
}

/** Compile succeeded but building the route map threw (AC-07b): no routeMap. */
function okOutputWithoutRoute(requestId = 1): CompileOutput {
  return { requestId, success: true, bytecode: PROGRAM, diagnostics: [] };
}

function apply(map: RouteMap): void {
  useRouteMapStore.getState().apply({ routeMap: map });
}

/** Waits until every layout that was started, and any layout started after it, has been handled. */
async function settleLayouts(): Promise<void> {
  let seen = -1;
  while (seen !== layoutMock.mock.calls.length) {
    seen = layoutMock.mock.calls.length;
    await Promise.allSettled(layoutMock.mock.results.map(result => result.value as unknown));
    await new Promise<void>(resolve => {
      setTimeout(resolve, 0);
    });
  }
}

/** Applies `map`, waits for its layout and returns the layout object the store now shows. */
async function applyMap(map: RouteMap): Promise<RouteLayout> {
  apply(map);
  await settleLayouts();
  const { map: shownMap, layout } = useRouteMapStore.getState();
  expect(shownMap).toBe(map);
  if (!layout) throw new Error('the store has no layout after apply() settled');
  return layout;
}

function laidOutMaps(): RouteMap[] {
  return layoutMock.mock.calls.map(([map]) => map);
}

type DiagramState = Pick<
  RouteMapStoreState,
  'map' | 'layout' | 'status' | 'pins' | 'selectedScene'
>;

/** Records the diagram state after every store update that changed one of its fields. */
function recordDiagramChanges(): DiagramState[] {
  const changes: DiagramState[] = [];
  const unsubscribe = useRouteMapStore.subscribe((state, prev) => {
    if (
      state.map !== prev.map ||
      state.layout !== prev.layout ||
      state.status !== prev.status ||
      state.pins !== prev.pins ||
      state.selectedScene !== prev.selectedScene
    ) {
      const { map, layout, status, pins, selectedScene } = state;
      changes.push({ map, layout, status, pins, selectedScene });
    }
  });
  subscriptions.push(unsubscribe);
  return changes;
}

const subscriptions: Array<() => void> = [];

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

async function seedPinsAndSelection(): Promise<void> {
  await applyMap(baseMap());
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
  // Back to the real function, with no calls and no leftover one-time implementation.
  layoutMock.mockReset();
});

afterEach(() => {
  for (const unsubscribe of subscriptions.splice(0)) unsubscribe();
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

  it('TC-29: an output with a route map makes the store ready with that map and its layout', async () => {
    const map = baseMap();

    useRouteMapStore.getState().apply(okOutput(map));
    await settleLayouts();

    const state = useRouteMapStore.getState();
    expect(state.status).toBe('ready');
    expect(state.map).toBe(map);
    expect(Object.keys(state.layout?.nodes ?? {}).sort()).toEqual(['ending', 'middle', 'start']);
    expect(state.layout).toBe(await layoutMock.mock.results[0]?.value);
  });

  it('TC-29: an output without a map after a successful one is stale and keeps the old map and layout', async () => {
    const map = baseMap();
    const layout = await applyMap(map);

    useRouteMapStore.getState().apply(failedOutput(2));

    const state = useRouteMapStore.getState();
    expect(state.status).toBe('stale');
    expect(state.map).toBe(map);
    expect(state.layout).toBe(layout);

    const next = baseMap(1);
    await applyMap(next);
    expect(useRouteMapStore.getState().status).toBe('ready');
    expect(useRouteMapStore.getState().map).toBe(next);
  });

  it('TC-29: a different entryScene with the same nodes and edges replaces the layout', async () => {
    const firstLayout = await applyMap(baseMap());

    const reentered: RouteMap = { ...baseMap(), entryScene: 'middle' };
    const reenteredLayout = await applyMap(reentered);

    expect(reenteredLayout).not.toBe(firstLayout);
    expect(laidOutMaps()[1]).toBe(reentered);
    expect(layoutMock).toHaveBeenCalledTimes(2);
  });
});

// ===========================================================================
// TC-12: a map with the same structure key as the one on screen (AC-12).
// ===========================================================================
describe('TC-12: a map with the structure key on screen is applied at once', () => {
  it('TC-12: the map is replaced synchronously, the layout object is kept and nothing is laid out', async () => {
    const firstLayout = await applyMap(baseMap());
    layoutMock.mockClear();

    const second = baseMap(2, '!');
    const changes = recordDiagramChanges();
    apply(second);

    const state = useRouteMapStore.getState();
    expect(state.map).toBe(second);
    expect(state.map?.nodes.find(n => n.name === 'middle')?.line).toBe(10);
    expect(state.layout).toBe(firstLayout);
    expect(state.status).toBe('ready');

    await settleLayouts();
    expect(layoutMock).not.toHaveBeenCalled();
    expect(changes).toHaveLength(1);
    expect(useRouteMapStore.getState().layout).toBe(firstLayout);
  });

  it('TC-12: after a failed compile, the same key brings a stale diagram back to ready at once', async () => {
    const firstLayout = await applyMap(baseMap());
    useRouteMapStore.getState().apply(failedOutput(2));
    expect(useRouteMapStore.getState().status).toBe('stale');
    layoutMock.mockClear();

    const second = baseMap(1);
    apply(second);

    expect(useRouteMapStore.getState().status).toBe('ready');
    expect(useRouteMapStore.getState().map).toBe(second);
    expect(useRouteMapStore.getState().layout).toBe(firstLayout);
    await settleLayouts();
    expect(layoutMock).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// TC-13: a map with another structure key (AC-13).
// ===========================================================================
describe('TC-13: a map with another structure key is shown when its layout is ready', () => {
  it('TC-13: the old diagram stays until then; map, layout, pins and selection change in one update, then the toast', async () => {
    await seedPinsAndSelection();
    const before = useRouteMapStore.getState();
    const changes = recordDiagramChanges();
    const mapsAtToast: Array<RouteMap | null> = [];
    subscriptions.push(
      useToastStore.subscribe(() => {
        mapsAtToast.push(useRouteMapStore.getState().map);
      }),
    );

    const next = mapWithoutEnding();
    apply(next);

    const waiting = useRouteMapStore.getState();
    expect(waiting.map).toBe(before.map);
    expect(waiting.layout).toBe(before.layout);
    expect(waiting.pins).toBe(before.pins);
    expect(waiting.selectedScene).toBe('ending');
    expect(waiting.status).toBe('ready');
    expect(changes).toHaveLength(0);
    expect(toastMessages()).toEqual([]);

    await settleLayouts();

    expect(changes).toHaveLength(1);
    expect(changes[0]?.map).toBe(next);
    expect(changes[0]?.layout).not.toBe(before.layout);
    expect(Object.keys(changes[0]?.layout?.nodes ?? {}).sort()).toEqual(['middle', 'start']);
    expect(changes[0]?.status).toBe('ready');
    expect(changes[0]?.pins).toEqual([scenePin('middle')]);
    expect(changes[0]?.selectedScene).toBeNull();
    expect(toastMessages()).toEqual(['1 pinned step(s) removed because the script changed.']);
    expect(mapsAtToast).toEqual([next]);
  });

  it('TC-13: pins and selection the user changes while waiting are the ones reconciled', async () => {
    await applyMap(baseMap());
    const store = useRouteMapStore.getState();
    store.togglePin(scenePin('middle'));

    apply(mapWithoutEnding());
    store.togglePin(scenePin('middle')); // unpinned while waiting: must not come back
    store.togglePin(scenePin('ending'));
    store.togglePin(scenePin('start'));
    store.select('ending');
    expect(useRouteMapStore.getState().pins).toEqual([scenePin('ending'), scenePin('start')]);

    await settleLayouts();

    expect(useRouteMapStore.getState().pins).toEqual([scenePin('start')]);
    expect(useRouteMapStore.getState().selectedScene).toBeNull();
    expect(toastMessages()).toEqual(['1 pinned step(s) removed because the script changed.']);
  });

  it('TC-13: the first map of a project leaves the store empty until its layout is ready', async () => {
    const changes = recordDiagramChanges();
    const map = baseMap();

    apply(map);
    expectRouteStateCleared();

    await settleLayouts();
    expect(changes).toHaveLength(1);
    expect(changes[0]?.map).toBe(map);
    expect(changes[0]?.layout).not.toBeNull();
    expect(changes[0]?.status).toBe('ready');
  });
});

// ===========================================================================
// TC-14 (store part): only the newest map is shown (AC-14).
// ===========================================================================
describe('TC-14: maps arriving while a layout is pending', () => {
  it('TC-14: for A, B, C in a row, A then C are laid out and only C is shown', async () => {
    const changes = recordDiagramChanges();
    const a = baseMap();
    const b = mapWithoutLeaveChoice();
    const c = mapWithoutEnding();

    apply(a);
    apply(b);
    apply(c);
    await settleLayouts();

    const laidOut = laidOutMaps();
    expect(laidOut).toHaveLength(2);
    expect(laidOut[0]).toBe(a);
    expect(laidOut[1]).toBe(c);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.map).toBe(c);
    expect(changes[0]?.layout).toBe(await layoutMock.mock.results[1]?.value);
    expect(changes[0]?.status).toBe('ready');
  });

  it('TC-14: a newer map with the key being laid out is shown with that layout, laid out once', async () => {
    const changes = recordDiagramChanges();
    const newer = baseMap(2, '!');

    apply(baseMap());
    apply(newer);
    await settleLayouts();

    expect(layoutMock).toHaveBeenCalledTimes(1);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.map).toBe(newer);
    expect(changes[0]?.layout).toBe(await layoutMock.mock.results[0]?.value);
  });

  it('TC-14: going back to the key on screen drops the running and the waiting map', async () => {
    const shownLayout = await applyMap(baseMap());
    useRouteMapStore.getState().togglePin(scenePin('ending'));
    const waiting = mapWithoutEnding();
    const back = baseMap(1);

    apply(mapWithoutLeaveChoice());
    apply(waiting);
    const changes = recordDiagramChanges();
    apply(back);

    expect(useRouteMapStore.getState().map).toBe(back);
    expect(useRouteMapStore.getState().layout).toBe(shownLayout);
    expect(useRouteMapStore.getState().status).toBe('ready');

    await settleLayouts();

    expect(changes).toHaveLength(1);
    expect(useRouteMapStore.getState().map).toBe(back);
    expect(useRouteMapStore.getState().layout).toBe(shownLayout);
    expect(useRouteMapStore.getState().status).toBe('ready');
    expect(useRouteMapStore.getState().pins).toEqual([scenePin('ending')]);
    expect(laidOutMaps().includes(waiting)).toBe(false);
    expect(toastMessages()).toEqual([]);
  });
});

// ===========================================================================
// TC-15: reset() while a layout is pending (AC-15).
// ===========================================================================
describe('TC-15: reset() while a layout is pending', () => {
  it('TC-15: a late result does not change the store', async () => {
    await applyMap(baseMap());
    apply(mapWithoutLeaveChoice());
    apply(mapWithoutEnding());

    useRouteMapStore.getState().reset();
    expectRouteStateCleared();
    const changes = recordDiagramChanges();
    await settleLayouts();

    expect(changes).toHaveLength(0);
    expectRouteStateCleared();
  });

  it('TC-15: the next project is laid out normally and is ready, even after a failed compile before reset()', async () => {
    await applyMap(baseMap());
    apply(mapWithoutLeaveChoice());
    useRouteMapStore.getState().apply(failedOutput(2));
    useRouteMapStore.getState().reset();

    const changes = recordDiagramChanges();
    const next = mapWithoutEnding();
    apply(next);
    expectRouteStateCleared();
    await settleLayouts();

    expect(changes).toHaveLength(1);
    expect(changes[0]?.map).toBe(next);
    expect(Object.keys(changes[0]?.layout?.nodes ?? {}).sort()).toEqual(['middle', 'start']);
    expect(changes[0]?.status).toBe('ready');
  });

  it('TC-15: a next project with the key still being laid out shows its own map, ready', async () => {
    apply(baseMap());
    useRouteMapStore.getState().apply(failedOutput(2));
    useRouteMapStore.getState().reset();

    const next = baseMap(4);
    await applyMap(next);

    expect(useRouteMapStore.getState().map).toBe(next);
    expect(useRouteMapStore.getState().status).toBe('ready');
  });
});

// ===========================================================================
// TC-16: a failed compile while a layout is pending (AC-16).
// ===========================================================================
describe('TC-16: a failed compile while a layout is pending', () => {
  it('TC-16: with a diagram on screen: stale at once, the new diagram arrives stale, a good compile makes it ready', async () => {
    const shown = baseMap();
    const shownLayout = await applyMap(shown);

    const next = mapWithoutEnding();
    apply(next);
    useRouteMapStore.getState().apply(failedOutput(3));
    expect(useRouteMapStore.getState().status).toBe('stale');
    expect(useRouteMapStore.getState().map).toBe(shown);
    expect(useRouteMapStore.getState().layout).toBe(shownLayout);

    await settleLayouts();
    const nextLayout = useRouteMapStore.getState().layout;
    expect(useRouteMapStore.getState().map).toBe(next);
    expect(nextLayout).toBe(await layoutMock.mock.results[1]?.value);
    expect(useRouteMapStore.getState().status).toBe('stale');

    const fixed = mapWithoutEnding();
    apply(fixed);
    expect(useRouteMapStore.getState().status).toBe('ready');
    expect(useRouteMapStore.getState().map).toBe(fixed);
    expect(useRouteMapStore.getState().layout).toBe(nextLayout);
    expect(layoutMock).toHaveBeenCalledTimes(2);
  });

  it('TC-16: with no diagram yet: empty at once, the first diagram arrives stale, not ready', async () => {
    const map = baseMap();
    apply(map);
    useRouteMapStore.getState().apply(failedOutput(2));
    expectRouteStateCleared();

    await settleLayouts();
    expect(useRouteMapStore.getState().map).toBe(map);
    expect(useRouteMapStore.getState().layout).not.toBeNull();
    expect(useRouteMapStore.getState().status).toBe('stale');

    apply(baseMap(1));
    expect(useRouteMapStore.getState().status).toBe('ready');
  });

  it('TC-16: a failed then a good compile with the key being laid out, before it is ready, ends ready', async () => {
    await applyMap(baseMap());
    layoutMock.mockClear();

    const fixed = mapWithoutEnding();
    apply(mapWithoutEnding());
    useRouteMapStore.getState().apply(failedOutput(3));
    apply(fixed);
    await settleLayouts();

    expect(useRouteMapStore.getState().map).toBe(fixed);
    expect(useRouteMapStore.getState().status).toBe('ready');
    expect(layoutMock).toHaveBeenCalledTimes(1);
  });
});

// ===========================================================================
// TC-17 (store part): the layout fails (AC-17).
// ===========================================================================
describe('TC-17: the layout fails', () => {
  function failNextLayout(): { expectLogged: () => void } {
    const error = new Error('layout exploded');
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    layoutMock.mockImplementationOnce(() => {
      throw error;
    });
    return {
      expectLogged: () => {
        expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
        expect(consoleErrorSpy).toHaveBeenCalledWith(expect.stringContaining('[route map]'), error);
      },
    };
  }

  it('TC-17: the error is logged, the old diagram and pins stay, stale; the same key is laid out again', async () => {
    await seedPinsAndSelection();
    const before = useRouteMapStore.getState();
    layoutMock.mockClear();
    const { expectLogged } = failNextLayout();

    apply(mapWithoutEnding());
    await settleLayouts();

    expectLogged();
    const failed = useRouteMapStore.getState();
    expect(failed.map).toBe(before.map);
    expect(failed.layout).toBe(before.layout);
    expect(failed.pins).toEqual(before.pins);
    expect(failed.selectedScene).toBe('ending');
    expect(failed.status).toBe('stale');
    expect(toastMessages()).toEqual([]);

    const retry = mapWithoutEnding();
    await applyMap(retry);
    expect(layoutMock).toHaveBeenCalledTimes(2);
    expect(useRouteMapStore.getState().status).toBe('ready');
  });

  it('TC-17: with no diagram yet the store stays empty; the same key is laid out again', async () => {
    const { expectLogged } = failNextLayout();

    apply(baseMap());
    await settleLayouts();

    expectLogged();
    expectRouteStateCleared();

    await applyMap(baseMap());
    expect(layoutMock).toHaveBeenCalledTimes(2);
    expect(useRouteMapStore.getState().status).toBe('ready');
  });
});

// ===========================================================================
// TC-29: pins and selection after a new map (AC-12).
// ===========================================================================
describe('TC-29: pins and selection are reconciled when a new map is applied', () => {
  it('TC-29: an edge pin whose id is gone is dropped, the rest keep their order, one toast is shown', async () => {
    await applyMap(baseMap());
    const store = useRouteMapStore.getState();
    store.togglePin(edgePin(EDGE_START_MIDDLE));
    store.togglePin(edgePin(EDGE_START_ENDING));
    store.togglePin(scenePin('middle'));
    expect(useRouteMapStore.getState().pins).toEqual([
      edgePin(EDGE_START_MIDDLE),
      edgePin(EDGE_START_ENDING),
      scenePin('middle'),
    ]);

    await applyMap(mapWithoutLeaveChoice());

    expect(useRouteMapStore.getState().pins).toEqual([
      edgePin(EDGE_START_MIDDLE),
      scenePin('middle'),
    ]);
    expect(toastMessages()).toContain('1 pinned step(s) removed because the script changed.');
  });

  it('TC-29: a scene pin whose scene is gone and an edge pin to it are dropped; the toast counts both', async () => {
    await applyMap(baseMap());
    const store = useRouteMapStore.getState();
    store.togglePin(scenePin('ending'));
    store.togglePin(scenePin('middle'));
    store.togglePin(edgePin(EDGE_START_ENDING));
    store.togglePin(scenePin('start'));

    await applyMap(mapWithoutEnding());

    expect(useRouteMapStore.getState().pins).toEqual([scenePin('middle'), scenePin('start')]);
    expect(toastMessages()).toContain('2 pinned step(s) removed because the script changed.');
  });

  it('TC-29: no toast when every pin survives', async () => {
    await applyMap(baseMap());
    const store = useRouteMapStore.getState();
    store.togglePin(scenePin('middle'));
    store.togglePin(edgePin(EDGE_START_ENDING));

    await applyMap(baseMap(3, ' (edited)'));

    expect(useRouteMapStore.getState().pins).toEqual([
      scenePin('middle'),
      edgePin(EDGE_START_ENDING),
    ]);
    expect(toastMessages().some(m => m.includes('pinned step(s) removed'))).toBe(false);
  });

  it('TC-29: the selected scene is cleared when it is gone, kept when it remains', async () => {
    await applyMap(baseMap());
    useRouteMapStore.getState().select('middle');

    await applyMap(mapWithoutEnding());
    expect(useRouteMapStore.getState().selectedScene).toBe('middle');

    await applyMap(baseMap());
    useRouteMapStore.getState().select('ending');
    await applyMap(mapWithoutEnding());
    expect(useRouteMapStore.getState().selectedScene).toBeNull();
  });

  it('TC-29: an output without a map keeps pins and selection (nothing to reconcile against)', async () => {
    await seedPinsAndSelection();

    useRouteMapStore.getState().apply(failedOutput(2));

    expect(useRouteMapStore.getState().pins).toEqual([
      scenePin('middle'),
      edgePin(EDGE_START_ENDING),
    ]);
    expect(useRouteMapStore.getState().selectedScene).toBe('ending');
    expect(toastMessages().some(m => m.includes('pinned step(s) removed'))).toBe(false);
  });

  it('TC-29: reset() clears pins, selection and map', async () => {
    await seedPinsAndSelection();

    useRouteMapStore.getState().reset();

    expectRouteStateCleared();
  });
});

// ===========================================================================
// TC-29b (store part): a successful compile without route fields (AC-07b).
// ===========================================================================
describe('TC-29b: routeMapStore.apply with a successful compile that has no route map', () => {
  it('TC-29b: status becomes stale and the old map and layout are kept', async () => {
    const map = baseMap();
    const layout = await applyMap(map);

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
  it('TC-29: initProject with another project clears pins, selection and map', async () => {
    useProjectStore.getState().initProject(makeProject('proj-a'));
    await seedPinsAndSelection();

    useProjectStore.getState().initProject(makeProject('proj-b'));

    expectRouteStateCleared();
  });

  it('TC-29: initProject with the same id as the open project (reopen after Back to Hub) still clears', async () => {
    const project = makeProject('proj-a');
    useProjectStore.getState().initProject(project);
    await seedPinsAndSelection();

    useProjectStore.getState().initProject({ ...project });

    expectRouteStateCleared();
  });

  it('TC-29: clearProject clears pins, selection and map', async () => {
    useProjectStore.getState().initProject(makeProject('proj-a'));
    await seedPinsAndSelection();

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
    compile = vi.fn().mockImplementation(() => {
      requestId += 1;
      return Promise.resolve(okOutput(map, requestId));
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
    expect(useRouteMapStore.getState().layout?.nodes).toHaveProperty('start');
  });
});
