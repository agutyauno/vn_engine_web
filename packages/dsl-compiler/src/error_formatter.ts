// ==========================================
// VNS ERROR FORMATTER & DIAGNOSTIC CODES
// Tuân thủ Zero-Trust & Clean Plain English Error Reporting
// ==========================================

import type { IRecognitionException, IToken, TokenType } from 'chevrotain';
import { EOF } from 'chevrotain';
import type { CompileError } from './semantic';
import {
  VNSLexer,
  LCurly,
  RCurly,
  Colon,
  Equals,
  Else,
  Scene,
  Goto,
  Call,
  Define,
  Input,
  Background,
  Show,
  Hide,
  Inspect,
  Identifier,
  AlphanumericIdentifier,
  DotIdentifier,
  StringLiteral,
} from './lexer';

export const VNS_ERROR_CODES = {
  ERR_SYNTAX_MISSING_DIALOGUE: 'ERR_SYNTAX_MISSING_DIALOGUE',
  ERR_SYNTAX_MISSING_SCENE_NAME: 'ERR_SYNTAX_MISSING_SCENE_NAME',
  ERR_SYNTAX_UNCLOSED_BRACE: 'ERR_SYNTAX_UNCLOSED_BRACE',
  ERR_SYNTAX_GENERIC: 'ERR_SYNTAX_GENERIC',
  ERR_SEMANTIC_DANGLING_SCENE: 'ERR_SEMANTIC_DANGLING_SCENE',
  ERR_SEMANTIC_UNDEFINED_VAR: 'ERR_SEMANTIC_UNDEFINED_VAR',
  ERR_SEMANTIC_RESERVED_VAR_NAME: 'ERR_SEMANTIC_RESERVED_VAR_NAME',
  ERR_SEMANTIC_MISSING_AUDIO: 'ERR_SEMANTIC_MISSING_AUDIO',
  W_ASSET_MISSING: 'W_ASSET_MISSING',
  E_ASSET_WRONG_CATEGORY: 'E_ASSET_WRONG_CATEGORY',
  W_SCENE_RUNS_ON: 'W_SCENE_RUNS_ON',
  W_SCENE_ENDS_AT_FILE_END: 'W_SCENE_ENDS_AT_FILE_END',
  W_SCENE_UNREACHABLE: 'W_SCENE_UNREACHABLE',
  E_SCENE_NO_ENDING: 'E_SCENE_NO_ENDING',
  W_CHOICE_ALL_CONDITIONAL: 'W_CHOICE_ALL_CONDITIONAL',
} as const;

export type VnsErrorCode = (typeof VNS_ERROR_CODES)[keyof typeof VNS_ERROR_CODES];

const CURLY_QUOTES: ReadonlySet<string> = new Set(['\u201c', '\u201d', '\u201e', '\u201f']);
const UNICODE_LETTER_REGEX = /^\p{L}/u;
const WORD_TOKEN_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MISSING_DIALOGUE_LINE_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]*(?:\s+as\s+"[^"]*")?:\s*$/;

const NAME_PREDECESSOR_TYPES: ReadonlySet<TokenType> = new Set([
  Scene,
  Goto,
  Call,
  Define,
  Input,
  Background,
  Show,
  Hide,
  Inspect,
]);

const CONDITION_OWNER_RULES: ReadonlySet<string> = new Set([
  'ifStatement',
  'whileStatement',
  'choiceOption',
]);

const QUOTED_NAME_RULES: ReadonlySet<string> = new Set([
  'variableIdentifier',
  'sceneTarget',
  'hideStatement',
]);

const BLOCK_RULES_WITH_RCURLY: ReadonlySet<string> = new Set([
  'sceneDeclaration',
  'subSceneStatement',
  'inspectStatement',
  'whileStatement',
  'ifStatement',
]);

// Ánh xạ tên token nội bộ của Chevrotain sang cụm từ dễ hiểu cho người viết kịch bản
const EXPECTED_TOKEN_LABELS: Readonly<Record<string, string>> = {
  LCurly: "'{'",
  RCurly: "'}'",
  LParen: "'('",
  RParen: "')'",
  Colon: "':'",
  Equals: "'='",
  Dot: "'.'",
  Comma: "','",
  Tilde: "'~'",
  Plus: "'+'",
  Minus: "'-'",
  Star: "'*'",
  Slash: "'/'",
  Percent: "'%'",
  Less: "'<'",
  Greater: "'>'",
  Exclamation: "'!'",
  LessEquals: "'<='",
  GreaterEquals: "'>='",
  DoubleEquals: "'=='",
  NotEquals: "'!='",
  And: "'&&'",
  Or: "'||'",
  Scene: "'scene'",
  Background: "'background'",
  Show: "'show'",
  Hide: "'hide'",
  Play: "'play'",
  Stop: "'stop'",
  Choice: "'choice'",
  Goto: "'goto'",
  Call: "'call'",
  Return: "'return'",
  End: "'end'",
  If: "'if'",
  Else: "'else'",
  While: "'while'",
  Wait: "'wait'",
  Pause: "'pause'",
  Input: "'input'",
  Define: "'define'",
  Dialogue: "'dialogue'",
  Inspect: "'inspect'",
  Title: "'title'",
  Volume: "'volume'",
  FadeIn: "'fade_in'",
  FadeOut: "'fade_out'",
  Position: "'position'",
  Transition: "'transition'",
  Duration: "'duration'",
  Loop: "'loop'",
  Intro: "'intro'",
  Default: "'default'",
  Ui: "'ui'",
  True: "'true'",
  False: "'false'",
  Scale: "'scale'",
  ScaleX: "'scale_x'",
  ScaleY: "'scale_y'",
  Rotate: "'rotate'",
  FlipX: "'flip_x'",
  FlipY: "'flip_y'",
  CoordX: "'x'",
  CoordY: "'y'",
  OffsetX: "'offset_x'",
  OffsetY: "'offset_y'",
  Alpha: "'alpha'",
  Easing: "'easing'",
  AnchorX: "'anchor_x'",
  AnchorY: "'anchor_y'",
  StringLiteral: 'text in double quotes',
  Identifier: 'a name',
  NumberLiteral: 'a number',
  DotIdentifier: "a name that starts with '.'",
};

function isEofToken(token: IToken | undefined): boolean {
  return (
    !token ||
    token.tokenType === EOF ||
    token.tokenType?.name === 'EOF' ||
    (token.image === '' && Number.isNaN(token.startOffset))
  );
}

/**
 * Kiểm tra lỗi parser thuộc nhóm ngoài cảnh (a, b): ruleStack rỗng hoặc chỉ có 'program'.
 */
export function isOutsideSceneError(err: IRecognitionException): boolean {
  if (isEofToken(err.token)) {
    return false;
  }
  const stack = err.context?.ruleStack ?? [];
  return stack.length === 0 || (stack.length === 1 && stack[0] === 'program');
}

function formatFoundToken(token: IToken): string {
  if (token.tokenType === StringLiteral) {
    return token.image;
  }
  return `'${token.image}'`;
}

function extractExpectedTokenName(err: IRecognitionException): string | undefined {
  const match = err.message.match(/^Expecting (?:token of type )?-->\s*([^\s<]+)\s*<--/);
  return match?.[1];
}

function findPreviousToken(
  token: IToken | undefined,
  tokens: ReadonlyArray<IToken>,
): IToken | undefined {
  if (tokens.length === 0) {
    return undefined;
  }
  if (isEofToken(token)) {
    return tokens[tokens.length - 1];
  }
  const targetOffset = token?.startOffset;
  if (typeof targetOffset !== 'number' || !Number.isFinite(targetOffset)) {
    return undefined;
  }
  for (let i = 0; i < tokens.length; i++) {
    const current = tokens[i];
    if (current && current.startOffset >= targetOffset) {
      return i > 0 ? tokens[i - 1] : undefined;
    }
  }
  return tokens[tokens.length - 1];
}

function isSameLineAsPrev(token: IToken | undefined, prevToken: IToken | undefined): boolean {
  if (!token || !prevToken || isEofToken(token)) {
    return false;
  }
  const prevEndLine = prevToken.endLine ?? prevToken.startLine;
  return (
    typeof token.startLine === 'number' &&
    typeof prevEndLine === 'number' &&
    Number.isFinite(token.startLine) &&
    Number.isFinite(prevEndLine) &&
    token.startLine === prevEndLine
  );
}

function isAtStatementStart(token: IToken | undefined, prevToken: IToken | undefined): boolean {
  if (!token || isEofToken(token)) {
    return false;
  }
  if (!prevToken) {
    return true;
  }
  if (prevToken.tokenType === LCurly || prevToken.tokenType === RCurly) {
    return true;
  }
  const prevEndLine = prevToken.endLine ?? prevToken.startLine;
  return (
    typeof token.startLine === 'number' &&
    typeof prevEndLine === 'number' &&
    Number.isFinite(token.startLine) &&
    Number.isFinite(prevEndLine) &&
    token.startLine > prevEndLine
  );
}

function matchMissingDialogueLine(
  lines: ReadonlyArray<string>,
  lineNumber: number,
  rawMessage: string,
  fileId: string,
): CompileError | null {
  const lineText = lines[lineNumber - 1];
  if (lineText === undefined || !MISSING_DIALOGUE_LINE_REGEX.test(lineText.trim())) {
    return null;
  }
  const colonIdx = lineText.indexOf(':');
  const col = (colonIdx >= 0 ? colonIdx : 0) + 1;
  return {
    code: VNS_ERROR_CODES.ERR_SYNTAX_MISSING_DIALOGUE,
    message: `Missing dialogue text after character colon ':' on line ${lineNumber}. Expected a string literal.`,
    rawMessage,
    loc: { fileId, line: lineNumber, col, endLine: lineNumber, endCol: col + 1 },
  };
}

function checkMissingDialogue(
  token: IToken | undefined,
  prevToken: IToken | undefined,
  lines: ReadonlyArray<string>,
  rawMessage: string,
  fileId: string,
): CompileError | null {
  // Xét dòng của token ngay trước T trước; token ngay trước phải là dấu ':'
  if (prevToken && prevToken.tokenType === Colon) {
    const prevLine = prevToken.startLine;
    if (typeof prevLine === 'number' && Number.isFinite(prevLine)) {
      const hit = matchMissingDialogueLine(lines, prevLine, rawMessage, fileId);
      if (hit) return hit;
    }
  }

  if (!isEofToken(token)) {
    const currLine = token?.startLine;
    if (typeof currLine === 'number' && Number.isFinite(currLine)) {
      const hit = matchMissingDialogueLine(lines, currLine, rawMessage, fileId);
      if (hit) return hit;
    }
  }

  return null;
}

function checkMissingSceneName(
  token: IToken | undefined,
  prevToken: IToken | undefined,
  lines: ReadonlyArray<string>,
  rawMessage: string,
  fileId: string,
): CompileError | null {
  if (token?.tokenType !== LCurly || prevToken?.tokenType !== Scene) {
    return null;
  }
  const lineNumber = prevToken.startLine ?? 1;
  const lineText = lines[lineNumber - 1] ?? '';
  const sceneIdx = lineText.indexOf('scene');
  const col =
    typeof prevToken.startColumn === 'number' && Number.isFinite(prevToken.startColumn)
      ? prevToken.startColumn
      : (sceneIdx >= 0 ? sceneIdx : 0) + 1;
  return {
    code: VNS_ERROR_CODES.ERR_SYNTAX_MISSING_SCENE_NAME,
    message: `Missing scene identifier after 'scene' keyword on line ${lineNumber}.`,
    rawMessage,
    loc: { fileId, line: lineNumber, col, endLine: lineNumber, endCol: col + 5 },
  };
}

// Dòng c: từ khóa đứng ở chỗ cần tên ngay sau một trong 9 lệnh nhận tên
function isReservedWordAsName(token: IToken | undefined, prevToken: IToken | undefined): boolean {
  if (!token || !prevToken || !isSameLineAsPrev(token, prevToken)) {
    return false;
  }
  if (!NAME_PREDECESSOR_TYPES.has(prevToken.tokenType)) {
    return false;
  }
  return (
    WORD_TOKEN_REGEX.test(token.image) &&
    token.tokenType !== Identifier &&
    token.tokenType !== AlphanumericIdentifier &&
    token.tokenType !== DotIdentifier
  );
}

// Dòng d: dùng '=' thay '==' trong điều kiện của if, while hoặc if trong choice
function isEqualsInCondition(err: IRecognitionException, token: IToken | undefined): boolean {
  if (token?.tokenType !== Equals) {
    return false;
  }
  const stack = err.context?.ruleStack ?? [];
  const topRule = stack[stack.length - 1];
  if (topRule === undefined) {
    return false;
  }

  if (topRule === 'expressionSequence' || topRule === 'expressionToken') {
    for (let i = stack.length - 2; i >= 0; i--) {
      const parentRule = stack[i];
      if (parentRule !== 'expressionSequence' && parentRule !== 'expressionToken') {
        return parentRule !== undefined && CONDITION_OWNER_RULES.has(parentRule);
      }
    }
    return false;
  }

  return (
    CONDITION_OWNER_RULES.has(topRule) &&
    err.name === 'MismatchedTokenException' &&
    extractExpectedTokenName(err) === 'LCurly'
  );
}

// Dòng f: tên viết trong dấu nháy kép cùng dòng với token ngay trước
function isQuotedNameError(
  err: IRecognitionException,
  token: IToken | undefined,
  prevToken: IToken | undefined,
): boolean {
  if (token?.tokenType !== StringLiteral || !isSameLineAsPrev(token, prevToken)) {
    return false;
  }
  if (err.name === 'MismatchedTokenException' && extractExpectedTokenName(err) === 'Identifier') {
    return true;
  }
  const stack = err.context?.ruleStack ?? [];
  const topRule = stack[stack.length - 1];
  if (topRule === undefined) {
    return false;
  }
  if (QUOTED_NAME_RULES.has(topRule)) {
    return true;
  }
  return topRule === 'sceneDeclaration' && prevToken?.tokenType === Scene;
}

// Dòng g: từ lạ ở đầu câu lệnh (không áp dụng trong thân choice)
function isUnknownCommandError(
  err: IRecognitionException,
  token: IToken | undefined,
  prevToken: IToken | undefined,
): boolean {
  if (!token || isEofToken(token) || !WORD_TOKEN_REGEX.test(token.image)) {
    return false;
  }
  if (!isAtStatementStart(token, prevToken)) {
    return false;
  }
  const stack = err.context?.ruleStack ?? [];
  if (stack.includes('choiceStatement') || stack.includes('choiceOption')) {
    return false;
  }
  const topRule = stack[stack.length - 1];
  if (
    err.name === 'NoViableAltException' &&
    (topRule === 'dialogueStatement' || topRule === 'statement')
  ) {
    return true;
  }
  return (
    err.name === 'MismatchedTokenException' &&
    extractExpectedTokenName(err) === 'RCurly' &&
    topRule !== undefined &&
    BLOCK_RULES_WITH_RCURLY.has(topRule)
  );
}

// Dòng h: MismatchedTokenException cần đúng một thứ (trừ '}' khi chưa hết file)
function formatExpectedSingleTokenMessage(
  err: IRecognitionException,
  token: IToken | undefined,
): string | null {
  if (err.name !== 'MismatchedTokenException') {
    return null;
  }
  const expectedName = extractExpectedTokenName(err);
  if (!expectedName || (expectedName === 'RCurly' && !isEofToken(token))) {
    return null;
  }
  const expectedLabel = EXPECTED_TOKEN_LABELS[expectedName];
  if (!expectedLabel) {
    return null;
  }
  if (isEofToken(token) || !token) {
    return `Expected ${expectedLabel} before the end of the file.`;
  }
  return `Expected ${expectedLabel} before ${formatFoundToken(token)}.`;
}

function formatParserTableMessage(
  err: IRecognitionException,
  token: IToken | undefined,
  prevToken: IToken | undefined,
): string {
  // a & b: lỗi ngoài cảnh
  if (isOutsideSceneError(err) && token) {
    if (token.tokenType === RCurly) {
      return "Extra '}'. Remove it, or check that every '{' above has a matching '}'.";
    }
    return `${formatFoundToken(token)} must be inside a scene. Move it between the '{' and '}' of a scene.`;
  }

  // c: từ khóa đứng ở chỗ cần tên
  if (isReservedWordAsName(token, prevToken) && token) {
    return `'${token.image}' is a reserved word and cannot be used as a name. Choose another name.`;
  }

  // d: dùng '=' thay '==' trong điều kiện
  if (isEqualsInCondition(err, token)) {
    return "Use '==' to compare two values.";
  }

  // e: 'else' đặt sai chỗ
  if (token?.tokenType === Else) {
    return "'else' is not allowed here. It can only follow the '}' of an 'if' outside a choice.";
  }

  // f: viết tên trong dấu nháy kép
  if (isQuotedNameError(err, token, prevToken) && token) {
    return `Names are written without quotes. Remove the quotes around ${token.image}.`;
  }

  // g: tên không phải lệnh ở đầu câu lệnh
  if (isUnknownCommandError(err, token, prevToken) && token) {
    return `Unknown command '${token.image}'. Check the spelling, or add ':' if this is a character speaking.`;
  }

  // h: cần đúng một token có mô tả thân thiện
  const expectedMsg = formatExpectedSingleTokenMessage(err, token);
  if (expectedMsg) {
    return expectedMsg;
  }

  // i: các trường hợp còn lại
  if (isEofToken(token) || !token) {
    return 'Unexpected end of file.';
  }
  return `Unexpected ${formatFoundToken(token)}.`;
}

/**
 * Quét token stream bằng Lexer để tìm dấu mở ngoặc nhọn '{' chưa được đóng lại.
 * Bỏ qua hoàn toàn các comment (#) và string literal vì Lexer đã lọc hoặc token hóa chính xác.
 */
export function findUnclosedBrace(
  fileContent: string,
  tokens?: ReadonlyArray<IToken>,
): { line: number; col: number } | null {
  const tokenList = tokens ?? VNSLexer.tokenize(fileContent).tokens;
  const braceStack: Array<{ line: number; col: number }> = [];

  for (const token of tokenList) {
    if (token.tokenType === LCurly) {
      braceStack.push({ line: token.startLine ?? 1, col: token.startColumn ?? 1 });
    } else if (token.tokenType === RCurly) {
      if (braceStack.length > 0) {
        braceStack.pop();
      }
    }
  }

  return braceStack[braceStack.length - 1] ?? null;
}

/**
 * Loại bỏ các tiền tố thô như "Syntax error: " hoặc "Lexer error: "
 */
export function cleanMessage(raw: string): string {
  return raw
    .replace(/^Syntax error:\s*/i, '')
    .replace(/^Lexer error:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatLexerMessage(
  err: { message: string; offset?: number },
  fileContent: string,
): string {
  const offset = err.offset;
  if (
    typeof offset === 'number' &&
    Number.isFinite(offset) &&
    offset >= 0 &&
    offset < fileContent.length
  ) {
    const codePoint = fileContent.codePointAt(offset);
    if (codePoint !== undefined) {
      const ch = String.fromCodePoint(codePoint);
      if (CURLY_QUOTES.has(ch)) {
        return 'Curly quotes are not supported. Use straight quotes (") instead.';
      }
      if (ch === '"') {
        return 'Missing closing quote (") on this line.';
      }
      if (UNICODE_LETTER_REGEX.test(ch)) {
        return `Unexpected letter '${ch}'. Put text in double quotes. Names can only use unaccented letters, numbers and '_'.`;
      }
      return `Unexpected character '${ch}'.`;
    }
  }
  return cleanMessage(err.message);
}

/**
 * Định dạng lỗi từ tầng Lexer thành CompileError thân thiện
 */
export function formatLexerError(
  err: { message: string; line?: number; column?: number; offset?: number; length?: number },
  fileContent: string,
  fileId: string,
): CompileError {
  const line = typeof err.line === 'number' && Number.isFinite(err.line) ? err.line : 1;
  const col = typeof err.column === 'number' && Number.isFinite(err.column) ? err.column : 1;
  const endLine = line;
  const endCol =
    typeof err.length === 'number' && Number.isFinite(err.length) ? col + err.length : undefined;

  return {
    code: VNS_ERROR_CODES.ERR_SYNTAX_GENERIC,
    message: formatLexerMessage(err, fileContent),
    rawMessage: err.message,
    loc: {
      fileId,
      line,
      col,
      endLine,
      endCol,
    },
  };
}

/**
 * Định dạng lỗi từ Chevrotain Parser thành thông điệp tiếng Anh rõ ràng kèm mã lỗi chuẩn
 */
export function formatParserError(
  err: IRecognitionException,
  fileContent: string,
  fileId: string,
  tokens?: ReadonlyArray<IToken>,
): CompileError {
  const lines = fileContent.split('\n');
  const tokenList = tokens ?? VNSLexer.tokenize(fileContent).tokens;
  const prevToken = findPreviousToken(err.token, tokenList);

  const tokenLine = err.token?.startLine || 1;
  const tokenCol = err.token?.startColumn || 1;
  const tokenEndLine = err.token?.endLine ?? tokenLine;
  const tokenEndCol =
    typeof err.token?.endColumn === 'number'
      ? err.token.endColumn + 1
      : typeof err.token?.image === 'string' && err.token.image.length > 0
        ? tokenCol + err.token.image.length
        : undefined;

  // 1. Kiểm tra thiếu chuỗi thoại sau dấu hai chấm (TC-FE-01)
  const missingDialogue = checkMissingDialogue(err.token, prevToken, lines, err.message, fileId);
  if (missingDialogue) {
    return missingDialogue;
  }

  // 2. Kiểm tra thiếu tên scene sau từ khóa 'scene' (TC-FE-02)
  const missingSceneName = checkMissingSceneName(err.token, prevToken, lines, err.message, fileId);
  if (missingSceneName) {
    return missingSceneName;
  }

  // 3. Kiểm tra khối chưa đóng ngoặc nhọn '}' (TC-FE-03, TC-FE-07, TC-FE-09)
  const unclosed = findUnclosedBrace(fileContent, tokenList);
  if (unclosed && tokenLine >= unclosed.line) {
    return {
      code: VNS_ERROR_CODES.ERR_SYNTAX_UNCLOSED_BRACE,
      message: `Missing closing brace '}' for block starting on line ${unclosed.line}.`,
      rawMessage: err.message,
      loc: {
        fileId,
        line: unclosed.line,
        col: unclosed.col,
        endLine: unclosed.line,
        endCol: unclosed.col + 1,
      },
    };
  }

  // 4. Bảng chuyển đổi thông báo thân thiện (a -> i)
  return {
    code: VNS_ERROR_CODES.ERR_SYNTAX_GENERIC,
    message: formatParserTableMessage(err, err.token, prevToken),
    rawMessage: err.message,
    loc: {
      fileId,
      line: Number.isFinite(tokenLine) ? tokenLine : 1,
      col: Number.isFinite(tokenCol) ? tokenCol : 1,
      endLine: Number.isFinite(tokenEndLine) ? tokenEndLine : undefined,
      endCol: Number.isFinite(tokenEndCol) ? tokenEndCol : undefined,
    },
  };
}
