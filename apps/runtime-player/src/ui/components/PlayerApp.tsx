import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { PlayerViewState } from '../../core/contracts';
import { DEFAULT_PLAYER_DISPLAY } from '../../core/contracts';
import { usePlayerState } from '../context/PlayerUIContext';
import { PreviewStandbyScreen } from './PreviewStandbyScreen';
import { TitleScreen } from './TitleScreen';
import { GameplayOverlay } from './GameplayOverlay';
import { SaveLoadModal } from './modals/SaveLoadModal';
import { BacklogDrawer } from './modals/BacklogDrawer';
import { GameSettingsModal } from './modals/GameSettingsModal';
import { InspectModal } from './InspectModal';
import { DesyncModal } from './modals/DesyncModal';
import { RuntimeErrorModal } from './modals/RuntimeErrorModal';
import { ToastNotification } from './ToastNotification';

interface StageScale {
  x: number;
  y: number;
}

/** HUD được thiết kế cho cạnh ngắn 1080px (sân khấu 1920×1080). */
const UI_REFERENCE_SHORT_SIDE = 1080;

/**
 * Kích thước logic của sân khấu HTML: giữ tỷ lệ dự án nhưng cạnh ngắn luôn là 1080,
 * để HUD dùng px cố định co giãn đều theo độ phân giải (TASK-APPLY-SETTINGS AC-14).
 * Renderer vẫn vẽ ở độ phân giải thật.
 */
function toLogicalStageSize(width: number, height: number): { width: number; height: number } {
  const shortSide = Math.min(width, height);
  if (shortSide <= 0) return { width, height };
  const factor = UI_REFERENCE_SHORT_SIDE / shortSide;
  return { width: Math.round(width * factor), height: Math.round(height * factor) };
}

export function PlayerApp(): JSX.Element {
  const state = usePlayerState();
  const containerRef = useRef<HTMLDivElement>(null);
  const prevModalInRenderRef = useRef<PlayerViewState['activeModal']>(state.activeModal);
  const prevModalInEffectRef = useRef<PlayerViewState['activeModal']>(state.activeModal);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // Ghi nhớ phần tử đang focus ngay khi activeModal rời 'none', trước khi commit gắn inert lên HUD.
  if (prevModalInRenderRef.current === 'none' && state.activeModal !== 'none') {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    returnFocusRef.current = activeEl instanceof HTMLElement ? activeEl : null;
  }
  prevModalInRenderRef.current = state.activeModal;

  useEffect(() => {
    const prevModal = prevModalInEffectRef.current;
    prevModalInEffectRef.current = state.activeModal;
    if (prevModal !== 'none' && state.activeModal === 'none') {
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      // Chỉ trả focus khi chưa ai đặt focus (rơi về body), để không đè lên ô nhập tự focus lại.
      const focusIsFree = !document.activeElement || document.activeElement === document.body;
      if (target && target.isConnected && focusIsFree) {
        target.focus({ preventScroll: true });
      }
    }
  }, [state.activeModal]);

  const display = state.display ?? DEFAULT_PLAYER_DISPLAY;
  const isPortrait = display.height > display.width;
  const { lockAspectRatio } = display;
  const { width: stageWidth, height: stageHeight } = toLogicalStageSize(
    display.width,
    display.height,
  );
  const [scale, setScale] = useState<StageScale>({ x: 1, y: 1 });

  useEffect(() => {
    const updateScale = () => {
      const parent = containerRef.current?.parentElement || document.body;
      const width = parent?.clientWidth || window.innerWidth || stageWidth;
      const height = parent?.clientHeight || window.innerHeight || stageHeight;
      if (width > 0 && height > 0 && stageWidth > 0 && stageHeight > 0) {
        const sx = width / stageWidth;
        const sy = height / stageHeight;
        if (lockAspectRatio) {
          const uniform = Math.min(sx, sy);
          setScale({ x: uniform, y: uniform });
        } else {
          setScale({ x: sx, y: sy });
        }
      } else {
        setScale({ x: 1, y: 1 });
      }
    };

    updateScale();

    let cleanup: (() => void) | undefined;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current?.parentElement) {
      const ro = new ResizeObserver(() => updateScale());
      ro.observe(containerRef.current.parentElement);
      cleanup = () => ro.disconnect();
    } else if (typeof window !== 'undefined') {
      window.addEventListener('resize', updateScale);
      cleanup = () => window.removeEventListener('resize', updateScale);
    }
    return cleanup;
  }, [stageWidth, stageHeight, lockAspectRatio]);

  // Lock bật: scale đồng nhất (viền đen). Lock tắt: kéo giãn theo từng trục để lấp đầy.
  const transform = lockAspectRatio ? `scale(${scale.x})` : `scale(${scale.x}, ${scale.y})`;
  // --stage-scale giữ nghĩa cũ (một số) cho CSS: hệ số nhỏ hơn của hai trục.
  const stageScale = Math.min(scale.x, scale.y);

  return (
    <div
      id="player-container"
      ref={containerRef}
      className="player-viewport-container"
      style={{ '--stage-scale': stageScale.toString() } as JSX.CSSProperties}
    >
      <main
        id="game-stage"
        className={`game-stage${isPortrait ? ' is-portrait' : ''}`}
        style={
          {
            '--stage-width': `${stageWidth}px`,
            '--stage-height': `${stageHeight}px`,
            transform,
            transformOrigin: 'center center',
          } as JSX.CSSProperties
        }
      >
        {state.mode === 'STANDBY' && <PreviewStandbyScreen />}
        {state.mode === 'TITLE' && <TitleScreen />}
        {state.mode === 'GAMEPLAY' && (
          <>
            <div id="pixi-canvas-container" className="pixi-canvas-container" />
            <GameplayOverlay />
          </>
        )}

        {state.activeModal === 'save' && <SaveLoadModal mode="save" />}
        {state.activeModal === 'load' && <SaveLoadModal mode="load" />}
        {state.activeModal === 'backlog' && <BacklogDrawer />}
        {state.activeModal === 'settings' && <GameSettingsModal />}
        {state.activeModal === 'inspect' && (
          <InspectModal
            assetUrl={state.activeInspectModal?.assetUrl}
            title={state.activeInspectModal?.title}
          />
        )}
        {state.activeModal === 'desync' && <DesyncModal data={state.desyncData} />}
        {state.activeModal === 'runtime_error' && <RuntimeErrorModal />}
        <ToastNotification />
      </main>
    </div>
  );
}
