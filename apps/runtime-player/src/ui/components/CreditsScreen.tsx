import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { TitleScreenConfig } from '../../core/contracts';

export interface CreditsScreenProps {
  titleConfig: TitleScreenConfig | undefined | null;
  onBack: () => void;
}

/**
 * Chuẩn hoá nhãn phiên bản: giữ nguyên nếu đã bắt đầu bằng "v"/"V", ngược lại thêm "v".
 */
export function formatVersionLabel(version: string): string {
  const trimmed = version.trim();
  return /^[vV]/.test(trimmed) ? trimmed : `v${trimmed}`;
}

/**
 * Màn Credits & About hiển thị thông tin tác giả, phiên bản và credits dạng chữ thuần.
 */
export function CreditsScreen({ titleConfig, onBack }: CreditsScreenProps): JSX.Element {
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    backBtnRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onBackRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const title = titleConfig?.title || 'Visual Novel';
  const author = titleConfig?.author?.trim();
  const version = titleConfig?.version?.trim();
  const credits = titleConfig?.credits;
  const hasCredits = Boolean(credits && credits.trim().length > 0);
  const hasMeta = Boolean(author || version);

  return (
    <div id="credits-screen" className="title-screen-container">
      <div className="credits-screen-box" role="region" aria-label="Credits and About">
        <div className="credits-header">
          <div className="credits-eyebrow">Credits &amp; About</div>
          <h1 className="credits-title">{title}</h1>
          {hasMeta && (
            <div className="credits-meta">
              {author && <span>By {author}</span>}
              {version && (
                <span className="credits-version-pill">{formatVersionLabel(version)}</span>
              )}
            </div>
          )}
        </div>
        {hasCredits && (
          <div id="credits-body" className="credits-body">
            {credits}
          </div>
        )}
        <div className="credits-footer">
          <button
            ref={backBtnRef}
            id="btn-credits-back"
            type="button"
            className="pf-btn pf-btn-primary"
            onClick={() => onBackRef.current()}
          >
            Back
          </button>
        </div>
      </div>
    </div>
  );
}
