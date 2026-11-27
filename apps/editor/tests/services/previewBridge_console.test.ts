// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { PreviewBridge, type PreviewBridgeOptions } from '../../src/core/services/previewBridge';
import { usePreviewStore } from '../../src/core/stores/livePreviewStore';
import { useDiagnosticsStore } from '../../src/core/stores/diagnosticsStore';
import { setupTestStore } from '../testStoreHelpers';
import type { EngineDiagnostic } from '@vn-engine/shared-types';

const PLAYER_ORIGIN = 'http://localhost:3000';

interface LogLine {
  level: string;
  message: string;
}

function consoleLines(): LogLine[] {
  return usePreviewStore
    .getState()
    .consoleLogs.map(entry => ({ level: entry.level, message: entry.message }));
}

function messagesOf(): string[] {
  return consoleLines().map(line => line.message);
}

function readyEvent(source?: Window): MessageEvent {
  return new MessageEvent('message', {
    origin: PLAYER_ORIGIN,
    data: { type: 'PLAYER_READY' },
    ...(source ? { source } : {}),
  });
}

describe('PreviewBridge console logging (TASK-STUDIO-CHEAT-INJECTOR-CONSOLE Phase 1)', () => {
  let iframe: HTMLIFrameElement;
  let targetWindow: Window;
  let postMessageSpy: MockInstance;
  let bridge: PreviewBridge | null = null;

  beforeEach(() => {
    setupTestStore();
    vi.useFakeTimers();

    iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const contentWindow = iframe.contentWindow;
    if (!contentWindow) {
      throw new Error('iframe has no contentWindow');
    }
    targetWindow = contentWindow;
    postMessageSpy = vi.spyOn(targetWindow, 'postMessage').mockImplementation(() => {});
  });

  afterEach(() => {
    if (bridge) {
      bridge.dispose();
      bridge = null;
    }
    iframe.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function createBridge(options?: Partial<PreviewBridgeOptions>): PreviewBridge {
    bridge = new PreviewBridge({
      targetWindow: () => targetWindow,
      previewOrigin: PLAYER_ORIGIN,
      localOrigin: 'http://localhost:3001',
      getProjectId: () => 'proj-console',
      watchdogTimeoutMs: 3000,
      ...options,
    });
    return bridge;
  }

  function diagnostic(
    id: string,
    severity: EngineDiagnostic['severity'],
    category: EngineDiagnostic['category'],
    message: string,
  ): EngineDiagnostic {
    return { id, timestamp: 1700000000000, severity, category, message };
  }

  it('TC-05: sendVariable while connected posts SET_VM_VARIABLE and logs "Set variable" with JSON value', () => {
    const activeBridge = createBridge();
    usePreviewStore.getState().setConnectionStatus('connected');

    activeBridge.sendVariable('affection', 99);

    expect(postMessageSpy).toHaveBeenCalledWith(
      { type: 'SET_VM_VARIABLE', name: 'affection', value: 99 },
      PLAYER_ORIGIN,
    );
    expect(consoleLines()).toEqual([{ level: 'info', message: 'Set variable affection = 99' }]);

    activeBridge.sendVariable('rank', 'S');

    expect(consoleLines()).toEqual([
      { level: 'info', message: 'Set variable affection = 99' },
      { level: 'info', message: 'Set variable rank = "S"' },
    ]);
  });

  it('TC-06: sendVariable while not connected queues the override and logs "Queued variable"', () => {
    const activeBridge = createBridge();

    activeBridge.sendVariable('gold', 5);

    expect(postMessageSpy).not.toHaveBeenCalled();
    expect(usePreviewStore.getState().pendingVariableOverrides.gold).toBe(5);
    expect(consoleLines()).toEqual([
      { level: 'info', message: 'Queued variable gold = 5 (player not connected)' },
    ]);
  });

  it('TC-07: PLAYER_READY from standby logs "Player connected" once; a second PLAYER_READY adds no new line', async () => {
    const activeBridge = createBridge();

    await activeBridge.handleMessage(readyEvent());

    expect(usePreviewStore.getState().connectionStatus).toBe('connected');
    expect(consoleLines()).toEqual([{ level: 'info', message: 'Player connected' }]);

    await activeBridge.handleMessage(readyEvent());

    expect(messagesOf().filter(message => message === 'Player connected')).toHaveLength(1);
  });

  it('TC-08: PLAYER_READY with 2 queued overrides logs "Player connected" then "Applied 2 queued variable(s)"', async () => {
    const activeBridge = createBridge();
    activeBridge.sendVariable('gold', 5);
    activeBridge.sendVariable('affection', 99);

    await activeBridge.handleMessage(readyEvent());

    const lines = consoleLines();
    const connectedIndex = lines.findIndex(
      line => line.level === 'info' && line.message === 'Player connected',
    );
    const appliedIndex = lines.findIndex(
      line => line.level === 'info' && line.message === 'Applied 2 queued variable(s)',
    );
    expect(connectedIndex).toBeGreaterThanOrEqual(0);
    expect(appliedIndex).toBeGreaterThanOrEqual(0);
    expect(connectedIndex).toBeLessThan(appliedIndex);
  });

  it('TC-08: PLAYER_READY with no queued overrides logs no "Applied" line', async () => {
    const activeBridge = createBridge();

    await activeBridge.handleMessage(readyEvent());

    expect(messagesOf()).toContain('Player connected');
    expect(messagesOf().some(message => message.startsWith('Applied'))).toBe(false);
  });

  it('TC-08b: queued overrides but neither event.source nor targetWindow() exists logs no "Applied" line', async () => {
    const activeBridge = createBridge({ targetWindow: () => null });
    activeBridge.sendVariable('gold', 5);
    activeBridge.sendVariable('affection', 99);

    await activeBridge.handleMessage(readyEvent());

    expect(messagesOf()).toContain('Player connected');
    expect(messagesOf().some(message => message.startsWith('Applied'))).toBe(false);
  });

  it('TC-08: PLAYER_READY counts overrides flushed through event.source', async () => {
    const activeBridge = createBridge({ targetWindow: () => null });
    activeBridge.sendVariable('gold', 5);
    activeBridge.sendVariable('affection', 99);

    await activeBridge.handleMessage(readyEvent(targetWindow));

    expect(postMessageSpy).toHaveBeenCalledWith(
      { type: 'SET_VM_VARIABLE', name: 'gold', value: 5 },
      PLAYER_ORIGIN,
    );
    expect(messagesOf()).toContain('Applied 2 queued variable(s)');
  });

  it('TC-09: watchdog expiry while not connected logs warn "Player did not respond within 100 ms"', () => {
    const activeBridge = createBridge({ watchdogTimeoutMs: 100 });

    activeBridge.probeReady();
    vi.advanceTimersByTime(100);

    expect(usePreviewStore.getState().connectionStatus).toBe('disconnected');
    expect(consoleLines()).toEqual([
      { level: 'warn', message: 'Player did not respond within 100 ms' },
    ]);
  });

  it('TC-09: PLAYER_READY before the watchdog expires logs no warn line', async () => {
    const activeBridge = createBridge({ watchdogTimeoutMs: 100 });

    activeBridge.probeReady();
    await activeBridge.handleMessage(readyEvent());
    vi.advanceTimersByTime(500);

    expect(usePreviewStore.getState().connectionStatus).toBe('connected');
    expect(consoleLines()).toEqual([{ level: 'info', message: 'Player connected' }]);
    expect(consoleLines().some(line => line.level === 'warn')).toBe(false);
  });

  it('TC-09b: two consecutive watchdog expiries while not connected log two warn lines', () => {
    const activeBridge = createBridge({ watchdogTimeoutMs: 100 });

    activeBridge.probeReady();
    vi.advanceTimersByTime(100);
    expect(usePreviewStore.getState().connectionStatus).toBe('disconnected');

    activeBridge.probeReady();
    vi.advanceTimersByTime(100);

    expect(consoleLines()).toEqual([
      { level: 'warn', message: 'Player did not respond within 100 ms' },
      { level: 'warn', message: 'Player did not respond within 100 ms' },
    ]);
  });

  it('TC-10: ENGINE_DIAGNOSTIC maps severity to log level with "<category>: <message>" and still feeds diagnosticsStore', async () => {
    const activeBridge = createBridge();
    const diagnostics = [
      diagnostic('diag-1', 'error', 'runtime', 'Undefined variable hp'),
      diagnostic('diag-2', 'warning', 'asset', 'Missing image bg_room'),
      diagnostic('diag-3', 'info', 'character', 'Expression fallback used'),
    ];

    for (const diag of diagnostics) {
      await activeBridge.handleMessage(
        new MessageEvent('message', {
          origin: PLAYER_ORIGIN,
          data: { type: 'ENGINE_DIAGNOSTIC', diagnostic: diag },
        }),
      );
    }

    expect(consoleLines()).toEqual([
      { level: 'error', message: 'runtime: Undefined variable hp' },
      { level: 'warn', message: 'asset: Missing image bg_room' },
      { level: 'info', message: 'character: Expression fallback used' },
    ]);
    expect(useDiagnosticsStore.getState().runtimeDiagnostics).toHaveLength(3);
  });

  it('TC-11: ENGINE_DIAGNOSTIC from a disallowed origin logs nothing', async () => {
    const activeBridge = createBridge();

    await activeBridge.handleMessage(
      new MessageEvent('message', {
        origin: 'https://evil.example.com',
        data: {
          type: 'ENGINE_DIAGNOSTIC',
          diagnostic: diagnostic('diag-evil', 'error', 'runtime', 'injected'),
        },
      }),
    );

    expect(usePreviewStore.getState().consoleLogs).toEqual([]);
    expect(useDiagnosticsStore.getState().runtimeDiagnostics).toHaveLength(0);
  });

  it('TC-11: valid PREVIEW_STATE_UPDATE updates watchedVariables but logs nothing', async () => {
    const activeBridge = createBridge();

    await activeBridge.handleMessage(
      new MessageEvent('message', {
        origin: PLAYER_ORIGIN,
        data: { type: 'PREVIEW_STATE_UPDATE', variables: { affection: 10 } },
      }),
    );

    expect(usePreviewStore.getState().watchedVariables).toEqual({ affection: 10 });
    expect(usePreviewStore.getState().consoleLogs).toEqual([]);
  });
});
