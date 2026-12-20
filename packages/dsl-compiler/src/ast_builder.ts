/* eslint-disable @typescript-eslint/no-explicit-any */
// ==========================================
// BỘ CHUYỂN ĐỔI CST SANG AST (AST BUILDER - CHEVROTAIN VISITOR)
// ==========================================

import type { IToken } from 'chevrotain';
import type {
  ProgramAST,
  SceneASTNode,
  StatementAST,
  DialogueStatement,
  BackgroundStatement,
  ShowStatement,
  HideStatement,
  HideDialogueStatement,
  InspectStatement,
  PlayStatement,
  StopStatement,
  ChoiceStatement,
  ChoiceOption,
  GotoStatement,
  CallStatement,
  ReturnStatement,
  EndStatement,
  WaitStatement,
  PauseStatement,
  InputStatement,
  WhileStatement,
  IfStatement,
  VarDefineStatement,
  VarAssignStatement,
  SourceLocation,
  NamedPosition,
} from '@vn-engine/shared-types';
import { parserInstance } from './parser';
import { parseExpression } from './expression';

const BaseVNSVisitor = parserInstance.getBaseCstVisitorConstructor();

function unescapeString(str: string): string {
  return str.replace(/\\(\\|"|n|r|t)/g, (_, esc) => {
    switch (esc) {
      case '\\':
        return '\\';
      case '"':
        return '"';
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      default:
        return esc;
    }
  });
}

export function cleanString(raw: string): string {
  if (raw.startsWith('"""') && raw.endsWith('"""') && raw.length >= 6) {
    let content = raw.slice(3, -3);
    if (content.startsWith('\r\n')) {
      content = content.slice(2);
    } else if (content.startsWith('\n')) {
      content = content.slice(1);
    }
    if (content.endsWith('\r\n')) {
      content = content.slice(0, -2);
    } else if (content.endsWith('\n')) {
      content = content.slice(0, -1);
    }
    return unescapeString(content);
  }
  if (raw.startsWith('"') && raw.endsWith('"')) {
    return unescapeString(raw.slice(1, -1));
  }
  return raw;
}

export function parseDurationSeconds(val: string): number {
  if (val.endsWith('s')) {
    return parseFloat(val.slice(0, -1));
  }
  return parseFloat(val);
}

export function extractLocation(
  token?: IToken,
  fileId: string = 'main.vns',
): SourceLocation | undefined {
  if (!token) return undefined;
  const line = Number.isFinite(token.startLine) ? (token.startLine as number) : 1;
  const col = Number.isFinite(token.startColumn) ? (token.startColumn as number) : 1;
  const endLine = Number.isFinite(token.endLine) ? (token.endLine as number) : line;
  const endCol = Number.isFinite(token.endColumn)
    ? (token.endColumn as number) + 1
    : col + (token.image ? token.image.length : 1);
  return {
    fileId,
    line,
    col,
    endLine,
    endCol,
  };
}

/** Trả về vùng vị trí từ đầu `startToken` tới hết `endToken` (hoặc `startToken` nếu không có `endToken`). */
function extractSpanLocation(
  startToken?: IToken,
  endToken?: IToken,
  fileId: string = 'main.vns',
): SourceLocation | undefined {
  const startLoc = extractLocation(startToken, fileId);
  if (!startLoc) return undefined;
  if (!endToken || endToken === startToken) return startLoc;
  const endLoc = extractLocation(endToken, fileId);
  if (!endLoc) return startLoc;
  return {
    fileId,
    line: startLoc.line,
    col: startLoc.col,
    endLine: endLoc.endLine,
    endCol: endLoc.endCol,
  };
}

export function tokensToString(tokens: IToken[]): string {
  return tokens.map(t => t.image).join(' ');
}

export class VNSAstBuilder extends BaseVNSVisitor {
  private currentFileId: string;
  private readonly tolerant: boolean;

  constructor(fileId: string = 'main.vns', options?: { tolerant?: boolean }) {
    super();
    this.currentFileId = fileId;
    this.tolerant = options?.tolerant ?? false;
    this.validateVisitor();
  }

  public setFileId(fileId: string) {
    this.currentFileId = fileId;
  }

  /**
   * Visit một CST node đơn lẻ; khi `tolerant` bật thì nuốt lỗi của node hỏng để giữ phần còn lại.
   */
  private visitNodeTolerant<T>(cstNode: any): T | undefined {
    if (!this.tolerant) {
      return this.visit(cstNode) as T;
    }
    try {
      return this.visit(cstNode) as T;
    } catch {
      return undefined;
    }
  }

  /**
   * Gom danh sách statement từ CST; ở chế độ `tolerant`, bỏ qua statement ném lỗi.
   */
  private visitStatementList(cstNodes: any[] | undefined): StatementAST[] {
    const statements: StatementAST[] = [];
    if (!cstNodes) return statements;
    for (const stmtCst of cstNodes) {
      const stmt = this.visitNodeTolerant<StatementAST>(stmtCst);
      if (stmt) {
        statements.push(stmt);
      }
    }
    return statements;
  }

  variableIdentifier(ctx: any): IToken {
    const firstKey = Object.keys(ctx)[0];
    return ctx[firstKey!][0];
  }

  sceneTarget(ctx: any): { targetScene: string; token: IToken } {
    if (ctx.DotIdentifier && !ctx.Identifier && !ctx.NumberLiteral && !ctx.AlphanumericIdentifier) {
      return { targetScene: ctx.DotIdentifier[0].image, token: ctx.DotIdentifier[0] };
    }
    const baseToken =
      ctx.Identifier?.[0] ?? ctx.NumberLiteral?.[0] ?? ctx.AlphanumericIdentifier?.[0];
    let name = baseToken.image;
    if (ctx.DotIdentifier) {
      name += ctx.DotIdentifier[0].image;
    }
    return { targetScene: name, token: baseToken };
  }

  program(ctx: any): ProgramAST {
    const topLevelStatements = this.visitStatementList(ctx.varDefineStatement);
    const scenes: SceneASTNode[] = [];
    if (ctx.sceneDeclaration) {
      for (const sceneCst of ctx.sceneDeclaration) {
        scenes.push(this.visit(sceneCst));
      }
    }
    return {
      type: 'Program',
      topLevelStatements: topLevelStatements.length > 0 ? topLevelStatements : undefined,
      scenes,
    };
  }

  sceneDeclaration(ctx: any): SceneASTNode {
    const nameToken =
      ctx.Identifier?.[0] ??
      ctx.DotIdentifier?.[0] ??
      ctx.NumberLiteral?.[0] ??
      ctx.AlphanumericIdentifier?.[0];
    const uiScreenId = ctx.StringLiteral ? cleanString(ctx.StringLiteral[0].image) : undefined;
    const body = this.visitStatementList(ctx.statement);

    return {
      type: 'Scene',
      name: nameToken.image,
      uiScreenId,
      body,
      loc: extractLocation(nameToken, this.currentFileId),
    };
  }

  subSceneStatement(ctx: any): SceneASTNode {
    const nameToken = ctx.DotIdentifier[0];
    const uiScreenId = ctx.StringLiteral ? cleanString(ctx.StringLiteral[0].image) : undefined;
    const body = this.visitStatementList(ctx.statement);

    return {
      type: 'Scene',
      name: nameToken.image,
      uiScreenId,
      body,
      loc: extractLocation(nameToken, this.currentFileId),
    };
  }

  statement(ctx: any): StatementAST | SceneASTNode {
    if (ctx.subSceneStatement) return this.visit(ctx.subSceneStatement[0]);
    if (ctx.dialogueStatement) return this.visit(ctx.dialogueStatement[0]);
    if (ctx.backgroundStatement) return this.visit(ctx.backgroundStatement[0]);
    if (ctx.showStatement) return this.visit(ctx.showStatement[0]);
    if (ctx.hideStatement) return this.visit(ctx.hideStatement[0]);
    if (ctx.inspectStatement) return this.visit(ctx.inspectStatement[0]);
    if (ctx.playStatement) return this.visit(ctx.playStatement[0]);
    if (ctx.stopStatement) return this.visit(ctx.stopStatement[0]);
    if (ctx.choiceStatement) return this.visit(ctx.choiceStatement[0]);
    if (ctx.gotoStatement) return this.visit(ctx.gotoStatement[0]);
    if (ctx.callStatement) return this.visit(ctx.callStatement[0]);
    if (ctx.returnStatement) return this.visit(ctx.returnStatement[0]);
    if (ctx.endStatement) return this.visit(ctx.endStatement[0]);
    if (ctx.waitStatement) return this.visit(ctx.waitStatement[0]);
    if (ctx.pauseStatement) return this.visit(ctx.pauseStatement[0]);
    if (ctx.inputStatement) return this.visit(ctx.inputStatement[0]);
    if (ctx.whileStatement) return this.visit(ctx.whileStatement[0]);
    if (ctx.ifStatement) return this.visit(ctx.ifStatement[0]);
    if (ctx.varDefineStatement) return this.visit(ctx.varDefineStatement[0]);
    if (ctx.varAssignStatement) return this.visit(ctx.varAssignStatement[0]);

    throw new Error('Unknown statement type');
  }

  dialogueStatement(ctx: any): DialogueStatement {
    let speaker: string | null = null;
    let locToken: IToken | undefined;

    if (ctx.character) {
      const charNode = ctx.character[0];
      const charToken = charNode.image ? charNode : this.visit(charNode);
      locToken = charToken;
      const name = charToken.image;
      speaker = name === 'narrator' ? null : name;
    } else if (ctx.speaker) {
      locToken = ctx.speaker[0];
      speaker = cleanString(ctx.speaker[0].image);
    }

    const textToken = ctx.text?.[0] ?? ctx.StringLiteral?.[ctx.StringLiteral.length - 1];
    if (!locToken) {
      locToken = textToken;
    }

    const text = textToken ? cleanString(textToken.image) : '';

    return {
      type: 'DialogueStatement',
      speaker,
      character: speaker,
      text,
      loc: extractLocation(locToken, this.currentFileId),
    };
  }

  backgroundStatement(ctx: any): BackgroundStatement {
    const assetToken = ctx.Identifier[0];
    let transition: string | undefined;
    if (ctx.StringLiteral) {
      transition = cleanString(ctx.StringLiteral[0].image);
    }
    let x: number | undefined;
    let y: number | undefined;
    let offsetX: number | undefined;
    let offsetY: number | undefined;
    let scale: number | undefined;
    let scaleX: number | undefined;
    let scaleY: number | undefined;
    let rotate: number | undefined;
    let flipX: boolean | undefined;
    let flipY: boolean | undefined;
    let alpha: number | undefined;
    let easing: string | undefined;
    let duration: number | undefined;

    if (ctx.showArgument) {
      for (const argCst of ctx.showArgument) {
        const argRes = this.visit(argCst);
        if (argRes.x !== undefined) x = argRes.x;
        if (argRes.y !== undefined) y = argRes.y;
        if (argRes.offsetX !== undefined) offsetX = argRes.offsetX;
        if (argRes.offsetY !== undefined) offsetY = argRes.offsetY;
        if (argRes.scale !== undefined) scale = argRes.scale;
        if (argRes.scaleX !== undefined) scaleX = argRes.scaleX;
        if (argRes.scaleY !== undefined) scaleY = argRes.scaleY;
        if (argRes.rotate !== undefined) rotate = argRes.rotate;
        if (argRes.flipX !== undefined) flipX = argRes.flipX;
        if (argRes.flipY !== undefined) flipY = argRes.flipY;
        if (argRes.alpha !== undefined) alpha = argRes.alpha;
        if (argRes.transition !== undefined) transition = argRes.transition;
        if (argRes.easing !== undefined) easing = argRes.easing;
        if (argRes.duration !== undefined) duration = argRes.duration;
      }
    }

    const assetLoc = extractLocation(assetToken, this.currentFileId);
    return {
      type: 'BackgroundStatement',
      assetId: assetToken.image,
      assetLoc,
      transition,
      x,
      y,
      offsetX,
      offsetY,
      scale,
      scaleX,
      scaleY,
      rotate,
      flipX,
      flipY,
      alpha,
      easing,
      duration,
      loc: assetLoc,
    };
  }

  showStatement(ctx: any): ShowStatement {
    const charNode = ctx.character?.[0] ?? ctx.variableIdentifier?.[0] ?? ctx.Identifier?.[0];
    const charToken = charNode.image ? charNode : this.visit(charNode);
    const targetId = charToken.image;
    let variant = '';
    let endToken: IToken | undefined;
    if (ctx.DotIdentifier) {
      const dotToken: IToken = ctx.DotIdentifier[0];
      endToken = dotToken;
      variant = dotToken.image.slice(1);
    } else if (ctx.sprite) {
      const spriteNode = ctx.sprite[0];
      const spriteToken: IToken = spriteNode.image ? spriteNode : this.visit(spriteNode);
      endToken = spriteToken;
      variant = spriteToken.image;
    } else if (ctx.Identifier && ctx.Identifier[1]) {
      const idToken: IToken = ctx.Identifier[1];
      endToken = idToken;
      variant = idToken.image;
    }
    let anchorX: number | undefined;
    let anchorY: number | undefined;
    let position: NamedPosition | undefined;
    let x: number | undefined;
    let y: number | undefined;
    let offsetX: number | undefined;
    let offsetY: number | undefined;
    let scale: number | undefined;
    let scaleX: number | undefined;
    let scaleY: number | undefined;
    let rotate: number | undefined;
    let flipX: boolean | undefined;
    let flipY: boolean | undefined;
    let alpha: number | undefined;
    let transition: string | undefined;
    let easing: string | undefined;
    let duration: number | undefined;

    if (ctx.showArgument) {
      for (const argCst of ctx.showArgument) {
        const argRes = this.visit(argCst);
        if (argRes.anchorX !== undefined) anchorX = argRes.anchorX;
        if (argRes.anchorY !== undefined) anchorY = argRes.anchorY;
        if (argRes.position !== undefined) position = argRes.position;
        if (argRes.x !== undefined) x = argRes.x;
        if (argRes.y !== undefined) y = argRes.y;
        if (argRes.offsetX !== undefined) offsetX = argRes.offsetX;
        if (argRes.offsetY !== undefined) offsetY = argRes.offsetY;
        if (argRes.scale !== undefined) scale = argRes.scale;
        if (argRes.scaleX !== undefined) scaleX = argRes.scaleX;
        if (argRes.scaleY !== undefined) scaleY = argRes.scaleY;
        if (argRes.rotate !== undefined) rotate = argRes.rotate;
        if (argRes.flipX !== undefined) flipX = argRes.flipX;
        if (argRes.flipY !== undefined) flipY = argRes.flipY;
        if (argRes.alpha !== undefined) alpha = argRes.alpha;
        if (argRes.transition !== undefined) transition = argRes.transition;
        if (argRes.easing !== undefined) easing = argRes.easing;
        if (argRes.duration !== undefined) duration = argRes.duration;
      }
    }

    return {
      type: 'ShowStatement',
      targetId,
      variant,
      assetLoc: extractSpanLocation(charToken, endToken, this.currentFileId),
      anchorX,
      anchorY,
      position,
      x,
      y,
      offsetX,
      offsetY,
      scale,
      scaleX,
      scaleY,
      rotate,
      flipX,
      flipY,
      alpha,
      transition,
      easing,
      duration,
      loc: extractLocation(charToken, this.currentFileId),
    };
  }

  signedNumber(ctx: any): number {
    const isNegative = Boolean(ctx.Minus);
    const num = parseFloat(ctx.NumberLiteral[0].image);
    return isNegative ? -num : num;
  }

  booleanLiteral(ctx: any): boolean {
    return Boolean(ctx.True);
  }

  showArgument(ctx: any): any {
    if (ctx.Position) {
      return { position: cleanString(ctx.StringLiteral[0].image) as NamedPosition };
    }
    if (ctx.CoordX) {
      return { x: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.CoordY) {
      return { y: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.OffsetX) {
      return { offsetX: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.OffsetY) {
      return { offsetY: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.Scale) {
      return { scale: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.ScaleX) {
      return { scaleX: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.ScaleY) {
      return { scaleY: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.Rotate) {
      return { rotate: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.FlipX) {
      return { flipX: this.visit(ctx.booleanLiteral[0]) };
    }
    if (ctx.FlipY) {
      return { flipY: this.visit(ctx.booleanLiteral[0]) };
    }
    if (ctx.Alpha) {
      return { alpha: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.Transition) {
      return { transition: cleanString(ctx.StringLiteral[0].image) };
    }
    if (ctx.Easing) {
      return { easing: cleanString(ctx.StringLiteral[0].image) };
    }
    if (ctx.AnchorX) {
      return { anchorX: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.AnchorY) {
      return { anchorY: this.visit(ctx.signedNumber[0]) };
    }
    if (ctx.Duration) {
      if (ctx.DurationLiteral) {
        return { duration: parseDurationSeconds(ctx.DurationLiteral[0].image) };
      }
      if (ctx.signedNumber) {
        return { duration: this.visit(ctx.signedNumber[0]) };
      }
      if (ctx.NumberLiteral) {
        return { duration: parseFloat(ctx.NumberLiteral[0].image) };
      }
    }
    return {};
  }

  hideStatement(ctx: any): HideStatement | HideDialogueStatement {
    if (ctx.Dialogue) {
      const dialogueToken = ctx.Dialogue[0];
      return {
        type: 'HideDialogueStatement',
        loc: extractLocation(dialogueToken, this.currentFileId),
      };
    }
    const charNode = ctx.character?.[0] ?? ctx.variableIdentifier?.[0] ?? ctx.Identifier?.[0];
    const charToken = charNode.image ? charNode : this.visit(charNode);
    if (charToken.image.toLowerCase() === 'dialogue') {
      return {
        type: 'HideDialogueStatement',
        loc: extractLocation(charToken, this.currentFileId),
      };
    }
    const loc = extractLocation(charToken, this.currentFileId);
    return {
      type: 'HideStatement',
      targetId: charToken.image,
      assetLoc: loc,
      loc,
    };
  }

  inspectStatement(ctx: any): InspectStatement {
    const assetToken = ctx.Identifier[0];
    let title: string | undefined;
    if (ctx.Title && ctx.StringLiteral) {
      title = cleanString(ctx.StringLiteral[0].image);
    }
    const body = this.visitStatementList(ctx.statement);
    const assetLoc = extractLocation(assetToken, this.currentFileId);
    return {
      type: 'InspectStatement',
      assetId: assetToken.image,
      assetLoc,
      title,
      body,
      loc: assetLoc,
    };
  }

  playStatement(ctx: any): PlayStatement {
    const channelToken = ctx.Identifier[0];
    const assetToken: IToken | undefined = ctx.Identifier[1];
    let volume: number | undefined;
    let loop: boolean | undefined;
    let fadeIn: number | undefined;
    let intro: string | undefined;
    let introLoc: SourceLocation | undefined;

    if (ctx.playArgument) {
      for (const argCst of ctx.playArgument) {
        const argRes = this.visit(argCst);
        if (argRes.volume !== undefined) volume = argRes.volume;
        if (argRes.loop !== undefined) loop = argRes.loop;
        if (argRes.fadeIn !== undefined) fadeIn = argRes.fadeIn;
        if (argRes.intro !== undefined) intro = argRes.intro;
        if (argRes.introLoc !== undefined) introLoc = argRes.introLoc;
      }
    }

    return {
      type: 'PlayStatement',
      channel: channelToken.image,
      assetId: assetToken ? assetToken.image : '',
      assetLoc: extractLocation(assetToken, this.currentFileId),
      intro,
      introLoc,
      volume,
      loop,
      fadeIn,
      loc: extractLocation(channelToken, this.currentFileId),
    };
  }

  playArgument(ctx: any): any {
    if (ctx.Volume) {
      return { volume: parseFloat(ctx.NumberLiteral[0].image) };
    }
    if (ctx.Loop) {
      return { loop: !!ctx.True };
    }
    if (ctx.FadeIn) {
      const token = ctx.DurationLiteral ? ctx.DurationLiteral[0] : ctx.NumberLiteral[0];
      return { fadeIn: parseDurationSeconds(token.image) };
    }
    if (ctx.Intro) {
      const introToken: IToken | undefined = ctx.Identifier?.[0];
      return {
        intro: introToken ? introToken.image : undefined,
        introLoc: extractLocation(introToken, this.currentFileId),
      };
    }
    return {};
  }

  stopStatement(ctx: any): StopStatement {
    const channelToken = ctx.Identifier[0];
    let fadeOut: number | undefined;

    if (ctx.FadeOut) {
      const token = ctx.DurationLiteral ? ctx.DurationLiteral[0] : ctx.NumberLiteral[0];
      fadeOut = parseDurationSeconds(token.image);
    }

    return {
      type: 'StopStatement',
      channel: channelToken.image,
      fadeOut,
      loc: extractLocation(channelToken, this.currentFileId),
    };
  }

  gotoStatement(ctx: any): GotoStatement {
    const targetInfo = ctx.sceneTarget
      ? this.visit(ctx.sceneTarget[0])
      : {
          targetScene: (
            ctx.DotIdentifier?.[0] ??
            ctx.Identifier?.[0] ??
            ctx.NumberLiteral?.[0] ??
            ctx.AlphanumericIdentifier?.[0]
          ).image,
          token:
            ctx.DotIdentifier?.[0] ??
            ctx.Identifier?.[0] ??
            ctx.NumberLiteral?.[0] ??
            ctx.AlphanumericIdentifier?.[0],
        };
    return {
      type: 'GotoStatement',
      targetScene: targetInfo.targetScene,
      loc: extractLocation(targetInfo.token, this.currentFileId),
    };
  }

  callStatement(ctx: any): CallStatement {
    const targetInfo = ctx.sceneTarget
      ? this.visit(ctx.sceneTarget[0])
      : {
          targetScene: (
            ctx.DotIdentifier?.[0] ??
            ctx.Identifier?.[0] ??
            ctx.NumberLiteral?.[0] ??
            ctx.AlphanumericIdentifier?.[0]
          ).image,
          token:
            ctx.DotIdentifier?.[0] ??
            ctx.Identifier?.[0] ??
            ctx.NumberLiteral?.[0] ??
            ctx.AlphanumericIdentifier?.[0],
        };
    return {
      type: 'CallStatement',
      targetScene: targetInfo.targetScene,
      loc: extractLocation(targetInfo.token, this.currentFileId),
    };
  }

  returnStatement(ctx: any): ReturnStatement {
    return {
      type: 'ReturnStatement',
      loc: extractLocation(ctx.Return[0], this.currentFileId),
    };
  }

  endStatement(ctx: any): EndStatement {
    return {
      type: 'EndStatement',
      loc: extractLocation(ctx.End[0], this.currentFileId),
    };
  }

  waitStatement(ctx: any): WaitStatement {
    const token = ctx.DurationLiteral ? ctx.DurationLiteral[0] : ctx.NumberLiteral[0];
    return {
      type: 'WaitStatement',
      duration: parseDurationSeconds(token.image),
      loc: extractLocation(ctx.Wait[0], this.currentFileId),
    };
  }

  pauseStatement(ctx: any): PauseStatement {
    return {
      type: 'PauseStatement',
      loc: extractLocation(ctx.Pause[0], this.currentFileId),
    };
  }

  inputStatement(ctx: any): InputStatement {
    const varToken = ctx.variableIdentifier
      ? this.visit(ctx.variableIdentifier[0])
      : ctx.Identifier[0];
    const promptToken = ctx.StringLiteral?.[0];
    const prompt = promptToken ? cleanString(promptToken.image) : '';
    const node: InputStatement = {
      type: 'InputStatement',
      variable: varToken.image,
      prompt,
      loc: extractLocation(ctx.Input?.[0], this.currentFileId),
    };
    if (ctx.Default && ctx.StringLiteral?.[1]) {
      node.defaultValue = cleanString(ctx.StringLiteral[1].image);
    }
    return node;
  }

  choiceStatement(ctx: any): ChoiceStatement {
    const choices: ChoiceOption[] = [];
    const uiScreenId = ctx.StringLiteral ? cleanString(ctx.StringLiteral[0].image) : undefined;

    if (ctx.choiceOption) {
      for (const optCst of ctx.choiceOption) {
        const res = this.visitNodeTolerant<ChoiceOption | ChoiceOption[]>(optCst);
        if (Array.isArray(res)) {
          choices.push(...res);
        } else if (res) {
          choices.push(res);
        }
      }
    }

    return {
      type: 'ChoiceStatement',
      choices,
      uiScreenId,
      loc: extractLocation(ctx.Choice[0], this.currentFileId),
    };
  }

  choiceOption(ctx: any): ChoiceOption | ChoiceOption[] {
    let condition: any = undefined;
    if (ctx.If && ctx.condition) {
      const exprStr = this.visit(ctx.condition[0]);
      const loc = extractLocation(ctx.If[0], this.currentFileId);
      condition = parseExpression(exprStr, loc);
    }

    if (ctx.choiceDirectOption) {
      const results: ChoiceOption[] = [];
      for (const directCst of ctx.choiceDirectOption) {
        const direct = this.visitNodeTolerant<{
          text: string;
          action: 'goto' | 'call';
          targetScene: string;
          loc?: SourceLocation;
        }>(directCst);
        if (direct) {
          results.push({
            text: direct.text,
            action: direct.action,
            targetScene: direct.targetScene,
            condition,
            loc: direct.loc,
          });
        }
      }
      if (results.length === 0 && this.tolerant) {
        return [];
      }
      return results.length === 1 ? results[0]! : results;
    }
    throw new Error('Invalid choice option');
  }

  choiceDirectOption(ctx: any): {
    text: string;
    action: 'goto' | 'call';
    targetScene: string;
    loc?: SourceLocation;
  } {
    const textToken = ctx.StringLiteral[0];
    const targetInfo = ctx.sceneTarget
      ? this.visit(ctx.sceneTarget[0])
      : {
          targetScene: (
            ctx.DotIdentifier?.[0] ??
            ctx.Identifier?.[0] ??
            ctx.NumberLiteral?.[0] ??
            ctx.AlphanumericIdentifier?.[0]
          ).image,
          token:
            ctx.DotIdentifier?.[0] ??
            ctx.Identifier?.[0] ??
            ctx.NumberLiteral?.[0] ??
            ctx.AlphanumericIdentifier?.[0],
        };
    const action: 'goto' | 'call' = ctx.Call ? 'call' : 'goto';
    return {
      text: cleanString(textToken.image),
      action,
      targetScene: targetInfo.targetScene,
      loc: extractLocation(textToken, this.currentFileId),
    };
  }

  whileStatement(ctx: any): WhileStatement {
    const exprStr = this.visit(ctx.condition[0]);
    const whileToken = ctx.While[0];
    const loc = extractLocation(whileToken, this.currentFileId);
    const condition = parseExpression(exprStr, loc);

    const body = this.visitStatementList(ctx.statement);

    return {
      type: 'WhileStatement',
      condition,
      body,
      loc,
    };
  }

  ifStatement(ctx: any): IfStatement {
    const exprStr = this.visit(ctx.condition[0]);
    const ifToken = ctx.If[0];
    const loc = extractLocation(ifToken, this.currentFileId);
    const condition = parseExpression(exprStr, loc);

    const consequent = this.visitStatementList(ctx.consequent);

    let alternate: StatementAST[] | IfStatement | undefined;
    if (ctx.elseIf) {
      alternate = this.visitNodeTolerant<IfStatement>(ctx.elseIf[0]);
    } else if (ctx.alternate) {
      alternate = this.visitStatementList(ctx.alternate);
    }

    return {
      type: 'IfStatement',
      condition,
      consequent,
      alternate,
      loc,
    };
  }

  varDefineStatement(ctx: any): VarDefineStatement {
    const varToken = ctx.variableIdentifier
      ? this.visit(ctx.variableIdentifier[0])
      : ctx.Identifier[0];
    const exprStr = this.visit(ctx.value[0]);
    const loc = extractLocation(ctx.Define[0], this.currentFileId);
    const value = parseExpression(exprStr, loc);

    return {
      type: 'VarDefineStatement',
      variable: varToken.image,
      value,
      loc,
    };
  }

  varAssignStatement(ctx: any): VarAssignStatement {
    const varToken = ctx.variableIdentifier
      ? this.visit(ctx.variableIdentifier[0])
      : ctx.Identifier[0];
    const exprStr = this.visit(ctx.value[0]);
    const loc = extractLocation(varToken, this.currentFileId);
    const value = parseExpression(exprStr, loc);

    return {
      type: 'VarAssignStatement',
      variable: varToken.image,
      value,
      loc,
    };
  }

  expressionSequence(ctx: any): string {
    const tokens: IToken[] = [];
    if (ctx.expressionToken) {
      for (const tokCst of ctx.expressionToken) {
        const tok = this.visit(tokCst);
        if (tok) tokens.push(tok);
      }
    }
    return tokensToString(tokens);
  }

  expressionToken(ctx: any): IToken {
    // Trả về token đầu tiên trong children của expressionToken
    const firstKey = Object.keys(ctx)[0];
    return ctx[firstKey!][0];
  }
}
