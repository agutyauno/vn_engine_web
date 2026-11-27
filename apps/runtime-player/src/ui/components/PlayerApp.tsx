import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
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
import { ToastNotification } from './ToastNotification';

interface StageScale {
  x: number;
  y: number;
}

export function PlayerApp(): JSX.Element {
  const state = usePlayerState();
  const containerRef = useRef<HTMLDivElement>(null);
  const display = state.display ?? DEFAULT_PLAYER_DISPLAY;
  const { width: stageWidth, height: stageHeight, lockAspectRatio } = display;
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
        className="game-stage"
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
        <ToastNotification />
      </main>
    </div>
  );
}
