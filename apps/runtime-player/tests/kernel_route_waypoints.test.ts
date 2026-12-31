// ============================================================================
// TASK-route-map-ui, Phase D (kernel): a targeted load follows pinned waypoints and reports
// adjusted conditions, TC-21, TC-22, TC-23, TC-23b (kernel part).
// - `loadProgram(program, { ..., routeWaypoints })` passes the waypoints to `runGuided` (AC-15).
// - `waypoint_unreachable` -> fresh VM, guided run again without waypoints, exactly one
//   `W_ROUTE_PATH_IGNORED` plus the warnings of the second run; that run failing too falls back
//   to the direct jump with `W_ROUTE_NOT_FOUND` (AC-16).
// - `adjusted_condition` -> `W_ROUTE_ADJUSTED_CONDITION`, message
//   `Route seek set trust = 15 to satisfy a condition.` (AC-17).
// Real kernel + real StorageAdapter on jsdom localStorage (tests/setup.ts); fixtures are .vns
// compiled with dsl-compiler.
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { compileString } from '@vn-engine/dsl-compiler';
import type {
  EngineDiagnostic,
  Instruction,
  PlayInstruction,
  RouteWaypoint,
} from '@vn-engine/shared-types';
import type { CatchUpVisualState } from '@vn-engine/renderer';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters, VNRuntimeKernelOptions } from '../src/core/contracts';

const PROJECT_ID = 'kernel-route-waypoints';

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

function indexWhere(
  program: Instruction[],
  predicate: (ins: Instruction) => boolean,
  description: string,
): number {
  const index = program.findIndex(predicate);
  if (index < 0) throw new Error(`instruction not found: ${description}`);
  return index;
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

interface Harness {
  kernel: VNRuntimeKernel;
  onWarning: ReturnType<typeof vi.fn<(diagnostic: EngineDiagnostic) => void>>;
  onRuntimeError: ReturnType<typeof vi.fn<(diagnostic: EngineDiagnostic) => void>>;
}

function createHarness(): Harness {
  const adapters = createAdapters();
  const onWarning = vi.fn<(diagnostic: EngineDiagnostic) => void>();
  const onRuntimeError = vi.fn<(diagnostic: EngineDiagnostic) => void>();
  const options: VNRuntimeKernelOptions = {
    initialMode: 'STANDBY',
    onWarning,
    onRuntimeError,
  };
  const kernel = new VNRuntimeKernel([], adapters satisfies KernelAdapters, options);
  return { kernel, onWarning, onRuntimeError };
}

async function advanceLine(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

function text(kernel: VNRuntimeKernel): string {
  return kernel.getState().dialogue.rawText;
}

function warningCodes(harness: Harness): Array<string | undefined> {
  return harness.onWarning.mock.calls.map(([diagnostic]) => diagnostic.code);
}

function warningsWithCode(harness: Harness, code: string): EngineDiagnostic[] {
  return harness.onWarning.mock.calls
    .map(([diagnostic]) => diagnostic)
    .filter(diagnostic => diagnostic.code === code);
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
  expect(typeof diagnostic.message).toBe('string');
  expect(diagnostic.message.length).toBeGreaterThan(0);
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * Two options both reach chapter1; option 1 sets path = 2 in an intermediate scene (as TC-17 of
 * vm_guided_waypoints). Without waypoints the shortest route takes option 0 (path stays 0).
 * Scene `orphan` is never reached from start.
 */
const CHOICE_FILE = 'waypoint_choice.vns';
const CHOICE_DSL = [
  'define path = 0',
  'scene start {',
  '  choice {',
  '    "direct": goto chapter1',
  '    "detour": goto .detour',
  '  }',
  '  scene .detour {',
  '    ~ path = 2',
  '    goto chapter1',
  '  }',
  '}',
  'scene chapter1 {',
  '  "target chapter1"',
  '  "chapter1 after"',
  '  end',
  '}',
  'scene orphan {',
  '  "orphan line"',
  '  goto chapter1',
  '}',
  'scene lost {',
  '  "lost target"',
  '  "lost after"',
  '  end',
  '}',
  '',
].join('\n');

function choiceProgram(): { program: Instruction[]; choiceIndex: number } {
  const program = compileProgram(CHOICE_DSL, CHOICE_FILE);
  const choiceIndex = indexWhere(program, ins => ins.type === 'CHOICE', 'CHOICE');
  return { program, choiceIndex };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VNRuntimeKernel: route waypoints and adjusted conditions (TASK-route-map-ui, Phase D)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  describe('TC-21: loadProgram passes routeWaypoints to the guided run (AC-15)', () => {
    it('TC-21: without waypoints the shortest route keeps path = 0 (baseline for the fixture)', async () => {
      const { program } = choiceProgram();
      const h = createHarness();

      await h.kernel.loadProgram(program, {
        line: lineOf(CHOICE_DSL, '"target chapter1"'),
        fileId: CHOICE_FILE,
      });

      expect(text(h.kernel)).toBe('target chapter1');
      expect(h.kernel.getVariables().path).toBe(0);
      expect(h.onWarning).not.toHaveBeenCalled();
    });

    it('TC-21: a CHOICE waypoint with optionIndex 1 -> variables follow the pinned route (path = 2)', async () => {
      const { program, choiceIndex } = choiceProgram();
      const routeWaypoints: RouteWaypoint[] = [{ instructionIndex: choiceIndex, optionIndex: 1 }];
      const h = createHarness();

      await h.kernel.loadProgram(program, {
        line: lineOf(CHOICE_DSL, '"target chapter1"'),
        fileId: CHOICE_FILE,
        routeWaypoints,
      });

      const state = h.kernel.getState();
      expect(state.mode).toBe('GAMEPLAY');
      expect(text(h.kernel)).toBe('target chapter1');
      expect(h.kernel.getVariables().path).toBe(2);
      expect(h.onWarning).not.toHaveBeenCalled();
      expect(h.onRuntimeError).not.toHaveBeenCalled();
    });
  });

  describe('TC-22: unreachable waypoints are ignored with W_ROUTE_PATH_IGNORED (AC-16)', () => {
    it('TC-22: waypoint in an unreachable scene -> shortest route, playable, one W_ROUTE_PATH_IGNORED', async () => {
      const { program } = choiceProgram();
      const orphanScene = indexWhere(
        program,
        ins => ins.type === 'SCENE' && ins.name === 'orphan',
        'SCENE orphan',
      );
      const h = createHarness();

      await h.kernel.loadProgram(program, {
        line: lineOf(CHOICE_DSL, '"target chapter1"'),
        fileId: CHOICE_FILE,
        routeWaypoints: [{ instructionIndex: orphanScene }],
      });

      expect(h.kernel.getState().mode).toBe('GAMEPLAY');
      expect(text(h.kernel)).toBe('target chapter1');
      // Second guided run without waypoints: shortest route (option 0), path stays 0.
      expect(h.kernel.getVariables().path).toBe(0);
      expect(warningCodes(h)).toEqual(['W_ROUTE_PATH_IGNORED']);
      expectWarningDiagnostic(h.onWarning.mock.calls[0]?.[0], { code: 'W_ROUTE_PATH_IGNORED' });
      expect(warningsWithCode(h, 'W_ROUTE_NOT_FOUND')).toHaveLength(0);
      expect(h.onRuntimeError).not.toHaveBeenCalled();

      // Play continues from the target.
      await advanceLine(h.kernel);
      expect(text(h.kernel)).toBe('chapter1 after');
    });

    it('TC-22: broken waypoint and an unreachable target -> one W_ROUTE_PATH_IGNORED and one W_ROUTE_NOT_FOUND', async () => {
      const { program } = choiceProgram();
      // A DIALOGUE is not a valid waypoint instruction.
      const dialogue = indexWhere(
        program,
        ins => ins.type === 'DIALOGUE' && ins.text === 'target chapter1',
        'DIALOGUE "target chapter1"',
      );
      const h = createHarness();

      await h.kernel.loadProgram(program, {
        line: lineOf(CHOICE_DSL, '"lost target"'),
        fileId: CHOICE_FILE,
        routeWaypoints: [{ instructionIndex: dialogue }],
      });

      // The direct-jump fallback still makes the target playable.
      expect(h.kernel.getState().mode).toBe('GAMEPLAY');
      expect(text(h.kernel)).toBe('lost target');
      expect(h.onWarning).toHaveBeenCalledTimes(2);
      const ignored = warningsWithCode(h, 'W_ROUTE_PATH_IGNORED');
      const notFound = warningsWithCode(h, 'W_ROUTE_NOT_FOUND');
      expect(ignored).toHaveLength(1);
      expect(notFound).toHaveLength(1);
      expectWarningDiagnostic(ignored[0], { code: 'W_ROUTE_PATH_IGNORED' });
      expectWarningDiagnostic(notFound[0], { code: 'W_ROUTE_NOT_FOUND' });
      expect(h.onRuntimeError).not.toHaveBeenCalled();
    });
  });

  describe('TC-23: adjusted conditions reach onWarning as W_ROUTE_ADJUSTED_CONDITION (AC-17)', () => {
    it('TC-23: `if trust >= 15` on the way -> trust = 15, message names the assignment', async () => {
      const file = 'tc23_trust.vns';
      const dsl = [
        'define trust = 0',
        'scene start {',
        '  if trust >= 15 {',
        '    goto warm',
        '  } else {',
        '    goto rain',
        '  }',
        '}',
        'scene warm {',
        '  "target warm"',
        '  end',
        '}',
        'scene rain {',
        '  "rain"',
        '  end',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(dsl, file);
      const h = createHarness();

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"target warm"'), fileId: file });

      expect(text(h.kernel)).toBe('target warm');
      expect(h.kernel.getVariables().trust).toBe(15);
      expect(warningCodes(h)).toEqual(['W_ROUTE_ADJUSTED_CONDITION']);
      const diagnostic = h.onWarning.mock.calls[0]?.[0];
      expectWarningDiagnostic(diagnostic, {
        code: 'W_ROUTE_ADJUSTED_CONDITION',
        fileId: file,
        line: lineOf(dsl, 'if trust >= 15'),
      });
      expect(diagnostic?.message).toContain('trust = 15');
      expect(diagnostic?.message).toBe('Route seek set trust = 15 to satisfy a condition.');
    });

    it('TC-23: several assignments are comma-separated and strings are double-quoted', async () => {
      const file = 'tc23_multi.vns';
      const dsl = [
        'define trust = 0',
        'define mood = "cold"',
        'scene start {',
        '  if trust >= 15 && mood == "calm" {',
        '    goto warm',
        '  } else {',
        '    goto rain',
        '  }',
        '}',
        'scene warm {',
        '  "target warm"',
        '  end',
        '}',
        'scene rain {',
        '  "rain"',
        '  end',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(dsl, file);
      const h = createHarness();

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"target warm"'), fileId: file });

      expect(text(h.kernel)).toBe('target warm');
      expect(h.kernel.getVariables().trust).toBe(15);
      expect(h.kernel.getVariables().mood).toBe('calm');
      expect(warningCodes(h)).toEqual(['W_ROUTE_ADJUSTED_CONDITION']);
      expect(h.onWarning.mock.calls[0]?.[0].message).toBe(
        'Route seek set trust = 15, mood = "calm" to satisfy a condition.',
      );
    });
  });

  describe('TC-23b: one instruction adjusted several times -> one warning with the last values (AC-17)', () => {
    it('TC-23b: `while n < 3 && n > 0` adjusted twice -> one W_ROUTE_ADJUSTED_CONDITION naming n = 1', async () => {
      // First pass: n = 5 -> adjusted to 2; body subtracts 100 (n = -98); second pass: adjusted
      // to 1; the target is only shown on the second pass (k = 2). See TC-23b in vm_guided_adjust.
      const file = 'tc23b_loop.vns';
      const dsl = [
        'define n = 5',
        'define k = 0',
        'scene start {',
        '  while n < 3 && n > 0 {',
        '    ~ k = k + 1',
        '    if k >= 2 {',
        '      "target loop"',
        '    }',
        '    ~ n = n - 100',
        '  }',
        '  "after loop"',
        '  end',
        '}',
        '',
      ].join('\n');
      const program = compileProgram(dsl, file);
      const h = createHarness();

      await h.kernel.loadProgram(program, { line: lineOf(dsl, '"target loop"'), fileId: file });

      expect(text(h.kernel)).toBe('target loop');
      expect(h.kernel.getVariables().k).toBe(2);
      expect(h.kernel.getVariables().n).toBe(1);
      expect(warningCodes(h)).toEqual(['W_ROUTE_ADJUSTED_CONDITION']);
      const diagnostic = h.onWarning.mock.calls[0]?.[0];
      expectWarningDiagnostic(diagnostic, {
        code: 'W_ROUTE_ADJUSTED_CONDITION',
        fileId: file,
        line: lineOf(dsl, 'while n < 3'),
      });
      expect(diagnostic?.message).toBe('Route seek set n = 1 to satisfy a condition.');
    });
  });
});
