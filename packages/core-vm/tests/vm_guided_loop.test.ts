import { describe, it, expect } from 'vitest';
import { VisualNovelVM } from '../src/vm';
import type { GuidedRunResult, GuidedRunTarget } from '../src/vm';
import { compileString, createRouteGuide } from '@vn-engine/dsl-compiler';
import type { Instruction, RouteGuide, RouteWaypoint } from '@vn-engine/shared-types';

// Task: docs/tasks/TASK-route-map-loop-and-call-pins.md, Phase 1 (loops in runGuided), TC-01 -> TC-08.
// When a guided run exceeds maxSteps, runGuided restores the initial VM state and runs once more.
// In that second pass, the first visit of a branch instruction in a segment still follows the real
// branch; from the second visit on, the strictly nearer branch is taken (AC-02..05).

// ---------------------------------------------------------------------------
// Helpers (type guards, no casts)
// ---------------------------------------------------------------------------

function compileProgram(dsl: string, fileName: string): Instruction[] {
  const result = compileString(dsl, fileName);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  const program = result.program;
  if (!program) throw new Error(`expected a compiled program for ${fileName}`);
  return program;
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

function sceneIndex(program: Instruction[], name: string): number {
  return indexWhere(program, ins => ins.type === 'SCENE' && ins.name === name, `SCENE ${name}`);
}

/** Index of the only instruction of `type`; throws when the fixture has several. */
function onlyIndexOfType(program: Instruction[], type: Instruction['type']): number {
  const hits = program.flatMap((ins, i) => (ins.type === type ? [i] : []));
  if (hits.length !== 1) throw new Error(`expected exactly one ${type}, found ${hits.length}`);
  return hits[0]!;
}

type Reached = Extract<GuidedRunResult, { reached: true }>;
type NotReached = Extract<GuidedRunResult, { reached: false }>;

function asReached(result: GuidedRunResult): Reached {
  if (!result.reached) {
    throw new Error(`Expected reached: true, got reason ${result.reason}`);
  }
  return result;
}

function asNotReached(result: GuidedRunResult): NotReached {
  if (result.reached) {
    throw new Error(`Expected reached: false, got reached at ${result.targetIndex}`);
  }
  return result;
}

/** Runs runGuided on a fresh VM with the real route guide from dsl-compiler. */
function guided(
  program: Instruction[],
  target: GuidedRunTarget,
  extra?: { maxSteps?: number; waypoints?: ReadonlyArray<RouteWaypoint> },
): { vm: VisualNovelVM; result: GuidedRunResult } {
  const vm = new VisualNovelVM(program);
  const result = vm.runGuided({
    target,
    createGuide: (idx: number): RouteGuide => createRouteGuide(program, idx),
    ...extra,
  });
  return { vm, result };
}

/** Asserts that the run reached the SCENE `name` and that rollback stops there. */
function expectReachedScene(
  program: Instruction[],
  vm: VisualNovelVM,
  result: GuidedRunResult,
  name: string,
): Reached {
  const reached = asReached(result);
  const target = sceneIndex(program, name);
  expect(reached.targetIndex).toBe(target);
  expect(vm.getState().instructionPointer).toBe(target);
  expect(vm.getState().activeExecutingPc).toBe(target);
  expect(vm.canRollback()).toBe(false);
  expect(vm.canRollforward()).toBe(false);
  return reached;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

// The hub adds one day per visit and leaves by itself on day 7.
// Instructions of a lap that goes back to the hub (8):
//   SCENE loop_hub, ASSIGN, CONDITIONAL_GOTO, GOTO (if end), LABEL (if end), GOTO loop_walk,
//   SCENE loop_walk, CHOICE.
// Instructions of the lap that leaves (5):
//   SCENE loop_hub, ASSIGN, CONDITIONAL_GOTO, LABEL (if true), GOTO loop_exit.
const dayHubDsl = `
define day = 0

scene loop_hub {
  ~ day = day + 1
  if day >= 7 {
    goto loop_exit
  }
  goto loop_walk
}

scene loop_walk {
  choice {
    "back": goto loop_hub
  }
}

scene loop_exit {
  "target exit"
  end
}
`;
const DAY_HUB_SEVEN_LAPS = 6 * 8 + 5; // 53: every day really played
const DAY_HUB_SECOND_PASS = 8 + 5; // 13: one real lap, then the exit on the second visit

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VisualNovelVM.runGuided leaves loops (TASK-route-map-loop-and-call-pins, Phase 1)', () => {
  it('TC-01: hub that only exits with a key: reached, key set, one adjusted_condition', () => {
    const dsl = `
define loop_key = false

scene loop_hub {
  if loop_key {
    goto loop_exit
  }
  goto loop_walk
}

scene loop_walk {
  choice {
    "back": goto loop_hub
  }
}

scene loop_exit {
  "target exit"
  end
}
`;
    const program = compileProgram(dsl, 'loop_tc01.vns');
    const { vm, result } = guided(program, { scene: 'loop_exit' });

    const reached = expectReachedScene(program, vm, result, 'loop_exit');
    expect(vm.getState().variables['loop_key']).toBe(true);
    expect(reached.warnings).toHaveLength(1);
    expect(reached.warnings[0]).toMatchObject({
      kind: 'adjusted_condition',
      instructionIndex: onlyIndexOfType(program, 'CONDITIONAL_GOTO'),
      assignments: [{ name: 'loop_key', value: true }],
    });
  });

  describe('TC-02: the result only contains the second pass', () => {
    it('TC-02: (a) lap counter is 2 with the default step budget', () => {
      const dsl = `
define laps = 0
define loop_key = false

scene loop_hub {
  ~ laps = laps + 1
  if loop_key {
    goto loop_exit
  }
  goto loop_walk
}

scene loop_walk {
  choice {
    "back": goto loop_hub
  }
}

scene loop_exit {
  "target exit"
  end
}
`;
      const program = compileProgram(dsl, 'loop_tc02a.vns');
      const { vm, result } = guided(program, { scene: 'loop_exit' });

      const reached = expectReachedScene(program, vm, result, 'loop_exit');
      // First visit takes the real branch (back), second visit takes the exit.
      expect(vm.getState().variables['laps']).toBe(2);
      expect(vm.getState().variables['loop_key']).toBe(true);
      expect(reached.warnings.map(w => w.kind)).toEqual(['adjusted_condition']);
    });

    it('TC-02: (b) day >= 7 with a budget below seven laps: day adjusted to 7', () => {
      const program = compileProgram(dayHubDsl, 'loop_tc02b.vns');
      const maxSteps = 30;
      expect(maxSteps).toBeLessThan(DAY_HUB_SEVEN_LAPS);
      expect(maxSteps).toBeGreaterThan(DAY_HUB_SECOND_PASS);
      const { vm, result } = guided(program, { scene: 'loop_exit' }, { maxSteps });

      const reached = expectReachedScene(program, vm, result, 'loop_exit');
      expect(vm.getState().variables['day']).toBe(7);
      expect(reached.warnings).toHaveLength(1);
      expect(reached.warnings[0]).toMatchObject({
        kind: 'adjusted_condition',
        instructionIndex: onlyIndexOfType(program, 'CONDITIONAL_GOTO'),
        assignments: [{ name: 'day', value: 7 }],
      });
    });

    it('TC-02: (b) the same script really plays seven days when the budget allows it', () => {
      const program = compileProgram(dayHubDsl, 'loop_tc02b_default.vns');
      // The default budget, then the exact number of instructions of seven laps.
      for (const extra of [{}, { maxSteps: DAY_HUB_SEVEN_LAPS }]) {
        const { vm, result } = guided(program, { scene: 'loop_exit' }, extra);
        const reached = expectReachedScene(program, vm, result, 'loop_exit');
        expect(vm.getState().variables['day']).toBe(7);
        expect(reached.warnings).toEqual([]);
      }
    });

    it('TC-02: stage and call stack keep no trace of the first pass (AC-04)', () => {
      // Every lap calls the hub again (one more frame); the ghost stage only appears from lap 3,
      // which the first pass plays and the second pass never reaches.
      const dsl = `
define laps = 0
define loop_key = false

scene loop_hub {
  background bg_hub
  "hub line"
  ~ laps = laps + 1
  if loop_key {
    goto loop_exit
  }
  if laps >= 3 {
    background bg_late
    show ghost(position: "left")
  }
  goto loop_walk
}

scene loop_walk {
  show alice(position: "right")
  call loop_hub
  end
}

scene loop_exit {
  "target exit"
  end
}
`;
      const program = compileProgram(dsl, 'loop_tc02_trace.vns');
      const { vm, result } = guided(program, { scene: 'loop_exit' }, { maxSteps: 300 });

      expectReachedScene(program, vm, result, 'loop_exit');
      const state = vm.getState();
      expect(state.variables['laps']).toBe(2);
      expect(state.activeBackground?.assetId).toBe('bg_hub');
      expect(Object.keys(state.activeSprites ?? {})).toEqual(['alice']);
      // Second pass: hub -> walk -> call hub -> exit.
      expect(state.callStack).toHaveLength(1);
    });
  });

  it('TC-03: while whose condition is always true: leaves the loop with adjusted_condition', () => {
    const dsl = `
define n = 0
define body_runs = 0

scene start {
  while n >= 0 {
    ~ n = n + 1
    ~ body_runs = body_runs + 1
  }
  goto after_loop
}

scene after_loop {
  "target after loop"
  end
}
`;
    const program = compileProgram(dsl, 'loop_tc03.vns');
    const { vm, result } = guided(program, { scene: 'after_loop' });

    const reached = expectReachedScene(program, vm, result, 'after_loop');
    // The body runs once (first visit of LOOP_START), then n >= 0 is made false with n = -1.
    expect(vm.getState().variables['body_runs']).toBe(1);
    expect(vm.getState().variables['n']).toBe(-1);
    expect(reached.warnings).toHaveLength(1);
    expect(reached.warnings[0]).toMatchObject({
      kind: 'adjusted_condition',
      instructionIndex: onlyIndexOfType(program, 'LOOP_START'),
      assignments: [{ name: 'n', value: -1 }],
    });
  });

  describe('TC-04: hub that only exits with a disabled choice', () => {
    const choiceHubDsl = (condition: string): string => `
define laps = 0
define has_pass = false
define gold = 0
define need = 5

scene loop_hub {
  ~ laps = laps + 1
  choice {
    "back": goto loop_walk
    if ${condition} {
      "leave": goto loop_exit
    }
  }
}

scene loop_walk {
  goto loop_hub
}

scene loop_exit {
  "target exit"
  end
}
`;

    it('TC-04: solvable choice condition gives adjusted_condition', () => {
      const program = compileProgram(choiceHubDsl('has_pass'), 'loop_tc04_solved.vns');
      const { vm, result } = guided(program, { scene: 'loop_exit' });

      const reached = expectReachedScene(program, vm, result, 'loop_exit');
      expect(vm.getState().variables['laps']).toBe(2);
      expect(vm.getState().variables['has_pass']).toBe(true);
      expect(reached.warnings).toHaveLength(1);
      expect(reached.warnings[0]).toMatchObject({
        kind: 'adjusted_condition',
        instructionIndex: onlyIndexOfType(program, 'CHOICE'),
        assignments: [{ name: 'has_pass', value: true }],
      });
    });

    it('TC-04: choice comparing two variables gives forced_choice, variables unchanged', () => {
      const program = compileProgram(choiceHubDsl('gold > need'), 'loop_tc04_forced.vns');
      const { vm, result } = guided(program, { scene: 'loop_exit' });

      const reached = expectReachedScene(program, vm, result, 'loop_exit');
      const vars = vm.getState().variables;
      expect(vars['laps']).toBe(2);
      expect(vars['gold']).toBe(0);
      expect(vars['need']).toBe(5);
      expect(reached.warnings).toHaveLength(1);
      expect(reached.warnings[0]).toMatchObject({
        kind: 'forced_choice',
        instructionIndex: onlyIndexOfType(program, 'CHOICE'),
      });
      expect(reached.warnings[0]?.assignments).toBeUndefined();
    });
  });

  it('TC-05: if comparing two variables in a loop gives forced_condition, variables unchanged', () => {
    const dsl = `
define laps = 0
define gold = 0
define need = 5

scene loop_hub {
  ~ laps = laps + 1
  if gold > need {
    goto loop_exit
  }
  goto loop_walk
}

scene loop_walk {
  goto loop_hub
}

scene loop_exit {
  "target exit"
  end
}
`;
    const program = compileProgram(dsl, 'loop_tc05.vns');
    const { vm, result } = guided(program, { scene: 'loop_exit' });

    const reached = expectReachedScene(program, vm, result, 'loop_exit');
    const vars = vm.getState().variables;
    expect(vars['laps']).toBe(2);
    expect(vars['gold']).toBe(0);
    expect(vars['need']).toBe(5);
    expect(reached.warnings).toHaveLength(1);
    expect(reached.warnings[0]).toMatchObject({
      kind: 'forced_condition',
      instructionIndex: onlyIndexOfType(program, 'CONDITIONAL_GOTO'),
    });
    expect(reached.warnings[0]?.assignments).toBeUndefined();
  });

  describe('TC-06: loops that end by themselves are played in full (regression, AC-01)', () => {
    it('TC-06: while n < 50 runs all 50 laps without warnings', () => {
      const dsl = `
define n = 0

scene start {
  while n < 50 {
    ~ n = n + 1
  }
  goto after_loop
}

scene after_loop {
  "target after loop"
  end
}
`;
      const program = compileProgram(dsl, 'loop_tc06_while.vns');
      const { vm, result } = guided(program, { scene: 'after_loop' });

      const reached = expectReachedScene(program, vm, result, 'after_loop');
      expect(vm.getState().variables['n']).toBe(50);
      expect(reached.warnings).toEqual([]);
    });

    it('TC-06: hub that opens its exit after three laps plays exactly three laps', () => {
      const dsl = `
define laps = 0

scene loop_hub {
  ~ laps = laps + 1
  choice {
    "back": goto loop_walk
    if laps >= 3 {
      "leave": goto loop_exit
    }
  }
}

scene loop_walk {
  goto loop_hub
}

scene loop_exit {
  "target exit"
  end
}
`;
      const program = compileProgram(dsl, 'loop_tc06_hub.vns');
      const { vm, result } = guided(program, { scene: 'loop_exit' });

      const reached = expectReachedScene(program, vm, result, 'loop_exit');
      expect(vm.getState().variables['laps']).toBe(3);
      expect(reached.warnings).toEqual([]);
    });
  });

  describe('TC-07: waypoints with a loop in every segment', () => {
    it('TC-07: a CHOICE and a SCENE waypoint are passed in order, each loop is left once', () => {
      // trail records one digit per step: 1 = loop a, 2 = left, 3 = right, 4 = loop b, 5 = door.
      const dsl = `
define trail = 0
define a = 0
define b = 0

scene start {
  while a >= 0 {
    ~ a = a + 1
    ~ trail = trail * 10 + 1
  }
  choice {
    "left": goto left
    "right": goto right
  }
}

scene left {
  ~ trail = trail * 10 + 2
  goto corridor
}

scene right {
  ~ trail = trail * 10 + 3
  goto corridor
}

scene corridor {
  while b >= 0 {
    ~ b = b + 1
    ~ trail = trail * 10 + 4
  }
  goto door
}

scene door {
  ~ trail = trail * 10 + 5
  goto finale
}

scene finale {
  "target finale"
  end
}
`;
      const program = compileProgram(dsl, 'loop_tc07_order.vns');
      const { vm, result } = guided(
        program,
        { scene: 'finale' },
        {
          maxSteps: 200,
          waypoints: [
            { instructionIndex: onlyIndexOfType(program, 'CHOICE'), optionIndex: 1 },
            { instructionIndex: sceneIndex(program, 'door') },
          ],
        },
      );

      const reached = expectReachedScene(program, vm, result, 'finale');
      expect(vm.getState().variables['trail']).toBe(1345);
      expect(reached.warnings.map(w => ({ kind: w.kind, assignments: w.assignments }))).toEqual([
        { kind: 'adjusted_condition', assignments: [{ name: 'a', value: -1 }] },
        { kind: 'adjusted_condition', assignments: [{ name: 'b', value: -1 }] },
      ]);
    });

    it('TC-07: the same branch follows the real branch again on its first visit in a new segment', () => {
      // trail: 1 = hub, 2 = walk, 3 = gate, 4 = mid, 5 = annex. mid and annex lock the hub again,
      // so all three segments go through the same `if loop_key`.
      const dsl = `
define trail = 0
define loop_key = false

scene hub {
  ~ trail = trail * 10 + 1
  if loop_key {
    goto gate
  }
  goto walk
}

scene walk {
  ~ trail = trail * 10 + 2
  goto hub
}

scene gate {
  ~ trail = trail * 10 + 3
  choice {
    "finale": goto finale
    "annex": goto annex
    "mid": goto mid
  }
}

scene mid {
  ~ trail = trail * 10 + 4
  ~ loop_key = false
  goto hub
}

scene annex {
  ~ trail = trail * 10 + 5
  ~ loop_key = false
  goto hub
}

scene finale {
  "target finale"
  end
}
`;
      const program = compileProgram(dsl, 'loop_tc07_segments.vns');
      const { vm, result } = guided(
        program,
        { scene: 'finale' },
        {
          maxSteps: 200,
          waypoints: [
            { instructionIndex: sceneIndex(program, 'mid') },
            { instructionIndex: sceneIndex(program, 'annex') },
          ],
        },
      );

      const reached = expectReachedScene(program, vm, result, 'finale');
      // Each segment is hub, walk, hub, gate (1213): the first visit takes the real branch.
      // Keeping the visited set across segments would give hub, gate (13) after mid and annex.
      expect(vm.getState().variables['trail']).toBe(12134121351213);
      // Same kind at the same instruction is reported once.
      expect(reached.warnings).toHaveLength(1);
      expect(reached.warnings[0]).toMatchObject({
        kind: 'adjusted_condition',
        instructionIndex: onlyIndexOfType(program, 'CONDITIONAL_GOTO'),
        assignments: [{ name: 'loop_key', value: true }],
      });
    });
  });

  describe('TC-08: the second pass can also hit the step limit', () => {
    it('TC-08: guide with equal distances on an endless loop: step_limit after exactly two passes', () => {
      const dsl = `
define probed = false
define laps = 0
define loop_key = false

scene start {
  ~ probed = has_item("probe")
  goto loop_hub
}

scene loop_hub {
  ~ laps = laps + 1
  if loop_key {
    goto loop_exit
  }
  goto loop_walk
}

scene loop_walk {
  choice {
    if loop_key {
      "leave": goto loop_exit
    }
    "back": goto loop_hub
  }
}

scene loop_exit {
  "target exit"
  end
}
`;
      const program = compileProgram(dsl, 'loop_tc08_equal.vns');
      // Nothing goes back to `start`, so has_item is called exactly once per pass.
      let passes = 0;
      const vm = new VisualNovelVM(program, undefined, {
        customFunctions: {
          has_item: () => {
            passes++;
            return true;
          },
        },
      });
      const result = vm.runGuided({
        target: { scene: 'loop_exit' },
        createGuide: (idx: number): RouteGuide => ({ targetIndex: idx, distance: () => 0 }),
        maxSteps: 100,
      });

      const failed = asNotReached(result);
      expect(failed.reason).toBe('step_limit');
      expect(failed.targetIndex).toBe(sceneIndex(program, 'loop_exit'));
      expect(failed.warnings).toEqual([]);
      expect(passes).toBe(2);
      // One pass: 3 instructions in start, then 8 per lap (see dayHubDsl):
      // floor((100 - 3) / 8) = 12 laps, the last step is the SCENE of lap 13. Not 24: the counter
      // was restored before the second pass.
      expect(vm.getState().variables['laps']).toBe(12);
      expect(vm.getState().variables['loop_key']).toBe(false);
    });

    it('TC-08: the second pass has its own maxSteps budget', () => {
      const program = compileProgram(dayHubDsl, 'loop_tc08_budget.vns');

      const enough = guided(program, { scene: 'loop_exit' }, { maxSteps: DAY_HUB_SECOND_PASS });
      expectReachedScene(program, enough.vm, enough.result, 'loop_exit');
      expect(enough.vm.getState().variables['day']).toBe(7);

      const short = guided(program, { scene: 'loop_exit' }, { maxSteps: DAY_HUB_SECOND_PASS - 1 });
      expect(asNotReached(short.result).reason).toBe('step_limit');
    });
  });
});
