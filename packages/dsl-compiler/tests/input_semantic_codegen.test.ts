import { describe, it, expect } from 'vitest';
import type { Instruction, InputInstruction } from '@vn-engine/shared-types';
import { compileString, type CompileResult } from '../src/compiler';
import { formatVns } from '../src/formatter';
import { VNS_ERROR_CODES } from '../src/error_formatter';

type CompileError = NonNullable<CompileResult['errors']>[number];

// Task: docs/tasks/TASK-dsl-input-command.md, Phase 3 (semantic, codegen, formatter), TC-05 -> TC-08.

function compileOk(dsl: string, fileName: string): CompileResult {
  const result = compileString(dsl, fileName);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  return result;
}

function inputInstructions(result: CompileResult): InputInstruction[] {
  const program: Instruction[] = result.program ?? [];
  return program.filter((ins): ins is InputInstruction => ins.type === 'INPUT');
}

function onlyInput(result: CompileResult): InputInstruction {
  const inputs = inputInstructions(result);
  expect(inputs).toHaveLength(1);
  const ins = inputs[0];
  if (!ins) throw new Error('expected one INPUT instruction');
  return ins;
}

function undefinedVarErrors(result: CompileResult): CompileError[] {
  return (result.errors ?? []).filter(e => e.code === VNS_ERROR_CODES.ERR_SEMANTIC_UNDEFINED_VAR);
}

describe('Input statement semantic, codegen, formatter (TASK-dsl-input-command, Phase 3)', () => {
  describe('TC-05: target variable must be defined', () => {
    it('TC-05: undefined target variable yields ERR_SEMANTIC_UNDEFINED_VAR with targetId', () => {
      const dsl = `
scene s {
  input nm "x"
}
`;
      const result = compileString(dsl, 'tc05_undef.vns');
      expect(result.success).toBe(false);
      const errs = undefinedVarErrors(result);
      expect(errs.map(e => e.targetId)).toEqual(['nm']);
      expect(errs[0]?.loc?.line).toBe(3);
      // Only the semantic error: no syntax/parse errors mixed in.
      expect(result.errors).toHaveLength(1);
    });

    it('TC-05: global target variable (top-level define) compiles without errors', () => {
      const dsl = `
define nm = ""
scene s {
  input nm "x"
}
`;
      const result = compileOk(dsl, 'tc05_global.vns');
      expect(onlyInput(result).variable).toBe('nm');
    });

    it('TC-05: local target variable (define inside scene) compiles without errors', () => {
      const dsl = `
scene s {
  define nm = ""
  input nm "x"
}
`;
      const result = compileOk(dsl, 'tc05_local.vns');
      expect(onlyInput(result).variable).toBe('nm');
    });

    it('TC-05: a local defined in another scene does not satisfy the target', () => {
      const dsl = `
scene a {
  define nm = ""
}
scene b {
  input nm "x"
}
`;
      const result = compileString(dsl, 'tc05_other_scene.vns');
      expect(result.success).toBe(false);
      expect(undefinedVarErrors(result).map(e => e.targetId)).toEqual(['nm']);
      expect(result.errors).toHaveLength(1);
    });
  });

  describe('TC-06: {var} in prompt is checked like dialogue', () => {
    it('TC-06: prompt with {unknown} yields ERR_SEMANTIC_UNDEFINED_VAR for unknown', () => {
      const dsl = `
define nm = ""
scene s {
  input nm "Hello {unknown}?"
}
`;
      const result = compileString(dsl, 'tc06_unknown.vns');
      expect(result.success).toBe(false);
      const errs = undefinedVarErrors(result);
      expect(errs.map(e => e.targetId)).toEqual(['unknown']);
      expect(errs[0]?.loc?.line).toBe(4);
      expect(result.errors).toHaveLength(1);
    });

    it('TC-06: prompt with {nm} where nm is defined compiles without errors', () => {
      const dsl = `
define nm = ""
scene s {
  input nm "Old name {nm}, new name?"
}
`;
      const result = compileOk(dsl, 'tc06_known.vns');
      expect(onlyInput(result).prompt).toBe('Old name {nm}, new name?');
    });
  });

  describe('TC-07: codegen emits INPUT', () => {
    it('TC-07: global variable without default -> scope global, no defaultValue key, raw prompt, loc', () => {
      const dsl = `
define player_name = "Ren"
scene s {
  alice: "hi"
  input player_name "Tên {player_name}?"
}
`;
      const result = compileOk(dsl, 'tc07_global.vns');
      const ins = onlyInput(result);
      expect(ins.type).toBe('INPUT');
      expect(ins.variable).toBe('player_name');
      expect(ins.prompt).toBe('Tên {player_name}?');
      expect(ins.scope).toBe('global');
      expect('defaultValue' in ins).toBe(false);
      expect(ins.loc?.fileId).toBe('tc07_global.vns');
      expect(ins.loc?.line).toBe(5);
    });

    it('TC-07: local variable with default -> scope local, defaultValue set, loc', () => {
      const dsl = `
scene s {
  define answer = ""
  input answer "Mật mã?" default: "0012"
}
`;
      const result = compileOk(dsl, 'tc07_local.vns');
      const ins = onlyInput(result);
      expect(ins).toEqual({
        type: 'INPUT',
        variable: 'answer',
        prompt: 'Mật mã?',
        defaultValue: '0012',
        scope: 'local',
        loc: expect.objectContaining({ fileId: 'tc07_local.vns', line: 4 }),
      });
    });

    it('TC-07: INPUT is emitted in program order between surrounding instructions', () => {
      const dsl = `
define nm = ""
scene s {
  alice: "before"
  input nm "Tên?" default: "Ren"
  alice: "after {nm}"
}
`;
      const result = compileOk(dsl, 'tc07_order.vns');
      const program = result.program ?? [];
      const idx = program.findIndex(i => i.type === 'INPUT');
      expect(idx).toBeGreaterThan(0);
      const before = program[idx - 1];
      const after = program[idx + 1];
      expect(before?.type).toBe('DIALOGUE');
      expect(after?.type).toBe('DIALOGUE');
      if (before?.type === 'DIALOGUE') expect(before.text).toBe('before');
      if (after?.type === 'DIALOGUE') expect(after.text).toBe('after {nm}');
      const ins = onlyInput(result);
      expect(ins.defaultValue).toBe('Ren');
      expect(ins.scope).toBe('global');
    });
  });

  describe('TC-08: formatter normalizes input lines', () => {
    it('TC-08: collapses extra whitespace with default', () => {
      const raw = `input    nm   "Tên?"   default:   "Ren"\n`;
      expect(formatVns(raw, { indentSize: 2 })).toBe(`input nm "Tên?" default: "Ren"\n`);
    });

    it('TC-08: normalizes `default :` spacing (colon attached to keyword)', () => {
      const raw = `input nm "Tên?" default:"Ren"\n`;
      expect(formatVns(raw, { indentSize: 2 })).toBe(`input nm "Tên?" default: "Ren"\n`);
    });

    it('TC-08: collapses extra whitespace without default', () => {
      const raw = `input    nm      "Tên?"\n`;
      expect(formatVns(raw, { indentSize: 2 })).toBe(`input nm "Tên?"\n`);
    });

    it('TC-08: keeps string content untouched (inner spaces and {var})', () => {
      const raw = `input   nm   "Tên   {nm}  ?"   default:   "Ren  X"\n`;
      expect(formatVns(raw, { indentSize: 2 })).toBe(
        `input nm "Tên   {nm}  ?" default: "Ren  X"\n`,
      );
    });

    it('TC-08: indents input inside scene and if blocks', () => {
      const raw = `
define nm = ""
scene s {
input    nm   "Tên?"   default:   "Ren"
if nm == "" {
        input   nm    "Again?"
}
}
`;
      const expected = `define nm = ""

scene s {
  input nm "Tên?" default: "Ren"
  if nm == "" {
    input nm "Again?"
  }
}
`;
      const formatted = formatVns(raw, { indentSize: 2 });
      expect(formatted).toBe(expected);
    });

    it('TC-08: formatting is idempotent', () => {
      const raw = `
scene s {
    define   nm = ""
        input    nm   "Tên?"   default:   "Ren"
  input nm "B?"
}
`;
      const once = formatVns(raw, { indentSize: 2 });
      expect(once).toContain(`  input nm "Tên?" default: "Ren"\n`);
      expect(once).toContain(`  input nm "B?"\n`);
      expect(formatVns(once, { indentSize: 2 })).toBe(once);
    });

    it('TC-08: formatted output still compiles to the same INPUT instruction', () => {
      const raw = `
define nm = ""
scene s {
input    nm   "Tên?"   default:   "Ren"
}
`;
      const formatted = formatVns(raw, { indentSize: 2 });
      const ins = onlyInput(compileOk(formatted, 'tc08_roundtrip.vns'));
      expect(ins.variable).toBe('nm');
      expect(ins.prompt).toBe('Tên?');
      expect(ins.defaultValue).toBe('Ren');
    });
  });
});
