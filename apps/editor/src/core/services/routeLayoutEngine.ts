import type { ELK, ElkNode } from 'elkjs/lib/elk-api.js';

export interface ElkLayoutEngine {
  run(graph: ElkNode): Promise<ElkNode>;
}

interface WorkerSession {
  worker: Worker;
  elk: ELK;
  crashed: Promise<never>;
  getCrashError: () => Error | null;
}

const createBrowserWorker = async (): Promise<Worker> => {
  const { default: ElkWorker } = await import('elkjs/lib/elk-worker.min.js?worker');
  return new ElkWorker();
};

function extractWorkerError(event: Event): Error {
  if ('error' in event && event.error instanceof Error) {
    return event.error;
  }
  if ('message' in event && typeof event.message === 'string' && event.message.length > 0) {
    return new Error(event.message);
  }
  return new Error('ELK layout worker crashed');
}

function createWorkerBackedEngine(createWorker: () => Promise<Worker>): ElkLayoutEngine {
  let currentToken: object | null = null;
  let currentSessionPromise: Promise<WorkerSession> | null = null;

  const getSession = (): Promise<WorkerSession> => {
    if (currentSessionPromise !== null) {
      return currentSessionPromise;
    }

    const token = {};
    currentToken = token;

    const created = (async (): Promise<WorkerSession> => {
      let createdWorker: Worker | null = null;
      let onError: ((event: Event) => void) | null = null;
      try {
        // Nạp API trước rồi mới tạo worker, để kịp nghe lỗi mà worker phát ngay sau khi tạo.
        const elkModule = await import('elkjs/lib/elk-api.js');
        const worker = await createWorker();
        createdWorker = worker;

        let rejectCrashed: (error: Error) => void = () => {};
        const crashed = new Promise<never>((_, reject) => {
          rejectCrashed = reject;
        });
        // Ngăn unhandled rejection khi worker lỗi vào lúc không có run() nào đang chờ.
        crashed.catch(() => {});

        let crashError: Error | null = null;
        onError = (event: Event): void => {
          if (onError !== null) {
            worker.removeEventListener('error', onError);
          }
          if (currentToken === token) {
            currentToken = null;
            currentSessionPromise = null;
          }
          worker.terminate();
          const err = extractWorkerError(event);
          crashError = err;
          rejectCrashed(err);
        };

        worker.addEventListener('error', onError);

        const ElkConstructor = elkModule.default;
        const elk = new ElkConstructor({ workerFactory: () => worker });
        return {
          worker,
          elk,
          crashed,
          getCrashError: () => crashError,
        };
      } catch (error) {
        if (createdWorker !== null) {
          if (onError !== null) {
            createdWorker.removeEventListener('error', onError);
          }
          createdWorker.terminate();
        }
        if (currentToken === token) {
          currentToken = null;
          currentSessionPromise = null;
        }
        throw error;
      }
    })();

    if (currentToken === token) {
      currentSessionPromise = created;
    }
    return created;
  };

  return {
    async run(graph: ElkNode): Promise<ElkNode> {
      const session = await getSession();
      const crashError = session.getCrashError();
      if (crashError !== null) {
        throw crashError;
      }
      return await Promise.race([session.elk.layout(graph), session.crashed]);
    },
  };
}

function createInProcessEngine(): ElkLayoutEngine {
  let currentToken: object | null = null;
  let currentElkPromise: Promise<ELK> | null = null;

  const getElk = (): Promise<ELK> => {
    if (currentElkPromise !== null) {
      return currentElkPromise;
    }

    const token = {};
    currentToken = token;

    const created = (async (): Promise<ELK> => {
      try {
        // Không import 'elkjs': bản đó require('web-worker') không được cài, làm Vite dev sập khi khởi động.
        const { default: ElkConstructor } = await import('elkjs/lib/elk.bundled.js');
        return new ElkConstructor();
      } catch (error) {
        if (currentToken === token) {
          currentToken = null;
          currentElkPromise = null;
        }
        throw error;
      }
    })();

    if (currentToken === token) {
      currentElkPromise = created;
    }
    return created;
  };

  return {
    async run(graph: ElkNode): Promise<ElkNode> {
      const elk = await getElk();
      return await elk.layout(graph);
    },
  };
}

/**
 * Tạo bộ chạy bố trí ELK lười theo môi trường: dùng worker riêng khi có `createWorker`,
 * hoặc chạy tại chỗ bằng gói `elkjs` đầy đủ khi `createWorker` là `null`.
 */
export function createElkLayoutEngine(
  createWorker: (() => Promise<Worker>) | null,
): ElkLayoutEngine {
  if (createWorker === null) {
    return createInProcessEngine();
  }
  return createWorkerBackedEngine(createWorker);
}

let sharedEngine: ElkLayoutEngine | null = null;

/**
 * Chạy bố trí ELK trên engine dùng chung (tạo lười ở lần gọi đầu tiên).
 */
export function runElkLayout(graph: ElkNode): Promise<ElkNode> {
  if (sharedEngine === null) {
    sharedEngine = createElkLayoutEngine(
      typeof Worker !== 'undefined' ? createBrowserWorker : null,
    );
  }
  return sharedEngine.run(graph);
}
