import React, { useId, useMemo } from 'react';
import type {
  RouteMap,
  RouteMapEdge,
  RouteMapEdgeKind,
  RouteMapNode,
} from '@vn-engine/shared-types';
import type { RouteLayout } from '../../core/services/routeLayout';
import type { RoutePathResult } from '../../core/services/routePins';
import type { RoutePin } from '../../core/stores/routeMapStore';
import { AlertTriangleIcon } from '../common/Icons';

export interface RouteMapCanvasProps {
  map: RouteMap;
  layout: RouteLayout;
  zoom: number;
  fileNames: Record<string, string>;
  selectedScene?: string | null;
  pins?: ReadonlyArray<RoutePin>;
  showPath?: boolean;
  path?: RoutePathResult | null;
  fileFilter?: string;
  onSelectScene?: (sceneName: string) => void;
  onToggleScenePin?: (sceneName: string) => void;
  onToggleEdgePin?: (edgeId: string) => void;
}

type EdgeColorKind = 'choice' | 'goto' | 'call' | 'if' | 'next';

const EDGE_COLOR_KINDS: ReadonlyArray<EdgeColorKind> = ['choice', 'goto', 'call', 'if', 'next'];

const MAX_EDGE_LABEL_CHARS = 24;

function resolveEdgeColorKind(kind: RouteMapEdgeKind): EdgeColorKind {
  return kind === 'return' ? 'call' : kind;
}

function edgeDashArray(kind: RouteMapEdgeKind): string | undefined {
  if (kind === 'call' || kind === 'return') return '5 4';
  if (kind === 'next') return '2 3';
  return undefined;
}

function buildPolylinePath(points: ReadonlyArray<readonly [number, number]>): string {
  const CORNER_RADIUS = 6;
  const EPS = 0.01;

  // Lọc toạ độ không hợp lệ, gộp điểm trùng và bỏ điểm giữa đoạn thẳng cùng hướng.
  const clean: Array<readonly [number, number]> = [];
  for (const pt of points) {
    const x = pt[0];
    const y = pt[1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    const last = clean[clean.length - 1];
    if (last && Math.abs(last[0] - x) <= EPS && Math.abs(last[1] - y) <= EPS) {
      continue;
    }

    const before = clean[clean.length - 2];
    if (before && last) {
      const dx1 = last[0] - before[0];
      const dy1 = last[1] - before[1];
      const dx2 = x - last[0];
      const dy2 = y - last[1];
      const len1 = Math.hypot(dx1, dy1);
      const len2 = Math.hypot(dx2, dy2);
      if (len1 > 0 && len2 > 0) {
        const cross = Math.abs(dx1 * dy2 - dy1 * dx2) / (len1 * len2);
        const dot = dx1 * dx2 + dy1 * dy2;
        if (cross <= 1e-6 && dot > 0) {
          clean.pop();
        }
      }
    }

    clean.push([x, y]);
  }

  const first = clean[0];
  if (!first) return '';
  if (clean.length === 1) return `M ${first[0]} ${first[1]}`;

  const commands: string[] = [`M ${first[0]} ${first[1]}`];
  let curX = first[0];
  let curY = first[1];

  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];
    if (!prev || !curr || !next) continue;

    const ux = curr[0] - prev[0];
    const uy = curr[1] - prev[1];
    const vx = next[0] - curr[0];
    const vy = next[1] - curr[1];
    const len1 = Math.hypot(ux, uy);
    const len2 = Math.hypot(vx, vy);

    if (len1 <= EPS || len2 <= EPS) {
      if (curr[0] !== curX || curr[1] !== curY) {
        commands.push(`L ${curr[0]} ${curr[1]}`);
        curX = curr[0];
        curY = curr[1];
      }
      continue;
    }

    const r = Math.min(CORNER_RADIUS, len1 / 2, len2 / 2);
    const sx = curr[0] - (ux / len1) * r;
    const sy = curr[1] - (uy / len1) * r;
    const ex = curr[0] + (vx / len2) * r;
    const ey = curr[1] + (vy / len2) * r;

    if (Math.abs(sx - curX) > 1e-9 || Math.abs(sy - curY) > 1e-9) {
      commands.push(`L ${sx} ${sy}`);
    }
    commands.push(`Q ${curr[0]} ${curr[1]} ${ex} ${ey}`);
    curX = ex;
    curY = ey;
  }

  const last = clean[clean.length - 1];
  if (last && (Math.abs(last[0] - curX) > 1e-9 || Math.abs(last[1] - curY) > 1e-9)) {
    commands.push(`L ${last[0]} ${last[1]}`);
  }

  return commands.join(' ');
}

function computePolylineMidpoint(
  points: ReadonlyArray<readonly [number, number]>,
): readonly [number, number] {
  if (points.length === 0) return [0, 0];
  const first = points[0];
  if (!first || points.length === 1) return first ?? [0, 0];

  let totalLength = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    totalLength += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  if (totalLength === 0) return first;

  const target = totalLength / 2;
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (walked + segLen >= target && segLen > 0) {
      const ratio = (target - walked) / segLen;
      return [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
    }
    walked += segLen;
  }
  return points[points.length - 1] ?? first;
}

function truncateEdgeLabel(label: string): string {
  if (label.length <= MAX_EDGE_LABEL_CHARS) return label;
  return `${label.slice(0, MAX_EDGE_LABEL_CHARS)}…`;
}

/**
 * Tạo nội dung `<title>` cho cạnh có nhãn: riêng cạnh `return` có `callees` nêu rõ đích và lời gọi.
 */
function buildEdgeTitle(edge: RouteMapEdge, fullLabel: string): string {
  if (edge.kind === 'return' && edge.callees && edge.callees.length > 0) {
    const calls = edge.callees.map(callee => `'call ${callee}'`).join(' or ');
    return `Returns to '${edge.to}' after ${calls}`;
  }
  return fullLabel;
}

function buildNodeAriaLabel(node: RouteMapNode, fileName: string, pinNumber?: number): string {
  const parts = [node.displayName, `${fileName} line ${node.line}`];
  if (node.isEntry) parts.push('entry');
  if (node.hasEnd) parts.push('ends');
  if (!node.reachable) parts.push('unreachable');
  if (pinNumber !== undefined) parts.push(`pinned ${pinNumber}`);
  return parts.join(', ');
}

/**
 * Vẽ phần đồ thị Route Map (khung file, các cạnh SVG và các nút scene) theo bố trí sẵn có.
 */
const RouteMapCanvasComponent: React.FC<RouteMapCanvasProps> = ({
  map,
  layout,
  zoom,
  fileNames,
  selectedScene = null,
  pins = [],
  showPath = false,
  path = null,
  fileFilter = 'all',
  onSelectScene,
  onToggleScenePin,
  onToggleEdgePin,
}) => {
  const markerPrefix = useId().replace(/:/g, '');
  const scaledWidth = layout.width * zoom;
  const scaledHeight = layout.height * zoom;

  const { scenePinNumbers, edgePinNumbers } = useMemo(() => {
    const sceneMap = new Map<string, number>();
    const edgeMap = new Map<string, number>();
    pins.forEach((pin, idx) => {
      const order = idx + 1;
      if (pin.type === 'scene') {
        sceneMap.set(pin.scene, order);
      } else {
        edgeMap.set(pin.edgeId, order);
      }
    });
    return { scenePinNumbers: sceneMap, edgePinNumbers: edgeMap };
  }, [pins]);

  const nodeFileByName = useMemo(() => {
    const record = new Map<string, string>();
    for (const node of map.nodes) {
      record.set(node.name, node.fileId);
    }
    return record;
  }, [map.nodes]);

  const hasHighlightedPath = showPath && path !== null && path.reachable;
  const pathNodeSet = useMemo(
    () => (hasHighlightedPath && path ? new Set(path.nodes) : new Set<string>()),
    [hasHighlightedPath, path],
  );
  const pathEdgeSet = useMemo(
    () => (hasHighlightedPath && path ? new Set(path.edgeIds) : new Set<string>()),
    [hasHighlightedPath, path],
  );

  return (
    <div
      style={{
        width: `${scaledWidth}px`,
        height: `${scaledHeight}px`,
        position: 'relative',
      }}
    >
      <div
        role="group"
        aria-label="Route Map"
        style={{
          width: `${layout.width}px`,
          height: `${layout.height}px`,
          transform: `scale(${zoom})`,
          transformOrigin: 'top left',
        }}
        className="relative m-0 transition-transform duration-150 ease-out"
      >
        {/* Khung cụm theo từng file kịch bản */}
        {layout.clusters.map(cluster => {
          const clusterLabel = fileNames[cluster.fileId] ?? cluster.fileId;
          const isDimmedCluster = fileFilter !== 'all' && cluster.fileId !== fileFilter;
          return (
            <div
              key={cluster.fileId}
              style={{
                left: `${cluster.x}px`,
                top: `${cluster.y}px`,
                width: `${cluster.width}px`,
                height: `${cluster.height}px`,
              }}
              className={`absolute rounded-[12px] border-[1.5px] border-dashed border-tf-border-strong bg-tf-canvas/75 transition-opacity duration-150 ${
                isDimmedCluster ? 'opacity-35' : ''
              }`}
            >
              <span className="absolute top-2 left-3 rounded-full border border-tf-border bg-tf-dock-header px-2 py-px font-tf-mono text-tf-xs font-bold text-tf-ink-2">
                {clusterLabel}
              </span>
            </div>
          );
        })}

        {/* Lớp vẽ cạnh vuông góc và nhãn cạnh */}
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
        >
          <defs>
            {EDGE_COLOR_KINDS.map(kind => (
              <marker
                key={kind}
                id={`${markerPrefix}-arr-${kind}`}
                markerWidth={8}
                markerHeight={8}
                refX={7}
                refY={4}
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 z" style={{ fill: `var(--tf-route-${kind})` }} />
              </marker>
            ))}
          </defs>

          {map.edges.map(edge => {
            const edgeLayout = layout.edges[edge.id];
            if (!edgeLayout || edgeLayout.points.length === 0) return null;

            const d = buildPolylinePath(edgeLayout.points);
            const colorKind = resolveEdgeColorKind(edge.kind);
            const strokeColor = `var(--tf-route-${colorKind})`;
            const dashArray = edgeDashArray(edge.kind);
            const hasVisibleLabel =
              (edge.kind === 'choice' || edge.kind === 'if' || edge.kind === 'return') &&
              edge.label !== undefined &&
              edge.label.length > 0;
            const fullLabel = hasVisibleLabel ? edge.label : undefined;
            const shortLabel = fullLabel !== undefined ? truncateEdgeLabel(fullLabel) : undefined;
            const edgeTitle = fullLabel !== undefined ? buildEdgeTitle(edge, fullLabel) : undefined;
            const labelAt = edgeLayout.labelAt;
            const labelWidth =
              shortLabel !== undefined ? Math.max(44, shortLabel.length * 6.8 + 14) : 0;

            const isEdgeOnPath = hasHighlightedPath && pathEdgeSet.has(edge.id);
            const pinNumber = edgePinNumbers.get(edge.id);
            const isEdgePinned = pinNumber !== undefined;
            const strokeWidth =
              isEdgeOnPath && isEdgePinned ? 4 : isEdgeOnPath ? 3.5 : isEdgePinned ? 3 : 2;

            const fromFile = nodeFileByName.get(edge.from);
            const toFile = nodeFileByName.get(edge.to);
            const isDimmedByFilter =
              fileFilter !== 'all' && fromFile !== fileFilter && toFile !== fileFilter;
            const isDimmedByPath = hasHighlightedPath && !isEdgeOnPath;
            const groupOpacity = isDimmedByFilter || isDimmedByPath ? 0.3 : undefined;

            const pinBadgePos =
              pinNumber !== undefined
                ? labelAt !== undefined && shortLabel !== undefined
                  ? ([labelAt[0] - labelWidth / 2, labelAt[1] - 9] as const)
                  : computePolylineMidpoint(edgeLayout.points)
                : undefined;

            return (
              <g
                key={edge.id}
                data-edge-id={edge.id}
                opacity={groupOpacity}
                onClick={() => {
                  if (edge.pinnable) {
                    onToggleEdgePin?.(edge.id);
                  }
                }}
              >
                {edgeTitle !== undefined && <title>{edgeTitle}</title>}
                {/* Vùng bấm trong suốt rộng 12 px dọc theo đường cạnh */}
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={12}
                  pointerEvents="stroke"
                  style={edge.pinnable ? { cursor: 'pointer' } : undefined}
                />
                <path
                  d={d}
                  data-on-path={isEdgeOnPath ? 'true' : undefined}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={strokeWidth}
                  strokeDasharray={dashArray}
                  markerEnd={`url(#${markerPrefix}-arr-${colorKind})`}
                  className="transition-[opacity,stroke-width] duration-150 ease-out"
                />
                {shortLabel !== undefined && labelAt !== undefined && (
                  <g>
                    <rect
                      x={labelAt[0] - labelWidth / 2}
                      y={labelAt[1] - 9}
                      width={labelWidth}
                      height={18}
                      rx={5}
                      fill="var(--tf-canvas)"
                      stroke="var(--tf-border-strong)"
                      strokeWidth={1}
                    />
                    <text
                      x={labelAt[0]}
                      y={labelAt[1] + 3.5}
                      textAnchor="middle"
                      fill={strokeColor}
                      className="font-tf-mono text-tf-xs font-bold"
                    >
                      {shortLabel}
                    </text>
                  </g>
                )}
                {pinNumber !== undefined && pinBadgePos !== undefined && (
                  <g>
                    <circle
                      cx={pinBadgePos[0]}
                      cy={pinBadgePos[1]}
                      r={8}
                      fill="var(--tf-apricot)"
                      stroke="var(--tf-canvas)"
                      strokeWidth={1.5}
                    />
                    <text
                      x={pinBadgePos[0]}
                      y={pinBadgePos[1] + 3.5}
                      textAnchor="middle"
                      fill="var(--tf-apricot-on)"
                      className="font-tf-mono text-tf-xs font-bold"
                    >
                      {pinNumber}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>

        {/* Các nút scene */}
        {map.nodes.map(node => {
          const box = layout.nodes[node.name];
          if (!box) return null;

          const fileName = fileNames[node.fileId] ?? node.fileId;
          const pinNumber = scenePinNumbers.get(node.name);
          const ariaLabel = buildNodeAriaLabel(node, fileName, pinNumber);
          const isUnreachable = !node.reachable;
          const isSelected = selectedScene === node.name;
          const isOnPath = hasHighlightedPath && pathNodeSet.has(node.name);
          const isDimmedByFilter = fileFilter !== 'all' && node.fileId !== fileFilter;
          const isDimmedByPath = hasHighlightedPath && !isOnPath;

          const surfaceClass = isUnreachable
            ? 'border-dashed border-tf-route-rose-bd bg-tf-route-rose-bg'
            : isOnPath
              ? 'border-solid border-tf-route-call bg-tf-route-path-bg'
              : 'border-solid border-tf-border-strong bg-tf-card';

          const selectionClass = isSelected ? 'ring-2 ring-tf-apricot' : '';
          const opacityClass = isDimmedByFilter || isDimmedByPath ? 'opacity-35' : '';

          return (
            <button
              key={node.name}
              type="button"
              data-scene={node.name}
              data-on-path={isOnPath ? 'true' : undefined}
              aria-current={isSelected ? 'true' : undefined}
              aria-label={ariaLabel}
              onClick={event => {
                if (event.shiftKey) {
                  onToggleScenePin?.(node.name);
                } else {
                  onSelectScene?.(node.name);
                }
              }}
              style={{
                left: `${box.x}px`,
                top: `${box.y}px`,
                width: `${box.width}px`,
                height: `${box.height}px`,
              }}
              className={`absolute flex flex-col justify-between rounded-[10px] border-[1.5px] px-2.5 py-1.5 text-left cursor-pointer transition-[transform,border-color,opacity,background-color] duration-120 ease-out hover:-translate-y-px hover:border-tf-route-call ${surfaceClass} ${selectionClass} ${opacityClass}`}
            >
              {pinNumber !== undefined && (
                <span className="absolute -top-2 -right-2 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full border border-tf-canvas bg-tf-apricot px-1 font-tf-mono text-tf-xs font-bold leading-none text-tf-apricot-on">
                  {pinNumber}
                </span>
              )}

              <div className="flex w-full min-w-0 items-center justify-between gap-1">
                <span className="min-w-0 truncate font-tf-mono text-tf-sm font-bold text-tf-ink">
                  {node.displayName}
                </span>
                {node.isEntry && (
                  <span className="inline-flex shrink-0 items-center rounded-full border border-tf-route-honey-bd bg-tf-route-honey-bg px-[7px] py-[2px] text-tf-xs font-bold leading-[1.3] whitespace-nowrap text-tf-route-honey-fg">
                    ENTRY
                  </span>
                )}
              </div>

              <div className="flex w-full min-w-0 items-center justify-between gap-1.5 text-tf-xs text-tf-ink-2">
                <span className="shrink-0 font-tf-mono tabular-nums">{`L${node.line}`}</span>
                {(node.hasEnd || isUnreachable) && (
                  <div className="flex min-w-0 items-center gap-1">
                    {node.hasEnd && (
                      <span className="inline-flex shrink-0 items-center rounded-full border border-tf-route-sage-bd bg-tf-route-sage-bg px-[7px] py-[2px] text-tf-xs font-bold leading-[1.3] whitespace-nowrap text-tf-route-sage-fg">
                        END
                      </span>
                    )}
                    {isUnreachable && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-tf-route-rose-bd bg-tf-route-rose-bg px-[7px] py-[2px] text-tf-xs font-bold leading-[1.3] whitespace-nowrap text-tf-route-rose-fg">
                        <AlertTriangleIcon size={11} aria-hidden="true" />
                        UNREACHABLE
                      </span>
                    )}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const RouteMapCanvas = React.memo(RouteMapCanvasComponent);
