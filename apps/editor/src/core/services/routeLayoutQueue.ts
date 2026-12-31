import type { RouteMap } from '@vn-engine/shared-types';
import { layoutRouteMap, routeStructureKey, type RouteLayout } from './routeLayout';

export interface RouteLayoutQueue {
  request(map: RouteMap): void;
  cancel(): void;
}

export interface RouteLayoutQueueHandlers {
  onReady: (map: RouteMap, layout: RouteLayout) => void;
  onError: (error: unknown) => void;
  /** Mặc định gọi `layoutRouteMap` trong một microtask sau, không gọi ngay trong `request`. */
  runLayout?: (map: RouteMap) => Promise<RouteLayout>;
}

interface RunningLayout {
  key: string;
  /** Map mới nhất sẽ nhận kết quả của lượt này; `null` khi bị thay hoặc huỷ. */
  targetMap: RouteMap | null;
  /** Chỉ bật bởi `cancel()`; tắt lại nếu request cùng khoá nhận lại lượt đang chạy. */
  cancelled: boolean;
}

function defaultRunLayout(map: RouteMap): Promise<RouteLayout> {
  return Promise.resolve().then(() => layoutRouteMap(map));
}

/**
 * Hàng đợi bố trí từng lượt một theo khoá `routeStructureKey`:
 * cùng khoá đang chạy thì gộp vào lượt đó với map mới nhất, khác khoá thì giữ map chờ mới nhất.
 */
export function createRouteLayoutQueue(handlers: RouteLayoutQueueHandlers): RouteLayoutQueue {
  const runLayout = handlers.runLayout ?? defaultRunLayout;
  let running: RunningLayout | null = null;
  let waiting: RouteMap | null = null;

  const start = (map: RouteMap): void => {
    const current: RunningLayout = {
      key: routeStructureKey(map),
      targetMap: map,
      cancelled: false,
    };
    running = current;

    let promise: Promise<RouteLayout>;
    try {
      promise = runLayout(map);
    } catch (error) {
      promise = Promise.reject(error);
    }

    const startWaitingIfAny = (): void => {
      running = null;
      const nextMap = waiting;
      waiting = null;
      if (nextMap !== null) {
        start(nextMap);
      }
    };

    // Dùng hai đối số của `.then` để lỗi ném từ `onReady` không bị hiểu là lỗi bố trí.
    promise.then(
      layout => {
        const targetMap = current.targetMap;
        startWaitingIfAny();
        if (targetMap !== null) {
          handlers.onReady(targetMap, layout);
        }
      },
      error => {
        const shouldReport = !current.cancelled;
        startWaitingIfAny();
        if (shouldReport) {
          handlers.onError(error);
        }
      },
    );
  };

  return {
    request(map) {
      if (running === null) {
        start(map);
        return;
      }

      const key = routeStructureKey(map);
      if (running.key === key) {
        running.targetMap = map;
        running.cancelled = false;
        waiting = null;
        return;
      }

      running.targetMap = null;
      waiting = map;
    },

    cancel() {
      waiting = null;
      if (running !== null) {
        running.targetMap = null;
        running.cancelled = true;
      }
    },
  };
}
