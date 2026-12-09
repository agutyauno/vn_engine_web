// TASK-editor-ui-redesign, Pha 1: TC-03 (AC-04) - Monaco 'taleforge-paper' theme.
import { describe, it, expect, vi, beforeAll } from 'vitest';

const monacoMock = vi.hoisted(() => ({
  defineTheme: vi.fn(),
  register: vi.fn(),
  setLanguageConfiguration: vi.fn(),
  setMonarchTokensProvider: vi.fn(),
}));

vi.mock('monaco-editor', () => ({
  editor: { defineTheme: monacoMock.defineTheme },
  languages: {
    register: monacoMock.register,
    setLanguageConfiguration: monacoMock.setLanguageConfiguration,
    setMonarchTokensProvider: monacoMock.setMonarchTokensProvider,
  },
}));

import { registerVnsLanguage } from '../src/vnsLanguage';
import { DEFAULT_MONACO_OPTIONS } from '../src/components/studio/MonacoEditorContainer';

// Token values from design-preview/editor-design-preview.html `:root`.
const TF = {
  canvas: '#fffdf9',
  ink: '#1f1814',
  synLineHl: '#fdf5ef',
  apricotBg: '#fde8dc',
  apricot: '#c94414',
  errorWave: '#a3144f',
  synKw: '#35488a',
  synScene: '#535916',
  synInterp: '#693b85',
  synStr: '#24632a',
  synNum: '#734b24',
  synComment: '#66584f',
} as const;

interface ThemeRule {
  token: string;
  foreground?: string;
  fontStyle?: string;
}

interface ThemeData {
  base: string;
  inherit: boolean;
  rules: ThemeRule[];
  colors: Record<string, string>;
}

const noHash = (hex: string): string => hex.replace(/^#/, '').toLowerCase();

function findTheme(name: string): ThemeData | undefined {
  const call = monacoMock.defineTheme.mock.calls.find(([themeName]) => themeName === name);
  return call?.[1] as ThemeData | undefined;
}

function findRule(theme: ThemeData | undefined, token: string): ThemeRule | undefined {
  return theme?.rules.find(rule => rule.token === token);
}

describe('TC-03: Monaco taleforge-paper theme', () => {
  beforeAll(() => {
    registerVnsLanguage();
  });

  it('TC-03: defines taleforge-paper on the light vs base with inherit', () => {
    const theme = findTheme('taleforge-paper');
    expect(theme, "defineTheme('taleforge-paper', ...) was not called").toBeDefined();
    expect(theme?.base).toBe('vs');
    expect(theme?.inherit).toBe(true);
  });

  it.each([
    ['editor.background', TF.canvas],
    ['editor.foreground', TF.ink],
    ['editor.lineHighlightBackground', TF.synLineHl],
    ['editor.selectionBackground', TF.apricotBg],
    ['editorCursor.foreground', TF.apricot],
    ['editorError.foreground', TF.errorWave],
  ])('TC-03: color %s is %s', (key, value) => {
    const theme = findTheme('taleforge-paper');
    expect(theme?.colors?.[key]?.toLowerCase()).toBe(value);
  });

  it.each([
    ['keyword', TF.synKw],
    ['type.identifier', TF.synScene],
    ['tag', TF.synInterp],
    ['string', TF.synStr],
    ['number', TF.synNum],
    ['number.duration', TF.synNum],
    ['comment', TF.synComment],
  ])('TC-03: token rule %s uses %s', (token, value) => {
    const rule = findRule(findTheme('taleforge-paper'), token);
    expect(rule, `missing rule for '${token}'`).toBeDefined();
    expect(rule?.foreground?.toLowerCase()).toBe(noHash(value));
  });

  it('TC-03: comment rule is italic', () => {
    const rule = findRule(findTheme('taleforge-paper'), 'comment');
    expect(rule?.fontStyle ?? '').toContain('italic');
  });

  it('TC-03: no longer defines the vns-wireframe-dark theme', () => {
    expect(findTheme('vns-wireframe-dark')).toBeUndefined();
  });
});

describe('TC-03: MonacoEditorContainer default options', () => {
  it('TC-03: DEFAULT_MONACO_OPTIONS uses the taleforge-paper theme', () => {
    expect(DEFAULT_MONACO_OPTIONS.theme).toBe('taleforge-paper');
  });

  it('TC-03: DEFAULT_MONACO_OPTIONS uses JetBrains Mono', () => {
    expect(DEFAULT_MONACO_OPTIONS.fontFamily).toContain('JetBrains Mono');
  });
});
