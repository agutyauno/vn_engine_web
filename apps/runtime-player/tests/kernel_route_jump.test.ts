// ============================================================================
// TASK-route-map-seek, Phase C (kernel): a jump with a target (`line` or `scene`) reaches the
// target by a guided run (`VisualNovelVM.runGuided` + `createRouteGuide`), TC-22..28, TC-26b.
// - Variables, call stack, stage and audio come from really running the route from the start
//   scene; variables of the previous run and pending title overrides are dropped (AC-02, AC-08).
// - Guided-run warnings reach `onWarning` as EngineDiagnostic `W_ROUTE_*` (AC-09); no route
//   falls back to the old direct jump with one `W_ROUTE_NOT_FOUND` (AC-06).
// - Backlog / rollback stop at the target (AC-07); the interaction state of the previous run
//   (choice menu, desync box and its snapshot, modal) is cleared (AC-12); script errors on the
//   way enter the runtime error state (AC-11).
// Real kernel + real StorageAdapter on jsdom localStorage (tests/setup.ts); fixtures are .vns
// compiled with dsl-compiler, except TC-27 (hand-built, the compiler rejects undefined names).
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { compile, compileString } from '@vn-engine/dsl-compiler';
import type {
  EngineDiagnostic,
  ExpressionAST,
  Instruction,
  PlayInstruction,
  SourceLocation,
} from '@vn-engine/shared-types';
import type { CatchUpVisualState } from '@vn-engine/renderer';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters, VNRuntimeKernelOptions } from '../src/core/contracts';

const PROJECT_ID = 'kernel-route-jump';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function compileProgram(dsl: string, fileName: string): Instruction[] {
  const result = compileString(dsl, fileName);
  if (!result.success || !result.program) {
    throw new Error(`Fixture ${fileName} failed to compile: ${JSON.stringify(result.errors)}`);
  }
  return result.program;
}

/** 1-based line number of the only line of `dsl` that contains `needle`. */
function lineOf(dsl: string, needle: string): number {
  const hits = dsl.split('\n').flatMap((text, i) => (text.includes(needle) ? [i + 1] : []));
  if (hits.length !== 1) {
    throw new Error(`expected exactly one line containing "${needle}", found ${hits.length}`);
  }
  return hits[0]!;
}

function createAdapters() {
  return {
    renderer: {
      applySideEffect: vi.fn<(instr: Instruction) => Promise<void>>().mockResolvedValue(undefined),
      syncStateCatchUp: vi
        .fn<(catchUp: CatchUpVisualState) => Promise<void>>()
        .mockResolvedValue(undefined),
      captureThumbnail: vi.fn<() => Promise<string>>().mockResolvedValue(''),
    },
    audio: {
      applySideEffect: vi.fn<(instr: Instruction) => void>(),
      syncStateCatchUp: vi.fn<(activeAudio: Map<string, PlayInstruction>) => void>(),
      stopVoice: vi.fn<() => void>(),
      stopAll: vi.fn<() => void>(),
      setVolume: vi.fn<(channel: string, volume: number) => void>(),
      setMute: vi.fn<(muted: boolean) => void>(),
      playVoice: vi.fn<(assetId: string) => void>(),
      playMusic: vi
        .fn<(track: string, options?: { loop?: boolean; fadeInMs?: number }) => Promise<void>>()
        .mockResolvedValue(undefined),
      stopMusic: vi.fn<(fadeOutMs?: number) => Promise<void>>().mockResolvedValue(undefined),
    },
    storage: new StorageAdapter({ projectId: PROJECT_ID, isPreview: false }),
  };
}

type TestAdapters = ReturnType<typeof createAdapters>;

interface Harness {
  kernel: VNRuntimeKernel;
  adapters: TestAdapters;
  onWarning: ReturnType<typeof vi.fn<(diagnostic: EngineDiagnostic) => void>>;
  onRuntimeError: ReturnType<typeof vi.fn<(diagnostic: EngineDiagnostic) => void>>;
}

function createHarness(
  program: Instruction[],
  initialMode: 'TITLE' | 'STANDBY',
  extra?: Pick<VNRuntimeKernelOptions, 'entryScene'>,
): Harness {
  const adapters = createAdapters();
  const onWarning = vi.fn<(diagnostic: EngineDiagnostic) => void>();
  const onRuntimeError = vi.fn<(diagnostic: EngineDiagnostic) => void>();
  const options: VNRuntimeKernelOptions = {
    initialMode,
    onWarning,
    onRuntimeError,
    ...extra,
  };
  const kernel = new VNRuntimeKernel(program, adapters satisfies KernelAdapters, options);
  return { kernel, adapters, onWarning, onRuntimeError };
}

async function advanceLine(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

function text(kernel: VNRuntimeKernel): string {
  return kernel.getState().dialogue.rawText;
}

function backlogTexts(kernel: VNRuntimeKernel): string[] {
  return kernel.getState().backlog.map(e => e.text);
}

function warningCodes(harness: Harness): Array<string | undefined> {
  return harness.onWarning.mock.calls.map(([diagnostic]) => diagnostic.code);
}

function lastCatchUp(adapters: TestAdapters): CatchUpVisualState | undefined {
  const calls = adapters.renderer.syncStateCatchUp.mock.calls;
  return calls[calls.length - 1]?.[0];
}

function expectWarningDiagnostic(
  diagnostic: EngineDiagnostic | undefined,
  expected: { code: string; fileId?: string; line?: number },
): void {
  expect(diagnostic).toBeDefined();
  if (!diagnostic) return;
  expect(diagnostic.category).toBe('runtime');
  expect(diagnostic.severity).toBe('warning');
  expect(diagnostic.code).toBe(expected.code);
  if (expected.fileId !== undefined) expect(diagnostic.fileId).toBe(expected.fileId);
  if (expected.line !== undefined) expect(diagnostic.line).toBe(expected.line);
  expect(typeof diagnostic.id).toBe('string');
  expect(diagnostic.id.length).toBeGreaterThan(0);
  expect(typeof diagnostic.timestamp).toBe('number');
  expect(typeof diagnostic.message).toBe('string');
  expect(diagnostic.message.length).toBeGreaterThan(0);
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * Two files. Route: a_start (bg_route, gold = 7) -> goto b_start -> "b two", "b three" ->
 * target "b target" (line 4 of file B). File A also has a dialogue on line 4 ("a four").
 * Scene `decoy` (bg_decoy) is never run, but sits between a_start and the target in file order,
 * so a file-order scan up to the target ends on bg_decoy.
 */
const FILE_A_ID = 'route-file-a';
const FILE_B_ID = 'route-file-b';
const FILE_A = [
  'define gold = 0',
  'scene a_start {',
  '  background bg_route',
  '  "a four"',
  '  ~ gold = 7',
  '  goto b_start',
  '}',
  'scene decoy {',
  '  background bg_decoy',
  '  "decoy ten"',
  '  end',
  '}',
  '',
].join('\n');
const FILE_B = [
  'scene b_start {',
  '  "b two"',
  '  "b three"',
  '  "b target"',
  '  end',
  '}',
  '',
].join('\n');

function compileTwoFiles(): Instruction[] {
  const result = compile([
    { id: FILE_A_ID, name: 'a.vns', content: FILE_A, order: 0, version: 1 },
    { id: FILE_B_ID, name: 'b.vns', content: FILE_B, order: 1, version: 1 },
  ]);
  if (!result.success || !result.program) {
    throw new Error(`Two-file fixture failed to compile: ${JSON.stringify(result.errors)}`);
  }
  return result.program;
}

/** start: "s one" -> gold = 7 -> "s two" -> goto second -> "second target" -> "second after". */
const GOLD_FILE = 'gold.vns';
const GOLD_DSL = [
  'define gold = 0',
  'scene start {',
  '  "s one"',
  '  ~ gold = 7',
  '  "s two"',
  '  goto second',
  '}',
  'scene second {',
  '  "second target"',
  '  "second after"',
  '  end',
  '}',
  '',
].join('\n');

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VNRuntimeKernel: jump to a target by guided run (TASK-route-map-seek, Phase C)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe('TC-22: STANDBY + loadProgram(line, fileId) follows the route', () => {
    it('TC-22: variables and background follow the route; the target line of file B is shown', async () => {
      const program = compileTwoFiles();
      expect(lineOf(FILE_A, '"a four"')).toBe(4);
      expect(lineOf(FILE_B, '"b target"')).toBe(4);
      const h = createHarness([], 'STANDBY');

      await h.kernel.loadProgram(program, { line: 4, fileId: FILE_B_ID });

      const state = h.kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.dialogue.isVisible).toBe(true);
      // Line 4 of file B, not "a four" (line 4 of file A).
      expect(text(h.kernel)).toBe('b target');
      // gold = 7 ran in a_start on the way.
      expect(h.kernel.getVariables().gold).toBe(7);
      // Catch-up from the route: bg_route (a_start), never bg_decoy (file-order scan).
      expect(lastCatchUp(h.adapters)?.background?.assetId).toBe('bg_route');
      expect(
        h.adapters.renderer.syncStateCatchUp.mock.calls.some(
          ([catchUp]) => catchUp.background?.assetId === 'bg_decoy',
        ),
      ).toBe(false);
      // Nothing forced on this route.
      expect(h.onWarning).not.toHaveBeenCalled();
    });

    it('TC-22: fileId of file A selects line 4 of file A ("a four")', async () => {
      const program = compileTwoFiles();
      const h = createHarness([], 'STANDBY');

      await h.kernel.loadProgram(program, { line: 4, fileId: FILE_A_ID });

      expect(h.kernel.getState().mode).toBe('GAMEPLAY');
      expect(text(h.kernel)).toBe('a four');
      // Stopped before gold = 7.
      expect(h.kernel.getVariables().gold).toBe(0);
      expect(lastCatchUp(h.adapters)?.background?.assetId).toBe('bg_route');
    });
  });

  describe('TC-23: a targeted jump does not keep variables of the previous run (AC-08)', () => {
    it('TC-23: GAMEPLAY with gold = 50, jump to "second target" -> gold = 7 from the route', async () => {
      const program = compileProgram(GOLD_DSL, GOLD_FILE);
      const h = createHarness(program, 'TITLE');
      await h.kernel.startNewGame();
      expect(text(h.kernel)).toBe('s one');
      h.kernel.setVariable('gold', 50);
      expect(h.kernel.getVariables().gold).toBe(50);

      await h.kernel.loadProgram(program, {
        line: lineOf(GOLD_DSL, '"second target"'),
        fileId: GOLD_FILE,
      });

      expect(h.kernel.getState().mode).toBe('GAMEPLAY');
      expect(text(h.kernel)).toBe('second target');
      // Recomputed from the start: define gold = 0 -> gold = 7; the 50 is dropped.
      expect(h.kernel.getVariables().gold).toBe(7);
    });

    it('TC-23: TITLE override gold = 999 is dropped by a targeted jump and does not leak into New Game', async () => {
      const program = compileProgram(GOLD_DSL, GOLD_FILE);
      const h = createHarness(program, 'TITLE');
      h.kernel.setVariable('gold', 999);
      expect(h.kernel.getVariables().gold).toBe(999);

      await h.kernel.loadProgram(program, {
        line: lineOf(GOLD_DSL, '"second target"'),
        fileId: GOLD_FILE,
        startGameplay: true,
      });

      expect(h.kernel.getState().mode).toBe('GAMEPLAY');
      expect(text(h.kernel)).toBe('second target');
      expect(h.kernel.getVariables().gold).toBe(7);

      h.kernel.returnToTitle();
      expect(h.kernel.getState().mode).toBe('TITLE');
      await h.kernel.startNewGame();

      // New Game: define gold = 0, stops at "s one" before gold = 7. No 999 left over.
      expect(text(h.kernel)).toBe('s one');
      expect(h.kernel.getVariables().gold).toBe(0);
    });
  });

  describe('TC-24: guided-run warnings reach onWarning as W_ROUTE_* diagnostics (AC-09)', () => {
    it('TC-24: forced condition and input default on the way', async () => {
      const file = 'tc24.vns';
      const dsl = [
        'define gold = 0',
        'define need = 10',
        'define name = "x"',
        'scene start {',
        '  if gold >= need {',
        '    "rich"',
        '    input name "Name?" default: "Ren"',
        '    "rich target"',
        '  }',
        '  "poor"',
        '  end',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(dsl, file);
      const h = createHarness([], 'STANDBY');

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"rich target"'), fileId: file });

      expect(text(h.kernel)).toBe('rich target');
      // gold = 0 -> the real branch skips the if body; the target is only inside it.
      // `gold >= need` compares two variables -> not solvable by adjusting -> forced.
      // input on the way -> default "Ren".
      expect(h.kernel.getVariables().name).toBe('Ren');
      expect(warningCodes(h)).toEqual(['W_ROUTE_FORCED_CONDITION', 'W_ROUTE_INPUT_DEFAULT']);
      expectWarningDiagnostic(h.onWarning.mock.calls[0]?.[0], {
        code: 'W_ROUTE_FORCED_CONDITION',
        fileId: file,
        line: lineOf(dsl, 'if gold >= need'),
      });
      expectWarningDiagnostic(h.onWarning.mock.calls[1]?.[0], {
        code: 'W_ROUTE_INPUT_DEFAULT',
        fileId: file,
        line: lineOf(dsl, 'input name'),
      });
      expect(h.onRuntimeError).not.toHaveBeenCalled();
    });

    it('TC-24: only a disabled choice reaches the target -> W_ROUTE_FORCED_CHOICE at the choice', async () => {
      const file = 'tc24_choice.vns';
      const dsl = [
        'define gold = 0',
        'define need = 5',
        'scene start {',
        '  "pick"',
        '  choice {',
        '    if gold > need {',
        '      "locked": goto .goal',
        '    }',
        '    "open": goto .other',
        '  }',
        '  scene .other {',
        '    "other line"',
        '    end',
        '  }',
        '  scene .goal {',
        '    "goal target"',
        '    end',
        '  }',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(dsl, file);
      const choice = program.find(ins => ins.type === 'CHOICE');
      expect(choice?.loc?.fileId).toBe(file);
      const h = createHarness([], 'STANDBY');

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"goal target"'), fileId: file });

      expect(text(h.kernel)).toBe('goal target');
      expect(warningCodes(h)).toEqual(['W_ROUTE_FORCED_CHOICE']);
      expectWarningDiagnostic(h.onWarning.mock.calls[0]?.[0], {
        code: 'W_ROUTE_FORCED_CHOICE',
        fileId: file,
        line: choice?.loc?.line,
      });
    });
  });

  describe('TC-25: no route -> old direct jump plus one W_ROUTE_NOT_FOUND (AC-06)', () => {
    it('TC-25: target in a scene after `end` that nobody reaches -> playable at the target, one warning', async () => {
      const file = 'tc25.vns';
      const dsl = [
        'scene start {',
        '  "s one"',
        '  end',
        '}',
        'scene orphan {',
        '  "orphan one"',
        '  "orphan target"',
        '  "orphan after"',
        '  end',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(dsl, file);
      const h = createHarness([], 'STANDBY');

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"orphan target"'), fileId: file });

      expect(h.kernel.getState().mode).toBe('GAMEPLAY');
      expect(h.kernel.getState().activeModal).toBe('none');
      expect(text(h.kernel)).toBe('orphan target');
      expect(h.onWarning).toHaveBeenCalledTimes(1);
      expectWarningDiagnostic(h.onWarning.mock.calls[0]?.[0], { code: 'W_ROUTE_NOT_FOUND' });
      expect(h.onWarning.mock.calls[0]?.[0].message).toMatch(/no[_ ]route/i);

      // Play continues from the target.
      await advanceLine(h.kernel);
      expect(text(h.kernel)).toBe('orphan after');
    });

    it('TC-25: endless while before the target -> left on the second pass, no W_ROUTE_NOT_FOUND', async () => {
      const file = 'tc25_loop.vns';
      // gold = 0: only the true branch reaches the target -> gold = 10 (adjusted_condition).
      // `while n >= 0` is always true, so the first pass hits the step limit; the second pass runs
      // the body once, then leaves with n = -1 (adjusted_condition).
      const dsl = [
        'define gold = 0',
        'define n = 0',
        'scene start {',
        '  if gold >= 10 {',
        '    while n >= 0 {',
        '      ~ n = n + 1',
        '    }',
        '    "loop target"',
        '  }',
        '  "after if"',
        '  end',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(dsl, file);
      const h = createHarness([], 'STANDBY');

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"loop target"'), fileId: file });

      expect(h.kernel.getState().mode).toBe('GAMEPLAY');
      expect(text(h.kernel)).toBe('loop target');
      expect(h.kernel.getVariables().gold).toBe(10);
      expect(h.kernel.getVariables().n).toBe(-1);
      // One warning per condition, in route order: the if, then the while.
      expect(warningCodes(h)).toEqual(['W_ROUTE_ADJUSTED_CONDITION', 'W_ROUTE_ADJUSTED_CONDITION']);
      expect(h.onWarning.mock.calls.map(([diagnostic]) => diagnostic.line)).toEqual([
        lineOf(dsl, 'if gold >= 10'),
        lineOf(dsl, 'while n >= 0'),
      ]);
    });
  });

  describe('TC-26: backlog and rollback stop at the target (AC-07)', () => {
    const file = 'tc26.vns';
    const dsl = [
      'scene start {',
      '  "p1"',
      '  "p2"',
      '  "p3"',
      '  "target p4"',
      '  "p5"',
      '  end',
      '}',
      '',
    ].join('\n');

    it('TC-26: GAMEPLAY with backlog [p1, p2], jump to "target p4" -> backlog is only the target', async () => {
      const program = compileProgram(dsl, file);
      const h = createHarness(program, 'TITLE');
      await h.kernel.startNewGame();
      await advanceLine(h.kernel);
      expect(backlogTexts(h.kernel)).toEqual(['p1', 'p2']);

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"target p4"'), fileId: file });

      expect(text(h.kernel)).toBe('target p4');
      // No entry of the previous run, none of the skipped p1..p3.
      expect(backlogTexts(h.kernel)).toEqual(['target p4']);
    });

    it('TC-26: rollback cannot go back before the target', async () => {
      const program = compileProgram(dsl, file);
      const h = createHarness(program, 'TITLE');
      await h.kernel.startNewGame();
      await advanceLine(h.kernel);

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"target p4"'), fileId: file });
      expect(h.kernel.rollback()).toBe(false);
      expect(text(h.kernel)).toBe('target p4');

      await advanceLine(h.kernel);
      expect(text(h.kernel)).toBe('p5');
      expect(backlogTexts(h.kernel)).toEqual(['target p4', 'p5']);

      // p5 -> back to the target, then no further.
      expect(h.kernel.rollback()).toBe(true);
      expect(text(h.kernel)).toBe('target p4');
      expect(h.kernel.rollback()).toBe(false);
      expect(text(h.kernel)).toBe('target p4');
      expect(backlogTexts(h.kernel)).toEqual(['target p4']);
    });

    // Phase D (AC-07, added 2026-12-02): the fallback direct jump also clears the backlog.
    it('TC-26c: GAMEPLAY with backlog, jump to a line with no route -> fallback jump clears the old backlog', async () => {
      const fallbackFile = 'tc26c.vns';
      const fallbackDsl = [
        'scene start {',
        '  "s one"',
        '  "s two"',
        '  "s three"',
        '  end',
        '}',
        'scene orphan {',
        '  "orphan one"',
        '  "orphan target"',
        '  "orphan after"',
        '  end',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(fallbackDsl, fallbackFile);
      const h = createHarness(program, 'TITLE');
      await h.kernel.startNewGame();
      await advanceLine(h.kernel);
      expect(backlogTexts(h.kernel)).toEqual(['s one', 's two']);

      await h.kernel.loadProgram(program, {
        line: lineOf(fallbackDsl, '"orphan target"'),
        fileId: fallbackFile,
      });

      // No route from `start` (it ends) -> fallback direct jump.
      expect(warningCodes(h)).toEqual(['W_ROUTE_NOT_FOUND']);
      expect(text(h.kernel)).toBe('orphan target');
      // Entries of the previous run are gone; only the target line once shown.
      expect(backlogTexts(h.kernel)).toEqual(['orphan target']);
    });
  });

  describe('TC-26b: a targeted jump clears the interaction state of the previous run (AC-12)', () => {
    it('TC-26b: choice menu open -> jump to a dialogue clears activeChoices and play continues', async () => {
      const file = 'tc26b_choice.vns';
      const dsl = [
        'scene start {',
        '  "pick"',
        '  choice {',
        '    "Left": goto .left',
        '    "Right": goto .right',
        '  }',
        '  scene .left {',
        '    "left one"',
        '    "left target"',
        '    "left after"',
        '    end',
        '  }',
        '  scene .right {',
        '    "right one"',
        '    end',
        '  }',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(dsl, file);
      const h = createHarness(program, 'TITLE');
      await h.kernel.startNewGame();
      await advanceLine(h.kernel);
      expect(h.kernel.getState().activeChoices?.map(c => c.text)).toEqual(['Left', 'Right']);

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"left target"'), fileId: file });

      expect(h.kernel.getState().activeChoices).toBeNull();
      expect(text(h.kernel)).toBe('left target');
      expect(h.onWarning).not.toHaveBeenCalled();

      await advanceLine(h.kernel);
      expect(text(h.kernel)).toBe('left after');
      expect(h.kernel.getState().activeChoices).toBeNull();
    });

    it('TC-26b: desync box open -> jump closes it, and a later Cancel does not restore the old snapshot', async () => {
      const file = 'tc26b_desync.vns';
      // `variant` changes the text of d4 so the script hash differs (desync box).
      const buildDsl = (variant: string): string =>
        [
          'define gold = 0',
          'scene start {',
          '  "d1"',
          '  ~ gold = 3',
          '  "d2"',
          '  "d3"',
          `  "d4${variant}"`,
          '  end',
          '}',
          '',
        ].join('\n');

      // Kernel A saves slot 1 at d2.
      const saverProgram = compileProgram(buildDsl(''), file);
      const saver = createHarness(saverProgram, 'TITLE');
      await saver.kernel.startNewGame();
      await advanceLine(saver.kernel);
      expect(text(saver.kernel)).toBe('d2');
      await saver.kernel.saveSlot(1);

      // Kernel B (edited d4) is at d1 (gold = 0) and loads slot 1 -> desync box.
      const editedDsl = buildDsl(' edited');
      const program = compileProgram(editedDsl, file);
      const h = createHarness(program, 'TITLE');
      await h.kernel.startNewGame();
      expect(text(h.kernel)).toBe('d1');
      await h.kernel.loadSlot(1);
      expect(h.kernel.getState().activeModal).toBe('desync');
      expect(h.kernel.getState().desyncData).toBeDefined();

      await h.kernel.loadProgram(program, { line: lineOf(editedDsl, '"d3"'), fileId: file });

      const state = h.kernel.getState();
      expect(state.activeModal).not.toBe('desync');
      expect(state.activeModal).toBe('none');
      expect(state.desyncData).toBeUndefined();
      expect(text(h.kernel)).toBe('d3');
      // Route: gold = 3 ran before d3.
      expect(h.kernel.getVariables().gold).toBe(3);

      // The pending snapshot (kernel B at d1, gold = 0) is gone: Cancel does not bring it back.
      h.kernel.resolveDesync('cancel');
      expect(text(h.kernel)).toBe('d3');
      expect(h.kernel.getVariables().gold).toBe(3);
      expect(h.kernel.getState().activeModal).toBe('none');
    });

    describe('TC-26b: activeModal matches whether an inspect is open at the target', () => {
      const file = 'tc26b_inspect.vns';
      const dsl = [
        'scene start {',
        '  "s one"',
        '  inspect key_gold title: "Key" {',
        '    "look one"',
        '    "inspect target"',
        '  }',
        '  "after inspect"',
        '  "after two"',
        '  end',
        '}',
        '',
      ].join('\n');

      it('TC-26b: STANDBY, target inside an inspect block -> activeModal is inspect', async () => {
        const program = compileProgram(dsl, file);
        const h = createHarness([], 'STANDBY');

        await h.kernel.loadProgram(program, {
          line: lineOf(dsl, '"inspect target"'),
          fileId: file,
        });

        const state = h.kernel.getState();
        expect(text(h.kernel)).toBe('inspect target');
        expect(state.activeInspectModal).not.toBeNull();
        expect(state.activeModal).toBe('inspect');
      });

      it('TC-26b: GAMEPLAY inside the inspect, jump to a line after it -> activeModal is no longer inspect', async () => {
        const program = compileProgram(dsl, file);
        const h = createHarness(program, 'TITLE');
        await h.kernel.startNewGame();
        await advanceLine(h.kernel);
        expect(text(h.kernel)).toBe('look one');
        expect(h.kernel.getState().activeModal).toBe('inspect');

        await h.kernel.loadProgram(program, { line: lineOf(dsl, '"after two"'), fileId: file });

        const state = h.kernel.getState();
        expect(text(h.kernel)).toBe('after two');
        expect(state.activeInspectModal).toBeNull();
        expect(state.activeModal).toBe('none');
      });
    });
  });

  describe('TC-22/TC-25: the guided run starts at entryScene (goldfish-diff F1)', () => {
    const file = 'tc22_entry.vns';
    const dsl = [
      'define gold = 0',
      'scene prologue {',
      '  ~ gold = 99',
      '  "prologue target"',
      '  goto chapter2',
      '}',
      'scene chapter2 {',
      '  "c1"',
      '  "chapter target {gold}"',
      '  end',
      '}',
      '',
    ].join('\n');

    it('TC-22: entryScene = chapter2 -> prologue is not run, gold keeps its define value', async () => {
      const program = compileProgram(dsl, file);
      const h = createHarness([], 'STANDBY', { entryScene: 'chapter2' });

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"chapter target'), fileId: file });

      // Starting at prologue would give gold = 99; playing from chapter2 never runs it.
      expect(text(h.kernel)).toBe('chapter target 0');
      expect(h.kernel.getVariables().gold).toBe(0);
      expect(h.onWarning).not.toHaveBeenCalled();
    });

    it('TC-25: entryScene = chapter2, target in prologue -> W_ROUTE_NOT_FOUND (no_route)', async () => {
      const program = compileProgram(dsl, file);
      const h = createHarness([], 'STANDBY', { entryScene: 'chapter2' });

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"prologue target"'), fileId: file });

      // chapter2 ends; nothing goes back to prologue -> fallback direct jump.
      expect(text(h.kernel)).toBe('prologue target');
      expect(warningCodes(h)).toEqual(['W_ROUTE_NOT_FOUND']);
      expect(h.onWarning.mock.calls[0]?.[0].message).toMatch(/no[_ ]route/i);
    });
  });

  it('TC-27: expression error in an assignment on the way -> runtime error state (AC-11)', async () => {
    const fileId = 'tc27.vns';
    const loc = (line: number): SourceLocation => ({ fileId, line });
    const ident = (name: string): ExpressionAST => ({ type: 'Identifier', name });
    const lit = (value: number): ExpressionAST => ({ type: 'Literal', value });
    // Hand-built: the compiler rejects the undefined name `missing`.
    // SCENE -> "D1" -> x = missing + 1 (line 5, throws) -> "target" (line 6).
    const program: Instruction[] = [
      { type: 'SCENE', name: 'start', loc: loc(1) },
      { type: 'DIALOGUE', character: null, text: 'D1', loc: loc(2) },
      {
        type: 'ASSIGN',
        variable: 'x',
        value: { type: 'BinaryExpression', operator: '+', left: ident('missing'), right: lit(1) },
        scope: 'global',
        loc: loc(5),
      },
      { type: 'DIALOGUE', character: null, text: 'target', loc: loc(6) },
      { type: 'HALT', loc: loc(7) },
      { type: 'SCENE_END', sceneName: 'start', loc: loc(8) },
    ];
    const h = createHarness([], 'STANDBY');

    await h.kernel.loadProgram(program, { line: 6, fileId });

    const state = h.kernel.getState();
    expect(state.activeModal).toBe('runtime_error');
    expect(state.runtimeError).not.toBeNull();
    expect(h.onRuntimeError).toHaveBeenCalledTimes(1);
    expect(h.onRuntimeError.mock.calls[0]?.[0].severity).toBe('error');
  });

  describe('TC-28: a scene target also follows the route (AC-02)', () => {
    it('TC-28: STANDBY + loadProgram(scene: "second") -> gold assigned in start is 7', async () => {
      const program = compileProgram(GOLD_DSL, GOLD_FILE);
      const h = createHarness([], 'STANDBY');

      await h.kernel.loadProgram(program, { scene: 'second' });

      expect(h.kernel.getState().mode).toBe('GAMEPLAY');
      expect(text(h.kernel)).toBe('second target');
      // start: "s one" -> gold = 7 -> "s two" -> goto second.
      expect(h.kernel.getVariables().gold).toBe(7);
      expect(h.onWarning).not.toHaveBeenCalled();
    });

    it('TC-28: GAMEPLAY with gold = 50 + loadProgram(scene: "second") -> gold = 7, backlog only the first line', async () => {
      const program = compileProgram(GOLD_DSL, GOLD_FILE);
      const h = createHarness(program, 'TITLE');
      await h.kernel.startNewGame();
      h.kernel.setVariable('gold', 50);

      await h.kernel.loadProgram(program, { scene: 'second' });

      expect(text(h.kernel)).toBe('second target');
      expect(h.kernel.getVariables().gold).toBe(7);
      expect(backlogTexts(h.kernel)).toEqual(['second target']);
    });
  });

  describe('Fallback target missing: nonexistent target starts like New Game with W_ROUTE_NOT_FOUND', () => {
    const missingTargetFile = 'fallback_missing.vns';
    const missingTargetDsl = [
      'scene first {',
      '  "first one"',
      '  "first two"',
      '  end',
      '}',
      'scene second {',
      '  "second one"',
      '  "second two"',
      '  end',
      '}',
      '',
    ].join('\n');

    it('T4: STANDBY + loadProgram(scene: missing) without entryScene starts from the first scene without runtime error', async () => {
      const program = compileProgram(missingTargetDsl, missingTargetFile);
      const h = createHarness([], 'STANDBY');

      await h.kernel.loadProgram(program, { scene: 'no_such_scene' });

      const state = h.kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.activeModal).not.toBe('runtime_error');
      expect(state.activeModal).toBe('none');
      expect(h.onRuntimeError).not.toHaveBeenCalled();

      expect(h.onWarning).toHaveBeenCalledTimes(1);
      expect(warningCodes(h)).toEqual(['W_ROUTE_NOT_FOUND']);
      const diagnostic = h.onWarning.mock.calls[0]?.[0];
      expectWarningDiagnostic(diagnostic, { code: 'W_ROUTE_NOT_FOUND' });
      expect(diagnostic?.message).toContain('started from the entry scene instead');
      expect(diagnostic?.message).not.toContain('jumped directly');

      expect(text(h.kernel)).toBe('first one');
      await advanceLine(h.kernel);
      expect(text(h.kernel)).toBe('first two');
    });

    it('T4: GAMEPLAY + loadProgram(scene: missing) without entryScene restarts from the first scene without runtime error', async () => {
      const program = compileProgram(missingTargetDsl, missingTargetFile);
      const h = createHarness(program, 'TITLE');
      await h.kernel.startNewGame();
      await advanceLine(h.kernel);
      expect(text(h.kernel)).toBe('first two');

      await h.kernel.loadProgram(program, { scene: 'no_such_scene' });

      const state = h.kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.activeModal).not.toBe('runtime_error');
      expect(state.activeModal).toBe('none');
      expect(h.onRuntimeError).not.toHaveBeenCalled();

      expect(h.onWarning).toHaveBeenCalledTimes(1);
      expect(warningCodes(h)).toEqual(['W_ROUTE_NOT_FOUND']);
      const diagnostic = h.onWarning.mock.calls[0]?.[0];
      expectWarningDiagnostic(diagnostic, { code: 'W_ROUTE_NOT_FOUND' });
      expect(diagnostic?.message).toContain('started from the entry scene instead');
      expect(diagnostic?.message).not.toContain('jumped directly');

      expect(text(h.kernel)).toBe('first one');
      await advanceLine(h.kernel);
      expect(text(h.kernel)).toBe('first two');
    });

    it('T5: entryScene set to second scene + missing line (9999) starts at entryScene with one W_ROUTE_NOT_FOUND', async () => {
      const program = compileProgram(missingTargetDsl, missingTargetFile);
      const h = createHarness([], 'STANDBY', { entryScene: 'second' });

      await h.kernel.loadProgram(program, { line: 9999, fileId: missingTargetFile });

      const state = h.kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.activeModal).not.toBe('runtime_error');
      expect(h.onRuntimeError).not.toHaveBeenCalled();

      expect(text(h.kernel)).toBe('second one');
      expect(h.onWarning).toHaveBeenCalledTimes(1);
      expect(warningCodes(h)).toEqual(['W_ROUTE_NOT_FOUND']);
      const diagnostic = h.onWarning.mock.calls[0]?.[0];
      expectWarningDiagnostic(diagnostic, {
        code: 'W_ROUTE_NOT_FOUND',
        fileId: missingTargetFile,
        line: 9999,
      });
      expect(diagnostic?.message).toContain('started from the entry scene instead');
      expect(diagnostic?.message).not.toContain('jumped directly');
    });

    it('T6: entryScene set to second scene + missing scene starts at entryScene with one W_ROUTE_NOT_FOUND', async () => {
      const program = compileProgram(missingTargetDsl, missingTargetFile);
      const h = createHarness([], 'STANDBY', { entryScene: 'second' });

      await h.kernel.loadProgram(program, { scene: 'no_such_scene' });

      const state = h.kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.activeModal).not.toBe('runtime_error');
      expect(h.onRuntimeError).not.toHaveBeenCalled();

      expect(text(h.kernel)).toBe('second one');
      expect(h.onWarning).toHaveBeenCalledTimes(1);
      expect(warningCodes(h)).toEqual(['W_ROUTE_NOT_FOUND']);
      const diagnostic = h.onWarning.mock.calls[0]?.[0];
      expectWarningDiagnostic(diagnostic, { code: 'W_ROUTE_NOT_FOUND' });
      expect(diagnostic?.message).toContain('started from the entry scene instead');
      expect(diagnostic?.message).not.toContain('jumped directly');
    });

    it('T7: existing target with no route keeps the "jumped directly instead." warning message', async () => {
      const orphanFile = 'fallback_orphan.vns';
      const orphanDsl = [
        'scene start {',
        '  "s one"',
        '  end',
        '}',
        'scene orphan {',
        '  "orphan one"',
        '  "orphan target"',
        '  end',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(orphanDsl, orphanFile);
      const h = createHarness([], 'STANDBY');

      await h.kernel.loadProgram(program, {
        line: lineOf(orphanDsl, '"orphan target"'),
        fileId: orphanFile,
      });

      expect(h.kernel.getState().mode).toBe('GAMEPLAY');
      expect(h.kernel.getState().activeModal).toBe('none');
      expect(text(h.kernel)).toBe('orphan target');
      expect(h.onWarning).toHaveBeenCalledTimes(1);
      expect(warningCodes(h)).toEqual(['W_ROUTE_NOT_FOUND']);
      expect(h.onWarning.mock.calls[0]?.[0]?.message).toContain('jumped directly instead');
    });

    it('T11: nonexistent entryScene + missing scene starts from the first scene without runtime error', async () => {
      const program = compileProgram(missingTargetDsl, missingTargetFile);
      const h = createHarness([], 'STANDBY', { entryScene: 'ghost' });

      await h.kernel.loadProgram(program, { scene: 'no_such_scene' });

      const state = h.kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.activeModal).not.toBe('runtime_error');
      expect(state.activeModal).toBe('none');
      expect(h.onRuntimeError).not.toHaveBeenCalled();

      expect(text(h.kernel)).toBe('first one');
      expect(h.onWarning).toHaveBeenCalledTimes(1);
      expect(warningCodes(h)).toEqual(['W_ROUTE_NOT_FOUND']);
      const diagnostic = h.onWarning.mock.calls[0]?.[0];
      expectWarningDiagnostic(diagnostic, { code: 'W_ROUTE_NOT_FOUND' });
      expect(diagnostic?.message).toContain('started from the entry scene instead');
      expect(diagnostic?.message).not.toContain('jumped directly');
    });

    it('T12: nonexistent entryScene + missing line (9999) starts from the first scene without runtime error', async () => {
      const program = compileProgram(missingTargetDsl, missingTargetFile);
      const h = createHarness([], 'STANDBY', { entryScene: 'ghost' });

      await h.kernel.loadProgram(program, { line: 9999, fileId: missingTargetFile });

      const state = h.kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.activeModal).not.toBe('runtime_error');
      expect(state.activeModal).toBe('none');
      expect(h.onRuntimeError).not.toHaveBeenCalled();

      expect(text(h.kernel)).toBe('first one');
      expect(h.onWarning).toHaveBeenCalledTimes(1);
      expect(warningCodes(h)).toEqual(['W_ROUTE_NOT_FOUND']);
      const diagnostic = h.onWarning.mock.calls[0]?.[0];
      expectWarningDiagnostic(diagnostic, {
        code: 'W_ROUTE_NOT_FOUND',
        fileId: missingTargetFile,
        line: 9999,
      });
      expect(diagnostic?.message).toContain('started from the entry scene instead');
      expect(diagnostic?.message).not.toContain('jumped directly');
    });
  });
});
