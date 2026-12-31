# Core VM Runtime Engine

## Overview

Headless runtime virtual machine executing compiled Bytecode IR (`Instruction[]`), managing state transitions, rollback buffers, sandboxed expression evaluation, string interpolation, and save/load persistence.

## Interface

- `VisualNovelVM`: Core runtime state machine (`constructor(program, initialState, options)`, `step()`, `runUntilInteractive(maxSteps)`, `runGuided(options)`, `choose(choiceIndex)`, `getAvailableChoices()`, `submitInput(value)`, `getActiveInput()`, `rollback()`, `rollforward()`, `canRollback()`, `canRollforward()`, `getStateCatchUp()`, `serialize(options)`, `restore(json)`, `getState()`, `startAt(target)`, `jumpToScene(targetScene, options)`, `jumpToLine(line, fileId, options)`, `getScriptHash()`, `getCurrentDialogueKey()`, `getDialogueKey(instructionIndex)`, `setVariable(name, value, scope)`, `getEvaluator()`, `getActiveExecutingPc()`, `mergeMissingPreambleVariables()`, `refreshCurrentDialogueFromProgram()`)
- `GuidedRunTarget`, `GuidedRunWarning`, `GuidedRunResult`: Target, warning (`forced_condition`, `forced_choice`, `input_default`, `adjusted_condition` with optional `assignments`), and discriminated result types (`waypoint_unreachable` carries `waypointIndex`) for `VisualNovelVM.runGuided(options)` (accepts optional `waypoints?: ReadonlyArray<RouteWaypoint>`)
- `ConditionAssignment`, `solveCondition(expr, want, context, evaluator)`: Pure AST condition solver returning variable assignments that make `expr` evaluate to `want`, or `null` when unsolvable, without mutating `context` and re-verifying via `SandboxEvaluator`
- `computeScriptHash(program)`: Deterministic FNV-1a 32-bit hash generator for program instructions
- `SandboxEvaluator`: Zero-trust AST expression evaluator (`evaluate(node, variables)`, `registerFunction(name, fn)`)
- `SnapshotRingBuffer`: Fixed-capacity circular rollback history with forward-stack navigation (`push`, `rollback`, `rollforward`, `canRollback`, `canRollforward`, `clearForward`, `peek`, `size`, `clear`, `getHistory`)
- `interpolate(text, context, evaluator)`: Single-pass string interpolation engine supporting variables, fallback (`??`), filters (`:comma`, `:upper`, etc.), and typewriter control tags. Every `{`/`}` inside an inserted value, and every author-escaped `\{`/`\}`, is returned as `LITERAL_LBRACE`/`LITERAL_RBRACE`; authored typewriter tags and unresolved `{var}` stay as real braces.
- `LITERAL_LBRACE` (`''`), `LITERAL_RBRACE` (`''`), `decodeLiteralBraces(text)`: markers for "this brace is plain text, not a typewriter tag". Display layers split typewriter tags first, then call `decodeLiteralBraces` on the visible text.
- `isForbiddenVariableName(name)`: shared list (`__proto__`, `constructor`, `prototype`) used by the evaluator and by every variable write in the VM.
- `migrateSaveData(data, targetVersion)`, `registerSaveMigration(from, to, migrator)`, `validateVMState(state)`: Save file schema validator and migration pipeline
- `isValidInstruction(item)`, `isValidProgram(program)`, `validateProgram(program)`: ADR-021 instruction and program boundary type guards
- Error classes: `VMRuntimeError`, `InstructionBudgetExceededError`, `InvalidChoiceError`, `InvalidInputError`, `SceneNotFoundError`, `VariableNotFoundError`, `FunctionNotAllowedError`, `PrototypePollutionError`, `EmptyCallStackError`, `InvalidSaveDataError`

## Invariants

- `SHOW`/`HIDE` are keyed only by `targetId` (state `activeSprites`, catch-up map); the removed legacy fields `character`/`sprite` are ignored, and `isValidInstruction` rejects SHOW/HIDE without a string `targetId`. Saves are not migrated for this (no shipped games yet).
- `INPUT` suspension (like `CHOICE`) keeps `instructionPointer` stationary on the `INPUT` instruction and captures a per-stop deduplicated rollback snapshot (tracked via `pendingInteractiveCapture`, cleared on `choose`/`submitInput`/`jumpTo`/`restore` and synced on `rollback`/`rollforward`, so re-entering the same instruction in a loop still captures a new snapshot); `instructionPointer` advances only when `submitInput(value)` writes the variable and clears the roll-forward stack.
- Headless & Pure TypeScript: Absolute ban on DOM/browser global APIs (`window`, `document`, `HTMLCanvasElement`, `AudioContext`). Operates purely in memory.
- Zero-Trust evaluation: Expression evaluation blocks prototype pollution (`__proto__`, `constructor`, `prototype`) and requires identifier whitelisting for custom functions.
- Variable writes go through one private `writeVariable`: preamble `ASSIGN`, `ASSIGN`, `submitInput()` and `setVariable()` throw `PrototypePollutionError` for a forbidden name before evaluating the right-hand side or touching state (`submitInput` checks before `ringBuffer.clearForward()`). `setVariable(name, value)` without `scope` writes local only when `name` is an own key of `localVariables`.
- Saves are untrusted: `restore()` and the constructor drop forbidden keys (`omitForbiddenKeys`) from `variables`, `localVariables`, every `callStack[i].savedLocalVariables`, `initialState` and `options.initialVariables`; the load still succeeds.
- Call-stack re-anchoring: `serialize()` records `callStackAnchors` alongside `state.callStack` (`callSiteType: 'CALL' | 'CHOICE'`, per-scene `callSiteIndex`, `offset` from caller `SCENE`, or `null` when unresolvable); `restore()` re-anchors each `callStack[i].ip` to `matchedCallSite + 1` in the caller scene, falling back to clamped `sceneStart + offset` when the call site is missing, or keeping the saved `ip` when `callStackAnchors` is absent, the entry is `null`, or the caller scene no longer exists.
- `executePreamble()` (the global `ASSIGN`s before the first `SCENE`) is marked as executed only after it runs to the end. When a preamble instruction throws, `instructionPointer` is set to that instruction's index and the error is rethrown; the next call (directly, or through `step()`/`jumpToScene()`/`jumpToLine()`) runs the preamble again from the start. A completed preamble never runs again.
- The VM throws on script errors (`VariableNotFoundError`, `SceneNotFoundError`, `PrototypePollutionError`, `VMRuntimeError`...) and does not catch them itself; the runtime player's kernel is the layer that catches them and shows the error.
- `getAvailableChoices()` returns interpolated choice text (with literal-brace markers), like the choice list built while running.
- Deterministic state: All state stored in `VMState` is pure JSON-serializable data. State catch-up and snapshot rollback produce idempotent snapshots.
- Instruction budget safety: `runUntilInteractive` enforces a step budget (default 100,000) to guarantee termination against infinite script loops.
- Guided execution (`runGuided`): assumes a fresh VM (does not reset variables or call stack). Resolves `target` first (`target_not_found`), then validates `waypoints` (index within program, instruction in `SCENE`/`CHOICE`/`GOTO`/`CALL`/`SCENE_END`, `optionIndex` required and in range for `CHOICE` and forbidden otherwise) before calling `executePreamble()`, returning `waypoint_unreachable` with `waypointIndex` on failure. Runs segments in order `[...waypoints, target]` with per-index cached `RouteGuide`s and a shared `maxSteps` budget: at a `SCENE` waypoint it advances immediately without stepping; at a `CHOICE` waypoint it takes `optionIndex` (solving or forcing its condition when disabled); at `GOTO`/`CALL`/`SCENE_END` waypoints it steps once before advancing. Whenever `waypoints` is non-empty, any unreachable segment or dead end returns `waypoint_unreachable` with the aimed waypoint's index (or `waypoints.length - 1` on the final segment); omitting `waypoints` or passing `[]` preserves plain behavior. Starts at `startScene` or the first `SCENE` (returning `reached: true` at the start scene when the target is in the preamble and no waypoints are given), follows `RouteGuide` decisions at `CONDITIONAL_GOTO`, `LOOP_START`, `CHOICE`, and applies `INPUT` defaults while deduplicating `(kind, instructionIndex)` warnings (except `adjusted_condition`, where a later adjustment on the same `instructionIndex` updates the existing warning's `assignments` in place so it keeps its array slot and matches the final state at the target), and clears `ringBuffer` and `pendingInteractiveCapture` upon reaching the target while preserving all executed state. Before forcing a blocked `CONDITIONAL_GOTO`, `LOOP_START`, or disabled `CHOICE` option, it calls `solveCondition` with `getEvalContext()`; if solvable, it writes variables via `writeVariable` (local when `state.localVariables` owns the name, else global), takes the real branch, and records `adjusted_condition` instead of `forced_condition`/`forced_choice`.

## Side Effects

- In-memory state mutation (`state`, `dialogueCounter`, `callStack`, `variables`, `ringBuffer`).
- Emits side-effect instructions (`Instruction[]`) for consumption by external presentation layers (Renderer, Audio).
- Emits console warnings for unhandled edge conditions (unmatched return on empty call stack, script hash mismatch).

## Verification

- Run: `pnpm --filter @vn-engine/core-vm test`
