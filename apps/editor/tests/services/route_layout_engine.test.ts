// apps/editor/tests/services/route_layout_engine.test.ts
// Task: docs/tasks/TASK-route-map-elk-layout.md, Phase 2: TC-19 (AC-19), createElkLayoutEngine.
// With a worker factory the engine uses elkjs/lib/elk-api.js, replaced here by a fake ELK whose
// layouts the test settles. Without one it uses the full elkjs package, which stays real.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ElkNode } from 'elkjs/lib/elk-api.js';
import { createElkLayoutEngine } from '../../src/core/services/routeLayoutEngine';

interface PendingLayout {
  graph: ElkNode;
  resolve: (graph: ElkNode) => void;
  reject: (error: Error) => void;
}

const fakes = vi.hoisted(() => {
  const state: { pending: PendingLayout[]; elkWorkers: unknown[] } = {
    pending: [],
    elkWorkers: [],
  };
  class FakeElk {
    private readonly worker: Worker;
    constructor(args: { workerFactory: (url?: string) => Worker }) {
      this.worker = args.workerFactory();
      state.elkWorkers.push(this.worker);
    }
    layout(graph: ElkNode): Promise<ElkNode> {
      return new Promise<ElkNode>((resolve, reject) => {
        state.pending.push({ graph, resolve, reject });
      });
    }
    terminateWorker(): void {
      this.worker.terminate();
    }
  }
  return { state, FakeElk };
});

vi.mock('elkjs/lib/elk-api.js', () => ({ default: fakes.FakeElk }));

/** Enough of a Worker for the engine; an `error` event also reaches an `onerror` handler. */
class FakeWorker extends EventTarget {
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: Event) => void) | null = null;
  readonly terminate = vi.fn<() => void>();
  readonly postMessage = vi.fn<(message: unknown) => void>();

  constructor() {
    super();
    this.addEventListener('error', event => this.onerror?.(event));
  }

  crash(): void {
    this.dispatchEvent(new Event('error'));
  }
}

function graphOf(id: string): ElkNode {
  return { id, children: [] };
}

/** A worker factory that hands out a new FakeWorker per call, and the workers it made. */
function workerFactory(): {
  workers: FakeWorker[];
  create: ReturnType<typeof vi.fn<() => Promise<Worker>>>;
} {
  const workers: FakeWorker[] = [];
  const create = vi.fn<() => Promise<Worker>>(async () => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  return { workers, create };
}

function workerAt(workers: FakeWorker[], index: number): FakeWorker {
  const worker = workers[index];
  if (!worker) throw new Error(`no worker ${index}`);
  return worker;
}

/** Waits until the fake ELK got `count` layouts in total and returns the last one. */
async function pendingLayout(count: number): Promise<PendingLayout> {
  await vi.waitFor(() => expect(fakes.state.pending).toHaveLength(count));
  const pending = fakes.state.pending[count - 1];
  if (!pending) throw new Error(`no layout ${count}`);
  return pending;
}

beforeEach(() => {
  fakes.state.pending.length = 0;
  fakes.state.elkWorkers.length = 0;
});

describe('TC-19: createElkLayoutEngine with a worker', () => {
  it('TC-19: no worker is created before the first run', async () => {
    const { create } = workerFactory();
    createElkLayoutEngine(create);
    await new Promise<void>(resolve => {
      setTimeout(resolve, 0);
    });
    expect(create).not.toHaveBeenCalled();
    expect(fakes.state.elkWorkers).toHaveLength(0);
  });

  it('TC-19: two runs one after the other use one worker and get their own results', async () => {
    const { workers, create } = workerFactory();
    const engine = createElkLayoutEngine(create);

    const first = engine.run(graphOf('a'));
    const layoutA = await pendingLayout(1);
    expect(layoutA.graph).toEqual(graphOf('a'));
    layoutA.resolve({ id: 'a', width: 10 });
    expect(await first).toEqual({ id: 'a', width: 10 });

    const second = engine.run(graphOf('b'));
    const layoutB = await pendingLayout(2);
    expect(layoutB.graph).toEqual(graphOf('b'));
    layoutB.resolve({ id: 'b', width: 20 });
    expect(await second).toEqual({ id: 'b', width: 20 });

    expect(create).toHaveBeenCalledTimes(1);
    expect(fakes.state.elkWorkers).toEqual([workerAt(workers, 0)]);
    expect(workerAt(workers, 0).terminate).not.toHaveBeenCalled();
  });

  it('TC-19: two runs started before the worker exists share one worker', async () => {
    const { workers, create } = workerFactory();
    const engine = createElkLayoutEngine(create);

    const runs = Promise.all([engine.run(graphOf('a')), engine.run(graphOf('b'))]);
    await pendingLayout(2);
    for (const { graph, resolve } of fakes.state.pending) resolve({ ...graph, width: 1 });

    expect((await runs).map(graph => graph.id)).toEqual(['a', 'b']);
    expect(create).toHaveBeenCalledTimes(1);
    expect(workers).toHaveLength(1);
    expect(fakes.state.elkWorkers).toHaveLength(1);
  });

  it('TC-19: a worker error rejects every waiting run, ends the worker, and the next run gets a new one', async () => {
    const { workers, create } = workerFactory();
    const engine = createElkLayoutEngine(create);

    // The fake never settles these two layouts.
    const waiting = Promise.allSettled([engine.run(graphOf('a')), engine.run(graphOf('b'))]);
    await pendingLayout(2);
    workerAt(workers, 0).crash();

    expect((await waiting).map(result => result.status)).toEqual(['rejected', 'rejected']);
    expect(workerAt(workers, 0).terminate).toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);

    const next = engine.run(graphOf('c'));
    (await pendingLayout(3)).resolve({ id: 'c', width: 30 });
    expect(await next).toEqual({ id: 'c', width: 30 });
    expect(create).toHaveBeenCalledTimes(2);
    expect(fakes.state.elkWorkers).toEqual([workerAt(workers, 0), workerAt(workers, 1)]);
    expect(workerAt(workers, 1).terminate).not.toHaveBeenCalled();
  });

  it('TC-19: a worker error between two runs also makes the next run create a new worker', async () => {
    const { workers, create } = workerFactory();
    const engine = createElkLayoutEngine(create);
    const first = engine.run(graphOf('a'));
    (await pendingLayout(1)).resolve({ id: 'a' });
    await first;

    workerAt(workers, 0).crash();
    const second = engine.run(graphOf('b'));
    (await pendingLayout(2)).resolve({ id: 'b' });

    expect(await second).toEqual({ id: 'b' });
    expect(create).toHaveBeenCalledTimes(2);
    expect(fakes.state.elkWorkers[1]).toBe(workerAt(workers, 1));
  });

  it('TC-19: when the worker cannot be created the run is rejected and the next run tries again', async () => {
    const { create } = workerFactory();
    const error = new Error('worker chunk did not load');
    create.mockRejectedValueOnce(error);
    const engine = createElkLayoutEngine(create);

    await expect(engine.run(graphOf('a'))).rejects.toBe(error);
    expect(create).toHaveBeenCalledTimes(1);

    const retry = engine.run(graphOf('b'));
    (await pendingLayout(1)).resolve({ id: 'b' });
    expect(await retry).toEqual({ id: 'b' });
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('TC-19: a graph that ELK refuses rejects only that run and keeps the worker', async () => {
    const { workers, create } = workerFactory();
    const engine = createElkLayoutEngine(create);
    const error = new Error('Referenced shape does not exist');

    const bad = engine.run(graphOf('bad'));
    const rejected = expect(bad).rejects.toBe(error);
    (await pendingLayout(1)).reject(error);
    await rejected;

    const good = engine.run(graphOf('good'));
    (await pendingLayout(2)).resolve({ id: 'good' });
    expect(await good).toEqual({ id: 'good' });
    expect(create).toHaveBeenCalledTimes(1);
    expect(workerAt(workers, 0).terminate).not.toHaveBeenCalled();
  });
});

describe('TC-19: createElkLayoutEngine without a worker', () => {
  it('TC-19: the real elkjs lays out two nodes and the edge between them', async () => {
    const result = await createElkLayoutEngine(null).run({
      id: 'root',
      layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'DOWN' },
      children: [
        { id: 'a', width: 190, height: 60 },
        { id: 'b', width: 190, height: 60 },
      ],
      edges: [{ id: 'e', sources: ['a'], targets: ['b'] }],
    });

    expect(fakes.state.elkWorkers).toHaveLength(0);
    const [a, b] = result.children ?? [];
    expect(a?.id).toBe('a');
    expect(b?.id).toBe('b');
    expect(Number.isFinite(a?.x)).toBe(true);
    expect(b?.y ?? 0).toBeGreaterThanOrEqual((a?.y ?? Number.NaN) + 60);
    const section = result.edges?.[0]?.sections?.[0];
    expect(section?.startPoint.y).toBeCloseTo((a?.y ?? Number.NaN) + 60, 3);
    expect(section?.endPoint.y).toBeCloseTo(b?.y ?? Number.NaN, 3);
  });
});
