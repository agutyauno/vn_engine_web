// apps/editor/tests/services/route_layout_engine_load.test.ts
// Task: docs/tasks/TASK-route-map-elk-layout.md, Phase 2: TC-19 (AC-19).
// The ELK API module is held back here, so it lives apart from route_layout_engine.test.ts.
import { describe, it, expect, vi } from 'vitest';
import { createElkLayoutEngine } from '../../src/core/services/routeLayoutEngine';

const gate = vi.hoisted(() => {
  let open: () => void = () => {};
  const opened = new Promise<void>(resolve => {
    open = resolve;
  });
  return { opened, open: () => open() };
});

vi.mock('elkjs/lib/elk-api.js', async () => {
  await gate.opened;
  return {
    default: class {
      layout(): Promise<never> {
        return new Promise<never>(() => {});
      }
    },
  };
});

const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

describe('TC-19: a worker that fails right after it is created', () => {
  it('TC-19: rejects the run even when the ELK API module loads slowly', async () => {
    // The browser reports a worker script that does not load in a task after `new Worker()`.
    const create = async (): Promise<Worker> => {
      const worker = Object.assign(new EventTarget(), { terminate: vi.fn(), postMessage: vi.fn() });
      setTimeout(() => worker.dispatchEvent(new Event('error')), 0);
      return worker as unknown as Worker;
    };
    const outcome = createElkLayoutEngine(create)
      .run({ id: 'a', children: [] })
      .then(
        () => 'resolved',
        () => 'rejected',
      );

    await wait(20);
    gate.open();

    expect(await Promise.race([outcome, wait(1000).then(() => 'still waiting')])).toBe('rejected');
  });
});
