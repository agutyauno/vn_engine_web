import { describe, expect, it } from 'vitest';
import type { ScriptFile } from '@vn-engine/shared-types';
import { Compiler, type CompileResult } from '../src/compiler';
import { VNS_ERROR_CODES } from '../src/error_formatter';
import type { CompileDiagnostic } from '../src/semantic';

// TASK-beginner-usability, Pha 2: cảnh báo khi mọi lựa chọn của `choice` đều có điều kiện
// (AC-11; TC-13, TC-14).

const CODE = 'W_CHOICE_ALL_CONDITIONAL';
const MESSAGE =
  "Every option in this choice has a condition. If none is met, the reader cannot continue. Add an option outside 'if'.";
const FILE_ID = 'main.vns';

function compileSource(source: string): CompileResult {
  const file: ScriptFile = { id: FILE_ID, name: FILE_ID, content: source, order: 0, version: 1 };
  return new Compiler().compile([file], { assets: [] });
}

function choiceWarnings(result: CompileResult): CompileDiagnostic[] {
  return (result.warnings ?? []).filter(diag => diag.code === CODE);
}

/** Vị trí chữ `choice` thứ `nth` (từ 0) trong nguồn, tính độc lập với parser. */
function choiceLoc(source: string, nth = 0): Record<string, string | number> {
  const found = source.split('\n').flatMap((text, index) => {
    const at = text.search(/\bchoice\b/);
    return at < 0
      ? []
      : [{ line: index + 1, col: at + 1, endLine: index + 1, endCol: at + 1 + 'choice'.length }];
  })[nth];
  if (!found) throw new Error(`choice #${nth} not found`);
  return { fileId: FILE_ID, ...found };
}

/** Đặt các dòng vào cảnh `s`, có sẵn biến a, b, c, x và cảnh đích `t`. */
function inScene(...lines: string[]): string {
  return [
    'define a = 0',
    'define b = 0',
    'define c = 0',
    'define x = false',
    'scene s {',
    ...lines.map(line => `  ${line}`),
    '  end',
    '}',
    'scene t {',
    '  "bye"',
    '  end',
    '}',
    '',
  ].join('\n');
}

/** Một `choice` với mỗi điều kiện là một khối `if` chứa một lựa chọn. */
function choiceWithConditions(...conditions: string[]): string[] {
  return [
    'choice {',
    ...conditions.flatMap((condition, index) => [
      `  if ${condition} {`,
      `    "Option ${index + 1}": goto t`,
      '  }',
    ]),
    '}',
  ];
}

/** Biên dịch được và có đúng một cảnh báo cho mỗi `choice` trong nguồn. */
function expectWarnings(source: string, count = 1): void {
  const result = compileSource(source);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  expect(result.program).toBeDefined();

  const warnings = choiceWarnings(result);
  expect(warnings).toHaveLength(count);
  warnings.forEach((warning, index) => {
    expect(warning.severity).toBe('warning');
    expect(warning.message).toBe(MESSAGE);
    expect(warning.loc).toEqual(choiceLoc(source, index));
  });
}

function expectNoWarning(source: string): void {
  const result = compileSource(source);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  expect(choiceWarnings(result)).toEqual([]);
}

describe('TASK-beginner-usability TC-13: every option has a condition (AC-11)', () => {
  it('TC-13: the code is listed in VNS_ERROR_CODES', () => {
    expect(VNS_ERROR_CODES).toHaveProperty(CODE, CODE);
  });

  it('TC-13: one if with one option', () => {
    expectWarnings(inScene(...choiceWithConditions('a == 1')));
  });

  it('TC-13: one if that holds every option is not a pair of opposites', () => {
    expectWarnings(
      inScene('choice {', '  if a == 1 {', '    "A": goto t', '    "B": goto t', '  }', '}'),
    );
  });

  it('TC-13: two unrelated ifs', () => {
    expectWarnings(inScene(...choiceWithConditions('a == 1', 'b > 2')));
  });

  it('TC-13: a choice with a custom ui', () => {
    const lines = choiceWithConditions('a == 1');
    expectWarnings(inScene('choice ui: "box" {', ...lines.slice(1)));
  });

  it.each([
    { place: 'if', open: 'if c == 0 {' },
    { place: 'while', open: 'while c < 3 {' },
    { place: 'inspect', open: 'inspect clue {' },
  ])('TC-13: a choice inside $place', ({ open }) => {
    expectWarnings(
      inScene(open, ...choiceWithConditions('a == 1', 'b > 2').map(line => `  ${line}`), '}'),
    );
  });

  it('TC-13: a choice inside else and inside else if', () => {
    expectWarnings(
      inScene(
        'if c == 0 {',
        '  "zero"',
        '} else if c == 1 {',
        ...choiceWithConditions('a == 1').map(line => `  ${line}`),
        '} else {',
        ...choiceWithConditions('b == 1').map(line => `  ${line}`),
        '}',
      ),
      2,
    );
  });

  it('TC-13: a choice inside a sub-scene', () => {
    expectWarnings(
      inScene(
        'goto .sub',
        'scene .sub {',
        ...choiceWithConditions('a == 1').map(line => `  ${line}`),
        '  end',
        '}',
      ),
    );
  });

  it('TC-13: each choice gets its own warning, and only the ones that need it', () => {
    const source = inScene(
      ...choiceWithConditions('a == 1'),
      ...choiceWithConditions('x', '!x'),
      ...choiceWithConditions('b == 1'),
    );
    const warnings = choiceWarnings(compileSource(source));
    expect(warnings.map(warning => warning.loc)).toEqual([
      choiceLoc(source, 0),
      choiceLoc(source, 2),
    ]);
  });
});

describe('TASK-beginner-usability TC-14: conditions that always leave an option (AC-11)', () => {
  it('TC-14: an option outside if, before or after the conditional one', () => {
    expectNoWarning(
      inScene('choice {', '  "A": goto t', '  if a == 1 {', '    "B": goto t', '  }', '}'),
    );
    expectNoWarning(
      inScene('choice {', '  if a == 1 {', '    "B": goto t', '  }', '  "A": goto t', '}'),
    );
  });

  it('TC-14: if true', () => {
    expectNoWarning(inScene(...choiceWithConditions('true')));
    expectNoWarning(inScene(...choiceWithConditions('a == 1', 'true')));
  });

  it.each([
    ['x', '!x'],
    ['a == 1', 'a != 1'],
    ['a > 1', 'a <= 1'],
    ['a < 1', 'a >= 1'],
    ['a == "yes"', 'a != "yes"'],
    ['a == b', 'a != b'],
    // Biểu thức lồng giống hệt nhau ở hai bên.
    ['a + b * 2 > c - 1', 'a + b * 2 <= c - 1'],
    ['has_item("key")', '!has_item("key")'],
    ['(a == 1 && b > 2)', '!(a == 1 && b > 2)'],
  ])('TC-14: %s and %s, in both orders', (left, right) => {
    expectNoWarning(inScene(...choiceWithConditions(left, right)));
    expectNoWarning(inScene(...choiceWithConditions(right, left)));
  });

  it('TC-14: a pair of opposites that are not next to each other', () => {
    expectNoWarning(inScene(...choiceWithConditions('x', 'b == 1', '!x')));
  });

  it.each([
    ['a > 1', 'a < 1'],
    ['a == 1', 'b != 1'],
    ['a == 1', 'a != 2'],
    ['a + b > 1', 'a - b <= 1'],
    ['x', '!b'],
    ['a == 1', 'a == 1'],
  ])('TC-14: %s and %s are not opposites, so the warning stays', (left, right) => {
    expectWarnings(inScene(...choiceWithConditions(left, right)));
    expectWarnings(inScene(...choiceWithConditions(right, left)));
  });

  it('TC-14: if false is a condition like any other', () => {
    expectWarnings(inScene(...choiceWithConditions('false')));
  });

  it('TC-14: an empty choice has no such warning', () => {
    expectNoWarning(inScene('choice {', '}'));
  });

  it('TC-14: a script with a syntax error does not get this warning', () => {
    const source = `${inScene('background hall', ...choiceWithConditions('a == 1'))}scene u {\n  show lan (x 1)\n}\n`;
    const result = compileSource(source);
    expect(result.success).toBe(false);
    // Đối chứng: bước ngữ nghĩa vẫn chạy trên phần đọc được.
    expect(result.warnings?.map(warning => warning.targetId)).toContain('hall');
    expect(choiceWarnings(result)).toEqual([]);
  });
});
