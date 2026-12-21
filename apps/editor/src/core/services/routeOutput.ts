import { buildRouteMap } from '@vn-engine/dsl-compiler';
import type { Instruction, RouteMap, ScriptFile } from '@vn-engine/shared-types';
import { resolveEntrySceneName } from '../utils/entryScene';
import { layoutRouteMap, routeStructureKey, type RouteLayout } from './routeLayout';

export interface RouteLayoutCache {
  key: string;
  layout: RouteLayout;
}

export interface RouteOutputResult {
  routeMap: RouteMap;
  routeLayout: RouteLayout;
  cache: RouteLayoutCache;
}

/**
 * Dựng `routeMap` và `routeLayout` sau khi biên dịch thành công; tái sử dụng đối tượng
 * `layout` cũ khi khoá cấu trúc `routeStructureKey(routeMap)` không đổi.
 */
export function buildRouteOutput(
  program: Instruction[],
  files: ScriptFile[],
  entryScene: string | undefined,
  previousCache: RouteLayoutCache | null,
): RouteOutputResult {
  const resolvedEntry = resolveEntrySceneName({ entryScene, files }, program);
  const routeMap = buildRouteMap(program, { entryScene: resolvedEntry });
  const key = routeStructureKey(routeMap);

  if (previousCache !== null && previousCache.key === key) {
    return {
      routeMap,
      routeLayout: previousCache.layout,
      cache: previousCache,
    };
  }

  const routeLayout = layoutRouteMap(routeMap);
  return {
    routeMap,
    routeLayout,
    cache: { key, layout: routeLayout },
  };
}
