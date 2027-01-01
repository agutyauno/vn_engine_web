# Shared Types Core Contracts

## Overview

Core monorepo shared contract library defining TypeScript types, interfaces, constants, and data contracts for the AST, IR Bytecode Instruction Set, VM Runtime State, Save State, Project Metadata, and Diagnostics.

## Interface

- `NamedPosition`, `SUPPORTED_NAMED_POSITIONS`, `SUPPORTED_TRANSITIONS`, `SupportedTransition`, `SUPPORTED_EASINGS`, `SupportedEasing`, `CoordinatePosition`, `SourceLocation`
- `ExpressionAST`, `LiteralExpression`, `IdentifierExpression`, `BinaryExpression`, `UnaryExpression`, `CallExpression`
- `BaseASTNode`, `StatementAST`, `WaitStatement`, `DialogueStatement`, `PauseStatement`, `InputStatement`, `TransformProperties`, `MotionProperties`, `BackgroundStatement`, `ShowStatement`, `HideStatement`, `HideDialogueStatement`, `PlayStatement`, `StopStatement`, `ChoiceOption`, `ChoiceStatement`, `GotoStatement`, `CallStatement`, `ReturnStatement`, `EndStatement`, `IfStatement`, `WhileStatement`, `VarDefineStatement`, `VarAssignStatement`, `RunScriptStatement`, `SpawnScriptStatement`, `InspectStatement`, `SceneASTNode`, `ProgramAST`
- `BaseInstruction`, `DialogueInstruction`, `PauseInstruction`, `InputInstruction`, `BackgroundInstruction`, `ShowInstruction`, `HideInstruction`, `HideDialogueInstruction`, `InspectBeginInstruction`, `InspectEndInstruction`, `PlayInstruction`, `StopInstruction`, `ChoiceInstruction`, `GotoInstruction`, `ConditionalGotoInstruction`, `LoopStartInstruction`, `LoopEndInstruction`, `CallInstruction`, `ReturnInstruction`, `HaltInstruction`, `SceneEndInstruction`, `AssignInstruction`, `LabelInstruction`, `RunScriptInstruction`, `SpawnScriptInstruction`, `SceneInstruction`, `WaitInstruction`, `Instruction`
- `CallFrame`, `VMState`, `StepResult` (gồm `SUSPEND_INPUT`), `InteractionType` (`DIALOGUE` | `CHOICE` | `PAUSE` | `INPUT`), `RollbackResult`, `VMSnapshot`, `CURRENT_SAVE_VERSION`, `SaveFileData`, `LogChannel`, `LogLevel`, `LogEntry`, `PlayerLogMessage`, `DiagnosticCategory`, `DiagnosticSeverity`, `EngineDiagnostic`, `EngineDiagnosticMessage`, `DiagnosticsClearMessage`
- `ProjectDisplaySettings`, `DisplaySettings`, `ProjectGameplaySettings`, `GameplaySettings`, `ProjectEditorSettings`, `EditorSettings`, `ProjectTitleSettings` (`backgroundAssetId?`, `logoAssetId?`, `bgmAssetId?`, each an `AssetRef.id`; `credits?`, multi-line text for the Credits screen), `ProjectMetadata` (optional `author`, `gameVersion` (author-entered game version shown on Title and Credits, unrelated to the concurrency `version`), `titleSettings` and `gameId`, so older projects need no migration; `gameId ?? id` is the identity that player saves are keyed by), `Project`, `ScriptFile`, `VariableDeclaration`, `AssetCategory`, `AssetRef`, `UICustomScreen`, `CustomScriptScreen`
- `PUBLISHED_BUNDLE_FORMAT_VERSION`: Hằng số phiên bản định dạng bundle đã xuất bản (hiện tại là 1).
- `PublishedGameBundle`: Hợp đồng gói game đã xuất bản chạy độc lập trên Web/Desktop player (`formatVersion: 1`, `projectId`, `title`, `titleSettings?`, `entryScene?`, `displaySettings?`, `gameplaySettings?` (đã chuẩn hoá theo đơn vị TASK-APPLY-SETTINGS §4: ms, 0–1, ký tự/giây), `author?`, `gameVersion?` (tác giả và phiên bản game do tác giả nhập, tuỳ chọn; `formatVersion` vẫn 1), `program`, `assets`, `publishedAt`).
- `RouteCallFrame`, `RoutePosition`, `RouteGuide` (`route.ts`): contract của bộ tìm đường trên bytecode (cài đặt `createRouteGuide` ở `dsl-compiler`); `distance(position)` trả số điểm rẽ tối thiểu tới lệnh đích hoặc `null`.
- `RouteMap`, `RouteMapNode`, `RouteMapEdge`, `RouteMapEdgeKind` (`route.ts`): đồ thị dạng scene cho Route Map (dựng bằng `buildRouteMap` ở `dsl-compiler`). Cạnh `return` đi từ scene thật sự quay về; `callees?: string[]` liệt kê các scene được gọi khi danh sách đó khác chính `from`. `RouteWaypoint` (`route.ts`): điểm dừng của lượt chạy có dẫn đường (`VisualNovelVM.runGuided`).

## Invariants

- Zero internal package dependencies: Must never import from any other workspace package (`core-vm`, `dsl-compiler`, `renderer`, `audio`, etc.).
- Pure TypeScript type declarations and constants only: Contains no runtime execution logic, side effects, or heavy dependencies.
- Serialization compatibility: All runtime state interfaces (`VMState`, `VMSnapshot`, `SaveFileData`) must remain JSON-pure and serializable.

## Side Effects

- None (pure type declarations and constant definitions).

## Verification

- Run: `pnpm --filter @vn-engine/shared-types test`
