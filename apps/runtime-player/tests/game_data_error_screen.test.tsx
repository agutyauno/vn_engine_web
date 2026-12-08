import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/preact';
import type { GameBundleError } from '../src/adapters/gameBundleLoader';
import { GameDataErrorScreen } from '../src/ui/components/GameDataErrorScreen';

type ErrorCode = 'not_found' | GameBundleError | 'invalid_json' | 'fetch_failed';

afterEach(() => {
  cleanup();
});

describe('GameDataErrorScreen component (Phase L2b RED)', () => {
  describe('Accessibility and root element structure', () => {
    it('renders #game-data-error element with role="alert"', () => {
      const { container } = render(<GameDataErrorScreen error="not_found" />);
      const errorRoot = container.querySelector('#game-data-error');
      expect(errorRoot).not.toBeNull();
      expect(errorRoot?.getAttribute('role')).toBe('alert');
    });
  });

  describe('Heading and title messaging based on error state', () => {
    it('renders "No game data found" title when error is "not_found"', () => {
      const { container } = render(<GameDataErrorScreen error="not_found" />);
      const errorRoot = container.querySelector('#game-data-error');
      expect(errorRoot).not.toBeNull();
      expect(errorRoot?.textContent).toContain('No game data found');
      expect(errorRoot?.textContent).not.toContain('Could not load game data');
    });

    const OTHER_ERRORS: ErrorCode[] = [
      'unsupported_version',
      'invalid_field',
      'not_object',
      'invalid_json',
      'fetch_failed',
    ];

    it.each(OTHER_ERRORS)(
      'renders "Could not load game data" title when error is "%s"',
      errorCode => {
        const { container } = render(<GameDataErrorScreen error={errorCode} />);
        const errorRoot = container.querySelector('#game-data-error');
        expect(errorRoot).not.toBeNull();
        expect(errorRoot?.textContent).toContain('Could not load game data');
        expect(errorRoot?.textContent).not.toContain('No game data found');
      },
    );
  });

  describe('Error code element display (.game-data-error-code)', () => {
    const ALL_ERRORS: ErrorCode[] = [
      'not_found',
      'unsupported_version',
      'invalid_field',
      'not_object',
      'invalid_json',
      'fetch_failed',
    ];

    it.each(ALL_ERRORS)('displays error code "%s" inside .game-data-error-code', errorCode => {
      const { container } = render(<GameDataErrorScreen error={errorCode} />);
      const codeElement = container.querySelector('.game-data-error-code');
      expect(codeElement).not.toBeNull();
      expect(codeElement?.textContent).toContain(errorCode);
    });
  });

  describe('UI hygiene and Clean Monochrome Iconography', () => {
    it('source file contains no inline <svg tags (must import from Icons.tsx)', () => {
      const filePath = resolve(__dirname, '../src/ui/components/GameDataErrorScreen.tsx');
      const source = readFileSync(filePath, 'utf8');
      expect(source).not.toContain('<svg');
    });

    it('renders monochrome icon with stroke="currentColor"', () => {
      const { container } = render(<GameDataErrorScreen error="fetch_failed" />);
      const svg = container.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute('stroke')).toBe('currentColor');
    });

    it('contains no emoji characters in rendered textContent across all error variants', () => {
      const emojiRegex = /\p{Extended_Pictographic}/u;
      const ALL_ERRORS: ErrorCode[] = [
        'not_found',
        'unsupported_version',
        'invalid_field',
        'not_object',
        'invalid_json',
        'fetch_failed',
      ];

      for (const errorCode of ALL_ERRORS) {
        const { container } = render(<GameDataErrorScreen error={errorCode} />);
        const root = container.querySelector('#game-data-error');
        expect(root).not.toBeNull();
        expect(root?.textContent ?? '').not.toMatch(emojiRegex);
      }
    });
  });
});

// ---------------------------------------------------------------------------
// TASK-player-ui-redesign, Pha 6 (AC-25): nút Reload Game Data
// ---------------------------------------------------------------------------

describe('TASK-player-ui-redesign Pha 6: Reload Game Data button (AC-25)', () => {
  const ALL_ERRORS: ErrorCode[] = [
    'not_found',
    'unsupported_version',
    'invalid_field',
    'not_object',
    'invalid_json',
    'fetch_failed',
  ];

  let reloadMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // jsdom không cho gọi location.reload thật (không cài đặt); thay cả window.location
    // bằng object giả có reload là mock, rồi khôi phục ở afterEach.
    reloadMock = vi.fn();
    const original = window.location;
    vi.stubGlobal('location', {
      href: original.href,
      origin: original.origin,
      pathname: original.pathname,
      search: original.search,
      hash: original.hash,
      assign: vi.fn(),
      replace: vi.fn(),
      reload: reloadMock,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    cleanup();
  });

  it.each(ALL_ERRORS)(
    'TC-40: error "%s" renders #btn-reload-game-data "Reload Game Data" and clicking it calls window.location.reload once',
    errorCode => {
      // Tiền điều kiện: mock đã thay đúng window.location mà component sẽ dùng
      expect(window.location.reload).toBe(reloadMock);

      const { container } = render(<GameDataErrorScreen error={errorCode} />);
      const button = container.querySelector<HTMLButtonElement>('#btn-reload-game-data');
      expect(button).not.toBeNull();
      expect(button!.tagName).toBe('BUTTON');
      expect(button!.textContent?.trim()).toBe('Reload Game Data');

      fireEvent.click(button!);
      expect(reloadMock).toHaveBeenCalledTimes(1);
    },
  );
});
