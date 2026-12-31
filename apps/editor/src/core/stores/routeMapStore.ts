import { create } from 'zustand';
import type { RouteMap } from '@vn-engine/shared-types';
import type { CompileOutput } from '../services/compilerService';
import { routeStructureKey, type RouteLayout } from '../services/routeLayout';
import { createRouteLayoutQueue } from '../services/routeLayoutQueue';
import { useToastStore } from './toastStore';

export type RouteMapStatus = 'ready' | 'stale' | 'empty';

export type RoutePin = { type: 'scene'; scene: string } | { type: 'edge'; edgeId: string };

export interface RouteMapStoreState {
  map: RouteMap | null;
  layout: RouteLayout | null;
  status: RouteMapStatus;
  selectedScene: string | null;
  pins: RoutePin[];
  showPath: boolean;
  fileFilter: string;
  zoom: number;

  apply: (output: Pick<CompileOutput, 'routeMap'>) => void;
  select: (scene: string | null) => void;
  togglePin: (pin: RoutePin) => void;
  removePin: (index: number) => void;
  clearPins: () => void;
  setShowPath: (v: boolean) => void;
  setFileFilter: (v: string) => void;
  setZoom: (v: number) => void;
  reset: () => void;
}

export const initialRouteMapState: Pick<
  RouteMapStoreState,
  'map' | 'layout' | 'status' | 'selectedScene' | 'pins' | 'showPath' | 'fileFilter' | 'zoom'
> = {
  map: null,
  layout: null,
  status: 'empty',
  selectedScene: null,
  pins: [],
  showPath: true,
  fileFilter: 'all',
  zoom: 0.9,
};

function isSamePin(a: RoutePin, b: RoutePin): boolean {
  if (a.type === 'scene' && b.type === 'scene') {
    return a.scene === b.scene;
  }
  if (a.type === 'edge' && b.type === 'edge') {
    return a.edgeId === b.edgeId;
  }
  return false;
}

/**
 * Store giữ đồ thị Route Map hiện tại, bố trí, danh sách ghim và trạng thái hiển thị.
 */
export const useRouteMapStore = create<RouteMapStoreState>((set, get) => {
  // Lưu tách khỏi state để tránh render lại khi biên dịch lỗi trong lúc chờ bố trí.
  let lastCompileFailed = false;

  const commitDiagram = (
    nextMap: RouteMap,
    nextLayout: RouteLayout,
    status: RouteMapStatus,
  ): void => {
    const prev = get();
    const nodeNames = new Set(nextMap.nodes.map(n => n.name));
    const edgeIds = new Set(nextMap.edges.map(e => e.id));

    const nextPins = prev.pins.filter(pin =>
      pin.type === 'scene' ? nodeNames.has(pin.scene) : edgeIds.has(pin.edgeId),
    );
    const removedCount = prev.pins.length - nextPins.length;

    const nextSelected =
      prev.selectedScene !== null && nodeNames.has(prev.selectedScene) ? prev.selectedScene : null;

    set({
      map: nextMap,
      layout: nextLayout,
      status,
      pins: nextPins,
      selectedScene: nextSelected,
    });

    if (removedCount > 0) {
      useToastStore.getState().show({
        variant: 'info',
        message: `${removedCount} pinned step(s) removed because the script changed.`,
      });
    }
  };

  const markStaleOrEmpty = (): void => {
    set({ status: get().map !== null ? 'stale' : 'empty' });
  };

  const layoutQueue = createRouteLayoutQueue({
    onReady: (nextMap, nextLayout) => {
      commitDiagram(nextMap, nextLayout, lastCompileFailed ? 'stale' : 'ready');
    },
    onError: error => {
      console.error('[route map] Failed to lay out the route map:', error);
      markStaleOrEmpty();
    },
  });

  return {
    ...initialRouteMapState,

    apply: output => {
      const nextMap = output.routeMap;
      if (!nextMap) {
        lastCompileFailed = true;
        markStaleOrEmpty();
        return;
      }

      lastCompileFailed = false;
      const prev = get();
      if (
        prev.map !== null &&
        prev.layout !== null &&
        routeStructureKey(nextMap) === routeStructureKey(prev.map)
      ) {
        layoutQueue.cancel();
        commitDiagram(nextMap, prev.layout, 'ready');
        return;
      }

      layoutQueue.request(nextMap);
    },

    select: scene => {
      set({ selectedScene: scene });
    },

    togglePin: pin => {
      set(state => {
        const exists = state.pins.some(p => isSamePin(p, pin));
        return {
          pins: exists ? state.pins.filter(p => !isSamePin(p, pin)) : [...state.pins, pin],
        };
      });
    },

    removePin: index => {
      set(state => {
        if (index < 0 || index >= state.pins.length) {
          return state;
        }
        return {
          pins: state.pins.filter((_, i) => i !== index),
        };
      });
    },

    clearPins: () => {
      set({ pins: [] });
    },

    setShowPath: v => {
      set({ showPath: v });
    },

    setFileFilter: v => {
      set({ fileFilter: v });
    },

    setZoom: v => {
      set({ zoom: v });
    },

    reset: () => {
      layoutQueue.cancel();
      lastCompileFailed = false;
      set({
        ...initialRouteMapState,
        pins: [],
      });
    },
  };
});
