// @vitest-environment jsdom
// TASK-editor-ui-redesign, kết thúc task (TC-11 runtime): sau khi đóng mọi tab (file = null) rồi mở
// lại một file, Monaco phải được tạo lại. Trước đây effect khởi tạo chỉ chạy một lần lúc mount,
// nên nhánh "No file open" gỡ mất mount point và editor không bao giờ xuất hiện lại.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';

const { createSpy, editors } = vi.hoisted(() => {
  const editors: Array<{ dispose: ReturnType<typeof vi.fn> }> = [];
  const makeEditor = () => {
    const target: Record<string | symbol, unknown> = { getModel: () => null, getValue: () => '' };
    const editor = new Proxy(target, {
      get: (t, prop) => {
        if (!(prop in t)) t[prop] = vi.fn(() => ({ dispose: () => undefined }));
        return t[prop];
      },
    });
    editors.push(editor as unknown as { dispose: ReturnType<typeof vi.fn> });
    return editor;
  };
  return { createSpy: vi.fn(makeEditor), editors };
});

vi.mock('monaco-editor', () => ({
  editor: {
    create: createSpy,
    registerCommand: vi.fn(() => ({ dispose: () => undefined })),
    setModelMarkers: vi.fn(),
  },
  MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
}));
vi.mock('../src/monacoEnvironment', () => ({ setupMonacoEnvironment: vi.fn() }));
vi.mock('../src/vnsLanguage', () => ({ registerVnsLanguage: vi.fn() }));
vi.mock('../src/vnsLanguageFeatures', () => ({ registerVnsLanguageFeatures: vi.fn() }));
vi.mock('../src/core/services/vnsContextProvider', () => ({
  createVnsProjectContext: vi.fn(() => ({})),
}));
vi.mock('../src/core/services/monacoMarkerBridge', () => ({ syncMonacoMarkers: vi.fn() }));

import { MonacoEditorContainer } from '../src/components/studio/MonacoEditorContainer';

const FILE: ScriptFile = {
  id: 'f1',
  name: 'main.vns',
  content: 'scene start {}',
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

const originalUserAgent = window.navigator.userAgent;

describe('Monaco is recreated after the no-file state', () => {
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

  it('TC-11: file → null → file creates a new editor and disposes the old one', async () => {
    const { rerender } = render(<MonacoEditorContainer file={FILE} project={PROJECT} />);
    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));

    rerender(<MonacoEditorContainer file={null} project={PROJECT} />);
    expect(editors[0]?.dispose).toHaveBeenCalled();

    rerender(<MonacoEditorContainer file={FILE} project={PROJECT} />);
    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(2));
  });

  it('TC-11: mounting with no file, then opening one, creates the editor', async () => {
    const { rerender } = render(<MonacoEditorContainer file={null} project={PROJECT} />);
    await new Promise(r => setTimeout(r, 20));
    expect(createSpy).not.toHaveBeenCalled();

    rerender(<MonacoEditorContainer file={FILE} project={PROJECT} />);
    await waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1));
  });
});
