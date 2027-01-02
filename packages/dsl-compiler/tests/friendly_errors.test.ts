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
      label: 'missing closing quote before another string',
      source: inScene('"Hello', '"World"'),
      message: MISSING_QUOTE_MESSAGE,
      line: 3,
      col: 9,
    },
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
      label: "h: a reserved word after a command that is not in row c's list",
      source: inScene('play music loop'),
      message: "Expected a name before 'loop'.",
      line: 2,
      col: 14,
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
});

// ----------------------------------------------------------------------------
// TC-11: lọc lỗi dây chuyền, đúng dòng cho từng lỗi
// ----------------------------------------------------------------------------

describe('TASK-beginner-usability TC-11: one error per line, at its own line (AC-09, AC-09b)', () => {
  function file(id: string, content: string, order: number): ScriptFile {
    return { id, name: id, content, order, version: 1 };
  }

  function summary(result: CompileResult): Array<[string | undefined, string]> {
    return syntaxErrorsOf(result).map(error => [
      error.code,
      `${error.loc?.fileId}:${error.loc?.line}:${error.loc?.col} ${error.message}`,
    ]);
  }

  /** So toàn bộ danh sách lỗi cú pháp; `rawCount` chốt rằng kịch bản thật sự có bấy nhiêu lỗi gốc. */
  function expectErrors(
    source: string,
    rawCount: number,
    expected: Array<{ code?: string; line: number; col: number; message: string }>,
  ): void {
    expect(rawSyntaxMessages(source)).toHaveLength(rawCount);
    expect(summary(compileString(source, FILE_ID))).toEqual(
      expected.map(({ code, line, col, message }) => [
        code ?? 'ERR_SYNTAX_GENERIC',
        `${FILE_ID}:${line}:${col} ${message}`,
      ]),
    );
  }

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
