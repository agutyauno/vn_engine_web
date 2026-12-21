import React, { useCallback, useMemo } from 'react';
import { useProjectStore } from '../../core/stores/projectStore';
import { useRouteMapStore } from '../../core/stores/routeMapStore';
import { MinusIcon, PlusIcon } from '../common/Icons';
import { RouteMapCanvas } from './RouteMapCanvas';

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 1.5;
const ZOOM_STEP = 0.1;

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

/**
 * Khung hiển thị Route Map: thanh chú thích & thu phóng, trạng thái biên dịch và vùng vẽ sơ đồ.
 */
export const RouteMapPane: React.FC = () => {
  const map = useRouteMapStore(s => s.map);
  const layout = useRouteMapStore(s => s.layout);
  const status = useRouteMapStore(s => s.status);
  const zoom = useRouteMapStore(s => s.zoom);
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

  const zoomPercent = Math.round(zoom * 100);
  const isMinZoom = zoomPercent <= 60;
  const isMaxZoom = zoomPercent >= 150;

  const handleZoomOut = useCallback(() => {
    if (isMinZoom) return;
    setZoom(stepZoom(zoom, -ZOOM_STEP));
  }, [isMinZoom, setZoom, zoom]);

  const handleZoomIn = useCallback(() => {
    if (isMaxZoom) return;
    setZoom(stepZoom(zoom, ZOOM_STEP));
  }, [isMaxZoom, setZoom, zoom]);

  const hasDiagram = status !== 'empty' && map !== null && layout !== null;

  return (
    <div
      data-testid="route-map-pane"
      className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden bg-tf-sidetab"
    >
      {/* Thanh công cụ: chú thích 5 loại cạnh và điều khiển thu phóng */}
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
          <RouteMapCanvas map={map} layout={layout} zoom={zoom} fileNames={fileNames} />
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4 text-center font-tf-mono text-tf-xs text-tf-muted select-none">
            Route Map appears after the script compiles.
          </div>
        )}
      </div>
    </div>
  );
};
