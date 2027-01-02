// ==========================================
// VNS ERROR FORMATTER & DIAGNOSTIC CODES
// Tuân thủ Zero-Trust & Clean Plain English Error Reporting
// ==========================================

import type { IRecognitionException, IToken, TokenType } from 'chevrotain';
import { EOF, tokenMatcher } from 'chevrotain';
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
  Play,
  Stop,
  Choice,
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
const MISSING_CLOSING_QUOTE_MESSAGE = 'Missing closing quote (") on this line.';

// Ký tự hợp lệ ngay sau nháy đóng của chuỗi một nháy nhiều dòng
const MULTILINE_STRING_FOLLOW_CHARS: ReadonlySet<string> = new Set([
  ' ',
  '\t',
  '\r',
  '\n',
  ')',
  ',',
  ':',
  ';',
  '}',
  '#',
]);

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
  Play,
  Stop,
]);

const CHOICE_BODY_RULES: ReadonlySet<string> = new Set([
  'choiceStatement',
  'choiceOption',
  'choiceDirectOption',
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

// Cố ý không có choiceStatement/choiceOption vì thân choice không chứa câu lệnh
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
 * Lấy dòng hữu hạn của token (trả về undefined với EOF hoặc token không có dòng).
 */
export function getFiniteTokenLine(token: IToken | undefined): number | undefined {
  if (isEofToken(token) || !token) {
    return undefined;
  }
  return typeof token.startLine === 'number' && Number.isFinite(token.startLine)
    ? token.startLine
    : undefined;
}

/**
 * Tìm token StringLiteral đầu tiên nghi thiếu nháy đóng: chuỗi một nháy trải nhiều dòng
 * và ký tự ngay sau nháy đóng không thuộc nhóm kết thúc chuỗi hợp lệ.
 */
export function findUnclosedStringToken(
  fileContent: string,
  tokens: ReadonlyArray<IToken>,
): IToken | undefined {
  for (const token of tokens) {
    if (token.tokenType !== StringLiteral || token.image.startsWith('"""')) {
      continue;
    }
    const startLine = token.startLine;
    const endLine = token.endLine;
    if (
      typeof startLine !== 'number' ||
      typeof endLine !== 'number' ||
      !Number.isFinite(startLine) ||
      !Number.isFinite(endLine) ||
      endLine <= startLine ||
      typeof token.startOffset !== 'number' ||
      !Number.isFinite(token.startOffset)
    ) {
      continue;
    }
    const afterOffset = token.startOffset + token.image.length;
    if (afterOffset >= fileContent.length) {
      continue;
    }
    const nextChar = fileContent[afterOffset];
    if (nextChar !== undefined && !MULTILINE_STRING_FOLLOW_CHARS.has(nextChar)) {
      return token;
    }
  }
  return undefined;
}

function getTokenPosition(token: IToken): { line: number; col: number } {
  const line =
    typeof token.startLine === 'number' && Number.isFinite(token.startLine) ? token.startLine : 1;
  const col =
    typeof token.startColumn === 'number' && Number.isFinite(token.startColumn)
      ? token.startColumn
      : 1;
  return { line, col };
}

function buildKeywordLoc(token: IToken, fileId: string): NonNullable<CompileError['loc']> {
  const { line, col } = getTokenPosition(token);
  return {
    fileId,
    line,
    col,
    endLine: line,
    endCol: col + token.image.length,
  };
}

/**
 * Tạo lỗi thiếu nháy đóng tại vị trí mở nháy của token StringLiteral nghi ngờ.
 */
export function formatUnclosedStringError(
  token: IToken,
  rawMessage: string,
  fileId: string,
): CompileError {
  const { line, col } = getTokenPosition(token);
  return {
    code: VNS_ERROR_CODES.ERR_SYNTAX_GENERIC,
    message: MISSING_CLOSING_QUOTE_MESSAGE,
    rawMessage,
    loc: {
      fileId,
      line,
      col,
      endLine: line,
      endCol: col + 1,
    },
  };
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

interface TokenNeighbors {
  prevPrev: IToken | undefined;
  prev: IToken | undefined;
  next: IToken | undefined;
}

function getTokenNeighbors(
  token: IToken | undefined,
  tokens: ReadonlyArray<IToken>,
): TokenNeighbors {
  if (tokens.length === 0) {
    return { prevPrev: undefined, prev: undefined, next: undefined };
  }
  if (isEofToken(token)) {
    const lastIdx = tokens.length - 1;
    return {
      prevPrev: lastIdx > 0 ? tokens[lastIdx - 1] : undefined,
      prev: tokens[lastIdx],
      next: undefined,
    };
  }
  const targetOffset = token?.startOffset;
  if (typeof targetOffset !== 'number' || !Number.isFinite(targetOffset)) {
    return { prevPrev: undefined, prev: undefined, next: undefined };
  }
  for (let i = 0; i < tokens.length; i++) {
    const current = tokens[i];
    if (current && current.startOffset >= targetOffset) {
      return {
        prevPrev: i > 1 ? tokens[i - 2] : undefined,
        prev: i > 0 ? tokens[i - 1] : undefined,
        next: current.startOffset === targetOffset ? tokens[i + 1] : current,
      };
    }
  }
  const lastIdx = tokens.length - 1;
  return {
    prevPrev: lastIdx > 0 ? tokens[lastIdx - 1] : undefined,
    prev: tokens[lastIdx],
    next: undefined,
  };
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

function isLineTrailingColonFollowedByString(
  tokens: ReadonlyArray<IToken>,
  lineNumber: number,
): boolean {
  let lastIndexOnLine = -1;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t && t.startLine === lineNumber) {
      lastIndexOnLine = i;
    } else if (t && typeof t.startLine === 'number' && t.startLine > lineNumber) {
      break;
    }
  }
  if (lastIndexOnLine < 0 || tokens[lastIndexOnLine]?.tokenType !== Colon) {
    return false;
  }
  return tokens[lastIndexOnLine + 1]?.tokenType === StringLiteral;
}

function checkMissingDialogue(
  token: IToken | undefined,
  prevToken: IToken | undefined,
  lines: ReadonlyArray<string>,
  tokens: ReadonlyArray<IToken>,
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
    if (
      typeof currLine === 'number' &&
      Number.isFinite(currLine) &&
      !isLineTrailingColonFollowedByString(tokens, currLine)
    ) {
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

function isReservedWordToken(token: IToken | undefined): boolean {
  if (!token || isEofToken(token)) {
    return false;
  }
  return (
    WORD_TOKEN_REGEX.test(token.image) &&
    !tokenMatcher(token, Identifier) &&
    token.tokenType !== AlphanumericIdentifier &&
    token.tokenType !== DotIdentifier
  );
}

// Dòng c: từ khóa đứng ở chỗ cần tên sau lệnh nhận tên (hoặc sau tên kênh của play)
function isReservedWordAsName(
  token: IToken | undefined,
  prevToken: IToken | undefined,
  prevPrevToken: IToken | undefined,
): boolean {
  if (!isReservedWordToken(token) || !prevToken || !isSameLineAsPrev(token, prevToken)) {
    return false;
  }
  if (NAME_PREDECESSOR_TYPES.has(prevToken.tokenType)) {
    return true;
  }
  return (
    prevPrevToken?.tokenType === Play &&
    tokenMatcher(prevToken, Identifier) &&
    isSameLineAsPrev(prevToken, prevPrevToken)
  );
}

// Từ khóa dùng làm tên người nói trước dấu ':' ở đầu câu lệnh (không áp dụng trong thân choice)
function checkReservedSpeakerName(
  err: IRecognitionException,
  token: IToken | undefined,
  neighbors: TokenNeighbors,
  rawMessage: string,
  fileId: string,
): CompileError | null {
  const stack = err.context?.ruleStack ?? [];
  // Xét cả ngăn xếp: điều kiện của `if` trong choice nằm sâu hơn một rule
  const inChoiceBody = stack.some(rule => CHOICE_BODY_RULES.has(rule));

  let speakerToken: IToken | undefined;
  if (
    token?.tokenType === Colon &&
    isReservedWordToken(neighbors.prev) &&
    isAtStatementStart(neighbors.prev, neighbors.prevPrev) &&
    // 'choice: "..."' bị parser tiêu thụ 'choice' trước '{', không phải đang ở trong thân choice
    (!inChoiceBody || neighbors.prev?.tokenType === Choice)
  ) {
    speakerToken = neighbors.prev;
  } else if (
    !inChoiceBody &&
    isReservedWordToken(token) &&
    isAtStatementStart(token, neighbors.prev) &&
    neighbors.next?.tokenType === Colon &&
    // Chỉ bắt dạng (ii) khi parser thật sự đang chờ đầu câu lệnh, tránh nhận nhầm đối số/tên lệnh
    isParserExpectingStatementStart(err)
  ) {
    speakerToken = token;
  }

  if (!speakerToken) {
    return null;
  }

  return {
    code: VNS_ERROR_CODES.ERR_SYNTAX_GENERIC,
    message: `'${speakerToken.image}' is a reserved word. Put it in double quotes to use it as a character name.`,
    rawMessage,
    loc: buildKeywordLoc(speakerToken, fileId),
  };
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

// Kiểm tra parser đang chờ đầu câu lệnh (hoặc dấu '}' kết thúc khối) tại vị trí lỗi
function isParserExpectingStatementStart(err: IRecognitionException): boolean {
  const stack = err.context?.ruleStack ?? [];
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
  return isParserExpectingStatementStart(err);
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

function formatOutsideSceneMessage(token: IToken): string {
  if (token.tokenType === RCurly) {
    return "Extra '}'. Remove it, or check that every '{' above has a matching '}'.";
  }
  return `${formatFoundToken(token)} must be inside a scene. Move it between the '{' and '}' of a scene.`;
}

function formatParserTableMessage(
  err: IRecognitionException,
  token: IToken | undefined,
  neighbors: TokenNeighbors,
): string {
  const { prev: prevToken, prevPrev: prevPrevToken } = neighbors;

  // c: từ khóa đứng ở chỗ cần tên
  if (isReservedWordAsName(token, prevToken, prevPrevToken) && token) {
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
        return MISSING_CLOSING_QUOTE_MESSAGE;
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

export interface FormatParserErrorOptions {
  skipUnclosedBrace?: boolean;
}

/**
 * Định dạng lỗi từ Chevrotain Parser thành thông điệp tiếng Anh rõ ràng kèm mã lỗi chuẩn
 */
export function formatParserError(
  err: IRecognitionException,
  fileContent: string,
  fileId: string,
  tokens?: ReadonlyArray<IToken>,
  options?: FormatParserErrorOptions,
): CompileError {
  const lines = fileContent.split('\n');
  const tokenList = tokens ?? VNSLexer.tokenize(fileContent).tokens;
  const neighbors = getTokenNeighbors(err.token, tokenList);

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
  const missingDialogue = checkMissingDialogue(
    err.token,
    neighbors.prev,
    lines,
    tokenList,
    err.message,
    fileId,
  );
  if (missingDialogue) {
    return missingDialogue;
  }

  // 2. Kiểm tra thiếu tên scene sau từ khóa 'scene' (TC-FE-02)
  const missingSceneName = checkMissingSceneName(
    err.token,
    neighbors.prev,
    lines,
    err.message,
    fileId,
  );
  if (missingSceneName) {
    return missingSceneName;
  }

  // 3. Kiểm tra khối chưa đóng ngoặc nhọn '}' (TC-FE-03, TC-FE-07, TC-FE-09, AC-18)
  if (!options?.skipUnclosedBrace) {
    const unclosed = findUnclosedBrace(fileContent, tokenList);
    // Token EOF có startLine là NaN nên cần coi đứng sau mọi dòng
    if (unclosed && (isEofToken(err.token) || tokenLine >= unclosed.line)) {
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
  }

  const defaultLoc: CompileError['loc'] = {
    fileId,
    line: Number.isFinite(tokenLine) ? tokenLine : 1,
    col: Number.isFinite(tokenCol) ? tokenCol : 1,
    endLine: Number.isFinite(tokenEndLine) ? tokenEndLine : undefined,
    endCol: Number.isFinite(tokenEndCol) ? tokenEndCol : undefined,
  };

  // 4. Bảng chuyển đổi thông báo thân thiện (a -> i)
  if (isOutsideSceneError(err) && err.token) {
    return {
      code: VNS_ERROR_CODES.ERR_SYNTAX_GENERIC,
      message: formatOutsideSceneMessage(err.token),
      rawMessage: err.message,
      loc: defaultLoc,
    };
  }

  const reservedSpeaker = checkReservedSpeakerName(err, err.token, neighbors, err.message, fileId);
  if (reservedSpeaker) {
    return reservedSpeaker;
  }

  return {
    code: VNS_ERROR_CODES.ERR_SYNTAX_GENERIC,
    message: formatParserTableMessage(err, err.token, neighbors),
    rawMessage: err.message,
    loc: defaultLoc,
  };
}
