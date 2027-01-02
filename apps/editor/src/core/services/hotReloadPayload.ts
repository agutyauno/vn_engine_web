import type { Project, Instruction, RouteWaypoint } from '@vn-engine/shared-types';
import type { HotReloadPayload } from '../stores/livePreviewStore';
import { resolveEntrySceneName } from './publishedBundle';
import { normalizeDisplaySettings, normalizeGameplaySettings } from '../utils/projectSettings';

export interface HotReloadPayloadExtra {
  scene?: string;
  line?: number;
  fileId?: string;
  preserveState?: boolean;
  startMode?: 'title' | 'scene';
  restart?: boolean;
  routeWaypoints?: RouteWaypoint[];
}

export function buildHotReloadPayload(
  project: Project,
  program: Instruction[],
  extra?: HotReloadPayloadExtra,
): HotReloadPayload {
  const payload: HotReloadPayload = {
    program,
    projectId: project.id,
    assets: project.assets,
    title: project.title,
    ...(project.author ? { author: project.author } : {}),
    ...(project.gameVersion ? { gameVersion: project.gameVersion } : {}),
    displaySettings: normalizeDisplaySettings(project.displaySettings),
    gameplaySettings: normalizeGameplaySettings(project.gameplaySettings),
    fileNames: Object.fromEntries(project.files.map(file => [file.id, file.name])),
  };

  if (project.titleSettings !== undefined) {
    payload.titleSettings = project.titleSettings;
  }

  const entryScene = resolveEntrySceneName(project, program);
  if (entryScene !== undefined) {
    payload.entryScene = entryScene;
  }

  if (extra?.scene !== undefined) {
    payload.scene = extra.scene;
  }

  if (extra?.line !== undefined) {
    payload.line = extra.line;
  }

  if (extra?.fileId !== undefined) {
    payload.fileId = extra.fileId;
  }

  if (extra?.preserveState !== undefined) {
    payload.preserveState = extra.preserveState;
  }

  if (extra?.startMode !== undefined) {
    payload.startMode = extra.startMode;
  }

  if (extra?.restart !== undefined) {
    payload.restart = extra.restart;
  }

  if (extra?.routeWaypoints !== undefined && extra.routeWaypoints.length > 0) {
    payload.routeWaypoints = extra.routeWaypoints;
  }

  return payload;
}
