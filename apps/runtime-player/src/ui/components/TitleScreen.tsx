import type { JSX } from 'preact';
import { useState, useEffect, useRef, useCallback } from 'preact/hooks';
import { usePlayerState, usePlayerActions } from '../context/PlayerUIContext';
import { CreditsScreen, formatVersionLabel } from './CreditsScreen';

type TitleView = 'menu' | 'credits' | 'exited';

function cssUrl(value: string): string {
  return value.replace(/["\\\r\n]/g, '');
}

export function TitleScreen(): JSX.Element {
  const { titleConfig, hasSaveData, activeModal } = usePlayerState();
  const actions = usePlayerActions();

  const [view, setView] = useState<TitleView>('menu');
  const [logoFailed, setLogoFailed] = useState(false);

  const creditsBtnRef = useRef<HTMLButtonElement>(null);
  const shouldFocusCreditsRef = useRef(false);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setLogoFailed(false);
  }, [titleConfig?.logoUrl]);

  useEffect(() => {
    const handleKeyDown = () => {
      actions.unlockAudio();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [actions]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (view === 'menu' && shouldFocusCreditsRef.current) {
      shouldFocusCreditsRef.current = false;
      creditsBtnRef.current?.focus({ preventScroll: true });
    }
  }, [view]);

  const handleBackFromCredits = useCallback(() => {
    shouldFocusCreditsRef.current = true;
    setView('menu');
  }, []);

  const handleExit = () => {
    if (exitTimerRef.current !== null) return;
    window.close();
    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null;
      setView('exited');
    }, 300);
  };

  if (view === 'credits') {
    return <CreditsScreen titleConfig={titleConfig} onBack={handleBackFromCredits} />;
  }

  if (view === 'exited') {
    return (
      <div id="exit-screen" className="title-screen-container">
        <p className="exit-screen-message">You can close this tab now.</p>
      </div>
    );
  }

  const title = titleConfig?.title || 'Visual Novel';
  const logoUrl = titleConfig?.logoUrl;
  const showLogo = Boolean(logoUrl) && !logoFailed;
  const version = titleConfig?.version?.trim();

  const rawBg = titleConfig?.backgroundUrl;
  const hasBackground = Boolean(rawBg && rawBg.trim().length > 0);
  const bgUrl = hasBackground ? cssUrl(rawBg!.trim()) : '';

  const isHudBlocked = (activeModal ?? 'none') !== 'none' && activeModal !== 'inspect';
  const bgClass = hasBackground ? ' has-background' : '';
  const dimmedClass = isHudBlocked ? ' is-hud-dimmed' : '';
  const containerClass = `title-screen-container${bgClass}${dimmedClass}`;
  const containerStyle = hasBackground ? { backgroundImage: `url("${bgUrl}")` } : undefined;

  return (
    <div
      id="title-screen"
      className={containerClass}
      style={containerStyle}
      inert={isHudBlocked ? true : undefined}
      onPointerDown={() => actions.unlockAudio()}
      onKeyDown={() => actions.unlockAudio()}
    >
      <div id="title-menu-column" className="title-menu-column title-screen-box">
        <h1 className="title-screen-heading">
          {showLogo ? (
            <img id="title-logo" src={logoUrl} alt={title} onError={() => setLogoFailed(true)} />
          ) : (
            title
          )}
        </h1>
        <div className="title-screen-subheading">Web Engine Interactive Story</div>
        <div className="title-screen-menu">
          {hasSaveData && (
            <button
              id="btn-continue"
              type="button"
              className="title-screen-btn"
              onClick={() => actions.continueGame()}
              aria-label="Continue Game"
            >
              Continue
            </button>
          )}
          <button
            id="btn-new-game"
            type="button"
            className="title-screen-btn"
            onClick={() => actions.startNewGame()}
            aria-label="Start New Game"
          >
            New Game
          </button>
          <button
            id="btn-load-game"
            type="button"
            className="title-screen-btn"
            onClick={() => actions.openModal('load')}
            aria-label="Load Game"
          >
            Load Game
          </button>
          <button
            id="btn-settings"
            type="button"
            className="title-screen-btn"
            onClick={() => actions.openModal('settings')}
            aria-label="Open Settings"
          >
            Settings
          </button>
          <button
            ref={creditsBtnRef}
            id="btn-credits"
            type="button"
            className="title-screen-btn"
            onClick={() => setView('credits')}
            aria-label="Open Credits"
          >
            Credits
          </button>
          <button
            id="btn-exit"
            type="button"
            className="title-screen-btn"
            onClick={handleExit}
            aria-label="Exit Game"
          >
            Exit
          </button>
        </div>
      </div>
      {version && (
        <div id="title-version" className="title-version">
          {formatVersionLabel(version)}
        </div>
      )}
    </div>
  );
}
