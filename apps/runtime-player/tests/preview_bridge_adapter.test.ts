import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  PreviewBridgeAdapter,
  isAllowedEditorOrigin,
  resolveEditorOrigin,
  DEFAULT_EDITOR_ORIGIN,
  type HotReloadOptions,
} from '../src/adapters/PreviewBridgeAdapter';
import type { Instruction, EngineDiagnostic, ProjectTitleSettings } from '@vn-engine/shared-types';

describe('PreviewBridgeAdapter', () => {
  let mockTargetWindow: Window;
  let postedMessages: Array<{ message: unknown; targetOrigin: string }>;

  beforeEach(() => {
    vi.useFakeTimers();
    postedMessages = [];

    mockTargetWindow = {
      postMessage: vi.fn((message: unknown, targetOrigin: string) => {
        postedMessages.push({ message, targetOrigin });
      }),
    } as unknown as Window;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  describe('SAD §3.6 Origin Validation (isAllowedEditorOrigin, resolveEditorOrigin)', () => {
    it('accepts only the configured editor origin', () => {
      expect(isAllowedEditorOrigin('http://localhost:3001', 'http://localhost:3001')).toBe(true);
      expect(
        isAllowedEditorOrigin('https://studio.taleforge.app', 'https://studio.taleforge.app'),
      ).toBe(true);
    });

    it('rejects every other origin, including the former localhost and usercontent allowlist', () => {
      const editorOrigin = 'http://localhost:3001';
      for (const origin of [
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'http://127.0.0.1:3001',
        'https://usercontent-platform.com',
        'https://sub.usercontent-platform.com',
        'https://malicious-site.com',
        'http://localhost:8080',
      ]) {
        expect(isAllowedEditorOrigin(origin, editorOrigin)).toBe(false);
      }
    });

    it("treats '*' as matching nothing", () => {
      expect(isAllowedEditorOrigin('https://anywhere.com', '*')).toBe(false);
      expect(isAllowedEditorOrigin('*', '*')).toBe(false);
    });

    it('resolveEditorOrigin defaults to http://localhost:3001 and keeps only the origin of a valid URL', () => {
      expect(DEFAULT_EDITOR_ORIGIN).toBe('http://localhost:3001');
      expect(resolveEditorOrigin(undefined)).toBe('http://localhost:3001');
      expect(resolveEditorOrigin('  ')).toBe('http://localhost:3001');
      expect(resolveEditorOrigin('https://studio.taleforge.app/editor/')).toBe(
        'https://studio.taleforge.app',
      );
      expect(resolveEditorOrigin('http://localhost:4001')).toBe('http://localhost:4001');
    });

    it('resolveEditorOrigin warns and falls back for values that are not http(s) URLs', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(resolveEditorOrigin('not a url')).toBe('http://localhost:3001');
      expect(resolveEditorOrigin('*')).toBe('http://localhost:3001');
      expect(resolveEditorOrigin('ftp://files.example.com')).toBe('http://localhost:3001');
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('an adapter without editorOrigin trusts only the default editor origin and posts to it', () => {
      const posted: Array<{ message: unknown; targetOrigin: string }> = [];
      const target = {
        postMessage: (message: unknown, targetOrigin: string) => {
          posted.push({ message, targetOrigin });
        },
      } as unknown as Window;
      const adapter = new PreviewBridgeAdapter({ targetWindow: () => target });

      adapter.init();
      expect(posted.at(-1)?.targetOrigin).toBe('http://localhost:3001');

      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: { type: 'PLAYER_READY_ACK' },
        }),
      );
      expect(adapter.isConnected()).toBe(false);

      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3001',
          data: { type: 'PLAYER_READY_ACK' },
        }),
      );
      expect(adapter.isConnected()).toBe(true);
    });
  });

  describe('Handshake Lifecycle (PLAYER_READY ↔ PLAYER_READY_ACK)', () => {
    it('should emit PLAYER_READY with capabilities upon mount / probe', () => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
      });

      adapter.init();

      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'PLAYER_READY' }),
        'http://localhost:3000',
      );
    });

    it('should mark connectionStatus as connected when receiving PLAYER_READY_ACK', () => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
      });

      adapter.init();
      expect(adapter.isConnected()).toBe(false);

      // Simulate incoming PLAYER_READY_ACK
      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: { type: 'PLAYER_READY_ACK' },
        }),
      );

      expect(adapter.isConnected()).toBe(true);
    });

    it('should respond to QUERY_READY probe with PLAYER_READY message', () => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3001',
      });

      adapter.init();
      postedMessages = [];

      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3001',
          data: { type: 'QUERY_READY' },
        }),
      );

      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'PLAYER_READY',
          capabilities: {
            liveReload: true,
            variableWatch: true,
          },
        }),
        'http://localhost:3001',
      );
    });

    it('should ignore incoming messages from unauthorized origins', () => {
      const onHotReload = vi.fn();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onHotReload,
      });

      adapter.init();

      // Incoming message from untrusted origin
      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'https://evil-attacker.com',
          data: {
            type: 'HOT_RELOAD_PROGRAM',
            payload: { program: [{ type: 'SCENE', name: 'hacked' }] },
          },
        }),
      );

      expect(onHotReload).not.toHaveBeenCalled();
    });
  });

  describe('HOT_RELOAD_PROGRAM Payload Normalization', () => {
    it('should support payload wrapped format: e.data.payload.program', () => {
      const onHotReload = vi.fn();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onHotReload,
      });

      adapter.init();

      const testProgram: Instruction[] = [
        { type: 'SCENE', name: 'main' },
        { type: 'DIALOGUE', character: 'alice', text: 'Reloaded!' },
      ];

      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: {
            type: 'HOT_RELOAD_PROGRAM',
            payload: { program: testProgram, scene: 'main', line: 1 },
          },
        }),
      );

      expect(onHotReload).toHaveBeenCalledWith(testProgram, { scene: 'main', line: 1 });
    });

    it('should parse assets and projectId from HOT_RELOAD_PROGRAM payload', () => {
      const onHotReload = vi.fn();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3001',
        onHotReload,
      });

      adapter.init();

      const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];
      const testAssets = [
        { id: 'bg1', category: 'background', ext: 'png', storageUrl: 'blob:bg1', sizeBytes: 0 },
      ];

      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3001',
          data: {
            type: 'HOT_RELOAD_PROGRAM',
            payload: {
              program: testProgram,
              projectId: 'proj_test',
              assets: testAssets,
            },
          },
        }),
      );

      expect(onHotReload).toHaveBeenCalledWith(testProgram, {
        projectId: 'proj_test',
        assets: testAssets,
      });
    });

    it('should support flat format: e.data.program', () => {
      const onHotReload = vi.fn();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onHotReload,
      });

      adapter.init();

      const testProgram: Instruction[] = [{ type: 'SCENE', name: 'flat_scene' }];

      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: {
            type: 'HOT_RELOAD_PROGRAM',
            program: testProgram,
            scene: 'flat_scene',
          },
        }),
      );

      expect(onHotReload).toHaveBeenCalledWith(testProgram, { scene: 'flat_scene' });
    });
  });

  describe('SET_VM_VARIABLE Handling', () => {
    it('should invoke onSetVariable callback with variable name and value', () => {
      const onSetVariable = vi.fn();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onSetVariable,
      });

      adapter.init();

      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: {
            type: 'SET_VM_VARIABLE',
            name: 'playerAffection',
            value: 99,
          },
        }),
      );

      expect(onSetVariable).toHaveBeenCalledWith('playerAffection', 99);
    });
  });

  describe('Throttled PREVIEW_STATE_UPDATE & Diagnostic Emission', () => {
    it('should throttle rapid PREVIEW_STATE_UPDATE emissions to 60ms', () => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
      });

      adapter.init();

      // Trigger 5 rapid state updates
      adapter.sendStateUpdate({ counter: 1 });
      adapter.sendStateUpdate({ counter: 2 });
      adapter.sendStateUpdate({ counter: 3 });
      adapter.sendStateUpdate({ counter: 4 });
      adapter.sendStateUpdate({ counter: 5 });

      // Advance timers by 60ms
      vi.advanceTimersByTime(60);

      // Verify that messages were throttled, not sent 5 individual times
      const stateUpdateMessages = postedMessages.filter(
        m => (m.message as { type: string }).type === 'PREVIEW_STATE_UPDATE',
      );
      expect(stateUpdateMessages.length).toBeLessThanOrEqual(2);

      // The latest state data should be delivered
      const latestMsg = stateUpdateMessages[stateUpdateMessages.length - 1];
      expect(latestMsg?.message).toEqual(
        expect.objectContaining({
          type: 'PREVIEW_STATE_UPDATE',
          variables: expect.objectContaining({ counter: 5 }),
        }),
      );
    });

    it('WL-01: sends variables and localVariables after 60ms throttle and keeps only latest values across rapid calls', () => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
      });

      adapter.init();
      postedMessages = [];

      adapter.sendStateUpdate({ gold: 1 }, { mood: 2 });
      vi.advanceTimersByTime(60);

      const firstBatch = postedMessages.filter(
        m => (m.message as { type: string }).type === 'PREVIEW_STATE_UPDATE',
      );
      expect(firstBatch).toHaveLength(1);
      expect(firstBatch[0]?.message).toEqual({
        type: 'PREVIEW_STATE_UPDATE',
        variables: { gold: 1 },
        localVariables: { mood: 2 },
      });

      postedMessages = [];
      adapter.sendStateUpdate({ gold: 10 }, { mood: 20, staleLocal: 1 });
      vi.advanceTimersByTime(30);
      adapter.sendStateUpdate({ gold: 42 }, { mood: 99 });
      vi.advanceTimersByTime(30);

      const secondBatch = postedMessages.filter(
        m => (m.message as { type: string }).type === 'PREVIEW_STATE_UPDATE',
      );
      expect(secondBatch).toHaveLength(1);
      expect(secondBatch[0]?.message).toEqual({
        type: 'PREVIEW_STATE_UPDATE',
        variables: { gold: 42 },
        localVariables: { mood: 99 },
      });
    });

    it('should forward ENGINE_DIAGNOSTIC messages to editor', () => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
      });

      adapter.init();

      const diag: EngineDiagnostic = {
        id: 'diag_1',
        category: 'compiler',
        severity: 'warning',
        message: 'Unused label',
        timestamp: Date.now(),
      };

      adapter.sendDiagnostic(diag);

      expect(mockTargetWindow.postMessage).toHaveBeenCalledWith(
        {
          type: 'ENGINE_DIAGNOSTIC',
          diagnostic: diag,
        },
        'http://localhost:3000',
      );
    });

    it('should clean up listeners and timers on dispose()', () => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
      });

      adapter.init();
      expect(() => adapter.dispose()).not.toThrow();
    });
  });

  describe('HOT_RELOAD_PROGRAM Branding and Start Mode Forwarding (TASK-EDT-TITLE Phase E4)', () => {
    it('forwards title, titleSettings, and startMode when present in payload', () => {
      const onHotReload = vi.fn();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onHotReload,
      });

      adapter.init();

      const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];
      const testTitleSettings: ProjectTitleSettings = {
        logoAssetId: 'logo_1',
        bgmAssetId: 'bgm_1',
      };

      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: {
            type: 'HOT_RELOAD_PROGRAM',
            payload: {
              program: testProgram,
              title: 'Starfall',
              titleSettings: testTitleSettings,
              startMode: 'title',
            },
          },
        }),
      );

      expect(onHotReload).toHaveBeenCalledWith(testProgram, {
        title: 'Starfall',
        titleSettings: testTitleSettings,
        startMode: 'title',
      });
    });

    it('does not include title, titleSettings, or startMode keys when omitted in message', () => {
      const onHotReload = vi.fn();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onHotReload,
      });

      adapter.init();

      const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];

      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: {
            type: 'HOT_RELOAD_PROGRAM',
            payload: {
              program: testProgram,
              scene: 'main',
            },
          },
        }),
      );

      expect(onHotReload).toHaveBeenCalledWith(testProgram, { scene: 'main' });
      const lastCall = onHotReload.mock.calls[0];
      const opts = lastCall ? lastCall[1] : undefined;
      expect(opts).not.toHaveProperty('title');
      expect(opts).not.toHaveProperty('titleSettings');
      expect(opts).not.toHaveProperty('startMode');
    });
  });
  // TASK-preview-reload-and-save-backlog Pha 2, TC-08 (AC-05): `restart` đi từ payload sang
  // options của onHotReload. HotReloadOptions chưa có trường này nên chỉ đọc qua toHaveProperty.
  describe('TC-08: HOT_RELOAD_PROGRAM restart forwarding (AC-05)', () => {
    const sendReload = (adapter: PreviewBridgeAdapter, payload: Record<string, unknown>) => {
      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: { type: 'HOT_RELOAD_PROGRAM', payload },
        }),
      );
    };

    const newAdapter = (onHotReload: ReturnType<typeof vi.fn>) => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onHotReload,
      });
      adapter.init();
      return adapter;
    };

    it('TC-08: forwards restart: true from the payload to onHotReload options', () => {
      const onHotReload = vi.fn();
      const adapter = newAdapter(onHotReload);
      const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];

      sendReload(adapter, { program: testProgram, restart: true, startMode: 'title' });

      expect(onHotReload).toHaveBeenCalledTimes(1);
      expect(onHotReload).toHaveBeenCalledWith(testProgram, {
        restart: true,
        startMode: 'title',
      });
    });

    it('TC-08: omits restart when the payload has none', () => {
      const onHotReload = vi.fn();
      const adapter = newAdapter(onHotReload);
      const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];

      sendReload(adapter, { program: testProgram, startMode: 'scene' });

      const opts = onHotReload.mock.calls[0]?.[1];
      expect(opts).toEqual({ startMode: 'scene' });
      expect(opts).not.toHaveProperty('restart');
    });
  });

  describe('HOT_RELOAD_PROGRAM entryScene forwarding (TASK-PRV-ENTRY)', () => {
    const sendReload = (adapter: PreviewBridgeAdapter, payload: Record<string, unknown>) => {
      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: { type: 'HOT_RELOAD_PROGRAM', payload },
        }),
      );
    };

    it('forwards entryScene when it is a non-empty string', () => {
      const onHotReload = vi.fn();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onHotReload,
      });
      adapter.init();
      const testProgram: Instruction[] = [{ type: 'SCENE', name: 'chapter2' }];

      sendReload(adapter, { program: testProgram, entryScene: 'chapter2', startMode: 'scene' });

      expect(onHotReload).toHaveBeenCalledWith(testProgram, {
        entryScene: 'chapter2',
        startMode: 'scene',
      });
    });

    it('drops entryScene when it is missing or not a string', () => {
      const onHotReload = vi.fn();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onHotReload,
      });
      adapter.init();
      const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];

      sendReload(adapter, { program: testProgram, entryScene: 42 });
      sendReload(adapter, { program: testProgram, entryScene: '' });

      expect(onHotReload).toHaveBeenNthCalledWith(1, testProgram, undefined);
      expect(onHotReload).toHaveBeenNthCalledWith(2, testProgram, undefined);
    });
  });

  // TASK-APPLY-SETTINGS Pha 2, AC-10: chuyển displaySettings/gameplaySettings (đã sanitize)
  // vào HotReloadOptions cùng tên với payload (spec §6).
  describe('HOT_RELOAD_PROGRAM project settings forwarding (TASK-APPLY-SETTINGS)', () => {
    const sendReload = (adapter: PreviewBridgeAdapter, payload: Record<string, unknown>) => {
      adapter.handleMessage(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: { type: 'HOT_RELOAD_PROGRAM', payload },
        }),
      );
    };

    const newAdapter = (onHotReload: ReturnType<typeof vi.fn>) => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: 'http://localhost:3000',
        onHotReload,
      });
      adapter.init();
      return adapter;
    };

    const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];

    it('TC-22: forwards gameplaySettings and displaySettings to onHotReload opts', () => {
      const onHotReload = vi.fn();
      const adapter = newAdapter(onHotReload);
      const gameplaySettings = {
        unmetChoiceDisplay: 'hidden',
        textSpeed: 80,
        autoForwardDelay: 3000,
        defaultVolumes: { master: 1, bgm: 0.5, sfx: 0.9, voice: 1 },
      };
      const displaySettings = {
        width: 1080,
        height: 1920,
        orientation: 'portrait',
        lockAspectRatio: true,
      };

      sendReload(adapter, { program: testProgram, gameplaySettings, displaySettings });

      expect(onHotReload).toHaveBeenCalledWith(testProgram, {
        gameplaySettings,
        displaySettings,
      });
    });

    it('TC-22: forwarded settings are sanitized (legacy delay 3 -> 3000, unknown keys dropped)', () => {
      const onHotReload = vi.fn();
      const adapter = newAdapter(onHotReload);

      sendReload(adapter, {
        program: testProgram,
        gameplaySettings: { autoForwardDelay: 3, defaultVolumes: { bgm: 50 }, extra: 1 },
      });

      const opts = onHotReload.mock.calls[0]?.[1];
      expect(opts?.gameplaySettings).toStrictEqual({
        unmetChoiceDisplay: 'disabled',
        textSpeed: 40,
        autoForwardDelay: 3000,
        defaultVolumes: { master: 1, bgm: 0.5, sfx: 0.9, voice: 1 },
      });
      expect(opts).not.toHaveProperty('displaySettings');
    });

    it('TC-22: drops non-record settings and omits the keys', () => {
      const onHotReload = vi.fn();
      const adapter = newAdapter(onHotReload);

      sendReload(adapter, {
        program: testProgram,
        scene: 'main',
        gameplaySettings: 'fast',
        displaySettings: [1920, 1080],
      });

      expect(onHotReload).toHaveBeenCalledWith(testProgram, { scene: 'main' });
      const opts = onHotReload.mock.calls[0]?.[1];
      expect(opts).not.toHaveProperty('gameplaySettings');
      expect(opts).not.toHaveProperty('displaySettings');
    });
  });
  // TASK-route-map-seek Phase D (AC-10, AC-08): `fileId` from "Run from cursor" reaches
  // HotReloadOptions as a string only; a Watch override sent during the targeted load still applies.
  describe('TC-30: HOT_RELOAD_PROGRAM fileId forwarding (TASK-route-map-seek)', () => {
    const EDITOR = 'http://localhost:3000';
    const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];

    const sendMessage = (adapter: PreviewBridgeAdapter, data: Record<string, unknown>) => {
      adapter.handleMessage(new MessageEvent('message', { origin: EDITOR, data }));
    };

    const newAdapter = (options: {
      onHotReload: (program: Instruction[], options?: HotReloadOptions) => void | Promise<void>;
      onSetVariable?: (name: string, value: unknown) => void;
    }) => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: EDITOR,
        ...options,
      });
      adapter.init();
      return adapter;
    };

    it('TC-30: forwards a string payload.fileId together with line and startMode', () => {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = newAdapter({ onHotReload });

      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        payload: { program: testProgram, line: 12, fileId: 'file-2', startMode: 'scene' },
      });

      expect(onHotReload).toHaveBeenCalledTimes(1);
      expect(onHotReload).toHaveBeenCalledWith(testProgram, {
        line: 12,
        fileId: 'file-2',
        startMode: 'scene',
      });
    });

    it('TC-30: forwards a string fileId from the flat message format (data.fileId), like line', () => {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = newAdapter({ onHotReload });

      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        program: testProgram,
        line: 3,
        fileId: 'flat-file',
      });

      expect(onHotReload).toHaveBeenCalledWith(testProgram, { line: 3, fileId: 'flat-file' });
    });

    it('TC-30: drops a fileId that is not a string (number, object) and omits the key', () => {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = newAdapter({ onHotReload });

      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        payload: { program: testProgram, line: 5, fileId: 42 },
      });
      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        payload: { program: testProgram, line: 5, fileId: { id: 'file-2' } },
      });

      expect(onHotReload).toHaveBeenCalledTimes(2);
      for (const [, opts] of onHotReload.mock.calls) {
        expect(opts).toEqual({ line: 5 });
        expect(opts).not.toHaveProperty('fileId');
      }
    });

    it('TC-30: SET_VM_VARIABLE sent while a targeted load (line + fileId) is pending applies after it finishes', async () => {
      let finishLoad: () => void = () => undefined;
      const loading = new Promise<void>(resolve => {
        finishLoad = resolve;
      });
      const order: string[] = [];
      const onHotReload = vi.fn(async (_program: Instruction[], _options?: HotReloadOptions) => {
        await loading;
        order.push('hotReload:done');
      });
      const onSetVariable = vi.fn((name: string, value: unknown) => {
        order.push(`set:${name}=${String(value)}`);
      });
      const adapter = newAdapter({ onHotReload, onSetVariable });

      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        payload: { program: testProgram, line: 12, fileId: 'file-2', startMode: 'scene' },
      });
      sendMessage(adapter, { type: 'SET_VM_VARIABLE', name: 'gold', value: 999 });

      expect(onHotReload).toHaveBeenCalledTimes(1);
      expect(onSetVariable).not.toHaveBeenCalled();

      finishLoad();
      for (let i = 0; i < 6; i++) {
        await Promise.resolve();
      }

      expect(onSetVariable).toHaveBeenCalledTimes(1);
      expect(onSetVariable).toHaveBeenCalledWith('gold', 999);
      expect(order).toEqual(['hotReload:done', 'set:gold=999']);
    });
  });

  describe('PUR-TC-06: HOT_RELOAD_PROGRAM author/gameVersion forwarding (TASK-player-ui-redesign AC-03)', () => {
    const EDITOR = 'http://localhost:3000';
    const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];

    const sendMessage = (adapter: PreviewBridgeAdapter, data: Record<string, unknown>) => {
      adapter.handleMessage(new MessageEvent('message', { origin: EDITOR, data }));
    };

    const newAdapter = (
      onHotReload: (program: Instruction[], options?: HotReloadOptions) => void,
    ) => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: EDITOR,
        onHotReload,
      });
      adapter.init();
      return adapter;
    };

    it('PUR-TC-06: forwards string author and gameVersion from the payload to onHotReload options', () => {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = newAdapter(onHotReload);
      const titleSettings: ProjectTitleSettings = { credits: 'Line 1\nLine 2' };

      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        payload: {
          program: testProgram,
          title: 'My Game',
          titleSettings,
          author: 'Team',
          gameVersion: '1.2.0',
          startMode: 'title',
        },
      });

      expect(onHotReload).toHaveBeenCalledTimes(1);
      expect(onHotReload).toHaveBeenCalledWith(testProgram, {
        title: 'My Game',
        titleSettings,
        author: 'Team',
        gameVersion: '1.2.0',
        startMode: 'title',
      });
    });

    it('PUR-TC-06: drops non-string author/gameVersion (number, object, null) and omits the keys', () => {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = newAdapter(onHotReload);

      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        payload: { program: testProgram, author: 1, gameVersion: { v: 1 }, startMode: 'scene' },
      });
      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        payload: { program: testProgram, author: null, gameVersion: 2, startMode: 'scene' },
      });

      expect(onHotReload).toHaveBeenCalledTimes(2);
      for (const [, opts] of onHotReload.mock.calls) {
        expect(opts).toEqual({ startMode: 'scene' });
        expect(opts).not.toHaveProperty('author');
        expect(opts).not.toHaveProperty('gameVersion');
      }
    });

    it('PUR-TC-06: keeps a string author while dropping a non-string gameVersion', () => {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = newAdapter(onHotReload);

      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        payload: { program: testProgram, author: 'Solo Dev', gameVersion: 3 },
      });

      const opts = onHotReload.mock.calls[0]?.[1];
      expect(opts).toEqual({ author: 'Solo Dev' });
      expect(opts).not.toHaveProperty('gameVersion');
    });
  });

  describe('TC-24: HOT_RELOAD_PROGRAM routeWaypoints forwarding (TASK-route-map-ui AC-19)', () => {
    const EDITOR = 'http://localhost:3000';
    const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];

    const sendMessage = (adapter: PreviewBridgeAdapter, data: Record<string, unknown>) => {
      adapter.handleMessage(new MessageEvent('message', { origin: EDITOR, data }));
    };

    const newAdapter = (
      onHotReload: (program: Instruction[], options?: HotReloadOptions) => void,
    ) => {
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: EDITOR,
        onHotReload,
      });
      adapter.init();
      return adapter;
    };

    it('TC-24: forwards a valid routeWaypoints array together with line and fileId', () => {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = newAdapter(onHotReload);
      const routeWaypoints = [
        { instructionIndex: 0 },
        { instructionIndex: 7, optionIndex: 1 },
        { instructionIndex: 12, optionIndex: 0 },
      ];

      sendMessage(adapter, {
        type: 'HOT_RELOAD_PROGRAM',
        payload: { program: testProgram, line: 9, fileId: 'file-1', routeWaypoints },
      });

      expect(onHotReload).toHaveBeenCalledTimes(1);
      expect(onHotReload).toHaveBeenCalledWith(testProgram, {
        line: 9,
        fileId: 'file-1',
        routeWaypoints,
      });
    });

    it('TC-24: drops the whole array when any element is invalid', () => {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = newAdapter(onHotReload);
      const invalidArrays: unknown[] = [
        [{ instructionIndex: 2 }, { instructionIndex: -1 }],
        [{ instructionIndex: 2 }, { instructionIndex: 1.5 }],
        [{ instructionIndex: 2 }, { instructionIndex: '3' }],
        [{ instructionIndex: 2 }, { instructionIndex: 4, optionIndex: -2 }],
      ];

      for (const routeWaypoints of invalidArrays) {
        sendMessage(adapter, {
          type: 'HOT_RELOAD_PROGRAM',
          payload: { program: testProgram, line: 5, routeWaypoints },
        });
      }

      expect(onHotReload).toHaveBeenCalledTimes(invalidArrays.length);
      for (const [, opts] of onHotReload.mock.calls) {
        expect(opts).toEqual({ line: 5 });
        expect(opts).not.toHaveProperty('routeWaypoints');
      }
    });

    it('TC-24: drops routeWaypoints that is not an array', () => {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = newAdapter(onHotReload);
      const notArrays: unknown[] = [{ instructionIndex: 3 }, '[{"instructionIndex":3}]', 3, null];

      for (const routeWaypoints of notArrays) {
        sendMessage(adapter, {
          type: 'HOT_RELOAD_PROGRAM',
          payload: { program: testProgram, line: 5, routeWaypoints },
        });
      }

      expect(onHotReload).toHaveBeenCalledTimes(notArrays.length);
      for (const [, opts] of onHotReload.mock.calls) {
        expect(opts).toEqual({ line: 5 });
        expect(opts).not.toHaveProperty('routeWaypoints');
      }
    });
  });

  describe('TASK-beginner-usability: HOT_RELOAD_PROGRAM fileNames forwarding (AC-07)', () => {
    const EDITOR = 'http://localhost:3000';
    const testProgram: Instruction[] = [{ type: 'SCENE', name: 'main' }];

    /** Options given to onHotReload for each `fileNames` value, sent in order. */
    function optionsFor(fileNamesList: readonly unknown[]): Array<HotReloadOptions | undefined> {
      const onHotReload = vi.fn<(program: Instruction[], options?: HotReloadOptions) => void>();
      const adapter = new PreviewBridgeAdapter({
        targetWindow: () => mockTargetWindow,
        editorOrigin: EDITOR,
        onHotReload,
      });
      adapter.init();
      for (const fileNames of fileNamesList) {
        adapter.handleMessage(
          new MessageEvent('message', {
            origin: EDITOR,
            data: {
              type: 'HOT_RELOAD_PROGRAM',
              payload: { program: testProgram, line: 5, fileNames },
            },
          }),
        );
      }
      expect(onHotReload).toHaveBeenCalledTimes(fileNamesList.length);
      return onHotReload.mock.calls.map(([, options]) => options);
    }

    const VALID = { 'file-1': 'chuong_1.vns', 'file-2': 'Chương 2.vns' };

    it('TC-07: forwards fileNames to onHotReload options', () => {
      expect(optionsFor([VALID])).toEqual([{ line: 5, fileNames: VALID }]);
    });

    it('TC-07: drops the entries whose value is not a string and keeps the others', () => {
      const [options] = optionsFor([
        {
          'file-1': 'chuong_1.vns',
          'file-number': 42,
          'file-null': null,
          'file-object': { name: 'x.vns' },
          'file-array': ['y.vns'],
          'file-2': 'Chương 2.vns',
        },
      ]);

      expect(options?.fileNames).toEqual(VALID);
    });

    it('TC-07: omits fileNames that is not a plain object, and still accepts the next valid one', () => {
      const invalid: unknown[] = [['chuong_1.vns'], 'chuong_1.vns', 7, true, null, undefined];

      const received = optionsFor([...invalid, VALID]);

      for (const options of received.slice(0, invalid.length)) {
        expect(options).toEqual({ line: 5 });
        expect(options).not.toHaveProperty('fileNames');
      }
      expect(received.at(-1)?.fileNames).toEqual(VALID);
    });
  });
});
