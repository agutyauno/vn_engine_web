# DSL Compiler Core

## Overview

Multi-stage DSL compilation pipeline converting high-level Visual Novel Script (`.vns`) into AST and linear Bytecode IR instructions.

## Interface

- `Compiler`: Main pipeline coordinator (`compile(files, options)`, `compileString(content, fileName, options)`). `CompilerOptions.assets?: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>` enables asset reference checks; `CompilerOptions.resolveEntryScene?: (program: Instruction[]) => string | undefined` names the entry scene once bytecode exists (default: the first scene) for the scene ending checks; `CompilerOptions.requireExplicitSceneEndings?: boolean` (default off) turns every scene that can finish without `goto`, `end` or `return` into an `E_SCENE_NO_ENDING` error; `CompileResult.assetReferences?: AssetReference[]` is set whenever an AST was built (also when semantic or scene-structure errors occur). When lexer/parser errors are present, files with parser errors (but no lexer errors) still undergo a tolerant partial AST pass (`tolerant: true`, uncached) so safe diagnostics (`ERR_SEMANTIC_RESERVED_VAR_NAME`, `E_ASSET_WRONG_CATEGORY`, `W_ASSET_MISSING` with non-empty `targetId`) are reported alongside syntax errors, while `ast`, `assetReferences`, and `program` remain `undefined`
- `defaultCompiler`: Default singleton instance of `Compiler`
- `compile(files, options)`: Functional compilation entrypoint
- `compileString(content, fileName, options)`: Convenience single-string compilation helper
- `VNSLexer`: Chevrotain-based lexical analyzer tokenizing `.vns` source text
- `parserInstance`, `VNSParser`: Chevrotain CST parser defining language grammar
- `VNSAstBuilder(fileId?, options?)`: CST visitor converting concrete syntax tree into structured `ProgramAST`. Accepts optional `options?: { tolerant?: boolean }` (default `false`): when `true`, statement-level visitor errors drop only the failing statement and preserve the rest of the block; when `false`, visitor errors propagate normally
- `parseExpression(exprString, loc)`: jsep-based sandboxed expression parser
- `runMergePass(ast)`: Stage 0 pass resolving local sub-scenes (`.sub`) into flat canonical scenes and inheriting UI screens
- `resolveLocalSceneName(parentScene, localName)`: Helper resolving local dot-prefixed scene names
- `validateSceneStructure(ast)`: Semantic check enforcing 1-level sub-scene nesting (ADR-015)
- `validateSemantics(ast, options)`: Semantic validator checking declared variables (including `input` targets and `{var}` prompt interpolation), transitions, easings, dangling goto/call targets, and (when `options.assets` is given) asset references: missing id → `W_ASSET_MISSING` warning with `targetId` and `assetKind`, wrong category → `E_ASSET_WRONG_CATEGORY` error
- `CodeGenerator`, `generateBytecode(ast)`: Stage 5 emitter producing linear `Instruction[]` IR (including `INPUT` emitted from `input` statements)
- `scene_flow.ts` (internal, not exported from `index.ts`): `analyzeSceneFlow(program, { entryScene? })` returns per-scene flow (`runsOut`, `nextInFile`, `callOnly`, `hasEnd`, `reachableSources`); `checkSceneEndings(program, { requireExplicit, entryScene? })` returns `{ errors, warnings }` in scene order: `W_SCENE_RUNS_ON` and `W_SCENE_ENDS_AT_FILE_END` warnings, or only `E_SCENE_NO_ENDING` errors when `requireExplicit` is on; `buildRouteMap` uses `analyzeSceneFlow` too
- `extractScriptReferences(ast)` (`references.ts`): Collects scene targets and `AssetReference { assetId, kind: AssetReferenceKind, loc? }` from the AST; `kind` is `background` | `sprite` | `sprite-name` (`hide`) | `inspect` | `play-music` | `play-sound` | `play-voice` | `play-other` | `intro`, and `loc` spans the full key (e.g. all of `alice.happy`)
- `asset_id.ts` (ADR-029): `validateAssetId(id, category, existing, ignoreId?)` returns `AssetIdError` (`empty` | `invalid_segment` | `too_many_segments` | `non_sprite_has_variant` | `reserved_word` | `duplicate` | `sprite_conflict`); `parseAssetId(id)` → `{ sprite, variant? }`; `resolveDefaultSpriteId(sprite, assets)` (`<sprite>.default` → `<sprite>` → first variant in code-point order); `findShadowedSpriteIds(assets)` (bare `<sprite>` hidden by `<sprite>.default`); `expectedCategoriesFor(kind)`; `RESERVED_ASSET_WORDS` derived from the lexer tokens
- `formatLexerError`, `formatParserError`, `cleanMessage`, `VNS_ERROR_CODES`: User-friendly diagnostic formatter producing structured errors
- `formatVns(source, options)`: Automated code formatter for `.vns` scripts normalizing statement spacing (including `input <var> "<prompt>" [default: "<val>"]`) while preserving indentation, string contents, and trailing comments
- `createRouteGuide(program, targetIndex)`: Builds a bytecode route guide returning the minimum number of branch points (`CHOICE`, `CONDITIONAL_GOTO`, `LOOP_START`) from any `RoutePosition` to `targetIndex` (or `null` if unreachable)
- `indexProgramScenes`, `resolveTargetName`, `createReturnCostLookup` (`route_guide.ts`): Shared bytecode scene/label indexing, relative `.sub` target resolution, and memoized call-returnability lookup (`canSceneReturn`, and `getReturningScenes(sceneIndex, sceneName)` listing the scenes where a call to that scene returns, in bytecode order)
- `buildRouteMap(program, options?)`: Builds a scene-level `RouteMap` (`entryScene`, `nodes`, `edges` of kinds `goto` | `if` | `call` | `return` | `choice` | `next`, with `action: 'goto' | 'call'` on `choice` edges) from compiled `Instruction[]`, filtering edges to instructions reachable within each scene and computing node `hasEnd` and BFS `reachable` (ignoring `return` edges, and only traversing `next` edges from scenes reached via a non-call path: entry, `goto`, `if`, `next`, or `choice` with `action: 'goto'`). A `next` edge is only drawn to the scene right below in the same file, and never from a scene that is only called. There is one `return` edge per pair of returning scene and caller; when the returning scene is not the only called scene it stands for, the edge has `callees` (full names, call order) and the label `return (<display names>)`
- `findSceneAtLine(program, line, fileId?)`: Returns the name of the nearest `SCENE` preceding or at the instruction that `VisualNovelVM.jumpToLine` selects for `(line, fileId)`, or `null` if none matches

## Invariants

- Pure computation: No DOM or browser API dependencies. Runs identically in Node.js, Web Worker, or main thread.
- Zero-Trust expressions: Expressions are parsed strictly into safe AST (`Literal`, `Identifier`, `BinaryExpression`, `UnaryExpression`, `CallExpression`); no `eval` or dynamic code execution.
- Sub-scene nesting limit: Local sub-scenes (`.name`) are strictly limited to at most 1 level of nesting inside top-level global scenes (ADR-015).
- Reserved variable names: `__proto__`, `constructor`, `prototype` (exact, case-sensitive) used as a `define`/`~`/`input` target, in an expression, or in `{...}` interpolation produce `ERR_SEMANTIC_RESERVED_VAR_NAME` (`targetId` = the name) instead of `ERR_SEMANTIC_UNDEFINED_VAR`; such names are never added to `globals`/scene locals. The list is a local constant in `semantic.ts` (the compiler must not import `core-vm`); keep it identical to `core-vm`'s `isForbiddenVariableName`.
- `input` statement contract: Requires a pre-declared target variable (global or scene-local, validated by `validateSemantics`) and emits `INPUT` with resolved `scope` (`global` | `local`), raw `{var}` prompt for runtime interpolation, and optional literal `defaultValue`.
- Route guide & route map parity: `createRouteGuide`, `buildRouteMap`, and `findSceneAtLine` mirror `VisualNovelVM` control-flow, relative `.sub` resolution, call-returnability (`RETURN` or matching `SCENE_END`), and line-target selection semantics without importing `core-vm`. `buildRouteMap` tracks `if`/`else`/`while` nesting by `codegen.ts` label names (not positions) and assigns deterministic edge IDs `${from}|${kind}|${to}|${n}`.
- Scene endings (ADR-032): `codegen.ts` emits `HALT` right after `SCENE_END` when the next scene has a different `loc.fileId` (never at the end of the program, never when either `loc` is missing). Endings are only checked when there is no other error; ending warnings follow the semantic warnings, and every ending diagnostic points at the scene name and never sets `targetId`. `E_SCENE_NO_ENDING` fails the compile like a semantic error (`ast` and `assetReferences`, no `program`); without errors the bytecode is the same with `requireExplicitSceneEndings` on or off.
- Asset identity (ADR-029): ids are exact, lowercase, and the only asset key; the default-sprite rule lives only in `resolveDefaultSpriteId`, which the runtime player and editor import instead of re-implementing. Audio statements take identifiers (`play music bgm_rain`, `intro: bgm_intro`); string forms are parse errors.
- Partial diagnostics on syntax errors: When lexer/parser errors occur, `Compiler.compile` never caches partial ASTs from files with parser errors, leaves `ast`/`assetReferences`/`program` `undefined`, skips semantic checks if `validateSceneStructure` reports errors on the partial AST (without emitting structure errors) or if partial validation throws, and only surfaces semantic errors/warnings whose `code` is in the safe allowlist (`ERR_SEMANTIC_RESERVED_VAR_NAME`, `E_ASSET_WRONG_CATEGORY`, `W_ASSET_MISSING`) with a non-empty `targetId`.
- Strict dependency: Only depends on `@vn-engine/shared-types`, `chevrotain`, and `jsep`.

## Side Effects

- None (pure transformation from text to AST and Bytecode arrays).

## Verification

- Run: `pnpm --filter @vn-engine/dsl-compiler test`
