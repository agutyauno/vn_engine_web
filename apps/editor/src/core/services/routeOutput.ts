import { buildRouteMap } from '@vn-engine/dsl-compiler';
import type { Instruction, RouteMap, ScriptFile } from '@vn-engine/shared-types';
import { resolveEntrySceneName } from '../utils/entryScene';

/**
 * Dựng `RouteMap` sau khi biên dịch thành công; bắt mọi lỗi để không làm gãy
 * lần biên dịch, ghi `console.error` với tiền tố `[route map]` và trả `null`.
 */
export function tryBuildRouteMap(
  program: Instruction[],
  files: ScriptFile[],
  entryScene: string | undefined,
): RouteMap | null {
  try {
    const resolvedEntry = resolveEntrySceneName({ entryScene, files }, program);
    return buildRouteMap(program, { entryScene: resolvedEntry });
  } catch (error) {
    console.error('[route map] Failed to build the route map:', error);
    return null;
  }
}
