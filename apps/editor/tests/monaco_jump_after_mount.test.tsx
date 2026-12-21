// @vitest-environment jsdom
// ============================================================================
// TASK-route-map-ui, Phase H, TC-41 (AC-10): "Jump to Code" from Route Map mode switches to Split,
// which mounts MonacoEditorContainer with a cursorJumpTarget that is already set. Monaco is created
// asynchronously (dynamic import), so the jump must be applied once the editor exists:
// setPosition and revealLineInCenter are called with the target line after initialisation.
// The `monaco-editor` mock is an async factory held on a gate, so the dynamic import is still
// pending when the component first renders and its effects run.
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup, act } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';

type MockFn = ReturnType<typeof vi.fn>;
interface FakeEditor {
  setPosition: MockFn;
  revealLineInCenter: MockFn;
  dispose: MockFn;
}

const { createSpy, editors, gate } = vi.hoisted(() => {
  const editors: FakeEditor[] = [];
  const makeEditor = () => {
    const target: Record<string | symbol, unknown> = { getModel: () => null, getValue: () => '' };
    const editor = new Proxy(target, {
      get: (t, prop) => {
        if (!(prop in t)) t[prop] = vi.fn(() => ({ dispose: () => undefined }));
        return t[prop];
      },
    });
    editors.push(editor as unknown as FakeEditor);
    return editor;
  };
  let release: () => void = () => undefined;
  const opened = new Promise<void>(resolve => {
    release = resolve;
  });
  return { createSpy: vi.fn(makeEditor), editors, gate: { opened, release: () => release() } };
});

vi.mock('monaco-editor', async () => {
  // Hold the dynamic import of Monaco until the test releases it.
  await gate.opened;
  return {
    editor: {
      create: createSpy,
      registerCommand: vi.fn(() => ({ dispose: () => undefined })),
      setModelMarkers: vi.fn(),
    },
    MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
  };
});
vi.mock('../src/monacoEnvironment', () => ({ setupMonacoEnvironment: vi.fn() }));
vi.mock('../src/vnsLanguage', () => ({ registerVnsLanguage: vi.fn() }));
vi.mock('../src/vnsLanguageFeatures', () => ({ registerVnsLanguageFeatures: vi.fn() }));
vi.mock('../src/core/services/vnsContextProvider', () => ({
  createVnsProjectContext: vi.fn(() => ({})),
}));
vi.mock('../src/core/services/monacoMarkerBridge', () => ({ syncMonacoMarkers: vi.fn() }));

import { MonacoEditorContainer } from '../src/components/studio/MonacoEditorContainer';
import { useEditorUIStore } from '../src/core/stores/uiStore';

const FILE: ScriptFile = {
  id: 'f1',
  name: 'main.vns',
  content: 'scene start {\n  "Line two"\n}\n\nscene later {\n  "Line six"\n}\n',
  order: 0,
  version: 1,
};
const PROJECT: Project = {
  id: 'p1',
  title: 'P',
  version: 1,
  ownerId: 'o',
  defaultLanguage: 'en',
  variables: [],
  uiScreens: [],
  customScripts: [],
  assets: [],
  files: [FILE],
};

const JUMP_TARGET = { line: 5, col: 1 };

/**
 * Passes the store's cursorJumpTarget to the container, as StudioWorkspacePage does, so that
 * clearing the target in the store is what stops a remounted editor from jumping again.
 */
function StoreBackedEditor() {
  const cursorJumpTarget = useEditorUIStore(s => s.cursorJumpTarget);
  return (
    <MonacoEditorContainer file={FILE} project={PROJECT} cursorJumpTarget={cursorJumpTarget} />
  );
}
const originalUserAgent = window.navigator.userAgent;

describe('TC-41: cursorJumpTarget set before Monaco finishes mounting (TASK-route-map-ui, Phase H)', () => {
  beforeEach(() => {
    createSpy.mockClear();
    editors.length = 0;
    // Pretend to be a real browser so the container initialises Monaco (mocked above).
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'test-browser',
      configurable: true,
    });
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() })),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window.navigator, 'userAgent', {
      value: originalUserAgent,
      configurable: true,
    });
  });

  it('TC-41: setPosition and revealLineInCenter are called with the target line once Monaco is created', async () => {
    render(<MonacoEditorContainer file={FILE} project={PROJECT} cursorJumpTarget={JUMP_TARGET} />);

    // Monaco is still loading: no editor exists yet when the jump target is first seen.
    await new Promise(r => setTimeout(r, 20));
    expect(createSpy).not.toHaveBeenCalled();

    await act(async () => {
      gate.release();
    });
    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));

    const editor = editors[0];
    if (!editor) throw new Error('Monaco editor was not created');
    await waitFor(() => {
      expect(editor.setPosition).toHaveBeenCalledWith(
        expect.objectContaining({ lineNumber: JUMP_TARGET.line }),
      );
    });
    expect(editor.revealLineInCenter).toHaveBeenCalledWith(JUMP_TARGET.line);
  });

  // TC-41b (a), AC-08b: the jump target is applied once. After Monaco applies it the store is
  // cleared, so a remount (mode switch, tab close/reopen) does not jump back to the old line.
  it('TC-41b: the applied jump target is cleared from the store and a remount does not jump again', async () => {
    useEditorUIStore.getState().setCursorJumpTarget(JUMP_TARGET);
    try {
      const first = render(<StoreBackedEditor />);
      await act(async () => {
        gate.release();
      });
      await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
      const firstEditor = editors[0];
      if (!firstEditor) throw new Error('Monaco editor was not created');
      await waitFor(() => {
        expect(firstEditor.setPosition).toHaveBeenCalledWith(
          expect.objectContaining({ lineNumber: JUMP_TARGET.line }),
        );
      });

      await waitFor(() => {
        expect(useEditorUIStore.getState().cursorJumpTarget).toBeNull();
      });

      first.unmount();
      render(<StoreBackedEditor />);
      await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(2));
      const secondEditor = editors[1];
      if (!secondEditor) throw new Error('Monaco editor was not created again');
      // Let the mount effects settle before checking that no jump happened.
      await new Promise(r => setTimeout(r, 20));
      expect(secondEditor.setPosition).not.toHaveBeenCalled();
      expect(firstEditor.setPosition).toHaveBeenCalledTimes(1);
    } finally {
      useEditorUIStore.getState().setCursorJumpTarget(null);
    }
  });
});
