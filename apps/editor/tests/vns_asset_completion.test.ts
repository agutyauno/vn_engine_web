// @vitest-environment jsdom
/**
 * TASK-asset-identity, Pha C4b: autocomplete và hover theo loại asset (AC-27, TC-31).
 *
 * Contract mới: `VnsProjectContext.getAssets: () => ReadonlyArray<AssetRef>` (bỏ ba tập
 * backgrounds/audio/voices và bỏ getAssetDetails). Loại hợp lệ theo lệnh lấy theo
 * `expectedCategoriesFor` của dsl-compiler.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as monaco from 'monaco-editor';
import type { AssetCategory, AssetRef, EngineDiagnostic, Project } from '@vn-engine/shared-types';
import { registerVnsLanguageFeatures, type VnsProjectContext } from '../src/vnsLanguageFeatures';
import { createVnsProjectContext } from '../src/core/services/vnsContextProvider';
import { useDiagnosticsStore } from '../src/core/stores/diagnosticsStore';

function asset(id: string, category: AssetCategory, ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 1024 };
}

/** Project có đủ 6 loại asset. */
const ALL_ASSETS: AssetRef[] = [
  asset('bg_room', 'background'),
  asset('bg_park', 'background'),
  asset('alice', 'sprite'),
  asset('alice.happy', 'sprite'),
  asset('alice.sad', 'sprite'),
  asset('bob.default', 'sprite'),
  asset('bgm_theme', 'bgm', 'mp3'),
  asset('sfx_door', 'sfx', 'wav'),
  asset('voice_a1', 'voice', 'ogg'),
  asset('ui_logo', 'ui'),
];

const NON_SPRITE_IDS = ['bg_room', 'bg_park', 'bgm_theme', 'sfx_door', 'voice_a1', 'ui_logo'];

function makeContext(
  assets: ReadonlyArray<AssetRef>,
  characters: Map<
    string,
    { displayName?: string; colorHex?: string; sprites: Set<string> }
  > = new Map(),
): VnsProjectContext {
  return {
    getFiles: () => ({}),
    getScenes: () => [],
    getCharacters: () => characters,
    getAssets: () => assets,
    getVariables: () => [],
    switchActiveFile: () => {},
  };
}

function createMockModel(content: string): monaco.editor.ITextModel {
  const lines = content.split('\n');
  return {
    uri: { toString: () => 'inmemory://model/file-1', path: '/main.vns' },
    getLineContent: (lineNumber: number) => lines[lineNumber - 1] ?? '',
    getWordUntilPosition: (position: monaco.Position) => {
      const line = lines[position.lineNumber - 1] ?? '';
      const text = line.substring(0, position.column - 1);
      const match = text.match(/[a-zA-Z0-9_]+$/);
      return {
        word: match ? match[0] : '',
        startColumn: match ? position.column - match[0].length : position.column,
        endColumn: position.column,
      };
    },
    getWordAtPosition: (position: monaco.Position) => {
      const line = lines[position.lineNumber - 1] ?? '';
      const text = line.substring(0, position.column);
      const match = text.match(/[a-zA-Z0-9_]+$/);
      return match
        ? {
            word: match[0],
            startColumn: position.column - match[0].length + 1,
            endColumn: position.column + 1,
          }
        : null;
    },
    getValue: () => content,
  } as unknown as monaco.editor.ITextModel;
}

function getLabel(s: monaco.languages.CompletionItem): string {
  return typeof s.label === 'string' ? s.label : s.label.label;
}

const dummyCompletionContext: monaco.languages.CompletionContext = {
  triggerKind: monaco.languages.CompletionTriggerKind.Invoke,
};
const dummyToken: monaco.CancellationToken = {
  isCancellationRequested: false,
  onCancellationRequested: vi.fn(),
};

describe('TC-31: autocomplete, hover và code action theo loại asset (AC-27)', () => {
  let completionProvider: monaco.languages.CompletionItemProvider | null = null;
  let hoverProvider: monaco.languages.HoverProvider | null = null;
  let codeActionProvider: monaco.languages.CodeActionProvider | null = null;

  beforeEach(() => {
    completionProvider = null;
    hoverProvider = null;
    codeActionProvider = null;
    useDiagnosticsStore.getState().clearDiagnostics();

    vi.spyOn(monaco.languages, 'registerCompletionItemProvider').mockImplementation(
      (_lang, provider) => {
        completionProvider = provider;
        return { dispose: () => {} };
      },
    );
    vi.spyOn(monaco.languages, 'registerHoverProvider').mockImplementation((_lang, provider) => {
      hoverProvider = provider;
      return { dispose: () => {} };
    });
    vi.spyOn(monaco.languages, 'registerCodeActionProvider').mockImplementation(
      (_lang, provider) => {
        codeActionProvider = provider;
        return { dispose: () => {} };
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useDiagnosticsStore.getState().clearDiagnostics();
  });

  /** Gọi completion tại cuối dòng `text` (một dòng). */
  function complete(context: VnsProjectContext, text: string): monaco.languages.CompletionItem[] {
    registerVnsLanguageFeatures(context);
    expect(completionProvider).not.toBeNull();
    const model = createMockModel(text);
    const pos = { lineNumber: 1, column: text.length + 1 } as monaco.Position;
    const result = completionProvider!.provideCompletionItems(
      model,
      pos,
      dummyCompletionContext,
      dummyToken,
    ) as monaco.languages.CompletionList;
    return result?.suggestions ?? [];
  }

  function labelsOf(context: VnsProjectContext, text: string): string[] {
    return complete(context, text).map(getLabel);
  }

  // ---------------------------------------------------------------- completion

  it('TC-31: "background " suggests exactly the background ids', () => {
    const labels = labelsOf(makeContext(ALL_ASSETS), 'background ');
    expect([...labels].sort()).toEqual(['bg_park', 'bg_room']);
  });

  it('TC-31: "show " suggests sprite names and full sprite ids, never background/ui/audio ids', () => {
    const labels = labelsOf(makeContext(ALL_ASSETS), 'show ');
    // Tên sprite (phần trước dấu chấm)
    expect(labels).toContain('alice');
    expect(labels).toContain('bob');
    // Id sprite đầy đủ
    expect(labels).toContain('alice.happy');
    expect(labels).toContain('alice.sad');
    expect(labels).toContain('bob.default');
    // Mỗi tên sprite một lần
    expect(labels.filter(l => l === 'bob')).toHaveLength(1);
    // Không còn gợi ý background làm đạo cụ; không có id loại khác
    for (const id of NON_SPRITE_IDS) {
      expect(labels).not.toContain(id);
    }
    expect(new Set(labels)).toEqual(
      new Set(['alice', 'bob', 'alice.happy', 'alice.sad', 'bob.default']),
    );
  });

  it('TC-31: "show alice." suggests only the expressions of alice (part after the dot)', () => {
    const items = complete(makeContext(ALL_ASSETS), 'show alice.');
    const labels = items.map(getLabel);
    expect([...labels].sort()).toEqual(['happy', 'sad']);
    for (const item of items) {
      expect(['happy', 'sad']).toContain(item.insertText);
    }
    expect(labels).not.toContain('bob');
    expect(labels).not.toContain('alice.happy');
    expect(labels).not.toContain('default');
  });

  it('TC-31: "show bob." suggests "default" for a sprite that only has bob.default', () => {
    const labels = labelsOf(makeContext(ALL_ASSETS), 'show bob.');
    expect(labels).toEqual(['default']);
  });

  it('TC-31: "show alice " (space) no longer suggests expressions, even when the character map knows them', () => {
    const characters = new Map([['alice', { sprites: new Set(['happy', 'sad']) }]]);
    const labels = labelsOf(makeContext(ALL_ASSETS, characters), 'show alice ');
    expect(labels).not.toContain('happy');
    expect(labels).not.toContain('sad');
  });

  it('TC-31: "hide " suggests dialogue and sprite names', () => {
    const labels = labelsOf(makeContext(ALL_ASSETS), 'hide ');
    expect(new Set(labels)).toEqual(new Set(['dialogue', 'alice', 'bob']));
    expect(labels).not.toContain('alice.happy');
    expect(labels).not.toContain('bg_room');
  });

  it('TC-31: "inspect " suggests sprite and background ids, not bgm/sfx/voice/ui', () => {
    const labels = labelsOf(makeContext(ALL_ASSETS), 'inspect ');
    for (const id of ['alice', 'alice.happy', 'alice.sad', 'bob.default', 'bg_room', 'bg_park']) {
      expect(labels).toContain(id);
    }
    for (const id of ['bgm_theme', 'sfx_door', 'voice_a1', 'ui_logo']) {
      expect(labels).not.toContain(id);
    }
  });

  it('TC-31: "play music " suggests only bgm ids', () => {
    expect(labelsOf(makeContext(ALL_ASSETS), 'play music ')).toEqual(['bgm_theme']);
  });

  it('TC-31: "play sound " suggests only sfx ids', () => {
    expect(labelsOf(makeContext(ALL_ASSETS), 'play sound ')).toEqual(['sfx_door']);
  });

  it('TC-31: "play voice " suggests only voice ids', () => {
    expect(labelsOf(makeContext(ALL_ASSETS), 'play voice ')).toEqual(['voice_a1']);
  });

  it('TC-31: "intro: " inside play music suggests only bgm ids', () => {
    expect(labelsOf(makeContext(ALL_ASSETS), 'play music bgm_theme intro: ')).toEqual([
      'bgm_theme',
    ]);
  });

  it('TC-31: no asset suggestions when the project has no asset of the expected category', () => {
    const onlyBackgrounds = makeContext([asset('bg_room', 'background'), asset('ui_logo', 'ui')]);
    expect(labelsOf(onlyBackgrounds, 'play music ')).toEqual([]);
    expect(labelsOf(onlyBackgrounds, 'play sound ')).toEqual([]);
    expect(labelsOf(onlyBackgrounds, 'play voice ')).toEqual([]);
    expect(labelsOf(onlyBackgrounds, 'play music bgm_x intro: ')).toEqual([]);
    expect(labelsOf(onlyBackgrounds, 'show ')).toEqual([]);

    const onlyAudio = makeContext([asset('bgm_theme', 'bgm', 'mp3'), asset('ui_logo', 'ui')]);
    expect(labelsOf(onlyAudio, 'background ')).toEqual([]);
    expect(labelsOf(onlyAudio, 'inspect ')).toEqual([]);
    expect(labelsOf(onlyAudio, 'hide ')).toEqual(['dialogue']);
  });

  it('TC-31: play music / play music (with intro) / play sound / play voice snippets have no quotes around id placeholders', () => {
    const items = complete(makeContext(ALL_ASSETS), '');
    const byLabel = (label: string) => {
      const item = items.find(s => getLabel(s) === label);
      expect(item, `snippet "${label}"`).toBeDefined();
      return item!;
    };

    const music = byLabel('play music');
    const intro = byLabel('play music (with intro)');
    const sound = byLabel('play sound');
    const voice = byLabel('play voice');

    expect(music.insertText).toMatch(/^play music \$\{1:[a-z_]+\} volume: /);
    expect(intro.insertText).toMatch(/^play music \$\{1:[a-z_]+\} intro: \$\{2:[a-z_]+\} volume: /);
    expect(sound.insertText).toMatch(/^play sound \$\{1:[a-z_]+\} volume: /);
    expect(voice.insertText).toMatch(/^play voice \$\{1:[a-z_]+\} volume: /);

    for (const item of [music, intro, sound, voice]) {
      expect(item.insertText).not.toContain('"');
      // Dòng mô tả cũng không còn id trong ngoặc kép
      expect(String(item.documentation)).not.toMatch(/"[a-z_]+"/);
    }
  });

  // --------------------------------------------------------------------- hover

  it('TC-31: hover on an asset id shows Asset and Category lines only (no Type, no Size)', () => {
    registerVnsLanguageFeatures(makeContext(ALL_ASSETS));
    expect(hoverProvider).not.toBeNull();

    const model = createMockModel('background bg_room');
    const pos = { lineNumber: 1, column: 15 } as monaco.Position;
    const hover = hoverProvider!.provideHover(
      model,
      pos,
      dummyToken,
    ) as monaco.languages.Hover | null;

    expect(hover).toBeTruthy();
    const card = hover!.contents[0] as monaco.IMarkdownString;
    expect(card.value).toContain('**Asset: bg_room**');
    expect(card.value).toContain('**Category:** background');
    expect(card.value).not.toContain('Type');
    expect(card.value).not.toContain('Size');
    expect(card.isTrusted).toBe(false);
  });

  // --------------------------------------------------------------- code action

  it('TC-31: create_asset quick-fix suggests typo fixes from ids returned by getAssets', async () => {
    registerVnsLanguageFeatures(makeContext(ALL_ASSETS));
    expect(codeActionProvider).not.toBeNull();

    const diag: EngineDiagnostic = {
      id: 'diag-missing-bg_rom',
      timestamp: Date.now(),
      category: 'compiler',
      severity: 'warning',
      code: 'W_ASSET_MISSING',
      message: "Asset 'bg_rom' does not exist in project assets",
      fileId: 'file-1',
      line: 1,
      col: 12,
      quickFix: {
        type: 'create_asset',
        targetId: 'bg_rom',
        prefillData: { category: 'background' },
      },
    };
    useDiagnosticsStore.getState().setCompilerDiagnostics([diag]);

    const model = createMockModel('background bg_rom');
    const range = {
      startLineNumber: 1,
      startColumn: 12,
      endLineNumber: 1,
      endColumn: 18,
    } as monaco.Range;
    const ctx: monaco.languages.CodeActionContext = {
      markers: [
        {
          severity: monaco.MarkerSeverity.Warning,
          code: 'W_ASSET_MISSING',
          message: diag.message,
          startLineNumber: 1,
          startColumn: 12,
          endLineNumber: 1,
          endColumn: 18,
        },
      ],
      only: undefined,
      trigger: 1,
    };

    const result = await codeActionProvider!.provideCodeActions(model, range, ctx, dummyToken);
    const titles = (result?.actions ?? []).map(a => a.title);
    expect(titles).toContain("Import 'bg_rom'…");
    expect(titles).toContain("Change to 'bg_room'");
  });

  // ------------------------------------------------------------ context provider

  it('TC-31: vnsContextProvider.getAssets returns project.assets as-is', () => {
    const project: Project = {
      id: 'p1',
      title: 'P',
      version: 1,
      ownerId: 'o',
      defaultLanguage: 'vi',
      files: [],
      variables: [],
      assets: ALL_ASSETS,
      uiScreens: [],
      customScripts: [],
    };
    const context = createVnsProjectContext(() => project);
    expect(context.getAssets()).toEqual(ALL_ASSETS);
  });

  it('TC-31: vnsContextProvider.getAssets returns an empty array when there is no project', () => {
    const context = createVnsProjectContext(() => null);
    expect(context.getAssets()).toEqual([]);
  });
});
