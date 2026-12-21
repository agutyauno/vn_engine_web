import React, { useCallback, useMemo } from 'react';
import type { RouteMapEdge, RouteMapNode } from '@vn-engine/shared-types';
import { computeRoutePath, type RoutePathResult } from '../../core/services/routePins';
import { useProjectStore } from '../../core/stores/projectStore';
import { useRouteMapStore, type RoutePin } from '../../core/stores/routeMapStore';
import { CloseIcon, MinusIcon, PinIcon, PlayIcon, PlusIcon } from '../common/Icons';
import { RouteMapCanvas } from './RouteMapCanvas';

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 1.5;
const ZOOM_STEP = 0.1;

export interface RouteMapPaneProps {
  onRunToScene: (sceneName: string) => void;
  onJumpToScene: (fileId: string, line: number) => void;
}

interface LegendEntry {
  label: string;
  lineStyle: React.CSSProperties;
}

const ROUTE_LEGEND_ITEMS: ReadonlyArray<LegendEntry> = [
  {
    label: 'choice',
    lineStyle: { background: 'var(--tf-route-choice)' },
  },
  {
    label: 'goto',
    lineStyle: { background: 'var(--tf-route-goto)' },
  },
  {
    label: 'call/ret',
    lineStyle: {
      background: 'transparent',
      height: 0,
      borderTop: '2px dashed var(--tf-route-call)',
    },
  },
  {
    label: 'if',
    lineStyle: { background: 'var(--tf-route-if)' },
  },
  {
    label: 'next',
    lineStyle: {
      background: 'transparent',
      height: 0,
      borderTop: '2px dotted var(--tf-route-next)',
    },
  },
];

function stepZoom(current: number, delta: number): number {
  const next = Math.round((current + delta) * 10) / 10;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
}

function formatPinLabel(
  pin: RoutePin,
  nodeByName: ReadonlyMap<string, RouteMapNode>,
  edgeById: ReadonlyMap<string, RouteMapEdge>,
): string {
  if (pin.type === 'scene') {
    return nodeByName.get(pin.scene)?.displayName ?? pin.scene;
  }
  const edge = edgeById.get(pin.edgeId);
  if (!edge) return pin.edgeId;
  const fromLabel = nodeByName.get(edge.from)?.displayName ?? edge.from;
  const toLabel = nodeByName.get(edge.to)?.displayName ?? edge.to;
  if (edge.kind === 'choice' && edge.label) {
    return `${fromLabel} → ${toLabel} "${edge.label}"`;
  }
  if (edge.kind === 'if' && edge.label) {
    return `${fromLabel} → ${toLabel} (${edge.label})`;
  }
  return `${fromLabel} → ${toLabel} (${edge.kind})`;
}

/**
 * Khung hiển thị Route Map: thanh chú thích, lọc file, thu phóng, vùng vẽ sơ đồ
 * và khung thông tin scene/ghim bên dưới.
 */
export const RouteMapPane: React.FC<RouteMapPaneProps> = ({ onRunToScene, onJumpToScene }) => {
  const map = useRouteMapStore(s => s.map);
  const layout = useRouteMapStore(s => s.layout);
  const status = useRouteMapStore(s => s.status);
  const selectedScene = useRouteMapStore(s => s.selectedScene);
  const pins = useRouteMapStore(s => s.pins);
  const showPath = useRouteMapStore(s => s.showPath);
  const fileFilter = useRouteMapStore(s => s.fileFilter);
  const zoom = useRouteMapStore(s => s.zoom);

  const select = useRouteMapStore(s => s.select);
  const togglePin = useRouteMapStore(s => s.togglePin);
  const removePin = useRouteMapStore(s => s.removePin);
  const clearPins = useRouteMapStore(s => s.clearPins);
  const setShowPath = useRouteMapStore(s => s.setShowPath);
  const setFileFilter = useRouteMapStore(s => s.setFileFilter);
  const setZoom = useRouteMapStore(s => s.setZoom);

  const files = useProjectStore(s => s.project?.files);

  const fileNames = useMemo<Record<string, string>>(() => {
    const record: Record<string, string> = {};
    if (files) {
      for (const file of files) {
        record[file.id] = file.name;
      }
    }
    return record;
  }, [files]);

  const { nodeByName, edgeById } = useMemo(() => {
    const nMap = new Map<string, RouteMapNode>();
    const eMap = new Map<string, RouteMapEdge>();
    if (map) {
      for (const node of map.nodes) {
        nMap.set(node.name, node);
      }
      for (const edge of map.edges) {
        eMap.set(edge.id, edge);
      }
    }
    return { nodeByName: nMap, edgeById: eMap };
  }, [map]);

  const selectedNode = useMemo(
    () => (selectedScene !== null ? (nodeByName.get(selectedScene) ?? null) : null),
    [nodeByName, selectedScene],
  );

  const routePath = useMemo<RoutePathResult | null>(() => {
    if (!map || !selectedNode) return null;
    return computeRoutePath(map, pins, selectedNode.name);
  }, [map, pins, selectedNode]);

  const activeCanvasPath =
    selectedNode !== null && selectedNode.reachable && routePath?.reachable ? routePath : null;

  const outgoingEdges = useMemo(() => {
    if (!map || !selectedNode) return [];
    return map.edges.filter(edge => edge.from === selectedNode.name && edge.kind !== 'return');
  }, [map, selectedNode]);

  const pinnedSceneSet = useMemo(() => {
    const set = new Set<string>();
    for (const pin of pins) {
      if (pin.type === 'scene') set.add(pin.scene);
    }
    return set;
  }, [pins]);

  const pinnedEdgeSet = useMemo(() => {
    const set = new Set<string>();
    for (const pin of pins) {
      if (pin.type === 'edge') set.add(pin.edgeId);
    }
    return set;
  }, [pins]);

  const zoomPercent = Math.round(zoom * 100);
  const isMinZoom = zoomPercent <= 40;
  const isMaxZoom = zoomPercent >= 150;

  const handleZoomOut = useCallback(() => {
    if (isMinZoom) return;
    setZoom(stepZoom(zoom, -ZOOM_STEP));
  }, [isMinZoom, setZoom, zoom]);

  const handleZoomIn = useCallback(() => {
    if (isMaxZoom) return;
    setZoom(stepZoom(zoom, ZOOM_STEP));
  }, [isMaxZoom, setZoom, zoom]);

  const handleSelectScene = useCallback(
    (sceneName: string) => {
      select(sceneName);
    },
    [select],
  );

  const handleToggleScenePin = useCallback(
    (sceneName: string) => {
      togglePin({ type: 'scene', scene: sceneName });
    },
    [togglePin],
  );

  const handleToggleEdgePin = useCallback(
    (edgeId: string) => {
      togglePin({ type: 'edge', edgeId });
    },
    [togglePin],
  );

  const hasDiagram = status !== 'empty' && map !== null && layout !== null;
  const selectValue =
    fileFilter === 'all' || (files?.some(file => file.id === fileFilter) ?? false)
      ? fileFilter
      : 'all';

  const entryLabel = map?.entryScene ?? 'entry';
  const isSelectedScenePinned = selectedNode !== null && pinnedSceneSet.has(selectedNode.name);

  return (
    <div
      data-testid="route-map-pane"
      className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden bg-tf-sidetab"
    >
      {/* Thanh công cụ: chú thích 5 loại cạnh, lọc theo file và điều khiển thu phóng */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-tf-border bg-tf-sidetab px-2.5 overflow-x-auto">
        <div className="flex items-center gap-2.5 text-tf-xs font-semibold text-tf-ink-2 whitespace-nowrap">
          {ROUTE_LEGEND_ITEMS.map(item => (
            <span key={item.label} className="inline-flex items-center gap-1">
              <span
                aria-hidden="true"
                className="inline-block w-[14px] h-[2.5px] rounded-[2px]"
                style={item.lineStyle}
              />
              <span>{item.label}</span>
            </span>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <select
            aria-label="Filter by script"
            value={selectValue}
            onChange={e => setFileFilter(e.target.value)}
            className="h-6 max-w-[140px] rounded-[6px] border border-tf-border-strong bg-tf-card px-1.5 font-tf-mono text-tf-xs font-semibold text-tf-ink cursor-pointer"
          >
            <option value="all">Cluster: All</option>
            {(files ?? []).map(file => (
              <option key={file.id} value={file.id}>
                {file.name}
              </option>
            ))}
          </select>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={isMinZoom}
              onClick={handleZoomOut}
              className="inline-flex h-6 w-[26px] items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card p-0 text-tf-ink cursor-pointer transition-colors hover:bg-tf-hover disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <MinusIcon size={13} aria-hidden="true" />
            </button>
            <span className="min-w-[38px] text-center font-tf-mono text-tf-xs font-bold tabular-nums text-tf-ink">
              {`${zoomPercent}%`}
            </span>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={isMaxZoom}
              onClick={handleZoomIn}
              className="inline-flex h-6 w-[26px] items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card p-0 text-tf-ink cursor-pointer transition-colors hover:bg-tf-hover disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <PlusIcon size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Dòng báo bản cũ khi lần biên dịch gần nhất thất bại */}
      {status === 'stale' && hasDiagram && (
        <div
          role="status"
          className="shrink-0 border-b border-tf-warning-bd bg-tf-warning-bg px-2.5 py-1 text-tf-xs font-semibold text-tf-warning-fg"
        >
          Showing the last successful build.
        </div>
      )}

      {/* Vùng cuộn nền lưới chấm */}
      <div
        style={{
          backgroundImage: 'radial-gradient(var(--tf-border-strong) 1px, transparent 1px)',
          backgroundSize: '18px 18px',
        }}
        className="relative flex-1 min-h-0 overflow-auto bg-tf-sidetab p-3.5"
      >
        {hasDiagram ? (
          <RouteMapCanvas
            map={map}
            layout={layout}
            zoom={zoom}
            fileNames={fileNames}
            selectedScene={selectedScene}
            pins={pins}
            showPath={showPath}
            path={activeCanvasPath}
            fileFilter={selectValue}
            onSelectScene={handleSelectScene}
            onToggleScenePin={handleToggleScenePin}
            onToggleEdgePin={handleToggleEdgePin}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4 text-center font-tf-mono text-tf-xs text-tf-muted select-none">
            Route Map appears after the script compiles.
          </div>
        )}
      </div>

      {/* Khung thông tin dưới sơ đồ */}
      <div className="shrink-0 max-h-[42%] overflow-y-auto border-t border-tf-border-strong bg-tf-dock-header px-3 py-2.5 text-tf-xs">
        {selectedNode && map ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-baseline gap-2">
                <h3 className="m-0 truncate font-tf-mono text-tf-sm font-bold text-tf-ink">
                  {selectedNode.displayName}
                </h3>
                <span className="shrink-0 font-tf-mono text-tf-xs text-tf-ink-2">
                  {`${fileNames[selectedNode.fileId] ?? selectedNode.fileId}:L${selectedNode.line}`}
                </span>
              </div>

              {!selectedNode.reachable ? (
                <span className="inline-flex items-center rounded-full border border-tf-route-rose-bd bg-tf-route-rose-bg px-2 py-0.5 font-tf-mono text-tf-xs font-bold text-tf-route-rose-fg">
                  {`Unreachable from ${entryLabel}`}
                </span>
              ) : routePath?.reachable ? (
                <span className="inline-flex items-center rounded-full border border-tf-route-sage-bd bg-tf-route-path-bg px-2 py-0.5 font-tf-mono text-tf-xs font-bold text-tf-route-call">
                  {`Path: ${routePath.branches} branch(es)`}
                </span>
              ) : (
                <span className="inline-flex items-center rounded-full border border-tf-warning-bd bg-tf-warning-bg px-2 py-0.5 font-tf-mono text-tf-xs font-bold text-tf-warning-fg">
                  No path through pinned steps
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!selectedNode.reachable}
                title={
                  !selectedNode.reachable
                    ? `This scene is unreachable from ${entryLabel}`
                    : undefined
                }
                onClick={() => onRunToScene(selectedNode.name)}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-tf-apricot bg-tf-apricot px-2.5 text-tf-xs font-bold text-tf-apricot-on cursor-pointer transition-colors hover:bg-tf-apricot-hover disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <PlayIcon size={11} aria-hidden="true" />
                <span>Run to Scene</span>
              </button>

              <button
                type="button"
                onClick={() => onJumpToScene(selectedNode.fileId, selectedNode.line)}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-tf-border-strong bg-tf-card px-2.5 text-tf-xs font-semibold text-tf-ink cursor-pointer transition-colors hover:bg-tf-hover"
              >
                Jump to Code
              </button>

              <button
                type="button"
                aria-pressed={isSelectedScenePinned}
                onClick={() => handleToggleScenePin(selectedNode.name)}
                className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2.5 text-tf-xs font-semibold cursor-pointer transition-colors ${
                  isSelectedScenePinned
                    ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                    : 'border-tf-border-strong bg-tf-card text-tf-ink hover:bg-tf-hover'
                }`}
              >
                <PinIcon size={12} aria-hidden="true" />
                <span>{isSelectedScenePinned ? 'Unpin scene' : 'Pin scene'}</span>
              </button>

              <button
                type="button"
                aria-pressed={showPath}
                onClick={() => setShowPath(!showPath)}
                className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2.5 text-tf-xs font-semibold cursor-pointer transition-colors ${
                  showPath
                    ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                    : 'border-tf-border-strong bg-tf-card text-tf-ink hover:bg-tf-hover'
                }`}
              >
                Show Path
              </button>
            </div>

            {/* Danh sách cạnh đi ra (bỏ return) */}
            <div className="flex flex-col gap-1">
              <span className="text-tf-xs font-bold uppercase tracking-wide text-tf-muted">
                Outgoing
              </span>
              {outgoingEdges.length > 0 ? (
                <ul aria-label="Outgoing" className="m-0 flex list-none flex-col gap-1 p-0">
                  {outgoingEdges.map(edge => {
                    const isPinned = pinnedEdgeSet.has(edge.id);
                    const targetDisplay = nodeByName.get(edge.to)?.displayName ?? edge.to;
                    const edgeDetail =
                      edge.kind === 'choice' && edge.label
                        ? `"${edge.label}"`
                        : edge.label
                          ? edge.label
                          : undefined;

                    return (
                      <li
                        key={edge.id}
                        className="flex items-center justify-between gap-2 rounded-[6px] border border-tf-border bg-tf-card px-2 py-1"
                      >
                        <div className="flex min-w-0 items-center gap-1.5 font-tf-mono text-tf-xs text-tf-ink">
                          <span className="shrink-0 rounded bg-tf-neutral-bg px-1 py-px text-tf-xs font-bold text-tf-neutral-fg">
                            {edge.kind}
                          </span>
                          <span className="truncate">{`→ ${targetDisplay}`}</span>
                          {edgeDetail !== undefined && (
                            <span className="truncate text-tf-ink-2">{edgeDetail}</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleToggleEdgePin(edge.id)}
                          className={`inline-flex h-6 shrink-0 items-center rounded-[5px] border px-2 text-tf-xs font-semibold cursor-pointer transition-colors ${
                            isPinned
                              ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                              : 'border-tf-border-strong bg-tf-sidetab text-tf-ink hover:bg-tf-hover'
                          }`}
                        >
                          {isPinned ? 'Unpin' : 'Pin'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="m-0 font-tf-mono text-tf-xs text-tf-muted">
                  No outgoing transitions.
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="m-0 font-tf-mono text-tf-xs text-tf-muted">
            Select a scene to see its route.
          </p>
        )}

        {/* Danh sách các bước đã ghim theo thứ tự */}
        {pins.length > 0 && (
          <div className="mt-2.5 flex flex-col gap-1 border-t border-tf-border pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-tf-xs font-bold uppercase tracking-wide text-tf-muted">
                Pinned steps
              </span>
              <button
                type="button"
                onClick={clearPins}
                className="inline-flex h-6 items-center rounded-[5px] border border-tf-border-strong bg-tf-card px-2 text-tf-xs font-semibold text-tf-ink cursor-pointer transition-colors hover:bg-tf-hover"
              >
                Clear pins
              </button>
            </div>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {pins.map((pin, index) => {
                const order = index + 1;
                const label = formatPinLabel(pin, nodeByName, edgeById);
                return (
                  <li
                    key={pin.type === 'scene' ? `scene:${pin.scene}` : `edge:${pin.edgeId}`}
                    className="flex items-center justify-between gap-2 rounded-[6px] border border-tf-border bg-tf-card px-2 py-1 font-tf-mono text-tf-xs text-tf-ink"
                  >
                    <span className="min-w-0 truncate">{`${order}. ${label}`}</span>
                    <button
                      type="button"
                      aria-label={`Remove pin ${order}`}
                      onClick={() => removePin(index)}
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-tf-border-strong bg-tf-sidetab p-0 text-tf-ink-2 cursor-pointer transition-colors hover:bg-tf-hover hover:text-tf-ink"
                    >
                      <CloseIcon size={11} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
};
