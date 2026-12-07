/// <reference types="node" />
import { describe, it, expect } from 'vitest';
import type { PlayStatement, ProgramAST, SourceLocation } from '@vn-engine/shared-types';
import { VNSLexer, parserInstance, VNSAstBuilder, compileString, formatVns } from '../src/index';

// TASK-asset-identity, Pha A2: `play <kênh> <id>` và `intro: <id>` nhận identifier (AC-03, AC-08).

const FILE_ID = 'play_asset_id.vns';

/** Ảnh (image) của token gây lỗi parse đầu tiên, hoặc undefined nếu parse không lỗi. */
function firstParseErrorToken(source: string): string | undefined {
  const lexResult = VNSLexer.tokenize(source);
  expect(lexResult.errors).toEqual([]);
  parserInstance.input = lexResult.tokens;
  parserInstance.program();
  return parserInstance.errors[0]?.token.image;
}

function buildAst(source: string): ProgramAST {
  const lexResult = VNSLexer.tokenize(source);
  expect(lexResult.errors).toEqual([]);
  parserInstance.input = lexResult.tokens;
  const cst = parserInstance.program();
  expect(parserInstance.errors.map(e => e.message)).toEqual([]);
  return new VNSAstBuilder(FILE_ID).visit(cst) as ProgramAST;
}

function playStatementsOf(ast: ProgramAST): PlayStatement[] {
  const result: PlayStatement[] = [];
  for (const scene of ast.scenes ?? []) {
    for (const stmt of scene.body) {
      if (stmt.type === 'PlayStatement') result.push(stmt);
    }
  }
  return result;
}

/** Vị trí mong đợi của `key` trên dòng `line` (1-based), theo quy ước của `extractLocation`:
 * `col` 1-based tính từ đầu khoá, `endCol` là cột ngay sau ký tự cuối (không bao gồm). */
function expectedLoc(source: string, line: number, key: string): SourceLocation {
  const text = source.split('\n')[line - 1] ?? '';
  const idx = text.indexOf(key);
  expect(idx).toBeGreaterThanOrEqual(0);
  return {
    fileId: FILE_ID,
    line,
    col: idx + 1,
    endLine: line,
    endCol: idx + 1 + key.length,
  };
}

describe('TASK-asset-identity A2: play <channel> <id> (AC-03, AC-08)', () => {
  it('TC-04: play music bgm_rain intro: bgm_intro parses with assetId, intro, assetLoc and introLoc', () => {
    const source = `scene audio {
  play music bgm_rain intro: bgm_intro
}`;
    const ast = buildAst(source);
    const plays = playStatementsOf(ast);
    expect(plays).toHaveLength(1);
    const play = plays[0]!;

    expect(play.channel).toBe('music');
    expect(play.assetId).toBe('bgm_rain');
    expect(play.intro).toBe('bgm_intro');
    expect(play.assetLoc).toEqual(expectedLoc(source, 2, 'bgm_rain'));
    expect(play.introLoc).toEqual(expectedLoc(source, 2, 'bgm_intro'));
  });

  it('TC-04: play with other arguments (volume, loop, fade_in) still parses the id and arguments', () => {
    const source = `scene audio {
  play music bgm_rain volume: 0.5 loop: true fade_in: 2
}`;
    const ast = buildAst(source);
    const play = playStatementsOf(ast)[0];
    expect(play).toBeDefined();

    expect(play?.channel).toBe('music');
    expect(play?.assetId).toBe('bgm_rain');
    expect(play?.volume).toBe(0.5);
    expect(play?.loop).toBe(true);
    expect(play?.fadeIn).toBe(2);
    expect(play?.intro).toBeUndefined();
    expect(play?.introLoc).toBeUndefined();
    expect(play?.assetLoc).toEqual(expectedLoc(source, 2, 'bgm_rain'));
  });

  it('TC-04: intro may appear between other arguments', () => {
    const source = `scene audio {
  play music bgm_rain volume: 0.8 intro: bgm_intro loop: true
}`;
    const play = playStatementsOf(buildAst(source))[0];
    expect(play?.assetId).toBe('bgm_rain');
    expect(play?.intro).toBe('bgm_intro');
    expect(play?.volume).toBe(0.8);
    expect(play?.loop).toBe(true);
    expect(play?.introLoc).toEqual(expectedLoc(source, 2, 'bgm_intro'));
  });

  it('TC-04: sound and voice channels take an id', () => {
    const source = `scene audio {
  play sound sfx_door volume: 0.8
  play voice voice_alice_01
}`;
    const plays = playStatementsOf(buildAst(source));
    expect(plays).toHaveLength(2);

    expect(plays[0]?.channel).toBe('sound');
    expect(plays[0]?.assetId).toBe('sfx_door');
    expect(plays[0]?.volume).toBe(0.8);
    expect(plays[0]?.assetLoc).toEqual(expectedLoc(source, 2, 'sfx_door'));

    expect(plays[1]?.channel).toBe('voice');
    expect(plays[1]?.assetId).toBe('voice_alice_01');
    expect(plays[1]?.assetLoc).toEqual(expectedLoc(source, 3, 'voice_alice_01'));
  });

  it('TC-05: play music "bgm.mp3" (string asset) is a parse error', () => {
    const source = `scene audio {
  play music "bgm.mp3"
}`;
    // Lỗi nằm đúng ở chuỗi asset, không phải chỗ khác.
    expect(firstParseErrorToken(source)).toBe('"bgm.mp3"');

    const result = compileString(source, FILE_ID);
    expect(result.success).toBe(false);
    expect(result.errors?.length ?? 0).toBeGreaterThan(0);
  });

  it('TC-05: intro: "x.mp3" (string intro) is a parse error', () => {
    const source = `scene audio {
  play music bgm_rain intro: "x.mp3"
}`;
    // Id chính hợp lệ; lỗi phải nằm ở chuỗi của intro.
    expect(firstParseErrorToken(source)).toBe('"x.mp3"');

    const result = compileString(source, FILE_ID);
    expect(result.success).toBe(false);
    expect(result.errors?.length ?? 0).toBeGreaterThan(0);
  });
});

describe('TASK-asset-identity A2: formatVns keeps play ids unquoted (AC-03)', () => {
  it('AC-03: formatVns keeps play music bgm_rain volume: 0.5 unquoted and normalizes whitespace', () => {
    const raw = `scene audio {
play   music   bgm_rain   volume:0.5
}
`;
    const expected = `scene audio {
  play music bgm_rain volume: 0.5
}
`;
    expect(formatVns(raw, { indentSize: 2 })).toBe(expected);
    // Đã đúng dạng thì format lại không đổi.
    expect(formatVns(expected, { indentSize: 2 })).toBe(expected);
  });

  it('AC-03: formatVns normalizes intro and other arguments without adding quotes', () => {
    const raw = `scene audio {
play music bgm_rain intro:bgm_intro   volume:0.8 loop:true
play sound  sfx_door
}
`;
    const expected = `scene audio {
  play music bgm_rain intro: bgm_intro volume: 0.8 loop: true
  play sound sfx_door
}
`;
    const formatted = formatVns(raw, { indentSize: 2 });
    expect(formatted).toBe(expected);
    expect(formatted).not.toContain('"');
  });
});
