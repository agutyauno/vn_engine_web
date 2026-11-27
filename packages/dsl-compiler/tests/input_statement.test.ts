import { describe, it, expect } from 'vitest';
import type {
  InputStatement,
  IfStatement,
  WhileStatement,
  InspectStatement,
  StatementAST,
  SceneASTNode,
} from '@vn-engine/shared-types';
import { compileString, type CompileResult } from '../src/compiler';

// Task: docs/tasks/TASK-dsl-input-command.md, Phase 2 (Parse), TC-01 -> TC-04.

function compileOk(dsl: string, fileName: string): CompileResult {
  const result = compileString(dsl, fileName);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  return result;
}

function findScene(result: CompileResult, name: string): SceneASTNode {
  const scene = result.ast?.scenes.find(s => s.name === name);
  expect(scene, `scene "${name}" should exist in AST`).toBeDefined();
  return scene!;
}

function asInput(stmt: StatementAST | undefined): InputStatement {
  expect(stmt?.type).toBe('InputStatement');
  if (!stmt || stmt.type !== 'InputStatement') {
    throw new Error(`expected InputStatement, got ${stmt?.type ?? 'undefined'}`);
  }
  return stmt;
}

function asIf(stmt: StatementAST | undefined): IfStatement {
  expect(stmt?.type).toBe('IfStatement');
  if (!stmt || stmt.type !== 'IfStatement') {
    throw new Error(`expected IfStatement, got ${stmt?.type ?? 'undefined'}`);
  }
  return stmt;
}

function asWhile(stmt: StatementAST | undefined): WhileStatement {
  expect(stmt?.type).toBe('WhileStatement');
  if (!stmt || stmt.type !== 'WhileStatement') {
    throw new Error(`expected WhileStatement, got ${stmt?.type ?? 'undefined'}`);
  }
  return stmt;
}

function asInspect(stmt: StatementAST | undefined): InspectStatement {
  expect(stmt?.type).toBe('InspectStatement');
  if (!stmt || stmt.type !== 'InspectStatement') {
    throw new Error(`expected InspectStatement, got ${stmt?.type ?? 'undefined'}`);
  }
  return stmt;
}

describe('Input statement parse (TASK-dsl-input-command, Phase 2)', () => {
  it('TC-01: parses `input name "Tên?"` into an InputStatement without defaultValue', () => {
    const dsl = `define name = ""
scene ask_name {
  input name "Tên?"
}`;
    const result = compileOk(dsl, 'tc01.vns');
    const scene = findScene(result, 'ask_name');

    expect(scene.body).toHaveLength(1);
    const stmt = asInput(scene.body[0]);
    expect(stmt.variable).toBe('name');
    expect(stmt.prompt).toBe('Tên?');
    expect('defaultValue' in stmt).toBe(false);
    expect(stmt.loc?.fileId).toBe('tc01.vns');
    expect(stmt.loc?.line).toBe(3);
  });

  it('TC-01: keeps {var} interpolation markers in the prompt untouched', () => {
    const dsl = `define name = ""
define title = "Sir"
scene ask_name {
  input name "Tên của {title}?"
}`;
    const result = compileOk(dsl, 'tc01b.vns');
    const stmt = asInput(findScene(result, 'ask_name').body[0]);
    expect(stmt.prompt).toBe('Tên của {title}?');
  });

  it('TC-02: parses `input name "Tên?" default: "Ren"` with defaultValue "Ren"', () => {
    const dsl = `define name = ""
scene ask_name {
  input name "Tên?" default: "Ren"
}`;
    const result = compileOk(dsl, 'tc02.vns');
    const scene = findScene(result, 'ask_name');

    expect(scene.body).toHaveLength(1);
    const stmt = asInput(scene.body[0]);
    expect(stmt.variable).toBe('name');
    expect(stmt.prompt).toBe('Tên?');
    expect(stmt.defaultValue).toBe('Ren');
    expect(stmt.loc?.line).toBe(3);
  });

  it('TC-02: accepts an empty string as default', () => {
    const dsl = `define name = ""
scene ask_name {
  input name "Tên?" default: ""
}`;
    const result = compileOk(dsl, 'tc02b.vns');
    const stmt = asInput(findScene(result, 'ask_name').body[0]);
    expect(stmt.defaultValue).toBe('');
  });

  describe('TC-03: malformed input lines yield syntax errors without throwing', () => {
    // Baseline: the well-formed version must compile, so the error cases below
    // prove the parser rejects the specific malformation, not `input` itself.
    it('TC-03: baseline well-formed input compiles', () => {
      const dsl = `define name = ""
scene s {
  input name "x" default: "Ren"
}`;
      const result = compileOk(dsl, 'tc03_ok.vns');
      expect(asInput(findScene(result, 's').body[0]).defaultValue).toBe('Ren');
    });

    const cases: Array<{ label: string; line: string }> = [
      { label: 'missing prompt', line: 'input name' },
      { label: 'non-string default', line: 'input name "x" default: 5' },
      { label: 'missing colon after default', line: 'input name "x" default "Ren"' },
    ];

    for (const { label, line } of cases) {
      it(`TC-03: ${label} (\`${line}\`) is a syntax error with a location`, () => {
        const dsl = `define name = ""
scene s {
  ${line}
}`;
        let result: CompileResult | undefined;
        expect(() => {
          result = compileString(dsl, 'tc03.vns');
        }).not.toThrow();

        expect(result).toBeDefined();
        expect(result!.success).toBe(false);
        const errors = result!.errors ?? [];
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.some(e => (e.code ?? '').startsWith('ERR_SYNTAX'))).toBe(true);
        const first = errors[0]!;
        expect(first.loc).toBeDefined();
        expect(first.loc?.fileId).toBe('tc03.vns');
        // The error points at the input line or the token right after it.
        expect(first.loc?.line).toBeGreaterThanOrEqual(3);
        expect(first.loc?.line).toBeLessThanOrEqual(4);
      });
    }
  });

  describe('TC-04: input inside blocks and next to other statements', () => {
    it('TC-04: input inside an if block (consequent and else)', () => {
      const dsl = `define name = ""
define ok = true
scene s {
  if ok {
    input name "A?"
    alice: "a"
  } else {
    input name "B?" default: "b"
  }
}`;
      const result = compileOk(dsl, 'tc04_if.vns');
      const ifStmt = asIf(findScene(result, 's').body[0]);

      expect(ifStmt.consequent.map(st => st.type)).toEqual(['InputStatement', 'DialogueStatement']);
      expect(asInput(ifStmt.consequent[0]).prompt).toBe('A?');

      expect(Array.isArray(ifStmt.alternate)).toBe(true);
      const alt = ifStmt.alternate as StatementAST[];
      expect(alt).toHaveLength(1);
      const altInput = asInput(alt[0]);
      expect(altInput.prompt).toBe('B?');
      expect(altInput.defaultValue).toBe('b');
    });

    it('TC-04: input inside a while block', () => {
      const dsl = `define name = ""
scene s {
  while name == "" {
    input name "Tên?"
  }
  alice: "Chào {name}"
}`;
      const result = compileOk(dsl, 'tc04_while.vns');
      const body = findScene(result, 's').body;
      expect(body.map(st => st.type)).toEqual(['WhileStatement', 'DialogueStatement']);

      const loop = asWhile(body[0]);
      expect(loop.body).toHaveLength(1);
      expect(asInput(loop.body[0]).variable).toBe('name');
    });

    it('TC-04: input inside an inspect block', () => {
      const dsl = `define name = ""
scene s {
  inspect item_map {
    input name "Đây là gì?"
  }
}`;
      const result = compileOk(dsl, 'tc04_inspect.vns');
      const inspect = asInspect(findScene(result, 's').body[0]);
      expect(inspect.body).toHaveLength(1);
      expect(asInput(inspect.body[0]).prompt).toBe('Đây là gì?');
    });

    it('TC-04: input inside a local sub-scene', () => {
      const dsl = `define name = ""
scene chapter1 {
  alice: "Trước"
  scene .sub {
    input name "Tên?" default: "Ren"
    alice: "Sau"
  }
}`;
      const result = compileOk(dsl, 'tc04_sub.vns');
      const sub = result.ast?.scenes.find(s => s.name.endsWith('.sub'));
      expect(sub, 'flattened sub-scene should exist').toBeDefined();
      expect(sub!.body.map(st => st.type)).toEqual(['InputStatement', 'DialogueStatement']);
      const stmt = asInput(sub!.body[0]);
      expect(stmt.variable).toBe('name');
      expect(stmt.defaultValue).toBe('Ren');
    });

    it('TC-04: assignment line followed by an input line parses as two statements', () => {
      const dsl = `define name = ""
define x = ""
define y = "Ren"
scene s {
  ~ x = y
  input name "Tên?"
}`;
      const result = compileOk(dsl, 'tc04_assign.vns');
      const body = findScene(result, 's').body;
      expect(body.map(st => st.type)).toEqual(['VarAssignStatement', 'InputStatement']);
      const stmt = asInput(body[1]);
      expect(stmt.variable).toBe('name');
      expect(stmt.loc?.line).toBe(6);
    });

    it('TC-04: input line followed by a dialogue line parses as two statements', () => {
      const dsl = `define name = ""
scene s {
  input name "Tên?" default: "Ren"
  alice: "hi"
}`;
      const result = compileOk(dsl, 'tc04_dialogue.vns');
      const body = findScene(result, 's').body;
      expect(body.map(st => st.type)).toEqual(['InputStatement', 'DialogueStatement']);
      const stmt = asInput(body[0]);
      expect(stmt.defaultValue).toBe('Ren');
      const dlg = body[1];
      expect(dlg?.type === 'DialogueStatement' ? dlg.text : undefined).toBe('hi');
    });
  });
});
