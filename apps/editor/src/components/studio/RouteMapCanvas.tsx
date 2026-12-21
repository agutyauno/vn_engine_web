import React, { useId } from 'react';
import type { RouteMap, RouteMapEdgeKind, RouteMapNode } from '@vn-engine/shared-types';
import type { RouteLayout } from '../../core/services/routeLayout';
import { AlertTriangleIcon } from '../common/Icons';

export interface RouteMapCanvasProps {
  map: RouteMap;
  layout: RouteLayout;
  zoom: number;
  fileNames: Record<string, string>;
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
  return points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
}

function truncateEdgeLabel(label: string): string {
  if (label.length <= MAX_EDGE_LABEL_CHARS) return label;
  return `${label.slice(0, MAX_EDGE_LABEL_CHARS)}…`;
}

function buildNodeAriaLabel(node: RouteMapNode, fileName: string): string {
  const parts = [node.displayName, `${fileName} line ${node.line}`];
  if (node.isEntry) parts.push('entry');
  if (node.hasEnd) parts.push('ends');
  if (!node.reachable) parts.push('unreachable');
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
}) => {
  const markerPrefix = useId().replace(/:/g, '');
  const scaledWidth = layout.width * zoom;
  const scaledHeight = layout.height * zoom;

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
          return (
            <div
              key={cluster.fileId}
              style={{
                left: `${cluster.x}px`,
                top: `${cluster.y}px`,
                width: `${cluster.width}px`,
                height: `${cluster.height}px`,
              }}
              className="absolute rounded-[12px] border-[1.5px] border-dashed border-tf-border-strong bg-tf-canvas/75"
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
              (edge.kind === 'choice' || edge.kind === 'if') &&
              edge.label !== undefined &&
              edge.label.length > 0;
            const fullLabel = hasVisibleLabel ? edge.label : undefined;
            const shortLabel = fullLabel !== undefined ? truncateEdgeLabel(fullLabel) : undefined;
            const labelAt = edgeLayout.labelAt;
            const labelWidth =
              shortLabel !== undefined ? Math.max(44, shortLabel.length * 6.8 + 14) : 0;

            return (
              <g key={edge.id} data-edge-id={edge.id}>
                {fullLabel !== undefined && <title>{fullLabel}</title>}
                {/* Vùng bấm trong suốt rộng 12 px dọc theo đường cạnh */}
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={12}
                  className="pointer-events-stroke"
                />
                <path
                  d={d}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={2}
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
              </g>
            );
          })}
        </svg>

        {/* Các nút scene */}
        {map.nodes.map(node => {
          const box = layout.nodes[node.name];
          if (!box) return null;

          const fileName = fileNames[node.fileId] ?? node.fileId;
          const ariaLabel = buildNodeAriaLabel(node, fileName);
          const isUnreachable = !node.reachable;

          return (
            <button
              key={node.name}
              type="button"
              data-scene={node.name}
              aria-label={ariaLabel}
              style={{
                left: `${box.x}px`,
                top: `${box.y}px`,
                width: `${box.width}px`,
                height: `${box.height}px`,
              }}
              className={`absolute flex flex-col justify-between rounded-[10px] border-[1.5px] px-2.5 py-1.5 text-left cursor-pointer transition-[transform,border-color,opacity,background-color] duration-120 ease-out hover:-translate-y-px hover:border-tf-route-call ${
                isUnreachable
                  ? 'border-dashed border-tf-route-rose-bd bg-tf-route-rose-bg'
                  : 'border-solid border-tf-border-strong bg-tf-card'
              }`}
            >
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
