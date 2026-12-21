// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  PreviewBridge,
  isAllowedPreviewOrigin,
  buildPreviewUrl,
  resolvePreviewUrl,
  type PreviewBridgeOptions,
} from '../../src/core/services/previewBridge';
import { usePreviewStore, type HotReloadPayload } from '../../src/core/stores/livePreviewStore';
import { useDiagnosticsStore } from '../../src/core/stores/diagnosticsStore';
import { setupTestStore } from '../testStoreHelpers';
import type { ProjectRepository } from '../../src/core/contracts/repository';
import type { EngineDiagnostic, Instruction, RouteWaypoint } from '@vn-engine/shared-types';

describe('PreviewBridge (Phase 3 Two-Way Live Preview Bus)', () => {
  let mockTargetWindow: { postMessage: ReturnType<typeof vi.fn> };
  let mockRepository: Partial<ProjectRepository>;
  let bridge: PreviewBridge | null = null;

  const TEST_PREVIEW_ORIGIN = 'https://runtime.usercontent-platform.com';
  const TEST_LOCAL_ORIGIN = 'http://localhost:5173';

  const samplePayload1: HotReloadPayload = {
    program: [{ opcode: 'PUSH', args: [1] } as unknown as Instruction],
    projectId: 'proj-preview-1',
    assets: [],
  };

  const samplePayload2: HotReloadPayload = {
    program: [{ opcode: 'PUSH', args: [2] } as unknown as Instruction],
    projectId: 'proj-preview-1',
    assets: [],
  };

  beforeEach(() => {
    setupTestStore();
    vi.useFakeTimers();

    mockTargetWindow = {
      postMessage: vi.fn(),
    };

    mockRepository = {
      getAssetBlob: vi.fn(),
    };
  });

  afterEach(() => {
    if (bridge) {
      bridge.dispose();
      bridge = null;
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function createBridge(options?: Partial<PreviewBridgeOptions>): PreviewBridge {
    bridge = new PreviewBridge({
      targetWindow: () => mockTargetWindow as unknown as Window,
      previewOrigin: TEST_PREVIEW_ORIGIN,
      repository: mockRepository as ProjectRepository,
      getProjectId: () => 'proj-bridge',
      watchdogTimeoutMs: 3000,
      ...options,
    });
    return bridge;
  }

  // ==========================================
  // 1. SECURITY & ORIGIN VALIDATION
  // ==========================================
  describe('1. Security & Origin Validation', () => {
    it('TC-SEC-01: accepts only the exact configured preview origin', () => {
      expect(isAllowedPreviewOrigin(TEST_PREVIEW_ORIGIN, TEST_PREVIEW_ORIGIN)).toBe(true);
      expect(isAllowedPreviewOrigin('http://localhost:3000', 'http://localhost:3000')).toBe(true);
    });

    it('TC-SEC-07: rejects every origin other than the configured preview origin', () => {
      expect(isAllowedPreviewOrigin('http://localhost:3000', TEST_PREVIEW_ORIGIN)).toBe(false);
      expect(isAllowedPreviewOrigin('http://127.0.0.1:3000', TEST_PREVIEW_ORIGIN)).toBe(false);
      expect(
        isAllowedPreviewOrigin('https://tenant-1.usercontent-platform.com', TEST_PREVIEW_ORIGIN),
      ).toBe(false);
      // Origin của chính editor cũng không được coi là player.
      expect(isAllowedPreviewOrigin('http://localhost:3001', 'http://localhost:3000')).toBe(false);
      expect(isAllowedPreviewOrigin('http://localhost:3000/', 'http://localhost:3000')).toBe(false);
    });

    it('TC-SEC-08: a wildcard preview origin accepts nothing', () => {
      expect(isAllowedPreviewOrigin('http://localhost:3000', '*')).toBe(false);
      expect(isAllowedPreviewOrigin('*', '*')).toBe(false);
    });

    it("TC-SEC-09: ignores messages from the default player host and from the editor's own origin when another preview origin is configured", async () => {
      const activeBridge = createBridge();

      await activeBridge.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: { type: 'PREVIEW_STATE_UPDATE', variables: { spoofed: 1 } },
        }),
      );
      await activeBridge.handleMessage(
        new MessageEvent('message', {
          origin: TEST_LOCAL_ORIGIN,
          data: { type: 'PLAYER_READY' },
        }),
      );

      expect(usePreviewStore.getState().watchedVariables).toEqual({});
      expect(usePreviewStore.getState().connectionStatus).not.toBe('connected');
      expect(mockTargetWindow.postMessage).not.toHaveBeenCalled();
    });

    it('TC-SEC-10: every outbound message targets the configured preview origin, never "*"', async () => {
      const activeBridge = createBridge();
      activeBridge.probeReady();
      await activeBridge.handleMessage(
        new MessageEvent('message', {
          origin: TEST_PREVIEW_ORIGIN,
          data: { type: 'PLAYER_READY' },
        }),
      );
      activeBridge.hotReload(samplePayload1);
      activeBridge.sendVariable('gold', 5);

      expect(mockTargetWindow.postMessage.mock.calls.length).toBeGreaterThanOrEqual(3);
      for (const call of mockTargetWindow.postMessage.mock.calls) {
        expect(call[1]).toBe(TEST_PREVIEW_ORIGIN);
      }
    });

    it('TC-SEC-02: rejects and ignores messages from unauthorized or malicious origins', async () => {
      const activeBridge = createBridge();

      const maliciousEvent = new MessageEvent('message', {
        origin: 'https://malicious-attacker.com',
        data: {
          type: 'PREVIEW_STATE_UPDATE',
          variables: { hacked: true },
        },
      });

      await activeBridge.handleMessage(maliciousEvent);

      expect(usePreviewStore.getState().watchedVariables).toEqual({});
      expect(mockTargetWindow.postMessage).not.toHaveBeenCalled();
    });

    it('TC-SEC-03: ensures all postMessage calls explicitly specify target previewOrigin (no wildcard *)', () => {
      const activeBridge = createBridge();

      activeBridge.probeReady();

      expect(mockTargetWindow.postMessage).toHaveBeenCalled();
      for (const call of mockTargetWindow.postMessage.mock.calls) {
        const targetOrigin = call[1];
        expect(targetOrigin).toBe(TEST_PREVIEW_ORIGIN);
        expect(targetOrigin).not.toBe('*');
      }
    });
  });

  // ==========================================
  // 2. HANDSHAKE PROTOCOL & LIFECYCLE
  // ==========================================
  describe('2. Handshake Protocol & Lifecycle', () => {
    it('TC-HSH-01: sends QUERY_READY probe to targetWindow when probeReady is invoked', () => {
      const activeBridge = createBridge();

      activeBridge.probeReady();

      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        { type: 'QUERY_READY' },
        TEST_PREVIEW_ORIGIN,
      );
    });

    it('TC-HSH-02: replies with PLAYER_READY_ACK and transitions connectionStatus to connected when PLAYER_READY is received', async () => {
      const activeBridge = createBridge();
      expect(usePreviewStore.getState().connectionStatus).toBe('standby');

      const readyEvent = new MessageEvent('message', {
        origin: TEST_PREVIEW_ORIGIN,
        data: { type: 'PLAYER_READY' },
      });

      await activeBridge.handleMessage(readyEvent);

      expect(usePreviewStore.getState().connectionStatus).toBe('connected');
      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        { type: 'PLAYER_READY_ACK' },
        TEST_PREVIEW_ORIGIN,
      );
    });

    it('TC-HSH-03: enters disconnected status if handshake times out and supports re-probing', () => {
      const activeBridge = createBridge({ watchdogTimeoutMs: 3000 });

      activeBridge.probeReady();
      expect(usePreviewStore.getState().connectionStatus).toBe('standby');

      // Advance timers past watchdog threshold
      vi.advanceTimersByTime(3500);

      expect(usePreviewStore.getState().connectionStatus).toBe('disconnected');

      // Re-probe should send QUERY_READY again
      activeBridge.probeReady();
      expect(mockTargetWindow.postMessage).toHaveBeenLastCalledWith(
        { type: 'QUERY_READY' },
        TEST_PREVIEW_ORIGIN,
      );
    });
  });

  // ==========================================
  // 3. DECLARATIVE PENDING STATE FLUSH
  // ==========================================
  describe('3. Declarative Pending State Flush (No FIFO Queue)', () => {
    it('TC-SYN-01: buffers hotReload into livePreviewStore.pendingProgram with last-write-wins when disconnected', () => {
      const activeBridge = createBridge();
      expect(usePreviewStore.getState().connectionStatus).toBe('standby');

      activeBridge.hotReload(samplePayload1);
      expect(usePreviewStore.getState().pendingProgram).toEqual(samplePayload1);
      expect(mockTargetWindow.postMessage).not.toHaveBeenCalled();

      // Second compilation overwrites previous pending payload
      activeBridge.hotReload(samplePayload2);
      expect(usePreviewStore.getState().pendingProgram).toEqual(samplePayload2);
      expect(mockTargetWindow.postMessage).not.toHaveBeenCalled();
    });

    // TASK-preview-reload-and-save-backlog Pha 2, AC-07b. `restart` chưa có trên HotReloadPayload:
    // payload dựng qua kiểu mở rộng cục bộ.
    it('TC-07b: a later auto-recompile replaces the pending program but keeps restart/startMode/line/scene', () => {
      type PayloadWithRestart = HotReloadPayload & { restart?: boolean };
      const activeBridge = createBridge();
      expect(usePreviewStore.getState().connectionStatus).toBe('standby');

      const playPayload: PayloadWithRestart = {
        ...samplePayload1,
        restart: true,
        startMode: 'title',
      };
      activeBridge.hotReload(playPayload);

      // Tự biên dịch lại: payload không có trường điều hướng nào.
      activeBridge.hotReload(samplePayload2);

      const pending = usePreviewStore.getState().pendingProgram;
      expect(pending).not.toBeNull();
      expect(pending?.program).toBe(samplePayload2.program);
      expect(pending).toHaveProperty('restart', true);
      expect(pending).toHaveProperty('startMode', 'title');
      expect(mockTargetWindow.postMessage).not.toHaveBeenCalled();

      const runLinePayload: HotReloadPayload = {
        ...samplePayload1,
        line: 7,
        scene: 'chapter2',
        preserveState: true,
        startMode: 'scene',
      };
      activeBridge.hotReload(runLinePayload);
      activeBridge.hotReload(samplePayload2);

      const pendingRunLine = usePreviewStore.getState().pendingProgram;
      expect(pendingRunLine?.program).toBe(samplePayload2.program);
      expect(pendingRunLine).toHaveProperty('line', 7);
      expect(pendingRunLine).toHaveProperty('scene', 'chapter2');
      expect(pendingRunLine).toHaveProperty('startMode', 'scene');
      // Payload "Run this line" có trường điều hướng riêng nên thay hẳn payload Play cũ.
      expect(pendingRunLine).not.toHaveProperty('restart');
    });

    it('TC-07b: a pending payload without navigation fields is still replaced last-write-wins', () => {
      const activeBridge = createBridge();
      activeBridge.hotReload(samplePayload1);
      activeBridge.hotReload(samplePayload2);

      const pending = usePreviewStore.getState().pendingProgram;
      expect(pending).toEqual(samplePayload2);
      expect(pending).not.toHaveProperty('restart');
      expect(pending).not.toHaveProperty('startMode');
    });

    // TASK-route-map-seek Phase D (AC-10). `fileId` is not on HotReloadPayload yet: payload built
    // through a local extended type, like TC-07b.
    it('TC-29b: an auto-recompile after "Run from cursor" keeps the pending fileId and line', () => {
      type PayloadWithFileId = HotReloadPayload & { fileId?: string };
      const activeBridge = createBridge();
      expect(usePreviewStore.getState().connectionStatus).toBe('standby');

      const runFromCursorPayload: PayloadWithFileId = {
        ...samplePayload1,
        line: 12,
        fileId: 'file-2',
        startMode: 'scene',
      };
      activeBridge.hotReload(runFromCursorPayload);

      // Auto-recompile: no navigation field at all.
      activeBridge.hotReload(samplePayload2);

      const pending = usePreviewStore.getState().pendingProgram;
      expect(pending).not.toBeNull();
      expect(pending?.program).toBe(samplePayload2.program);
      expect(pending).toHaveProperty('line', 12);
      expect(pending).toHaveProperty('startMode', 'scene');
      expect(pending).toHaveProperty('fileId', 'file-2');
      expect(mockTargetWindow.postMessage).not.toHaveBeenCalled();
    });

    // TASK-route-map-ui, Phase G, TC-32 (AC-19, 4.2.6 step 2): on the merge of the pending
    // payload, routeWaypoints are kept only when the new program has the same content as the
    // pending one (compared with JSON.stringify); scene / startMode are always kept.
    type PayloadWithWaypoints = HotReloadPayload & { routeWaypoints?: RouteWaypoint[] };

    function pinnedRunPayload(): PayloadWithWaypoints {
      return {
        ...samplePayload1,
        scene: 'ending',
        startMode: 'scene',
        routeWaypoints: [{ instructionIndex: 4, optionIndex: 1 }, { instructionIndex: 9 }],
      };
    }

    it('TC-32 (a): an auto-recompile with the same program content keeps the pending routeWaypoints', () => {
      const activeBridge = createBridge();
      expect(usePreviewStore.getState().connectionStatus).toBe('standby');

      activeBridge.hotReload(pinnedRunPayload());

      // Auto-recompile: no navigation field, a deep copy of the same program.
      const sameContentPayload: HotReloadPayload = {
        ...samplePayload1,
        program: structuredClone(samplePayload1.program),
      };
      expect(sameContentPayload.program).not.toBe(samplePayload1.program);
      activeBridge.hotReload(sameContentPayload);

      const pending = usePreviewStore.getState().pendingProgram;
      expect(pending).not.toBeNull();
      expect(pending?.program).toBe(sameContentPayload.program);
      expect(pending).toHaveProperty('scene', 'ending');
      expect(pending).toHaveProperty('startMode', 'scene');
      expect(pending).toHaveProperty('routeWaypoints', [
        { instructionIndex: 4, optionIndex: 1 },
        { instructionIndex: 9 },
      ]);
      expect(mockTargetWindow.postMessage).not.toHaveBeenCalled();
    });

    it('TC-32 (b): an auto-recompile with a different program keeps scene/startMode but drops routeWaypoints', () => {
      const activeBridge = createBridge();
      expect(usePreviewStore.getState().connectionStatus).toBe('standby');

      activeBridge.hotReload(pinnedRunPayload());

      // Auto-recompile: no navigation field, a program with different content.
      activeBridge.hotReload(samplePayload2);

      const pending = usePreviewStore.getState().pendingProgram;
      expect(pending).not.toBeNull();
      expect(pending?.program).toBe(samplePayload2.program);
      expect(pending).toHaveProperty('scene', 'ending');
      expect(pending).toHaveProperty('startMode', 'scene');
      expect(pending).not.toHaveProperty('routeWaypoints');
      expect(mockTargetWindow.postMessage).not.toHaveBeenCalled();
    });

    it('TC-SYN-02: accumulates sendVariable into pendingVariableOverrides when disconnected', () => {
      const activeBridge = createBridge();

      activeBridge.sendVariable('gold', 100);
      activeBridge.sendVariable('affinity', 5);

      expect(usePreviewStore.getState().pendingVariableOverrides).toEqual({
        gold: 100,
        affinity: 5,
      });
      expect(mockTargetWindow.postMessage).not.toHaveBeenCalled();
    });

    it('TC-SYN-03: flushes pendingProgram and variable overrides upon receiving PLAYER_READY then clears pending state', async () => {
      const activeBridge = createBridge();

      // Stage pending data before connection
      activeBridge.hotReload(samplePayload1);
      activeBridge.sendVariable('gold', 250);
      activeBridge.sendVariable('heroName', 'Alice');

      expect(usePreviewStore.getState().pendingProgram).toEqual(samplePayload1);
      expect(usePreviewStore.getState().pendingVariableOverrides).toEqual({
        gold: 250,
        heroName: 'Alice',
      });

      // Player establishes connection
      const readyEvent = new MessageEvent('message', {
        origin: TEST_PREVIEW_ORIGIN,
        data: { type: 'PLAYER_READY' },
      });

      await activeBridge.handleMessage(readyEvent);

      // Verify handshake ACK
      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        { type: 'PLAYER_READY_ACK' },
        TEST_PREVIEW_ORIGIN,
      );

      // Verify hot reload program flush
      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'HOT_RELOAD_PROGRAM',
          payload: samplePayload1,
        },
        TEST_PREVIEW_ORIGIN,
      );

      // Verify variable override flushes
      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'SET_VM_VARIABLE',
          name: 'gold',
          value: 250,
        },
        TEST_PREVIEW_ORIGIN,
      );
      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'SET_VM_VARIABLE',
          name: 'heroName',
          value: 'Alice',
        },
        TEST_PREVIEW_ORIGIN,
      );

      // State stores must be cleanly cleared
      expect(usePreviewStore.getState().pendingProgram).toBeNull();
      expect(usePreviewStore.getState().pendingVariableOverrides).toEqual({});
      expect(usePreviewStore.getState().connectionStatus).toBe('connected');
    });

    it('TC-SYN-04: sends directly to targetWindow immediately without buffering when already connected', () => {
      const activeBridge = createBridge();
      usePreviewStore.getState().setConnectionStatus('connected');

      activeBridge.hotReload(samplePayload1);

      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'HOT_RELOAD_PROGRAM',
          payload: samplePayload1,
        },
        TEST_PREVIEW_ORIGIN,
      );
      expect(usePreviewStore.getState().pendingProgram).toBeNull();

      activeBridge.sendVariable('stamina', 80);

      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'SET_VM_VARIABLE',
          name: 'stamina',
          value: 80,
        },
        TEST_PREVIEW_ORIGIN,
      );
      expect(usePreviewStore.getState().pendingVariableOverrides).toEqual({});
    });

    it('TC-SYN-05: flushes to event.source directly upon PLAYER_READY even if targetWindow() returns null', async () => {
      const activeBridge = createBridge({
        targetWindow: () => null,
      });

      activeBridge.hotReload(samplePayload1);
      expect(usePreviewStore.getState().pendingProgram).toEqual(samplePayload1);

      const mockSourceWindow = { postMessage: vi.fn() };
      const readyEvent = new MessageEvent('message', {
        origin: TEST_PREVIEW_ORIGIN,
        data: { type: 'PLAYER_READY' },
        source: mockSourceWindow as unknown as MessageEventSource,
      });

      await activeBridge.handleMessage(readyEvent);

      expect(mockSourceWindow.postMessage).toHaveBeenCalledWith(
        { type: 'PLAYER_READY_ACK' },
        TEST_PREVIEW_ORIGIN,
      );
      expect(mockSourceWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'HOT_RELOAD_PROGRAM',
          payload: samplePayload1,
        },
        TEST_PREVIEW_ORIGIN,
      );
      expect(usePreviewStore.getState().pendingProgram).toBeNull();
    });

    it('TC-SYN-06: falls back to getProgramPayload() when pendingProgram is null upon PLAYER_READY', async () => {
      const getProgramPayload = vi.fn().mockReturnValue(samplePayload2);
      const activeBridge = createBridge({
        getProgramPayload,
      });

      expect(usePreviewStore.getState().pendingProgram).toBeNull();

      const mockSourceWindow = { postMessage: vi.fn() };
      const readyEvent = new MessageEvent('message', {
        origin: TEST_PREVIEW_ORIGIN,
        data: { type: 'PLAYER_READY' },
        source: mockSourceWindow as unknown as MessageEventSource,
      });

      await activeBridge.handleMessage(readyEvent);

      expect(getProgramPayload).toHaveBeenCalled();
      expect(mockSourceWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'HOT_RELOAD_PROGRAM',
          payload: samplePayload2,
        },
        TEST_PREVIEW_ORIGIN,
      );
    });
  });

  // ==========================================
  // 4. LOCAL ASSET BLOB BRIDGE
  // ==========================================
  describe('4. Local Asset Blob Bridge', () => {
    it('TC-AST-01: reads blob from repository, converts to ArrayBuffer, and responds with ASSET_BLOB_RESPONSE and transfer buffer', async () => {
      const activeBridge = createBridge();

      const arrayBuffer = new Uint8Array([10, 20, 30, 40]).buffer;
      const fakeBlob = {
        type: 'image/png',
        arrayBuffer: vi.fn().mockResolvedValue(arrayBuffer),
      } as unknown as Blob;

      (mockRepository.getAssetBlob as ReturnType<typeof vi.fn>).mockResolvedValue(fakeBlob);

      const requestEvent = new MessageEvent('message', {
        origin: TEST_PREVIEW_ORIGIN,
        data: {
          type: 'GET_ASSET_BLOB',
          assetId: 'asset-bg-classroom',
          requestId: 'req-001',
        },
      });

      await activeBridge.handleMessage(requestEvent);

      expect(mockRepository.getAssetBlob).toHaveBeenCalledWith('proj-bridge', 'asset-bg-classroom');
      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'ASSET_BLOB_RESPONSE',
          assetId: 'asset-bg-classroom',
          requestId: 'req-001',
          mimeType: 'image/png',
          buffer: arrayBuffer,
        },
        TEST_PREVIEW_ORIGIN,
        [arrayBuffer],
      );
    });

    it('TC-05: answers NOT_FOUND without reading storage when no project is open', async () => {
      const activeBridge = createBridge({ getProjectId: () => undefined });

      await activeBridge.handleMessage(
        new MessageEvent('message', {
          origin: TEST_PREVIEW_ORIGIN,
          data: { type: 'GET_ASSET_BLOB', assetId: 'bg_room', requestId: 'req-none' },
        }),
      );

      expect(mockRepository.getAssetBlob).not.toHaveBeenCalled();
      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'ASSET_BLOB_RESPONSE',
          assetId: 'bg_room',
          requestId: 'req-none',
          error: 'NOT_FOUND',
        },
        TEST_PREVIEW_ORIGIN,
      );
    });

    it('TC-AST-02: returns ASSET_BLOB_RESPONSE with error NOT_FOUND when repository does not have the asset', async () => {
      const activeBridge = createBridge();

      (mockRepository.getAssetBlob as ReturnType<typeof vi.fn>).mockResolvedValue(null);

      const requestEvent = new MessageEvent('message', {
        origin: TEST_PREVIEW_ORIGIN,
        data: {
          type: 'GET_ASSET_BLOB',
          assetId: 'missing-asset',
          requestId: 'req-404',
        },
      });

      await activeBridge.handleMessage(requestEvent);

      expect(mockRepository.getAssetBlob).toHaveBeenCalledWith('proj-bridge', 'missing-asset');
      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'ASSET_BLOB_RESPONSE',
          assetId: 'missing-asset',
          requestId: 'req-404',
          error: 'NOT_FOUND',
        },
        TEST_PREVIEW_ORIGIN,
      );
    });
  });

  // ==========================================
  // 5. RUNTIME INSPECTION & DIAGNOSTICS
  // ==========================================
  describe('5. Runtime Inspection & Diagnostics', () => {
    it('TC-RT-01: syncs runtime variables into livePreviewStore when PREVIEW_STATE_UPDATE is received', async () => {
      const activeBridge = createBridge();

      const stateUpdateEvent = new MessageEvent('message', {
        origin: TEST_PREVIEW_ORIGIN,
        data: {
          type: 'PREVIEW_STATE_UPDATE',
          variables: {
            playerHp: 100,
            gold: 500,
            chapter: 'prologue',
          },
        },
      });

      await activeBridge.handleMessage(stateUpdateEvent);

      expect(usePreviewStore.getState().watchedVariables).toEqual({
        playerHp: 100,
        gold: 500,
        chapter: 'prologue',
      });
    });

    it('WL-03: syncs both variables and localVariables from PREVIEW_STATE_UPDATE and clears watchedLocalVariables when localVariables is omitted', async () => {
      const activeBridge = createBridge();

      await activeBridge.handleMessage(
        new MessageEvent('message', {
          origin: TEST_PREVIEW_ORIGIN,
          data: {
            type: 'PREVIEW_STATE_UPDATE',
            variables: { gold: 10 },
            localVariables: { mood: 2 },
          },
        }),
      );

      expect(usePreviewStore.getState().watchedVariables).toEqual({ gold: 10 });
      expect(usePreviewStore.getState().watchedLocalVariables).toEqual({ mood: 2 });

      await activeBridge.handleMessage(
        new MessageEvent('message', {
          origin: TEST_PREVIEW_ORIGIN,
          data: {
            type: 'PREVIEW_STATE_UPDATE',
            variables: { gold: 25 },
          },
        }),
      );

      expect(usePreviewStore.getState().watchedVariables).toEqual({ gold: 25 });
      expect(usePreviewStore.getState().watchedLocalVariables).toEqual({});
    });

    it('TC-RT-02: forwards runtime engine diagnostics into diagnosticsStore when ENGINE_DIAGNOSTIC is received', async () => {
      const activeBridge = createBridge();

      const diagnostic: EngineDiagnostic = {
        id: 'diag-rt-1',
        timestamp: 1600000000000,
        category: 'runtime',
        severity: 'error',
        message: 'Undefined variable accessed in line 42',
        line: 42,
      };

      const diagEvent = new MessageEvent('message', {
        origin: TEST_PREVIEW_ORIGIN,
        data: {
          type: 'ENGINE_DIAGNOSTIC',
          diagnostic,
        },
      });

      await activeBridge.handleMessage(diagEvent);

      const diagState = useDiagnosticsStore.getState();
      expect(diagState.runtimeDiagnostics).toHaveLength(1);
      expect(diagState.runtimeDiagnostics[0]).toEqual(diagnostic);
      expect(diagState.errorCount).toBe(1);
    });

    it('WL-05: ignores ENGINE_DIAGNOSTIC with invalid message, category, or severity and still logs valid ones', async () => {
      const activeBridge = createBridge();

      const invalidDiagnostics = [
        {
          id: 'bad-msg',
          timestamp: 1600000000001,
          category: 'runtime',
          severity: 'error',
          message: 123,
        },
        {
          id: 'bad-cat',
          timestamp: 1600000000002,
          category: 'bogus',
          severity: 'warning',
          message: 'Bad category',
        },
        {
          id: 'bad-sev',
          timestamp: 1600000000003,
          category: 'compiler',
          severity: 'fatal',
          message: 'Bad severity',
        },
      ];

      for (const diagnostic of invalidDiagnostics) {
        await activeBridge.handleMessage(
          new MessageEvent('message', {
            origin: TEST_PREVIEW_ORIGIN,
            data: {
              type: 'ENGINE_DIAGNOSTIC',
              diagnostic,
            },
          }),
        );
      }

      expect(useDiagnosticsStore.getState().runtimeDiagnostics).toHaveLength(0);
      expect(usePreviewStore.getState().consoleLogs).toHaveLength(0);

      const validDiagnostic: EngineDiagnostic = {
        id: 'valid-diag-1',
        timestamp: 1600000000004,
        category: 'asset',
        severity: 'warning',
        message: 'Missing sprite variant',
      };

      await activeBridge.handleMessage(
        new MessageEvent('message', {
          origin: TEST_PREVIEW_ORIGIN,
          data: {
            type: 'ENGINE_DIAGNOSTIC',
            diagnostic: validDiagnostic,
          },
        }),
      );

      expect(useDiagnosticsStore.getState().runtimeDiagnostics).toEqual([validDiagnostic]);
      expect(usePreviewStore.getState().consoleLogs).toHaveLength(1);
      expect(usePreviewStore.getState().consoleLogs[0]).toMatchObject({
        level: 'warn',
        message: 'asset: Missing sprite variant',
      });
    });

    it('cleans up event listeners and timers upon dispose', () => {
      const removeSpy = vi.spyOn(window, 'removeEventListener');
      const activeBridge = createBridge();

      activeBridge.dispose();

      expect(removeSpy).toHaveBeenCalledWith('message', expect.any(Function));
    });
  });

  describe('PreviewBridge URL Building and Project Isolation', () => {
    it('builds preview url with mode=preview, embedded=true, and projectId', () => {
      const url = buildPreviewUrl('http://localhost:3000', 'proj_alpha');
      expect(url).toContain('mode=preview');
      expect(url).toContain('embedded=true');
      expect(url).toContain('projectId=proj_alpha');
    });

    it('builds popout preview url with popout=true and projectId', () => {
      const url = buildPreviewUrl('http://localhost:3000', 'proj_beta', { isPopout: true });
      expect(url).toContain('mode=preview');
      expect(url).toContain('popout=true');
      expect(url).toContain('projectId=proj_beta');
      expect(url).not.toContain('embedded=true');
    });
  });

  describe('resolvePreviewUrl (VITE_PREVIEW_URL)', () => {
    it('TC-URL-01: defaults to the player dev server when the value is unset or blank', () => {
      expect(resolvePreviewUrl(undefined)).toEqual({
        url: 'http://localhost:3000',
        origin: 'http://localhost:3000',
      });
      expect(resolvePreviewUrl('   ')).toEqual({
        url: 'http://localhost:3000',
        origin: 'http://localhost:3000',
      });
    });

    it('TC-URL-02: uses a configured http(s) URL and derives its origin', () => {
      expect(resolvePreviewUrl('https://preview.example.com:8443/player/')).toEqual({
        url: 'https://preview.example.com:8443/player/',
        origin: 'https://preview.example.com:8443',
      });
      expect(resolvePreviewUrl(' http://127.0.0.1:4173 ')).toEqual({
        url: 'http://127.0.0.1:4173',
        origin: 'http://127.0.0.1:4173',
      });
    });

    it('TC-URL-03: falls back to the default and warns when the value is not an http(s) URL', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      for (const bad of ['not a url', 'javascript:alert(1)', 'ftp://example.com', '*']) {
        expect(resolvePreviewUrl(bad)).toEqual({
          url: 'http://localhost:3000',
          origin: 'http://localhost:3000',
        });
      }
      expect(warnSpy).toHaveBeenCalledTimes(4);
      expect(String(warnSpy.mock.calls[0]?.[0])).toContain('VITE_PREVIEW_URL');
    });
  });
});
