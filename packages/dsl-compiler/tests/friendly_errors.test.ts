import { describe, it, expect } from 'vitest';
import type { ScriptFile } from '@vn-engine/shared-types';
import { Compiler, compileString, type CompileResult } from '../src/compiler';
import { allTokens, VNSLexer } from '../src/lexer';
import { parserInstance } from '../src/parser';
import type { CompileDiagnostic } from '../src/semantic';

describe('Friendly Diagnostics & Error Formatter (TDD RED)', () => {
  // TC-FE-01: Missing dialogue string
  it('TC-FE-01: Missing dialogue string produces ERR_SYNTAX_MISSING_DIALOGUE', () => {
    const code = 'alice:\n';
    const result = compileString(code, 'test.vns');
    expect(result.success).toBe(false);
    expect(result.errors).toBeDefined();
    expect(result.errors!.length).toBeGreaterThan(0);
    const err = result.errors![0]!;
    expect(err.code).toBe('ERR_SYNTAX_MISSING_DIALOGUE');
    expect(err.message).toContain('Missing dialogue text after character colon');
  });

  // TC-FE-02: Missing scene name
  it('TC-FE-02: Missing scene name produces ERR_SYNTAX_MISSING_SCENE_NAME', () => {
    const code = 'scene {\n  "hello"\n}';
    const result = compileString(code, 'test.vns');
    expect(result.success).toBe(false);
    expect(result.errors).toBeDefined();
    expect(result.errors!.length).toBeGreaterThan(0);
    const err = result.errors![0]!;
    expect(err.code).toBe('ERR_SYNTAX_MISSING_SCENE_NAME');
    expect(err.message).toContain("Missing scene identifier after 'scene' keyword");
  });

  // TC-FE-03: Unclosed block brace
  it('TC-FE-03: Unclosed block brace produces ERR_SYNTAX_UNCLOSED_BRACE with opening line reference', () => {
    const code = 'scene intro {\n  "hello"';
    const result = compileString(code, 'test.vns');
    expect(result.success).toBe(false);
    expect(result.errors).toBeDefined();
    expect(result.errors!.length).toBeGreaterThan(0);
    const err = result.errors![0]!;
    expect(err.code).toBe('ERR_SYNTAX_UNCLOSED_BRACE');
    expect(err.message).toContain("Missing closing brace '}' for block starting on line 1");
    expect(err.loc?.line).toBe(1);
  });

  // TC-FE-04: Dangling scene jump
  it('TC-FE-04: Dangling scene jump produces ERR_SEMANTIC_DANGLING_SCENE', () => {
    const code = 'scene intro {\n  goto non_existent\n}';
    const result = compileString(code, 'test.vns');
    expect(result.success).toBe(false);
    expect(result.errors).toBeDefined();
    const err = result.errors!.find(
      e => e.code === 'ERR_SEMANTIC_DANGLING_SCENE' || e.message.includes('non_existent'),
    );
    expect(err).toBeDefined();
    expect(err?.code).toBe('ERR_SEMANTIC_DANGLING_SCENE');
    expect(err?.message).toContain('non_existent');
  });

  // TC-FE-05: Missing voice asset (Decoupled: missing audio does not block compilation)
  it('TC-FE-05: Missing voice asset does not block compilation and emits bytecode', () => {
    const code = 'scene intro {\n  play voice unregistered_voice\n}';
    const result = compileString(code, 'test.vns', {
      assets: [],
    });
    expect(result.success).toBe(true);
    expect(result.program).toBeDefined();
    expect(result.errors).toBeUndefined();
  });

  // TC-FE-06: Generic fallback
  it('TC-FE-06: Generic syntax fallback produces ERR_SYNTAX_GENERIC with cleaned message', () => {
    const code = 'scene intro {\n  ???\n}';
    const result = compileString(code, 'test.vns');
    expect(result.success).toBe(false);
    expect(result.errors).toBeDefined();
    expect(result.errors!.length).toBeGreaterThan(0);
    const err = result.errors![0]!;
    expect(err.code).toBe('ERR_SYNTAX_GENERIC');
    expect(err.message).not.toMatch(/^Syntax error:\s*/i);
  });

  // TC-FE-07: Comment # chứa { sau lỗi cú pháp dòng đầu
  it('TC-FE-07: Comment # containing { does not mask earlier syntax error or report false unclosed brace', () => {
    const code =
      'wrong_syntax\n# Main visual novel script: test\n# scene bla {\n#   bla:"bruh"\n#\n#\n';
    const result = compileString(code, 'test.vns');
    expect(result.success).toBe(false);
    expect(result.errors).toBeDefined();
    expect(result.errors!.length).toBeGreaterThan(0);
    const err = result.errors![0]!;
    expect(err.loc?.line).toBe(1);
    expect(err.loc?.col).toBe(1);
    expect(err.loc?.endCol).toBe(13);
    expect(err.code).not.toBe('ERR_SYNTAX_UNCLOSED_BRACE');
    expect(err.message).not.toContain("Missing closing brace '}' for block starting on line 3");
  });

  // TC-FE-08: Token span coordinates - endCol/endLine
  it('TC-FE-08: Syntax error provides complete token span coordinates (endLine and endCol)', () => {
    const code = 'invalid_token\n';
    const result = compileString(code, 'test.vns');
    expect(result.success).toBe(false);
    expect(result.errors).toBeDefined();
    expect(result.errors!.length).toBeGreaterThan(0);
    const err = result.errors![0]!;
    expect(err.loc).toBeDefined();
    expect(err.loc?.line).toBe(1);
    expect(err.loc?.col).toBe(1);
    expect(err.loc?.endLine).toBe(1);
    expect(err.loc?.endCol).toBeDefined();
    expect(err.loc!.endCol!).toBeGreaterThan(err.loc!.col!);
  });

  // TC-FE-09: Unclosed brace thực sự với comment # chứa {
  it('TC-FE-09: Genuine unclosed brace correctly identifies block line ignoring # comments with {', () => {
    const code = 'scene intro {\n  # a comment with { bracket\n  "hello"\n';
    const result = compileString(code, 'test.vns');
    expect(result.success).toBe(false);
    expect(result.errors).toBeDefined();
    expect(result.errors!.length).toBeGreaterThan(0);
    const err = result.errors![0]!;
    expect(err.code).toBe('ERR_SYNTAX_UNCLOSED_BRACE');
    expect(err.loc?.line).toBe(1);
    expect(err.message).toContain("Missing closing brace '}' for block starting on line 1");
    expect(err.message).not.toContain('line 2');
  });
});

// ============================================================================
// TASK-beginner-usability, Pha 2: thông báo lỗi cú pháp dễ hiểu
// (AC-08, AC-09, AC-09b; TC-09, TC-10, TC-11).
// ============================================================================

const FILE_ID = 'test.vns';

function isSyntaxError(diag: CompileDiagnostic): boolean {
  return diag.code !== undefined && diag.code.startsWith('ERR_SYNTAX_');
}

function syntaxErrorsOf(result: CompileResult): CompileDiagnostic[] {
  return (result.errors ?? []).filter(isSyntaxError);
}

/** Thông báo gốc, chưa lọc, lấy thẳng từ lexer và parser theo đúng thứ tự pipeline. */
function rawSyntaxMessages(source: string): string[] {
  const lexResult = VNSLexer.tokenize(source);
  if (lexResult.errors.length > 0) {
    return lexResult.errors.map(err => err.message);
  }
  parserInstance.input = lexResult.tokens;
  parserInstance.program();
  return parserInstance.errors.map(err => err.message);
}

function firstSyntaxError(source: string): CompileDiagnostic {
  const first = syntaxErrorsOf(compileString(source, FILE_ID))[0];
  if (!first) throw new Error(`expected a syntax error for:\n${source}`);
  return first;
}

function script(...lines: string[]): string {
  return `${lines.join('\n')}\n`;
}

/** Bọc các dòng vào một cảnh; dòng đầu tiên nằm ở dòng 2. */
function inScene(...lines: string[]): string {
  return script('scene a {', ...lines.map(line => `  ${line}`), '}');
}

interface FriendlyCase {
  label: string;
  source: string;
  message: string;
  line: number;
  col: number;
  code?: string;
}

/** Để tên test ghi nguyên nhãn (`$label` bị cắt ngắn và thêm nháy). */
function byLabel(cases: FriendlyCase[]): Array<[string, FriendlyCase]> {
  return cases.map(testCase => [testCase.label, testCase]);
}

/** Lỗi đầu tiên đúng mã, nguyên văn nội dung, đúng vị trí, và còn nội dung gốc. */
function expectFriendly({ source, message, line, col, code }: FriendlyCase): void {
  const raw = rawSyntaxMessages(source);
  expect(raw.length).toBeGreaterThan(0);

  const error = firstSyntaxError(source);
  expect(error.message).toBe(message);
  expect(error.code).toBe(code ?? 'ERR_SYNTAX_GENERIC');
  expect(error.loc).toMatchObject({ fileId: FILE_ID, line, col });
  expect(error.rawMessage).toBe(raw[0]);
}

interface ExpectedError {
  code?: string;
  line: number;
  col: number;
  message: string;
}

function file(id: string, content: string, order: number): ScriptFile {
  return { id, name: id, content, order, version: 1 };
}

function summary(result: CompileResult): Array<[string | undefined, string]> {
  return syntaxErrorsOf(result).map(error => [
    error.code,
    `${error.loc?.fileId}:${error.loc?.line}:${error.loc?.col} ${error.message}`,
  ]);
}

/** So toàn bộ danh sách lỗi cú pháp, đúng thứ tự. */
function expectOnlyErrors(source: string, expected: ExpectedError[]): void {
  expect(summary(compileString(source, FILE_ID))).toEqual(
    expected.map(({ code, line, col, message }) => [
      code ?? 'ERR_SYNTAX_GENERIC',
      `${FILE_ID}:${line}:${col} ${message}`,
    ]),
  );
}

/** Như trên; `rawCount` chốt rằng kịch bản thật sự có bấy nhiêu lỗi gốc. */
function expectErrors(source: string, rawCount: number, expected: ExpectedError[]): void {
  expect(rawSyntaxMessages(source)).toHaveLength(rawCount);
  expectOnlyErrors(source, expected);
}

const CURLY_QUOTE_MESSAGE = 'Curly quotes are not supported. Use straight quotes (") instead.';
const MISSING_QUOTE_MESSAGE = 'Missing closing quote (") on this line.';
const COMPARE_MESSAGE = "Use '==' to compare two values.";
const EXTRA_BRACE_MESSAGE =
  "Extra '}'. Remove it, or check that every '{' above has a matching '}'.";
const ELSE_MESSAGE =
  "'else' is not allowed here. It can only follow the '}' of an 'if' outside a choice.";

function letterMessage(letter: string): string {
  return `Unexpected letter '${letter}'. Put text in double quotes. Names can only use unaccented letters, numbers and '_'.`;
}
/** `shown` là chữ gặp phải đã kèm nháy: `'play'` hoặc `"Hi"`. */
function outsideMessage(shown: string): string {
  return `${shown} must be inside a scene. Move it between the '{' and '}' of a scene.`;
}
function reservedMessage(word: string): string {
  return `'${word}' is a reserved word and cannot be used as a name. Choose another name.`;
}
function speakerMessage(word: string): string {
  return `'${word}' is a reserved word. Put it in double quotes to use it as a character name.`;
}
function unclosedBraceMessage(line: number): string {
  return `Missing closing brace '}' for block starting on line ${line}.`;
}
function quotedNameMessage(quoted: string): string {
  return `Names are written without quotes. Remove the quotes around ${quoted}.`;
}
function unknownCommandMessage(word: string): string {
  return `Unknown command '${word}'. Check the spelling, or add ':' if this is a character speaking.`;
}

describe('TASK-beginner-usability TC-09: lexer errors (AC-08)', () => {
  const curlyCases: FriendlyCase[] = ['“', '”', '„', '‟'].map(quote => ({
    label: `curly quote ${quote}`,
    source: inScene(`Lan: ${quote}Hi`),
    message: CURLY_QUOTE_MESSAGE,
    line: 2,
    col: 8,
  }));

  const cases: FriendlyCase[] = [
    ...curlyCases,
    {
      label: 'missing closing quote on the last string of the file',
      source: inScene('"Hello'),
      message: MISSING_QUOTE_MESSAGE,
      line: 2,
      col: 3,
    },
    {
      label: 'accented letter in a speaker name',
      source: inScene('Mẹ: "Hi"'),
      message: letterMessage('ẹ'),
      line: 2,
      col: 4,
    },
    {
      label: 'two accented letters in a row: only the first one is named',
      source: script('scene đầu {', '  "Hi"', '}'),
      message: letterMessage('đ'),
      line: 1,
      col: 7,
    },
    {
      label: 'semicolon',
      source: inScene('"Hi";'),
      message: "Unexpected character ';'.",
      line: 2,
      col: 7,
    },
    {
      label: 'several unknown characters in a row: only the first one is named',
      source: inScene('@$ "Hi"'),
      message: "Unexpected character '@'.",
      line: 2,
      col: 3,
    },
    {
      label: 'an emoji is shown whole, not as half of a surrogate pair',
      source: inScene('"Hi" 😀'),
      message: "Unexpected character '😀'.",
      line: 2,
      col: 8,
    },
  ];

  it.each(byLabel(cases))('TC-09: %s', (_label, testCase) => {
    expectFriendly(testCase);
  });
});

describe('TASK-beginner-usability TC-09: parser errors (AC-08)', () => {
  const rowA: FriendlyCase[] = [
    {
      label: "a: extra '}' at the end of the file",
      source: script('scene a {', '  "Hi"', '}', '}'),
      message: EXTRA_BRACE_MESSAGE,
      line: 4,
      col: 1,
    },
    {
      label: "a: extra '}' between two scenes",
      source: script('scene a {', '  "Hi"', '}', '}', 'scene b {', '  "x"', '}'),
      message: EXTRA_BRACE_MESSAGE,
      line: 4,
      col: 1,
    },
  ];

  const rowB: FriendlyCase[] = [
    {
      label: 'b: command before the first scene',
      source: script('play music bai', 'scene a {', '  "Hi"', '}'),
      message: outsideMessage("'play'"),
      line: 1,
      col: 1,
    },
    {
      label: 'b: command after a scene',
      source: script('scene a {', '  "Hi"', '}', 'goto a'),
      message: outsideMessage("'goto'"),
      line: 4,
      col: 1,
    },
    {
      label: 'b: character line outside a scene',
      source: script('lan: "Hi"'),
      message: outsideMessage("'lan'"),
      line: 1,
      col: 1,
    },
    {
      label: 'b: an unknown word outside a scene',
      source: script('hello'),
      message: outsideMessage("'hello'"),
      line: 1,
      col: 1,
    },
    {
      label: 'b: else outside a scene',
      source: script('else {', '}'),
      message: outsideMessage("'else'"),
      line: 1,
      col: 1,
    },
    {
      label: 'b: text outside a scene keeps its own double quotes',
      source: script('scene a {', '  "x"', '}', '"Hi"', 'scene b {', '  "x"', '}'),
      message: outsideMessage('"Hi"'),
      line: 4,
      col: 1,
    },
  ];

  const rowC: FriendlyCase[] = [
    {
      label: 'c: scene',
      source: script('scene play {', '  "x"', '}'),
      message: reservedMessage('play'),
      line: 1,
      col: 7,
    },
    {
      label: 'c: scene named by a word that is only reserved here',
      source: script('scene x {', '  "x"', '}'),
      message: reservedMessage('x'),
      line: 1,
      col: 7,
    },
    {
      label: 'c: goto',
      source: inScene('goto show'),
      message: reservedMessage('show'),
      line: 2,
      col: 8,
    },
    {
      label: 'c: call',
      source: inScene('call if'),
      message: reservedMessage('if'),
      line: 2,
      col: 8,
    },
    {
      label: 'c: define at top level',
      source: script('define if = 1'),
      message: reservedMessage('if'),
      line: 1,
      col: 8,
    },
    {
      label: 'c: define in a scene',
      source: inScene('define scene = 1'),
      message: reservedMessage('scene'),
      line: 2,
      col: 10,
    },
    {
      label: 'c: input',
      source: inScene('input play "x"'),
      message: reservedMessage('play'),
      line: 2,
      col: 9,
    },
    {
      label: 'c: background',
      source: inScene('background title'),
      message: reservedMessage('title'),
      line: 2,
      col: 14,
    },
    {
      label: 'c: show',
      source: inScene('show play'),
      message: reservedMessage('play'),
      line: 2,
      col: 8,
    },
    {
      label: 'c: hide',
      source: inScene('hide goto'),
      message: reservedMessage('goto'),
      line: 2,
      col: 8,
    },
    {
      label: 'c: inspect',
      source: inScene('inspect title {', '  "x"', '}'),
      message: reservedMessage('title'),
      line: 2,
      col: 11,
    },
  ];

  const rowD: FriendlyCase[] = [
    {
      label: 'd: if',
      source: inScene('if d = 1 {', '  "x"', '}'),
      message: COMPARE_MESSAGE,
      line: 2,
      col: 8,
    },
    {
      label: 'd: else if',
      source: inScene('if d == 1 {', '  "x"', '} else if d = 2 {', '  "y"', '}'),
      message: COMPARE_MESSAGE,
      line: 4,
      col: 15,
    },
    {
      label: 'd: while',
      source: inScene('while d = 1 {', '  "x"', '}'),
      message: COMPARE_MESSAGE,
      line: 2,
      col: 11,
    },
    {
      label: 'd: if in a choice',
      source: inScene('choice {', '  if d = 1 {', '    "A": goto a', '  }', '}'),
      message: COMPARE_MESSAGE,
      line: 3,
      col: 10,
    },
    {
      label: 'd: in parentheses',
      source: inScene('if (d = 1) {', '  "x"', '}'),
      message: COMPARE_MESSAGE,
      line: 2,
      col: 9,
    },
    {
      label: 'd: after &&',
      source: inScene('if a == 1 && d = 1 {', '  "x"', '}'),
      message: COMPARE_MESSAGE,
      line: 2,
      col: 18,
    },
    {
      label: 'd: compared with text',
      source: inScene('if d = "yes" {', '  "x"', '}'),
      message: COMPARE_MESSAGE,
      line: 2,
      col: 8,
    },
    {
      label: 'd: while the parser is still reading the expression',
      source: inScene('if = 1 {', '  "x"', '}'),
      message: COMPARE_MESSAGE,
      line: 2,
      col: 6,
    },
  ];

  const rowE: FriendlyCase[] = [
    {
      label: 'e: else in a choice',
      source: inScene(
        'choice {',
        '  if d == 1 {',
        '    "A": goto a',
        '  } else {',
        '    "B": goto a',
        '  }',
        '}',
      ),
      message: ELSE_MESSAGE,
      line: 5,
      col: 7,
    },
    {
      label: 'e: else without if',
      source: inScene('else {', '  "x"', '}'),
      message: ELSE_MESSAGE,
      line: 2,
      col: 3,
    },
    {
      label: 'e: a line between if and else',
      source: inScene('if d {', '  "x"', '}', '"y"', 'else {', '  "z"', '}'),
      message: ELSE_MESSAGE,
      line: 6,
      col: 3,
    },
  ];

  const rowF: FriendlyCase[] = [
    ['play music "a.mp3"', '"a.mp3"', 14] as const,
    ['play "a.mp3"', '"a.mp3"', 8] as const,
    ['play music a intro: "b"', '"b"', 23] as const,
    ['stop "music"', '"music"', 8] as const,
    ['background "a.png"', '"a.png"', 14] as const,
    ['show "lan"', '"lan"', 8] as const,
    ['hide "lan"', '"lan"', 8] as const,
    ['inspect "key" { "x" }', '"key"', 11] as const,
    ['goto "b"', '"b"', 8] as const,
    ['call "b"', '"b"', 8] as const,
    ['input "x"', '"x"', 9] as const,
    ['define "x" = 1', '"x"', 10] as const,
  ].map(([statement, quoted, col]) => ({
    label: `f: ${statement}`,
    source: inScene(statement),
    message: quotedNameMessage(quoted),
    line: 2,
    col,
  }));
  rowF.push({
    label: 'f: scene "b"',
    source: script('scene "b" {', '  "x"', '}'),
    message: quotedNameMessage('"b"'),
    line: 1,
    col: 7,
  });

  const rowG: FriendlyCase[] = [
    {
      label: 'g: misspelled command',
      source: inScene('backgroud bg_a'),
      message: unknownCommandMessage('backgroud'),
      line: 2,
      col: 3,
    },
    {
      label: 'g: a lone name after a line of text',
      source: inScene('"x"', 'hello'),
      message: unknownCommandMessage('hello'),
      line: 3,
      col: 3,
    },
    {
      label: "g: assignment without '~'",
      source: inScene('score = 1'),
      message: unknownCommandMessage('score'),
      line: 2,
      col: 3,
    },
    {
      label: "g: right after '{' on the same line",
      source: script('scene a { shwo lan', '}'),
      message: unknownCommandMessage('shwo'),
      line: 1,
      col: 11,
    },
    {
      label: "g: right after '}' on the same line",
      source: inScene('if d {', '  "x"', '} shwo lan'),
      message: unknownCommandMessage('shwo'),
      line: 4,
      col: 5,
    },
    {
      label: 'g: inside an if block',
      source: inScene('if d {', '  shwo lan', '}'),
      message: unknownCommandMessage('shwo'),
      line: 3,
      col: 5,
    },
  ];

  const rowH: FriendlyCase[] = [
    {
      label: "h: ')'",
      source: inScene('show lan (x: 1', 'end'),
      message: "Expected ')' before 'end'.",
      line: 3,
      col: 3,
    },
    {
      label: "h: '{' before text",
      source: script('scene a', '  "Hi"', '}'),
      message: 'Expected \'{\' before "Hi".',
      line: 2,
      col: 3,
    },
    {
      label: "h: ':' in show",
      source: inScene('show lan (x 1)'),
      message: "Expected ':' before '1'.",
      line: 2,
      col: 15,
    },
    {
      label: "h: ':' in a choice option",
      source: inScene('choice {', '  "A" goto a', '}'),
      message: "Expected ':' before 'goto'.",
      line: 3,
      col: 9,
    },
    {
      label: "h: '='",
      source: inScene('define x 1'),
      message: "Expected '=' before '1'.",
      line: 2,
      col: 12,
    },
    {
      label: 'h: a name',
      source: inScene('play bai'),
      message: "Expected a name before '}'.",
      line: 3,
      col: 1,
    },
    {
      label: "h: a name that starts with '.'",
      source: inScene('scene b {', '  "x"', '}'),
      message: "Expected a name that starts with '.' before 'b'.",
      line: 2,
      col: 9,
    },
    {
      label: 'h: text after a character name',
      source: inScene('Lan: hello'),
      message: "Expected text in double quotes before 'hello'.",
      line: 2,
      col: 8,
    },
    {
      label: 'h: text after a quoted speaker',
      source: inScene('"Lan":'),
      message: "Expected text in double quotes before '}'.",
      line: 3,
      col: 1,
    },
    {
      label: 'h: a number',
      source: inScene('play music a volume: loud'),
      message: "Expected a number before 'loud'.",
      line: 2,
      col: 24,
    },
    {
      label: "h: '=' at the end of the file",
      source: 'define x',
      message: "Expected '=' before the end of the file.",
      line: 1,
      col: 1,
    },
    {
      label: "h: '{' at the end of the file",
      source: 'scene a',
      message: "Expected '{' before the end of the file.",
      line: 1,
      col: 1,
    },
  ];

  const rowI: FriendlyCase[] = [
    {
      label: 'i: quotes inside a line of text',
      source: inScene('"He said "hi" to me"'),
      message: "Unexpected 'hi'.",
      line: 2,
      col: 13,
    },
    {
      label: 'i: a word where a duration is needed',
      source: inScene('wait abc'),
      message: "Unexpected 'abc'.",
      line: 2,
      col: 8,
    },
    {
      label: 'i: text keeps its own double quotes',
      source: inScene('wait "Hi"'),
      message: 'Unexpected "Hi".',
      line: 2,
      col: 8,
    },
    {
      label: 'i: neither true nor false',
      source: inScene('play music a loop: yes'),
      message: "Unexpected 'yes'.",
      line: 2,
      col: 22,
    },
    {
      label: 'i: choice option without goto or call',
      source: inScene('choice {', '  "A": a', '}'),
      message: "Unexpected 'a'.",
      line: 3,
      col: 10,
    },
    {
      label: 'i: if without a condition',
      source: inScene('if {', '  "x"', '}'),
      message: "Unexpected '{'.",
      line: 2,
      col: 6,
    },
    {
      label: "i: a stray symbol where a command should start, not a missing '}'",
      source: inScene('= 1'),
      message: "Unexpected '='.",
      line: 2,
      col: 3,
    },
    {
      label: 'i: goto without a name',
      source: inScene('goto'),
      message: "Unexpected '}'.",
      line: 3,
      col: 1,
    },
    {
      label: 'i: end of file after define',
      source: 'define',
      message: 'Unexpected end of file.',
      line: 1,
      col: 1,
    },
    {
      label: 'i: end of file after scene',
      source: 'scene',
      message: 'Unexpected end of file.',
      line: 1,
      col: 1,
    },
  ];

  const rows = [...rowA, ...rowB, ...rowC, ...rowD, ...rowE, ...rowF, ...rowG, ...rowH, ...rowI];
  it.each(byLabel(rows))('TC-09: %s', (_label, testCase) => {
    expectFriendly(testCase);
  });
});

describe('TASK-beginner-usability TC-09: where each row applies (AC-08)', () => {
  it('TC-09: a command on the next line is not a reserved name', () => {
    expectFriendly({
      label: 'background, then show',
      source: inScene('background', 'show lan'),
      message: "Expected a name before 'show'.",
      line: 3,
      col: 3,
    });
  });

  it('TC-09: text on the next line is not a quoted name', () => {
    expectFriendly({
      label: 'play music, then text',
      source: inScene('play music', '"Hi"'),
      message: 'Expected a name before "Hi".',
      line: 3,
      col: 3,
    });
  });

  // `goto` nhận nhiều dạng tên nên parser không cần đúng một thứ: dòng i.
  it.each([
    { next: 'show lan', shown: "'show'" },
    { next: '"Hi"', shown: '"Hi"' },
  ])('TC-09: goto followed by $next on the next line uses row i', ({ next, shown }) => {
    const error = firstSyntaxError(inScene('goto', next));
    expect(error.message).toBe(`Unexpected ${shown}.`);
    expect(error.loc).toMatchObject({ line: 3, col: 3 });
  });

  // Không dùng dòng g; cũng không báo thiếu '}' vì ngoặc nhọn đang đủ cặp: dòng i.
  it.each([
    { label: 'choice', source: inScene('choice {', '  hello', '}'), line: 3, col: 5 },
    {
      label: 'if in a choice',
      source: inScene('choice {', '  if d {', '    "A": goto a', '    hello', '  }', '}'),
      line: 5,
      col: 7,
    },
  ])('TC-09: a stray word in the body of $label is not an unknown command', testCase => {
    const error = firstSyntaxError(testCase.source);
    expect(error.message).toBe("Unexpected 'hello'.");
    expect(error.loc).toMatchObject({ line: testCase.line, col: testCase.col });
  });

  // `intro` và `default` là tên hợp lệ dù có token riêng.
  it.each(['intro', 'default'])(
    "TC-09: 'scene %s' inside a scene is not called a reserved word",
    name => {
      expect(compileString(script(`scene ${name} {`, '  "x"', '}'), FILE_ID).success).toBe(true);
      expectFriendly({
        label: name,
        source: inScene(`scene ${name} {`, '  "x"', '}'),
        message: `Expected a name that starts with '.' before '${name}'.`,
        line: 2,
        col: 9,
      });
    },
  );

  // Thoại viết ở dòng dưới dấu ':' là hợp lệ, nên lỗi thuộc về lệnh phía trước (AC-09b).
  it.each([
    { before: 'wait', message: "Unexpected 'lan'." },
    { before: 'show bob (x: 1', message: "Expected ')' before 'lan'." },
  ])("TC-09: '$before' before a character line with its text below", ({ before, message }) => {
    expect(compileString(inScene('lan:', '"Hi"'), FILE_ID).success).toBe(true);
    expectFriendly({
      label: before,
      source: inScene(before, 'lan:', '"Hi"'),
      message,
      line: 3,
      col: 3,
    });
  });

  const keptCases: FriendlyCase[] = [
    {
      label: 'ERR_SYNTAX_MISSING_DIALOGUE',
      source: inScene('Lan:'),
      code: 'ERR_SYNTAX_MISSING_DIALOGUE',
      message:
        "Missing dialogue text after character colon ':' on line 2. Expected a string literal.",
      line: 2,
      col: 6,
    },
    {
      label: 'ERR_SYNTAX_MISSING_SCENE_NAME',
      source: script('scene {', '  "x"', '}'),
      code: 'ERR_SYNTAX_MISSING_SCENE_NAME',
      message: "Missing scene identifier after 'scene' keyword on line 1.",
      line: 1,
      col: 1,
    },
    {
      label: 'ERR_SYNTAX_UNCLOSED_BRACE',
      source: script('scene a {', '  "Hi"'),
      code: 'ERR_SYNTAX_UNCLOSED_BRACE',
      message: "Missing closing brace '}' for block starting on line 1.",
      line: 1,
      col: 9,
    },
  ];

  it.each(byLabel(keptCases))('TC-09: %s keeps its own message', (_label, testCase) => {
    expectFriendly(testCase);
  });
});

// ----------------------------------------------------------------------------
// TC-10: bất biến trên nhiều kịch bản hỏng
// ----------------------------------------------------------------------------

describe('TASK-beginner-usability TC-10: broken variants of a valid script (AC-08, AC-09)', () => {
  // Đủ loại lệnh. Không dùng chữ trùng tên token viết hoa (Scene, Show, Title...).
  const SAMPLE = script(
    'define score = 0',
    'define hero = "Lan"',
    '',
    '# opening',
    'scene start ui: "menu" {',
    '  background bg_hall (x: 10, scale: 1.5, flip_x: true)',
    '  background bg_room transition: "fade"',
    '  show lan.happy (position: "left", duration: 0.5s)',
    '  lan: "hi {hero}"',
    '  "Bob": "hello"',
    '  "plain text"',
    '  play music theme volume: 0.5 loop: true fade_in: 1s intro: lead_in',
    '  play sound knock',
    '  stop music fade_out: 2',
    '  inspect clue title: "note" {',
    '    "old paper"',
    '  }',
    '  input hero "your name" default: "An"',
    '  ~ score = score + 1',
    '  if score > 1 && score != 5 {',
    '    "high"',
    '  } else if score == 0 {',
    '    "zero"',
    '  } else {',
    '    "low"',
    '  }',
    '  while score < 3 {',
    '    ~ score = (score + 1) * 2',
    '  }',
    '  wait 1.5',
    '  pause',
    '  hide lan',
    '  hide dialogue',
    '  call .sub',
    '  choice ui: "box" {',
    '    "go": goto finish',
    '    if score >= 2 {',
    '      "stay": call start.sub',
    '    }',
    '  }',
    '  scene .sub {',
    '    "inside"',
    '    return',
    '  }',
    '}',
    '',
    'scene finish {',
    '  "bye"',
    '  end',
    '}',
  );

  interface Variant {
    label: string;
    source: string;
  }

  function buildVariants(): Variant[] {
    const variants: Variant[] = [];
    for (const token of VNSLexer.tokenize(SAMPLE).tokens) {
      const start = token.startOffset;
      const end = start + token.image.length;
      const at = `'${token.image}' at ${token.startLine}:${token.startColumn}`;
      variants.push({
        label: `without ${at}`,
        source: SAMPLE.slice(0, start) + SAMPLE.slice(end),
      });
      variants.push({ label: `cut after ${at}`, source: SAMPLE.slice(0, end) });
      // Cắt giữa chữ, gồm cả giữa một chuỗi (mất nháy đóng).
      if (token.image.length > 2) {
        variants.push({
          label: `cut inside ${at}`,
          source: SAMPLE.slice(0, start + Math.ceil(token.image.length / 2)),
        });
      }
    }
    return variants;
  }

  const tokenNames = allTokens.map(token => token.name).join('|');
  const INTERNAL_WORDS = new RegExp(`\\b(?:${tokenNames}|EOF)\\b`);
  const INTERNAL_TEXT = [
    'one of these possible',
    'Token sequences',
    'Expecting',
    'offset',
    'Lexer error',
    'skipped',
    '-->',
  ];

  const broken = buildVariants()
    .map(variant => ({
      ...variant,
      raw: rawSyntaxMessages(variant.source),
      errors: syntaxErrorsOf(new Compiler().compileString(variant.source, FILE_ID)),
    }))
    .filter(variant => variant.raw.length > 0 || variant.errors.length > 0);

  it('TC-10: the sample is valid and gives enough broken variants to test', () => {
    const valid = new Compiler().compileString(SAMPLE, FILE_ID);
    expect(valid.errors).toBeUndefined();
    expect(valid.success).toBe(true);
    expect(broken.filter(variant => variant.raw.length > 0).length).toBeGreaterThanOrEqual(60);
  });

  it('TC-10: no syntax error shows internal parser text', () => {
    const leaks = broken.flatMap(variant =>
      variant.errors
        .filter(
          ({ message }) =>
            INTERNAL_WORDS.test(message) || INTERNAL_TEXT.some(text => message.includes(text)),
        )
        .map(({ message }) => `${variant.label}: ${message}`),
    );
    expect(leaks).toEqual([]);
  });

  it('TC-10: each line of a file has at most one syntax error, and the filter does remove some', () => {
    const crowded = broken.filter(({ errors }) => {
      const places = errors.map(error => `${error.loc?.fileId}:${error.loc?.line}`);
      return new Set(places).size !== places.length;
    });
    expect(crowded.map(variant => variant.label)).toEqual([]);
    expect(broken.some(({ raw, errors }) => raw.length > errors.length)).toBe(true);
  });

  it('TC-10: the first raw error always survives the filter, and comes first', () => {
    const lost = broken
      .filter(({ raw }) => raw.length > 0)
      .filter(({ raw, errors }) => errors[0]?.rawMessage !== raw[0])
      .map(({ label }) => label);
    expect(lost).toEqual([]);
  });

  // Chuỗi dưới của SAMPLE đều mở đầu bằng chữ hoặc '{' nên luôn có dấu hiệu AC-17, hoặc là chuỗi cuối file.
  it('TC-24: without any one closing quote, only that line is reported', () => {
    const wrong = VNSLexer.tokenize(SAMPLE)
      .tokens.filter(token => token.image.startsWith('"'))
      .flatMap(token => {
        const quote = token.startOffset + token.image.length - 1;
        const source = SAMPLE.slice(0, quote) + SAMPLE.slice(quote + 1);
        const found = syntaxErrorsOf(new Compiler().compileString(source, FILE_ID)).map(
          error => `${error.loc?.line} ${error.message}`,
        );
        const expected = `${token.startLine} ${MISSING_QUOTE_MESSAGE}`;
        return found.length === 1 && found[0] === expected ? [] : [{ expected, found }];
      });
    expect(wrong).toEqual([]);
  });
});

// ----------------------------------------------------------------------------
// TC-11: lọc lỗi dây chuyền, đúng dòng cho từng lỗi
// ----------------------------------------------------------------------------

describe('TASK-beginner-usability TC-11: one error per line, at its own line (AC-09, AC-09b)', () => {
  it('TC-11: a line in curly quotes gives exactly one error, the curly quote one', () => {
    expectErrors(inScene('Lan: “Xin chào”'), 3, [
      { line: 2, col: 8, message: CURLY_QUOTE_MESSAGE },
    ]);
  });

  it('TC-11: curly quotes on two lines give one error for each line', () => {
    expectErrors(inScene('Lan: “Hi”', 'An: “Yo”'), 4, [
      { line: 2, col: 8, message: CURLY_QUOTE_MESSAGE },
      { line: 3, col: 7, message: CURLY_QUOTE_MESSAGE },
    ]);
  });

  it("TC-11: one missing '}' gives exactly one error", () => {
    expectErrors(script('scene a {', '  "Hi"', 'scene b {', '  "x"', '}'), 3, [
      {
        code: 'ERR_SYNTAX_UNCLOSED_BRACE',
        line: 1,
        col: 9,
        message: "Missing closing brace '}' for block starting on line 1.",
      },
    ]);
  });

  it("TC-11: 'if d = 1' gives only the '==' error, not the extra '}' it causes", () => {
    expectErrors(inScene('if d = 1 {', '  "x"', '}'), 2, [
      { line: 2, col: 8, message: COMPARE_MESSAGE },
    ]);
  });

  it('TC-11: errors in two scenes are both kept, each at its own line', () => {
    expectErrors(
      script('scene a {', '  backgroud x', '}', 'scene b {', '  show lan (x 1)', '}'),
      3,
      [
        { line: 2, col: 3, message: unknownCommandMessage('backgroud') },
        { line: 5, col: 15, message: "Expected ':' before '1'." },
      ],
    );
  });

  it("TC-11: a misspelled command and 'alice:' in another scene keep their own code and line", () => {
    expectErrors(script('scene a {', '  backgroud x', '}', 'scene b {', '  alice:', '}'), 3, [
      { line: 2, col: 3, message: unknownCommandMessage('backgroud') },
      {
        code: 'ERR_SYNTAX_MISSING_DIALOGUE',
        line: 5,
        col: 8,
        message:
          "Missing dialogue text after character colon ':' on line 5. Expected a string literal.",
      },
    ]);
  });

  it("TC-11: a misspelled command and 'scene {' after it keep their own code and line", () => {
    expectErrors(script('scene a {', '  backgroud x', '}', 'scene {', '  "x"', '}'), 3, [
      { line: 2, col: 3, message: unknownCommandMessage('backgroud') },
      {
        code: 'ERR_SYNTAX_MISSING_SCENE_NAME',
        line: 4,
        col: 1,
        message: "Missing scene identifier after 'scene' keyword on line 4.",
      },
    ]);
  });

  it("TC-11: 'alice:' followed by 'bob:' is reported at the line of alice", () => {
    expectErrors(inScene('alice:', 'bob:', '"x"'), 1, [
      {
        code: 'ERR_SYNTAX_MISSING_DIALOGUE',
        line: 2,
        col: 8,
        message:
          "Missing dialogue text after character colon ':' on line 2. Expected a string literal.",
      },
    ]);
  });

  it("TC-11: 'alice:' at the end of the file does not take over an error on line 1", () => {
    const source = script('play music bai', 'scene a {', '  "x"', '}', 'alice:');
    expectErrors(source, 2, [{ line: 1, col: 1, message: outsideMessage("'play'") }]);
  });

  it('TC-11: two files with the same error on line 1 both keep it', () => {
    const result = new Compiler().compile([
      file('one.vns', script('play music bai'), 0),
      file('two.vns', script('play music bai'), 1),
    ]);
    expect(summary(result)).toEqual([
      ['ERR_SYNTAX_GENERIC', `one.vns:1:1 ${outsideMessage("'play'")}`],
      ['ERR_SYNTAX_GENERIC', `two.vns:1:1 ${outsideMessage("'play'")}`],
    ]);
  });

  it("TC-11: an extra '}' is kept when it is the first error of its file, also after a broken file", () => {
    const result = new Compiler().compile([
      file('one.vns', inScene('backgroud x'), 0),
      file('two.vns', script('scene b {', '  "x"', '}', '}'), 1),
    ]);
    expect(summary(result)).toEqual([
      ['ERR_SYNTAX_GENERIC', `one.vns:2:3 ${unknownCommandMessage('backgroud')}`],
      ['ERR_SYNTAX_GENERIC', `two.vns:4:1 ${EXTRA_BRACE_MESSAGE}`],
    ]);
  });

  it('TC-11: a command outside a scene is dropped when another error comes first', () => {
    const source = script('scene a {', '  show lan (x 1)', '}', 'play music bai');
    // Lỗi gốc thứ hai đúng là lỗi ở `play`, dòng 4.
    expect(rawSyntaxMessages(source)[1]).toContain("'play'");
    expectErrors(source, 2, [{ line: 2, col: 15, message: "Expected ':' before '1'." }]);
  });

  it('TC-11: a command outside a scene is kept when it is the first error', () => {
    expectErrors(script('scene a {', '  "x"', '}', 'play music bai'), 1, [
      { line: 4, col: 1, message: outsideMessage("'play'") },
    ]);
  });

  it('TC-11: the filter does not remove an asset error on the same line as a syntax error', () => {
    const source = script('scene a {', '  background bob )', '}');
    const result = compileString(source, FILE_ID, {
      assets: [{ id: 'bob', category: 'sprite' }],
    });
    expect(syntaxErrorsOf(result).map(error => error.loc?.line)).toEqual([2]);
    const assetErrors = (result.errors ?? []).filter(e => e.code === 'E_ASSET_WRONG_CATEGORY');
    expect(assetErrors.map(error => error.loc?.line)).toEqual([2]);
  });
});

// ============================================================================
// TASK-beginner-usability, Pha 3 (AC-17, AC-18, AC-19; TC-24 đến TC-27).
// ============================================================================

interface ErrorListCase {
  label: string;
  source: string;
  expected: ExpectedError[];
}

function byListLabel(cases: ErrorListCase[]): Array<[string, ErrorListCase]> {
  return cases.map(testCase => [testCase.label, testCase]);
}

function missingQuote(line: number, col: number): ExpectedError {
  return { line, col, message: MISSING_QUOTE_MESSAGE };
}

describe('TASK-beginner-usability TC-24: a missing closing quote is reported where it opens (AC-17)', () => {
  // Câu thiếu nháy ở dòng 3; câu dưới mở đầu theo nhiều cách.
  const nextLines = [
    ['a letter with an accent', '"Ấm quá."'],
    ['a letter without an accent', '"Hello."'],
    ['three dots', '"...Ừ."'],
    ['a variable', '"{ten} ơi!"'],
    ['a parenthesis', '"(cười) Ừ."'],
    ['a letter with an accent, spoken', 'An: "Ấm quá."'],
    ['a letter without an accent, spoken', 'An: "Hello."'],
    ['three dots, spoken', 'An: "...Ừ."'],
    ['a variable, spoken', 'An: "{ten} ơi!"'],
    ['a parenthesis, spoken', 'An: "(cười) Ừ."'],
  ] as const;

  const cases: ErrorListCase[] = nextLines.flatMap(([start, next]) => [
    {
      label: `narration, then text starting with ${start}`,
      source: inScene('"Một."', '"Xin chào', next, '"Hết."'),
      expected: [missingQuote(3, 3)],
    },
    {
      label: `character line, then text starting with ${start}`,
      source: inScene('"Một."', 'Lan: "Xin chào', next, '"Hết."'),
      expected: [missingQuote(3, 8)],
    },
  ]);

  cases.push(
    {
      label: 'two unaccented lines',
      source: inScene('"Hello', '"World"'),
      expected: [missingQuote(2, 3)],
    },
    {
      label: 'commands between the two strings',
      source: inScene('Lan: "Xin chào', 'show lan', 'play music bai', 'Lan: "Ừ."'),
      expected: [missingQuote(2, 8)],
    },
    {
      label: 'the next string is in another scene',
      source: script(
        'scene a {',
        '  "Một."',
        '  "Xin chào',
        '}',
        'scene b {',
        '  "Ừ."',
        '}',
        'scene c {',
        '  "Hết."',
        '}',
      ),
      expected: [missingQuote(3, 3)],
    },
    {
      label: 'an option of a choice',
      source: inScene('choice {', '  "Đi tiếp: goto a', '  "Ở lại": goto a', '}'),
      expected: [missingQuote(3, 5)],
    },
    {
      label: 'the last option of a choice, text in the scene below',
      source: script(
        'scene a {',
        '  choice {',
        '    "Go": goto b',
        '    "Stay: goto a',
        '  }',
        '}',
        'scene b {',
        '  "Hello"',
        '}',
      ),
      expected: [missingQuote(4, 5)],
    },
    {
      label: 'two lines in a row, unaccented, no string after them',
      source: inScene('"Mot', '"Hai'),
      expected: [missingQuote(2, 3)],
    },
    {
      label: 'two lines in a row, accented, another string after them',
      source: inScene('Lan: "Một', 'An: "Ừ', '"Hết."'),
      expected: [missingQuote(2, 8)],
    },
    {
      label: 'the last string of the file',
      source: inScene('"Một."', 'Lan: "Xin chào'),
      expected: [missingQuote(3, 8)],
    },
    {
      label: 'the last characters of the file',
      source: 'scene a {\n  "Một."\n  "Xin chào',
      expected: [missingQuote(3, 3)],
    },
    {
      label: 'Windows line ends',
      source: inScene('"Một."', 'Lan: "Xin chào', 'An: "Ừ."', '"Hết."').replaceAll('\n', '\r\n'),
      expected: [missingQuote(3, 8)],
    },
    {
      label: 'Windows line ends, two lines in a row',
      source: inScene('"Mot', '"Hai').replaceAll('\n', '\r\n'),
      expected: [missingQuote(2, 3)],
    },
  );

  it.each(byListLabel(cases))('TC-24: %s', (_label, { source, expected }) => {
    expectOnlyErrors(source, expected);
    // Nội dung gốc là một trong các lỗi thật của lexer hoặc parser.
    expect(rawSyntaxMessages(source)).toContain(firstSyntaxError(source).rawMessage);
  });

  it('TC-24: in the second file of a project', () => {
    const result = new Compiler().compile([
      file('one.vns', script('scene a {', '  "Một."', '}'), 0),
      file('two.vns', script('scene b {', '  "Xin chào', '  "Ừ."', '}'), 1),
    ]);
    expect(summary(result)).toEqual([
      ['ERR_SYNTAX_GENERIC', `two.vns:2:3 ${MISSING_QUOTE_MESSAGE}`],
    ]);
  });

  const unknownAbove: ExpectedError = {
    line: 2,
    col: 3,
    message: unknownCommandMessage('backgroud'),
  };
  const aboveCases: ErrorListCase[] = [
    {
      label: 'an accented name in the scene above',
      source: script('scene a {', '  Mẹ: "Hi"', '}', 'scene b {', '  "Xin chào', '  "Ừ."', '}'),
      expected: [{ line: 2, col: 4, message: letterMessage('ẹ') }, missingQuote(5, 3)],
    },
    {
      label: 'a misspelled command in the scene above, one quote missing',
      source: script('scene a {', '  backgroud x', '}', 'scene b {', '  "Xin chào', '  "Ừ."', '}'),
      expected: [unknownAbove, missingQuote(5, 3)],
    },
    {
      label: 'a misspelled command in the scene above, two quotes missing',
      source: script('scene a {', '  backgroud x', '}', 'scene b {', '  "Mot', '  "Hai', '}'),
      expected: [unknownAbove, missingQuote(5, 3)],
    },
    {
      // Parser dừng ở `Lan`, cùng dòng với câu thiếu nháy, nhưng lỗi thuộc về dòng của `alice:`.
      label: 'a character line without text right above it',
      source: inScene('alice:', 'Lan: "Xin chào', '"Ừ."'),
      expected: [
        {
          code: 'ERR_SYNTAX_MISSING_DIALOGUE',
          line: 2,
          col: 8,
          message:
            "Missing dialogue text after character colon ':' on line 2. Expected a string literal.",
        },
        missingQuote(3, 8),
      ],
    },
    {
      label: "a misspelled command, and a '}' that has become part of the text",
      source: inScene('backgroud x', 'if d {', '  "Mot', '}', '"Hai"'),
      expected: [unknownAbove, missingQuote(4, 5)],
    },
    {
      label: 'a misspelled command earlier in the same scene',
      source: inScene('backgroud x', '"Xin chào', '"Ừ."'),
      expected: [unknownAbove, missingQuote(3, 3)],
    },
  ];

  it.each(byListLabel(aboveCases))(
    'TC-24: an error above is kept and comes first: %s',
    (_label, { source, expected }) => {
      expectOnlyErrors(source, expected);
    },
  );

  const belowCases: ErrorListCase[] = [
    {
      label: 'a misspelled command',
      source: script('scene a {', '  "Mot', '  "Hai', '}', 'scene b {', '  backgroud x', '}'),
      expected: [missingQuote(2, 3)],
    },
    {
      label: 'an accented name',
      source: script('scene a {', '  "Mot', '  "Hai"', '}', 'scene b {', '  Mẹ: "Hi"', '}'),
      expected: [missingQuote(2, 3)],
    },
    {
      label: "an extra '}'",
      source: script('scene a {', '  "Mot', '  "Hai', '}', '}'),
      expected: [missingQuote(2, 3)],
    },
    {
      label: 'something else on the same line',
      source: inScene('@ "Mot', '"Hai"'),
      expected: [missingQuote(2, 5)],
    },
  ];

  it.each(byListLabel(belowCases))(
    'TC-24: nothing else is reported from that line down: %s',
    (_label, { source, expected }) => {
      expectOnlyErrors(source, expected);
    },
  );

  it.each([
    { label: 'one quote missing', lines: ['  "Mot', '  "Hai"'] },
    { label: 'two quotes missing', lines: ['  "Mot', '  "Hai'] },
  ])(
    'TC-24: $label: no asset diagnostics from that file, those of a valid file stay',
    ({ lines }) => {
      const result = new Compiler().compile(
        [
          file(
            'one.vns',
            script('scene a {', '  background missing_a', '  background lan', ...lines, '}'),
            0,
          ),
          file(
            'two.vns',
            script('scene b {', '  background missing_b', '  background lan', '}'),
            1,
          ),
        ],
        { assets: [{ id: 'lan', category: 'sprite' }] },
      );
      expect(summary(result)).toEqual([
        ['ERR_SYNTAX_GENERIC', `one.vns:4:3 ${MISSING_QUOTE_MESSAGE}`],
      ]);
      const others = [
        ...(result.errors ?? []).filter(error => !isSyntaxError(error)),
        ...(result.warnings ?? []),
      ];
      expect(others.map(({ code, targetId, loc }) => [code, targetId, loc?.fileId])).toEqual([
        ['E_ASSET_WRONG_CATEGORY', 'lan', 'two.vns'],
        ['W_ASSET_MISSING', 'missing_b', 'two.vns'],
      ]);
    },
  );
});

describe('TASK-beginner-usability TC-25: text on several lines is not a missing quote (AC-17)', () => {
  function unknown(word: string, line: number, col: number): ExpectedError {
    return { line, col, message: unknownCommandMessage(word) };
  }

  const cases: ErrorListCase[] = [
    {
      label: 'another error above',
      source: inScene('hello', '"a', 'b"', '"c"'),
      expected: [unknown('hello', 2, 3)],
    },
    {
      label: 'another error below',
      source: inScene('"a', 'b"', 'hello'),
      expected: [unknown('hello', 4, 3)],
    },
    {
      label: 'an accented name below',
      source: inScene('Lan: "a', 'b"', 'Mẹ: "c"'),
      expected: [{ line: 4, col: 4, message: letterMessage('ẹ') }],
    },
    {
      label: 'Windows line ends',
      source: inScene('"a', 'b"', 'hello').replaceAll('\n', '\r\n'),
      expected: [unknown('hello', 4, 3)],
    },
    {
      label: "followed by ')'",
      source: inScene('show lan (position: "le', 'ft")', 'hello'),
      expected: [unknown('hello', 4, 3)],
    },
    {
      label: "followed by ','",
      source: inScene('show lan (position: "le', 'ft", x 1)'),
      expected: [{ line: 3, col: 10, message: "Expected ':' before '1'." }],
    },
    {
      label: "followed by ':'",
      source: inScene('"La', 'n": hello'),
      expected: [{ line: 3, col: 7, message: "Expected text in double quotes before 'hello'." }],
    },
    {
      label: "followed by ';'",
      source: inScene('"a', 'b";'),
      expected: [{ line: 3, col: 5, message: "Unexpected character ';'." }],
    },
    {
      label: "followed by '}'",
      source: inScene('if d { "a', 'b"}', 'hello'),
      expected: [unknown('hello', 4, 3)],
    },
    {
      label: 'followed by a note',
      source: inScene('"a', 'b"# note', 'hello'),
      expected: [unknown('hello', 4, 3)],
    },
    {
      label: 'followed by the end of the file',
      source: 'hello\nscene a {\n  "a\nb"',
      expected: [
        { line: 1, col: 1, message: outsideMessage("'hello'") },
        {
          code: 'ERR_SYNTAX_UNCLOSED_BRACE',
          line: 2,
          col: 9,
          message: unclosedBraceMessage(2),
        },
      ],
    },
    {
      label: 'with an escaped quote right before a letter',
      source: inScene('"a \\"b', 'c\\"d e"', 'hello'),
      expected: [unknown('hello', 4, 3)],
    },
    {
      label: 'in triple quotes',
      source: inScene('"""a', 'b"""', 'hello'),
      expected: [unknown('hello', 4, 3)],
    },
    {
      label: 'in triple quotes, a word right after them',
      source: inScene('"""a', 'b"""abc'),
      expected: [{ line: 3, col: 7, message: "Unexpected 'abc'." }],
    },
    {
      label: 'the quote that is really missing is further down',
      source: inScene('"a', 'b"', '"Xin chào'),
      expected: [missingQuote(4, 3)],
    },
  ];

  it.each(byListLabel(cases))('TC-25: %s', (_label, { source, expected }) => {
    expectOnlyErrors(source, expected);
  });

  it('TC-25: a valid file with text on several lines still compiles', () => {
    const source = script(
      'define ten = "An"',
      'scene a {',
      '  "Một',
      '  hai"',
      '  Lan: "Ba \\"bốn\\"',
      '  năm" # note',
      '  """Sáu',
      '  "bảy" tám"""',
      '  "Bà',
      '  Tư": "Ừ."',
      '  if ten == "An" { "a',
      '  b"}',
      '  choice {',
      '    "Đi',
      '    tiếp": goto b',
      '  }',
      '}',
      'scene b {',
      '  "{ten}"',
      '  end',
      '}',
    );
    const result = compileString(source, FILE_ID);
    expect(result.errors).toBeUndefined();
    expect(result.success).toBe(true);
  });

  // Có đúng dấu hiệu của AC-17, nhưng file không có lỗi nào nên không được xét.
  it.each(['"a\n  b"lan: "c"', '"a\n  b""c"'])('TC-25: valid without a space: %j', line => {
    const result = compileString(inScene(line), FILE_ID);
    expect(result.errors).toBeUndefined();
    expect(result.success).toBe(true);
  });
});

describe("TASK-beginner-usability TC-26: '}' missing up to the end of the file (AC-18)", () => {
  function unclosed(line: number, col: number): ExpectedError {
    return {
      code: 'ERR_SYNTAX_UNCLOSED_BRACE',
      line,
      col,
      message: unclosedBraceMessage(line),
    };
  }

  const cases: ErrorListCase[] = [
    {
      label: "'{' on line 1",
      source: script('scene a {', '  "x"'),
      expected: [unclosed(1, 9)],
    },
    {
      label: "'{' on line 3",
      source: script('define d = 1', '', 'scene a {', '  "x"'),
      expected: [unclosed(3, 9)],
    },
    {
      label: 'in the second scene',
      source: script('scene a {', '  "x"', '}', 'scene b {', '  "y"'),
      expected: [unclosed(4, 9)],
    },
    {
      label: 'in an if',
      source: script('scene a {', '  "x"', '  if d {', '    "y"'),
      expected: [unclosed(3, 8)],
    },
    {
      label: 'notes at the top of the file',
      source: script('# note', '# scene x {', 'scene a {', '  "x"'),
      expected: [unclosed(3, 9)],
    },
    {
      label: 'no line end at the end of the file',
      source: 'define d = 1\nscene a {\n  "x"',
      expected: [unclosed(2, 9)],
    },
  ];

  it.each(byListLabel(cases))('TC-26: %s', (_label, { source, expected }) => {
    expectOnlyErrors(source, expected);
  });

  it('TC-26: another error on line 1 does not hide it', () => {
    expectErrors(script('play music bai', 'scene a {', '  "x"'), 2, [
      { line: 1, col: 1, message: outsideMessage("'play'") },
      unclosed(2, 9),
    ]);
    expectErrors(script('define x 1', 'scene a {', '  "x"'), 2, [
      { line: 1, col: 10, message: "Expected '=' before '1'." },
      unclosed(2, 9),
    ]);
  });
});

describe('TASK-beginner-usability TC-27: reserved words in play, stop and speaker names (AC-19)', () => {
  const nameCases: FriendlyCase[] = [
    ['play x bai', 'x', 8] as const,
    ['play music end', 'end', 14] as const,
    ['play music loop', 'loop', 14] as const,
    ['play intro show', 'show', 14] as const,
    ['stop x', 'x', 8] as const,
  ].map(([statement, word, col]) => ({
    label: statement,
    source: inScene(statement),
    message: reservedMessage(word),
    line: 2,
    col,
  }));

  it.each(byLabel(nameCases))('TC-27: %s', (_label, testCase) => {
    expectFriendly(testCase);
    const word = testCase.source.slice(testCase.source.indexOf('\n') + testCase.col).split(/\s/)[0];
    expect(firstSyntaxError(testCase.source).loc?.endCol).toBe(testCase.col + (word ?? '').length);
  });

  const notNameCases: FriendlyCase[] = [
    {
      label: 'play music, then end on the next line',
      source: inScene('play music', 'end'),
      message: "Expected a name before 'end'.",
      line: 3,
      col: 3,
    },
    {
      label: 'play bai_1, then show on the next line',
      source: inScene('play bai_1', 'show lan'),
      message: "Expected a name before 'show'.",
      line: 3,
      col: 3,
    },
    {
      label: 'stop, then end on the next line',
      source: inScene('stop', 'end'),
      message: "Expected a name before 'end'.",
      line: 3,
      col: 3,
    },
    {
      label: 'a word after the channel of stop',
      source: inScene('stop music x'),
      message: "Unexpected 'x'.",
      line: 2,
      col: 14,
    },
    {
      label: 'a word after the sound name of play',
      source: inScene('play music a x'),
      message: "Unexpected 'x'.",
      line: 2,
      col: 16,
    },
  ];

  it.each(byLabel(notNameCases))('TC-27: not a reserved name: %s', (_label, testCase) => {
    expectFriendly(testCase);
  });

  /** Đúng một lỗi, phủ đúng từ khoá dùng làm tên người nói. */
  function expectSpeakerError(source: string, word: string, line: number, col: number): void {
    expectOnlyErrors(source, [{ line, col, message: speakerMessage(word) }]);
    const error = firstSyntaxError(source);
    expect(error.loc).toMatchObject({ endLine: line, endCol: col + word.length });
    expect(error.rawMessage).toBe(rawSyntaxMessages(source)[0]);
  }

  it.each(['show', 'play', 'if', 'scene'])('TC-27: %s: "Chào"', word => {
    expectSpeakerError(inScene('"x"', `${word}: "Chào"`, 'lan: "y"'), word, 3, 3);
  });

  it('TC-27: a reserved speaker in an if block, after a brace, and with its text below', () => {
    expectSpeakerError(inScene('if d {', '  show: "Chào"', '}', '"x"'), 'show', 3, 5);
    expectSpeakerError(script('scene a { show: "Chào"', '}'), 'show', 1, 11);
    expectSpeakerError(inScene('show:', '"Chào"'), 'show', 2, 3);
  });

  // Mọi cách viết của mọi từ khoá trong lexer, ví dụ `fade_in` và `fadeIn`.
  const KEYWORDS = allTokens.flatMap(({ PATTERN }) =>
    PATTERN instanceof RegExp && PATTERN.source.startsWith('\\b')
      ? PATTERN.source.replace(/\\b|[()]/g, '').split('|')
      : [],
  );
  function speaksWith(word: string): boolean {
    return new Compiler().compileString(inScene(`${word}: "a"`), FILE_ID).success;
  }
  const refused = KEYWORDS.filter(word => !speaksWith(word));

  it('TC-27: keywords that already work as a speaker name still do', () => {
    expect(KEYWORDS.length).toBeGreaterThan(50);
    for (const word of KEYWORDS) {
      expect(VNSLexer.tokenize(word).tokens.map(token => token.image)).toEqual([word]);
    }
    expect(KEYWORDS.filter(speaksWith)).toEqual(
      expect.arrayContaining(['title', 'x', 'y', 'loop', 'end', 'pause', 'intro', 'default', 'ui']),
    );
    expect(compileString(inScene('end: "Chào"'), FILE_ID).success).toBe(true);
    expect(compileString(inScene('"show": "Chào"'), FILE_ID).success).toBe(true);
  });

  it.each(refused)('TC-27: %s cannot be a speaker name without quotes', word => {
    expectSpeakerError(inScene(`${word}: "a"`), word, 2, 3);
  });

  const notSpeakerCases: FriendlyCase[] = [
    {
      label: 'inspect without a name before title:',
      source: inScene('inspect title: "x" {', '  "y"', '}'),
      message: reservedMessage('title'),
      line: 2,
      col: 11,
    },
    {
      label: 'volume: without a number',
      source: inScene('play music a volume:'),
      message: "Expected a number before '}'.",
      line: 3,
      col: 1,
    },
    {
      label: 'fade_out: in play',
      source: inScene('play music a fade_out: 1'),
      message: "Unexpected 'fade_out'.",
      line: 2,
      col: 16,
    },
    {
      label: 'fade_in: in stop',
      source: inScene('stop music fade_in: 1'),
      message: "Unexpected 'fade_in'.",
      line: 2,
      col: 14,
    },
    {
      label: 'hide dialogue:',
      source: inScene('hide dialogue: "x"'),
      message: "Unexpected ':'.",
      line: 2,
      col: 16,
    },
    {
      label: 'an option of a choice, where nobody speaks',
      source: inScene('choice {', '  show: goto a', '}'),
      message: "Unexpected 'show'.",
      line: 3,
      col: 5,
    },
    {
      label: 'an option of show on its own line, after a missing comma',
      source: inScene('show lan (', '  x: 10', '  y: 5', ')'),
      message: "Expected ')' before 'y'.",
      line: 4,
      col: 5,
    },
    {
      label: 'the valid speaker end:, after play without a sound name',
      source: inScene('play music', 'end: "Chào"'),
      message: "Expected a name before 'end'.",
      line: 3,
      col: 3,
    },
    {
      label: 'the valid speaker x:, after background without a name',
      source: inScene('background', 'x: "Hi"'),
      message: "Expected a name before 'x'.",
      line: 3,
      col: 3,
    },
    {
      label: 'if: in a choice, while its condition is read',
      source: inScene('choice {', '  if: "a"', '}'),
      message: "Unexpected ':'.",
      line: 3,
      col: 7,
    },
  ];

  it.each(byLabel(notSpeakerCases))('TC-27: not a speaker name: %s', (_label, testCase) => {
    expectFriendly(testCase);
  });
});
