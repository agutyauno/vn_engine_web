/// <reference types="node" />
import { describe, it, expect } from 'vitest';
import type { ProgramAST } from '@vn-engine/shared-types';
import {
  VNSLexer,
  parserInstance,
  VNSAstBuilder,
  extractScriptReferences,
  type AssetReference,
  type ScriptReferenceLocation,
} from '../src/index';

// TASK-asset-identity, Pha A2: danh sách tham chiếu asset trên AST thô (AC-08, TC-06).
// AST dựng bằng lexer -> parser -> VNSAstBuilder, không qua compile() (không có merge pass),
// nên scene con `.sub` còn nằm lồng trong body của scene cha.

const FILE_ID = 'hall.vns';

const SOURCE = `define found = false
define n = 0

scene hall {
  background bg_hall
  show alice
  show alice.happy(position: "left")
  hide alice
  hide dialogue
  if found == false {
    inspect clue_letter {
      "A torn letter."
    }
  }
  play music bgm_rain intro: bgm_intro
  play sound sfx_door
  play voice voice_alice_01
  play ambient amb_wind
  while n < 1 {
    background bg_loop
    ~ n = n + 1
  }
  call .sub
  scene .sub {
    show bob.sad
    return
  }
}`;

function buildAst(source: string, fileId: string): ProgramAST {
  const lexResult = VNSLexer.tokenize(source);
  expect(lexResult.errors).toEqual([]);
  parserInstance.input = lexResult.tokens;
  const cst = parserInstance.program();
  expect(parserInstance.errors.map(e => e.message)).toEqual([]);
  return new VNSAstBuilder(fileId).visit(cst) as ProgramAST;
}

/**
 * Cắt đoạn nguồn mà `loc` bao, theo quy ước của `extractLocation`:
 * `line`/`col` 1-based, `col` là ký tự đầu, `endCol` là cột ngay sau ký tự cuối (không bao gồm).
 */
function sliceByLoc(source: string, loc: ScriptReferenceLocation): string {
  const lineText = source.split('\n')[loc.line - 1] ?? '';
  return lineText.slice((loc.col ?? 1) - 1, (loc.endCol ?? 1) - 1);
}

function byPosition(a: AssetReference, b: AssetReference): number {
  const la = a.loc?.line ?? 0;
  const lb = b.loc?.line ?? 0;
  if (la !== lb) return la - lb;
  return (a.loc?.col ?? 0) - (b.loc?.col ?? 0);
}

describe('TASK-asset-identity A2: extractScriptReferences (AC-08)', () => {
  it('TC-06: extracts every asset statement kind from the raw AST with assetId and kind', () => {
    const ast = buildAst(SOURCE, FILE_ID);
    const refs = extractScriptReferences(ast).assets;

    const summary = [...refs].sort(byPosition).map(r => ({ assetId: r.assetId, kind: r.kind }));
    expect(summary).toEqual([
      { assetId: 'bg_hall', kind: 'background' },
      { assetId: 'alice', kind: 'sprite' },
      { assetId: 'alice.happy', kind: 'sprite' },
      { assetId: 'alice', kind: 'sprite-name' },
      // `hide dialogue` không sinh tham chiếu.
      { assetId: 'clue_letter', kind: 'inspect' },
      { assetId: 'bgm_rain', kind: 'play-music' },
      { assetId: 'bgm_intro', kind: 'intro' },
      { assetId: 'sfx_door', kind: 'play-sound' },
      { assetId: 'voice_alice_01', kind: 'play-voice' },
      { assetId: 'amb_wind', kind: 'play-other' },
      { assetId: 'bg_loop', kind: 'background' },
      { assetId: 'bob.sad', kind: 'sprite' },
    ]);
  });

  it('TC-06: every reference has a loc (fileId, line, col, endCol) spanning exactly the key', () => {
    const ast = buildAst(SOURCE, FILE_ID);
    const refs = extractScriptReferences(ast).assets;
    expect(refs.length).toBeGreaterThan(0);

    for (const ref of refs) {
      expect(ref.loc, `loc of ${ref.kind} ${ref.assetId}`).toBeDefined();
      const loc = ref.loc!;
      expect(loc.fileId).toBe(FILE_ID);
      expect(loc.line).toBeGreaterThan(0);
      expect(loc.col).toBeDefined();
      expect(loc.endCol).toBeDefined();
      expect(sliceByLoc(SOURCE, loc), `span of ${ref.kind} ${ref.assetId}`).toBe(ref.assetId);
    }
  });

  it('TC-06: sprite loc covers alice.happy, not only alice, for show with variant and arguments', () => {
    const ast = buildAst(SOURCE, FILE_ID);
    const refs = extractScriptReferences(ast).assets;
    const happy = refs.find(r => r.assetId === 'alice.happy');
    expect(happy).toBeDefined();
    expect(happy?.loc?.line).toBe(7);
    expect(sliceByLoc(SOURCE, happy!.loc!)).toBe('alice.happy');
  });

  it('TC-06: references nested in if, while and the .sub scene carry their own line', () => {
    const ast = buildAst(SOURCE, FILE_ID);
    const refs = extractScriptReferences(ast).assets;
    const lineOf = (assetId: string): number | undefined =>
      refs.find(r => r.assetId === assetId)?.loc?.line;

    expect(lineOf('clue_letter')).toBe(11); // inspect trong if
    expect(lineOf('bg_loop')).toBe(20); // background trong while
    expect(lineOf('bob.sad')).toBe(25); // show trong scene .sub
  });

  it('TC-06: play and intro on the same line get separate locs', () => {
    const ast = buildAst(SOURCE, FILE_ID);
    const refs = extractScriptReferences(ast).assets;
    const music = refs.find(r => r.kind === 'play-music');
    const intro = refs.find(r => r.kind === 'intro');
    expect(music?.loc?.line).toBe(15);
    expect(intro?.loc?.line).toBe(15);
    expect(sliceByLoc(SOURCE, music!.loc!)).toBe('bgm_rain');
    expect(sliceByLoc(SOURCE, intro!.loc!)).toBe('bgm_intro');
  });
});

describe('TASK-beginner-usability TC-12: channel of an asset reference (AC-10)', () => {
  it('TC-12: every play-* reference carries the channel as written, and no other kind does', () => {
    const refs = extractScriptReferences(buildAst(SOURCE, FILE_ID)).assets;

    const plays = refs.filter(ref => ref.kind.startsWith('play-'));
    expect(plays.map(ref => [ref.kind, ref.channel])).toEqual([
      ['play-music', 'music'],
      ['play-sound', 'sound'],
      ['play-voice', 'voice'],
      ['play-other', 'ambient'],
    ]);

    const others = refs.filter(ref => !ref.kind.startsWith('play-'));
    // Có cả `intro`, tham chiếu nằm trong một câu lệnh play.
    expect(others.map(ref => ref.kind)).toContain('intro');
    expect(others.filter(ref => ref.channel !== undefined)).toEqual([]);
  });
});
