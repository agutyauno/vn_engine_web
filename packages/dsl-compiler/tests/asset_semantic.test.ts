import { describe, it, expect } from 'vitest';
import type { AssetCategory, AssetRef, ScriptFile, SourceLocation } from '@vn-engine/shared-types';
import {
  compile,
  compileString,
  expectedCategoriesFor,
  VNS_ERROR_CODES,
  type AssetReferenceKind,
  type CompileDiagnostic,
  type CompileResult,
} from '../src/index';

// TASK-asset-identity, Pha A3: kiểm tra asset ở compiler (AC-04 đến AC-09, TC-07 đến TC-11).

type TestAsset = Pick<AssetRef, 'id' | 'category'>;

const FILE_ID = 'main.vns';

const ASSET_CODES: ReadonlySet<string> = new Set<string>([
  VNS_ERROR_CODES.W_ASSET_MISSING,
  VNS_ERROR_CODES.E_ASSET_WRONG_CATEGORY,
]);

function sprite(id: string): TestAsset {
  return { id, category: 'sprite' };
}

/** Bọc một (hoặc vài) câu lệnh vào scene; câu lệnh đầu tiên nằm ở dòng 2. */
function inScene(...statements: string[]): string {
  return `scene s {\n${statements.map(s => `  ${s}`).join('\n')}\n}`;
}

function file(id: string, content: string, order = 0): ScriptFile {
  return { id, name: id, content, order, version: 1 };
}

function assetDiagnostics(list: CompileDiagnostic[] | undefined): CompileDiagnostic[] {
  return (list ?? []).filter(d => d.code !== undefined && ASSET_CODES.has(d.code));
}

function allAssetDiagnostics(result: CompileResult): CompileDiagnostic[] {
  return [...assetDiagnostics(result.errors), ...assetDiagnostics(result.warnings)];
}

/**
 * Cắt đoạn nguồn mà `loc` bao, theo quy ước của `extractLocation`:
 * `line`/`col` 1-based, `endCol` là cột ngay sau ký tự cuối (không bao gồm).
 */
function sliceByLoc(source: string, loc: SourceLocation): string {
  const lineText = source.split('\n')[loc.line - 1] ?? '';
  return lineText.slice((loc.col ?? 1) - 1, (loc.endCol ?? 1) - 1);
}

// ------------------------------------------------------------------
// expectedCategoriesFor (bảng AC-05)
// ------------------------------------------------------------------

describe('TASK-asset-identity A3: expectedCategoriesFor (AC-05)', () => {
  const table: Array<[AssetReferenceKind, readonly AssetCategory[] | null]> = [
    ['background', ['background']],
    ['sprite', ['sprite']],
    ['sprite-name', ['sprite']],
    ['inspect', ['sprite', 'background']],
    ['play-music', ['bgm']],
    ['intro', ['bgm']],
    ['play-sound', ['sfx']],
    ['play-voice', ['voice']],
    ['play-other', null],
  ];

  it.each(table)('TC-08: expectedCategoriesFor(%s)', (kind, expected) => {
    const actual = expectedCategoriesFor(kind);
    if (expected === null) {
      expect(actual).toBeNull();
      return;
    }
    expect(actual).not.toBeNull();
    expect([...(actual ?? [])].sort()).toEqual([...expected].sort());
  });
});

// ------------------------------------------------------------------
// TC-07: asset thiếu (AC-04)
// ------------------------------------------------------------------

describe('TASK-asset-identity A3: W_ASSET_MISSING (AC-04)', () => {
  // Asset không liên quan tới các khoá trong bảng dưới.
  const UNRELATED: TestAsset[] = [
    { id: 'other_hall', category: 'background' },
    sprite('bob.sad'),
    { id: 'other_theme', category: 'bgm' },
    { id: 'other_knock', category: 'sfx' },
  ];

  const cases: Array<{
    label: string;
    statement: string;
    key: string;
    kind: AssetReferenceKind;
  }> = [
    {
      label: 'background',
      statement: 'background hall_missing',
      key: 'hall_missing',
      kind: 'background',
    },
    {
      label: 'show with variant',
      statement: 'show alice.happy(position: "left")',
      key: 'alice.happy',
      kind: 'sprite',
    },
    { label: 'show without variant', statement: 'show alice', key: 'alice', kind: 'sprite' },
    { label: 'hide', statement: 'hide alice', key: 'alice', kind: 'sprite-name' },
    {
      label: 'inspect',
      statement: 'inspect clue_missing {\n    "A clue."\n  }',
      key: 'clue_missing',
      kind: 'inspect',
    },
    {
      label: 'play music',
      statement: 'play music theme_missing',
      key: 'theme_missing',
      kind: 'play-music',
    },
    {
      label: 'play sound',
      statement: 'play sound knock_missing',
      key: 'knock_missing',
      kind: 'play-sound',
    },
    {
      label: 'play voice',
      statement: 'play voice line_missing',
      key: 'line_missing',
      kind: 'play-voice',
    },
    {
      label: 'unknown channel',
      statement: 'play ambient wind_missing',
      key: 'wind_missing',
      kind: 'play-other',
    },
    {
      label: 'intro',
      statement: 'play music other_theme intro: intro_missing',
      key: 'intro_missing',
      kind: 'intro',
    },
  ];

  it.each(cases)(
    'TC-07: $label referencing a missing id yields exactly one W_ASSET_MISSING warning',
    ({ statement, key, kind }) => {
      const source = inScene(statement);
      const result = compileString(source, FILE_ID, { assets: UNRELATED });

      expect(result.success).toBe(true);
      expect(assetDiagnostics(result.errors)).toEqual([]);

      const missing = assetDiagnostics(result.warnings);
      expect(missing).toHaveLength(1);
      const diag = missing[0]!;
      expect(diag.code).toBe(VNS_ERROR_CODES.W_ASSET_MISSING);
      expect(diag.severity).toBe('warning');
      expect(diag.targetId).toBe(key);
      expect(diag.assetKind).toBe(kind);

      expect(diag.loc).toBeDefined();
      const loc = diag.loc!;
      expect(loc.fileId).toBe(FILE_ID);
      expect(loc.line).toBe(2);
      expect(loc.col).toBeDefined();
      expect(loc.endCol).toBeDefined();
      expect(sliceByLoc(source, loc)).toBe(key);
    },
  );

  it('TC-07: the same missing key on two lines yields one diagnostic per line', () => {
    const source = inScene('background hall_missing', '"Line."', 'background hall_missing');
    const result = compileString(source, FILE_ID, { assets: UNRELATED });

    expect(result.success).toBe(true);
    const missing = assetDiagnostics(result.warnings);
    expect(missing).toHaveLength(2);
    expect(missing.every(d => d.code === VNS_ERROR_CODES.W_ASSET_MISSING)).toBe(true);
    expect(missing.every(d => d.targetId === 'hall_missing')).toBe(true);
    expect(missing.map(d => d.loc?.line).sort()).toEqual([2, 4]);
  });

  it('TC-07: references that all exist with the right category yield no asset diagnostic', () => {
    const assets: TestAsset[] = [
      { id: 'hall', category: 'background' },
      sprite('alice.happy'),
      sprite('alice'),
      { id: 'rain_theme', category: 'bgm' },
      { id: 'opening', category: 'bgm' },
      { id: 'door_knock', category: 'sfx' },
      { id: 'alice_line', category: 'voice' },
    ];
    const source = inScene(
      'background hall',
      'show alice',
      'show alice.happy',
      'hide alice',
      'inspect hall {\n    "A hall."\n  }',
      'play music rain_theme intro: opening',
      'play sound door_knock',
      'play voice alice_line',
    );
    const result = compileString(source, FILE_ID, { assets });

    expect(result.success).toBe(true);
    expect(allAssetDiagnostics(result)).toEqual([]);
  });
});

// ------------------------------------------------------------------
// TASK-beginner-usability, TC-12: nội dung ghi đúng chữ tác giả viết (AC-10)
// ------------------------------------------------------------------

describe('TASK-beginner-usability TC-12: W_ASSET_MISSING wording (AC-10)', () => {
  const cases: Array<{ statement: string; key: string; kind: AssetReferenceKind; shown: string }> =
    [
      { statement: 'background hall', key: 'hall', kind: 'background', shown: 'background' },
      { statement: 'show alice', key: 'alice', kind: 'sprite', shown: 'show' },
      { statement: 'show alice.happy', key: 'alice.happy', kind: 'sprite', shown: 'show' },
      { statement: 'hide alice', key: 'alice', kind: 'sprite-name', shown: 'hide' },
      { statement: 'inspect clue { "A clue." }', key: 'clue', kind: 'inspect', shown: 'inspect' },
      { statement: 'play music bai_1', key: 'bai_1', kind: 'play-music', shown: 'play music' },
      { statement: 'play sound knock', key: 'knock', kind: 'play-sound', shown: 'play sound' },
      { statement: 'play voice line_1', key: 'line_1', kind: 'play-voice', shown: 'play voice' },
      { statement: 'play mua bai_1', key: 'bai_1', kind: 'play-other', shown: 'play mua' },
      { statement: 'play music known intro: lead', key: 'lead', kind: 'intro', shown: 'intro' },
    ];

  it.each(cases)('TC-12: $statement', ({ statement, key, kind, shown }) => {
    const result = compileString(inScene(statement), FILE_ID, {
      assets: [{ id: 'known', category: 'bgm' }],
    });

    expect(result.success).toBe(true);
    const missing = assetDiagnostics(result.warnings);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({
      code: VNS_ERROR_CODES.W_ASSET_MISSING,
      message: `Missing asset '${key}' for '${shown}'.`,
      targetId: key,
      assetKind: kind,
    });
  });
});

// ------------------------------------------------------------------
// TC-08: sai loại (AC-05)
// ------------------------------------------------------------------

describe('TASK-asset-identity A3: E_ASSET_WRONG_CATEGORY (AC-05)', () => {
  // Id chọn sao cho không chứa tên category nào, để `toContain` trên message có nghĩa.
  const ASSETS: TestAsset[] = [
    { id: 'hall', category: 'background' },
    sprite('bob'),
    sprite('alice.happy'),
    { id: 'rain_theme', category: 'bgm' },
    { id: 'door_knock', category: 'sfx' },
    { id: 'alice_line', category: 'voice' },
  ];

  const cases: Array<{
    label: string;
    statement: string;
    key: string;
    kind: AssetReferenceKind;
    expected: AssetCategory[];
    actual: AssetCategory;
  }> = [
    {
      label: 'background pointing at a sprite',
      statement: 'background bob',
      key: 'bob',
      kind: 'background',
      expected: ['background'],
      actual: 'sprite',
    },
    {
      label: 'show (no variant) pointing at a background',
      statement: 'show hall',
      key: 'hall',
      kind: 'sprite',
      expected: ['sprite'],
      actual: 'background',
    },
    {
      label: 'play music pointing at an sfx',
      statement: 'play music door_knock',
      key: 'door_knock',
      kind: 'play-music',
      expected: ['bgm'],
      actual: 'sfx',
    },
    {
      label: 'intro pointing at an sfx',
      statement: 'play music rain_theme intro: door_knock',
      key: 'door_knock',
      kind: 'intro',
      expected: ['bgm'],
      actual: 'sfx',
    },
    {
      label: 'play sound pointing at a bgm',
      statement: 'play sound rain_theme',
      key: 'rain_theme',
      kind: 'play-sound',
      expected: ['sfx'],
      actual: 'bgm',
    },
    {
      label: 'play voice pointing at a bgm',
      statement: 'play voice rain_theme',
      key: 'rain_theme',
      kind: 'play-voice',
      expected: ['voice'],
      actual: 'bgm',
    },
    {
      label: 'inspect pointing at a bgm',
      statement: 'inspect rain_theme {\n    "A tune."\n  }',
      key: 'rain_theme',
      kind: 'inspect',
      expected: ['sprite', 'background'],
      actual: 'bgm',
    },
  ];

  it.each(cases)(
    'TC-08: $label yields one E_ASSET_WRONG_CATEGORY error',
    ({ statement, key, kind, expected, actual }) => {
      const source = inScene(statement);
      const result = compileString(source, FILE_ID, { assets: ASSETS });

      expect(result.success).toBe(false);
      expect(assetDiagnostics(result.warnings)).toEqual([]);

      const wrong = assetDiagnostics(result.errors);
      expect(wrong).toHaveLength(1);
      const diag = wrong[0]!;
      expect(diag.code).toBe(VNS_ERROR_CODES.E_ASSET_WRONG_CATEGORY);
      expect(diag.severity).toBe('error');
      expect(diag.targetId).toBe(key);
      expect(diag.assetKind).toBe(kind);
      expect(diag.loc?.line).toBe(2);
      for (const category of expected) {
        expect(diag.message).toContain(category);
      }
      expect(diag.message).toContain(actual);
    },
  );

  it('TC-08: inspect accepts both a background and a sprite without any diagnostic', () => {
    const source = inScene('inspect hall {\n    "A hall."\n  }', 'inspect bob {\n    "Bob."\n  }');
    const result = compileString(source, FILE_ID, { assets: ASSETS });

    expect(result.success).toBe(true);
    expect(allAssetDiagnostics(result)).toEqual([]);
  });

  it('TC-08: an unknown channel is not category-checked (play ambient on a bgm or an sfx)', () => {
    const source = inScene('play ambient rain_theme', 'play ambient door_knock');
    const result = compileString(source, FILE_ID, { assets: ASSETS });

    expect(result.success).toBe(true);
    expect(allAssetDiagnostics(result)).toEqual([]);
  });
});

// ------------------------------------------------------------------
// TC-09: bản default của sprite (AC-06)
// ------------------------------------------------------------------

describe('TASK-asset-identity A3: default sprite resolution in semantic (AC-06)', () => {
  const noDiagnosticCases: Array<{ label: string; statement: string; assets: TestAsset[] }> = [
    {
      label: 'show alice with only variants alice.sad, alice.happy (in that order)',
      statement: 'show alice',
      assets: [sprite('alice.sad'), sprite('alice.happy')],
    },
    {
      label: 'show alice with alice and alice.default',
      statement: 'show alice',
      assets: [sprite('alice'), sprite('alice.default')],
    },
    {
      label: 'show alice.default with only alice',
      statement: 'show alice.default',
      assets: [sprite('alice')],
    },
    {
      label: 'show alice.default with alice.default',
      statement: 'show alice.default',
      assets: [sprite('alice.default')],
    },
  ];

  it.each(noDiagnosticCases)(
    'TC-09: $label yields no asset diagnostic',
    ({ statement, assets }) => {
      const result = compileString(inScene(statement), FILE_ID, { assets });

      expect(result.success).toBe(true);
      expect(allAssetDiagnostics(result)).toEqual([]);
    },
  );

  const missingCases: Array<{
    label: string;
    statement: string;
    key: string;
    assets: TestAsset[];
  }> = [
    {
      label: 'show alice when alice has no sprite',
      statement: 'show alice',
      key: 'alice',
      assets: [sprite('bob.sad'), { id: 'hall', category: 'background' }],
    },
    {
      label: 'show alice.default when alice has no sprite',
      statement: 'show alice.default',
      key: 'alice.default',
      assets: [sprite('bob.sad'), { id: 'hall', category: 'background' }],
    },
    {
      label: 'show alice.sad when only alice.happy exists',
      statement: 'show alice.sad',
      key: 'alice.sad',
      assets: [sprite('alice.happy')],
    },
  ];

  it.each(missingCases)('TC-09: $label yields W_ASSET_MISSING', ({ statement, key, assets }) => {
    const source = inScene(statement);
    const result = compileString(source, FILE_ID, { assets });

    expect(result.success).toBe(true);
    const missing = assetDiagnostics(result.warnings);
    expect(missing).toHaveLength(1);
    const diag = missing[0]!;
    expect(diag.code).toBe(VNS_ERROR_CODES.W_ASSET_MISSING);
    expect(diag.targetId).toBe(key);
    expect(diag.assetKind).toBe('sprite');
    expect(sliceByLoc(source, diag.loc!)).toBe(key);
  });
});

// ------------------------------------------------------------------
// TC-10: hide (AC-07)
// ------------------------------------------------------------------

describe('TASK-asset-identity A3: hide checks (AC-07)', () => {
  it('TC-10: hide alice is valid when alice has a sprite alice.sad', () => {
    const result = compileString(inScene('hide alice'), FILE_ID, { assets: [sprite('alice.sad')] });

    expect(result.success).toBe(true);
    expect(allAssetDiagnostics(result)).toEqual([]);
  });

  it('TC-10: hide alice without any alice sprite yields W_ASSET_MISSING (sprite-name)', () => {
    const source = inScene('hide alice');
    const result = compileString(source, FILE_ID, { assets: [sprite('bob.sad')] });

    expect(result.success).toBe(true);
    const missing = assetDiagnostics(result.warnings);
    expect(missing).toHaveLength(1);
    const diag = missing[0]!;
    expect(diag.code).toBe(VNS_ERROR_CODES.W_ASSET_MISSING);
    expect(diag.severity).toBe('warning');
    expect(diag.targetId).toBe('alice');
    expect(diag.assetKind).toBe('sprite-name');
    expect(sliceByLoc(source, diag.loc!)).toBe('alice');
  });

  it('TC-10: hide dialogue is not checked even with an empty asset list', () => {
    const result = compileString(inScene('hide dialogue'), FILE_ID, { assets: [] });

    expect(result.success).toBe(true);
    expect(allAssetDiagnostics(result)).toEqual([]);
  });
});

// ------------------------------------------------------------------
// TC-11: assetReferences trong CompileResult và assets undefined (AC-08, AC-09)
// ------------------------------------------------------------------

describe('TASK-asset-identity A3: assetReferences in CompileResult (AC-08, AC-09)', () => {
  const REFS_SOURCE = inScene(
    'background hall_x',
    'show alice.happy',
    'hide alice',
    'play music theme_x intro: opening_x',
    'play sound knock_x',
  );

  it('TC-11: compile without assets option yields no asset diagnostic but still returns assetReferences', () => {
    const result = compile([file(FILE_ID, REFS_SOURCE)]);

    expect(result.success).toBe(true);
    expect(allAssetDiagnostics(result)).toEqual([]);
    expect(result.assetReferences).toBeDefined();

    const summary = (result.assetReferences ?? []).map(r => ({ assetId: r.assetId, kind: r.kind }));
    expect(summary).toHaveLength(6);
    expect(summary).toEqual(
      expect.arrayContaining([
        { assetId: 'hall_x', kind: 'background' },
        { assetId: 'alice.happy', kind: 'sprite' },
        { assetId: 'alice', kind: 'sprite-name' },
        { assetId: 'theme_x', kind: 'play-music' },
        { assetId: 'opening_x', kind: 'intro' },
        { assetId: 'knock_x', kind: 'play-sound' },
      ]),
    );
    for (const ref of result.assetReferences ?? []) {
      expect(ref.loc?.fileId).toBe(FILE_ID);
      expect(sliceByLoc(REFS_SOURCE, ref.loc!)).toBe(ref.assetId);
    }
  });

  it('TC-11: assetReferences is present when another semantic error fails the compile', () => {
    const source = inScene('background hall_x', 'goto nowhere');
    const result = compile([file(FILE_ID, source)]);

    expect(result.success).toBe(false);
    expect(result.errors?.some(e => e.code === VNS_ERROR_CODES.ERR_SEMANTIC_DANGLING_SCENE)).toBe(
      true,
    );
    expect(result.assetReferences).toBeDefined();
    expect(result.assetReferences?.map(r => r.assetId)).toEqual(['hall_x']);
  });

  it('TC-11: assetReferences is present when scene structure validation fails (nested sub-scene)', () => {
    const source = [
      'scene s {',
      '  background hall_x',
      '  scene .c1 {',
      '    show alice.happy',
      '    scene .c2 {',
      '      play sound knock_x',
      '    }',
      '  }',
      '}',
    ].join('\n');
    const result = compile([file(FILE_ID, source)]);

    expect(result.success).toBe(false);
    expect(result.ast).toBeDefined();
    expect(result.assetReferences).toBeDefined();
    expect((result.assetReferences ?? []).map(r => r.assetId).sort()).toEqual([
      'alice.happy',
      'hall_x',
      'knock_x',
    ]);
  });

  it('TC-11: W_ASSET_MISSING carries the right assetKind and the fileId of the file it is in', () => {
    const files = [
      file('a.vns', inScene('"Hello."'), 0),
      file('b.vns', 'scene t {\n  play voice line_missing\n}', 1),
    ];
    const result = compile(files, { assets: [{ id: 'other_line', category: 'voice' }] });

    expect(result.success).toBe(true);
    const missing = assetDiagnostics(result.warnings);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.code).toBe(VNS_ERROR_CODES.W_ASSET_MISSING);
    expect(missing[0]?.assetKind).toBe('play-voice');
    expect(missing[0]?.targetId).toBe('line_missing');
    expect(missing[0]?.loc?.fileId).toBe('b.vns');
    expect(missing[0]?.loc?.line).toBe(2);
  });
});
