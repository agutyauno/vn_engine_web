// apps/editor/tests/services/route_layout_queue.test.ts
// Task: docs/tasks/TASK-route-map-elk-layout.md, Phase 1. createRouteLayoutQueue (section 4):
// TC-14 (AC-14: one layout at a time, newest map wins, same key is not laid out twice, cancel)
// and TC-17 (AC-17: a failed layout), driven by a runLayout whose promises the test settles.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { RouteMap } from '@vn-engine/shared-types';
import { layoutRouteMap, type RouteLayout } from '../../src/core/services/routeLayout';
import {
  createRouteLayoutQueue,
  type RouteLayoutQueue,
} from '../../src/core/services/routeLayoutQueue';

vi.mock('../../src/core/services/routeLayout', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/core/services/routeLayout')>();
  return { ...actual, layoutRouteMap: vi.fn(actual.layoutRouteMap) };
});

/** One-scene map: the scene name decides the structure key, the line does not. */
function routeMap(scene: string, line = 1): RouteMap {
  return {
    entryScene: scene,
    nodes: [
      {
        name: scene,
        displayName: scene,
        fileId: 'file-main',
        line,
        sceneIndex: 0,
        isEntry: true,
        hasEnd: true,
        reachable: true,
      },
    ],
    edges: [],
  };
}

function fakeLayout(): RouteLayout {
  return { width: 300, height: 200, clusters: [], nodes: {}, edges: {} };
}

/** Lets every pending microtask run. */
async function flush(): Promise<void> {
  await new Promise<void>(resolve => {
    setTimeout(resolve, 0);
  });
}

interface LayoutRun {
  map: RouteMap;
  finish: (layout: RouteLayout) => Promise<void>;
  fail: (error: Error) => Promise<void>;
}

interface Harness {
  queue: RouteLayoutQueue;
  runs: LayoutRun[];
  onReady: ReturnType<typeof vi.fn<(map: RouteMap, layout: RouteLayout) => void>>;
  onError: ReturnType<typeof vi.fn<(error: unknown) => void>>;
  /** Highest number of layouts that were running at the same time. */
  maxActive: () => number;
}

function createHarness(): Harness {
  const runs: LayoutRun[] = [];
  let active = 0;
  let maxActive = 0;
  const onReady = vi.fn<(map: RouteMap, layout: RouteLayout) => void>();
  const onError = vi.fn<(error: unknown) => void>();
  const runLayout = (map: RouteMap): Promise<RouteLayout> => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    return new Promise<RouteLayout>((resolve, reject) => {
      runs.push({
        map,
        finish: async layout => {
          active -= 1;
          resolve(layout);
          await flush();
        },
        fail: async error => {
          active -= 1;
          reject(error);
          await flush();
        },
      });
    });
  };
  const queue = createRouteLayoutQueue({ onReady, onError, runLayout });
  return { queue, runs, onReady, onError, maxActive: () => maxActive };
}

function runAt(harness: Harness, index: number): LayoutRun {
  const run = harness.runs[index];
  if (!run) throw new Error(`layout run ${index} was not started`);
  return run;
}

/** onReady was called exactly once, with these very objects. */
function expectOnlyReady(harness: Harness, map: RouteMap, layout: RouteLayout): void {
  expect(harness.onReady).toHaveBeenCalledTimes(1);
  expect(harness.onReady.mock.calls[0]?.[0]).toBe(map);
  expect(harness.onReady.mock.calls[0]?.[1]).toBe(layout);
}

beforeEach(() => {
  vi.mocked(layoutRouteMap).mockReset();
});

describe('TC-14: createRouteLayoutQueue runs one layout at a time', () => {
  it('TC-14: an idle queue lays the map out and hands over that map and layout', async () => {
    const harness = createHarness();
    const a = routeMap('a');
    const layout = fakeLayout();

    harness.queue.request(a);
    await flush();
    expect(harness.runs).toHaveLength(1);
    expect(runAt(harness, 0).map).toBe(a);
    expect(harness.onReady).not.toHaveBeenCalled();

    await runAt(harness, 0).finish(layout);
    expectOnlyReady(harness, a, layout);
    expect(harness.onError).not.toHaveBeenCalled();
  });

  it('TC-14: for A, B, C, B is never laid out, A is not handed over, C runs only after A', async () => {
    const harness = createHarness();
    const c = routeMap('c');
    const layoutC = fakeLayout();

    harness.queue.request(routeMap('a'));
    await flush();
    harness.queue.request(routeMap('b'));
    harness.queue.request(c);
    await flush();
    expect(harness.runs).toHaveLength(1);

    await runAt(harness, 0).finish(fakeLayout());
    expect(harness.onReady).not.toHaveBeenCalled();
    expect(harness.runs).toHaveLength(2);
    expect(runAt(harness, 1).map).toBe(c);

    await runAt(harness, 1).finish(layoutC);
    expectOnlyReady(harness, c, layoutC);
    expect(harness.runs).toHaveLength(2);
    expect(harness.maxActive()).toBe(1);
  });

  it('TC-14: a map with the running key is not laid out again; the newest map gets the layout', async () => {
    const harness = createHarness();
    const newer = routeMap('a', 7);
    const layout = fakeLayout();

    harness.queue.request(routeMap('a'));
    await flush();
    harness.queue.request(newer);
    await runAt(harness, 0).finish(layout);

    expectOnlyReady(harness, newer, layout);
    expect(harness.runs).toHaveLength(1);
  });

  it('TC-14: for A, B, A with the key of A running, B is dropped and the newest A gets the layout', async () => {
    const harness = createHarness();
    const newer = routeMap('a', 7);
    const layout = fakeLayout();

    harness.queue.request(routeMap('a'));
    await flush();
    harness.queue.request(routeMap('b'));
    harness.queue.request(newer);
    await runAt(harness, 0).finish(layout);

    expectOnlyReady(harness, newer, layout);
    expect(harness.runs).toHaveLength(1);
  });

  it('TC-14: a request made inside onReady is laid out, still one at a time', async () => {
    const harness = createHarness();
    const b = routeMap('b');
    const c = routeMap('c');
    const layoutC = fakeLayout();
    harness.onReady.mockImplementationOnce(() => {
      harness.queue.request(b);
      harness.queue.request(c);
    });

    harness.queue.request(routeMap('a'));
    await flush();
    await runAt(harness, 0).finish(fakeLayout());
    expect(harness.onReady).toHaveBeenCalledTimes(1);

    // b may or may not have started before c replaced it; either way c is the one handed over.
    while (harness.runs[harness.runs.length - 1]?.map !== c) {
      const last = harness.runs.length - 1;
      expect(runAt(harness, last).map).toBe(b);
      await runAt(harness, last).finish(fakeLayout());
      expect(harness.runs.length).toBe(last + 2);
    }
    await runAt(harness, harness.runs.length - 1).finish(layoutC);

    expect(harness.onReady).toHaveBeenCalledTimes(2);
    expect(harness.onReady.mock.calls[1]?.[0]).toBe(c);
    expect(harness.onReady.mock.calls[1]?.[1]).toBe(layoutC);
    expect(harness.maxActive()).toBe(1);
  });

  it('TC-14: without runLayout, layoutRouteMap is called after request() returns', async () => {
    const onReady = vi.fn<(map: RouteMap, layout: RouteLayout) => void>();
    const onError = vi.fn<(error: unknown) => void>();
    const queue = createRouteLayoutQueue({ onReady, onError });
    const a = routeMap('a');

    queue.request(a);
    expect(layoutRouteMap).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();

    await flush();
    expect(layoutRouteMap).toHaveBeenCalledTimes(1);
    // The real layout takes longer than one flush.
    await vi.waitFor(() => expect(onReady).toHaveBeenCalled(), { timeout: 4000 });
    await flush();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0]?.[0]).toBe(a);
    expect(Object.keys(onReady.mock.calls[0]?.[1].nodes ?? {})).toEqual(['a']);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('TC-14: createRouteLayoutQueue.cancel()', () => {
  it('TC-14: cancel() drops the waiting map and the result of the running one', async () => {
    const harness = createHarness();

    harness.queue.request(routeMap('a'));
    await flush();
    harness.queue.request(routeMap('b'));
    harness.queue.cancel();
    await runAt(harness, 0).finish(fakeLayout());

    expect(harness.onReady).not.toHaveBeenCalled();
    expect(harness.onError).not.toHaveBeenCalled();
    expect(harness.runs).toHaveLength(1);
  });

  it('TC-14: a cancelled layout that fails later is not reported', async () => {
    const harness = createHarness();

    harness.queue.request(routeMap('a'));
    await flush();
    harness.queue.cancel();
    await runAt(harness, 0).fail(new Error('late failure'));

    expect(harness.onError).not.toHaveBeenCalled();
    expect(harness.onReady).not.toHaveBeenCalled();
  });

  it('TC-14: a map requested after cancel() waits for the running layout to end', async () => {
    const harness = createHarness();
    const c = routeMap('c');
    const layoutC = fakeLayout();

    harness.queue.request(routeMap('a'));
    await flush();
    harness.queue.cancel();
    harness.queue.request(c);
    await flush();
    expect(harness.runs).toHaveLength(1);

    await runAt(harness, 0).finish(fakeLayout());
    expect(harness.onReady).not.toHaveBeenCalled();
    expect(runAt(harness, 1).map).toBe(c);
    await runAt(harness, 1).finish(layoutC);

    expectOnlyReady(harness, c, layoutC);
    expect(harness.maxActive()).toBe(1);
  });

  it('TC-14: a cancelled layout that fails while another map waits is not reported', async () => {
    const harness = createHarness();
    const c = routeMap('c');
    const layoutC = fakeLayout();

    harness.queue.request(routeMap('a'));
    await flush();
    harness.queue.cancel();
    harness.queue.request(c);
    await runAt(harness, 0).fail(new Error('late failure'));
    expect(harness.onError).not.toHaveBeenCalled();

    await runAt(harness, 1).finish(layoutC);
    expectOnlyReady(harness, c, layoutC);
    expect(harness.onError).not.toHaveBeenCalled();
  });

  it('TC-14: after cancel(), a map with the running key uses the running layout', async () => {
    const harness = createHarness();
    const again = routeMap('a', 7);
    const layout = fakeLayout();

    harness.queue.request(routeMap('a'));
    await flush();
    harness.queue.cancel();
    harness.queue.request(again);
    await runAt(harness, 0).finish(layout);

    expectOnlyReady(harness, again, layout);
    expect(harness.runs).toHaveLength(1);
  });
});

describe('TC-17: createRouteLayoutQueue when a layout fails', () => {
  it('TC-17: A fails while B waits: the error is reported once, B is laid out and handed over', async () => {
    const harness = createHarness();
    const b = routeMap('b');
    const layoutB = fakeLayout();
    const error = new Error('layout of A failed');

    harness.queue.request(routeMap('a'));
    await flush();
    harness.queue.request(b);
    await runAt(harness, 0).fail(error);
    expect(harness.onError).toHaveBeenCalledTimes(1);
    expect(harness.onError.mock.calls[0]?.[0]).toBe(error);
    expect(harness.onReady).not.toHaveBeenCalled();

    expect(runAt(harness, 1).map).toBe(b);
    await runAt(harness, 1).finish(layoutB);
    expectOnlyReady(harness, b, layoutB);
    expect(harness.onError).toHaveBeenCalledTimes(1);
    expect(harness.maxActive()).toBe(1);
  });

  it('TC-17: after a failure, the same key is laid out again', async () => {
    const harness = createHarness();
    const retry = routeMap('a', 2);
    const layout = fakeLayout();

    harness.queue.request(routeMap('a'));
    await flush();
    await runAt(harness, 0).fail(new Error('first try failed'));
    harness.queue.request(retry);
    await flush();
    expect(harness.runs).toHaveLength(2);
    await runAt(harness, 1).finish(layout);

    expectOnlyReady(harness, retry, layout);
    expect(harness.onError).toHaveBeenCalledTimes(1);
  });

  it('TC-17: a synchronous throw from runLayout becomes onError and does not block the queue', async () => {
    const error = new Error('thrown before a promise exists');
    const layout = fakeLayout();
    const runLayout = vi
      .fn<(map: RouteMap) => Promise<RouteLayout>>()
      .mockImplementationOnce(() => {
        throw error;
      })
      .mockResolvedValue(layout);
    const onReady = vi.fn<(map: RouteMap, layout: RouteLayout) => void>();
    const onError = vi.fn<(error: unknown) => void>();
    const queue = createRouteLayoutQueue({ onReady, onError, runLayout });

    expect(() => queue.request(routeMap('a'))).not.toThrow();
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBe(error);
    expect(onReady).not.toHaveBeenCalled();

    const retry = routeMap('a', 2);
    queue.request(retry);
    await flush();
    expect(runLayout).toHaveBeenCalledTimes(2);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady.mock.calls[0]?.[0]).toBe(retry);
    expect(onReady.mock.calls[0]?.[1]).toBe(layout);
  });
});
