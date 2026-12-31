import { describe, it, expect } from 'vitest';
import { VisualNovelVM } from '../src/vm';
import type { GuidedRunResult, GuidedRunTarget, GuidedRunWarning } from '../src/vm';
import { compileString, createRouteGuide } from '@vn-engine/dsl-compiler';
import type { Instruction, RouteGuide } from '@vn-engine/shared-types';

// Task: docs/tasks/TASK-route-map-ui.md, Phase B (adjusted conditions in runGuided), TC-14 -> TC-16.
// When the branch on the route is blocked by a condition, runGuided first tries solveCondition:
// solvable -> write the variables (local if a local of that name exists, else global), take the
// real branch, warn `adjusted_condition` with the assignments. Unsolvable -> force as before (AC-17).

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

/** 1-based line number of the only line of `dsl` that contains `needle`. */
function lineOf(dsl: string, needle: string): number {
  const lines = dsl.split('\n');
  const hits = lines.flatMap((text, i) => (text.includes(needle) ? [i + 1] : []));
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

function dialogueIndex(program: Instruction[], text: string): number {
  return indexWhere(
    program,
    ins => ins.type === 'DIALOGUE' && ins.text === text,
    `DIALOGUE "${text}"`,
  );
}

function firstIndexOfType(program: Instruction[], type: Instruction['type']): number {
  return indexWhere(program, ins => ins.type === type, type);
}

type Reached = Extract<GuidedRunResult, { reached: true }>;

function asReached(result: GuidedRunResult): Reached {
  if (!result.reached) {
    throw new Error(`Expected reached: true, got reason ${result.reason}`);
  }
  return result;
}

/** Runs runGuided on a fresh VM with the real route guide from dsl-compiler. */
function guided(
  program: Instruction[],
  target: GuidedRunTarget,
): { vm: VisualNovelVM; result: GuidedRunResult } {
  const vm = new VisualNovelVM(program);
  const result = vm.runGuided({
    target,
    createGuide: (idx: number): RouteGuide => createRouteGuide(program, idx),
  });
  return { vm, result };
}

function expectStandingAt(vm: VisualNovelVM, targetIndex: number): void {
  expect(vm.getState().instructionPointer).toBe(targetIndex);
  expect(vm.getState().activeExecutingPc).toBe(targetIndex);
}

function warningKinds(warnings: GuidedRunWarning[]): string[] {
  return warnings.map(w => w.kind);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VisualNovelVM.runGuided adjusted conditions (TASK-route-map-ui, Phase B)', () => {
  describe('TC-14: a solvable blocking condition is adjusted instead of forced', () => {
    it('TC-14: if/else with goto, target in `warm`, trust = 0: trust = 15 and adjusted_condition', () => {
      const dsl = `
define trust = 0

scene start {
  if trust >= 15 {
    goto warm
  } else {
    goto rain
  }
}

scene warm {
  "target warm"
  end
}

scene rain {
  "rain"
  end
}
`;
      const program = compileProgram(dsl, 'tc14_if.vns');
      const target = dialogueIndex(program, 'target warm');
      const condGoto = firstIndexOfType(program, 'CONDITIONAL_GOTO');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target warm') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(vm.getState().variables['trust']).toBe(15);

      expect(warningKinds(reached.warnings)).toEqual(['adjusted_condition']);
      expect(reached.warnings[0]).toMatchObject({
        kind: 'adjusted_condition',
        instructionIndex: condGoto,
        assignments: [{ name: 'trust', value: 15 }],
      });
      expect(reached.warnings[0]?.loc?.line).toBe(lineOf(dsl, 'if trust >= 15'));
    });

    it('TC-14: target inside `while n < 3` with n = 5: n = 2 and adjusted_condition', () => {
      const dsl = `
define n = 5

scene start {
  while n < 3 {
    "target body"
    ~ n = n + 1
  }
  "after loop"
  end
}
`;
      const program = compileProgram(dsl, 'tc14_while.vns');
      const target = dialogueIndex(program, 'target body');
      const loopStart = firstIndexOfType(program, 'LOOP_START');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target body') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(vm.getState().variables['n']).toBe(2);

      expect(warningKinds(reached.warnings)).toEqual(['adjusted_condition']);
      expect(reached.warnings[0]).toMatchObject({
        kind: 'adjusted_condition',
        instructionIndex: loopStart,
        assignments: [{ name: 'n', value: 2 }],
      });
      expect(reached.warnings[0]?.loc?.line).toBe(lineOf(dsl, 'while n < 3'));
    });
  });

  describe('TC-15: adjusted variables go to the right scope; disabled choice options', () => {
    it('TC-15: a local `mood` blocking an if is written to the local scope, not global', () => {
      const dsl = `
scene start {
  define mood = 0
  if mood > 1 {
    "target mood"
  }
  "after if"
  end
}
`;
      const program = compileProgram(dsl, 'tc15_local.vns');
      const target = dialogueIndex(program, 'target mood');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target mood') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(vm.getState().localVariables['mood']).toBe(2);
      expect(Object.prototype.hasOwnProperty.call(vm.getState().variables, 'mood')).toBe(false);

      expect(warningKinds(reached.warnings)).toEqual(['adjusted_condition']);
      expect(reached.warnings[0]).toMatchObject({
        kind: 'adjusted_condition',
        assignments: [{ name: 'mood', value: 2 }],
      });
    });

    it('TC-15: the only route is a disabled option with `key == true`: key = true, no forced_choice', () => {
      const dsl = `
define key = false

scene start {
  choice {
    if key == true {
      "locked": goto .a
    }
    "open": goto .b
  }

  scene .a {
    "target locked"
    end
  }

  scene .b {
    "dead end"
    end
  }
}
`;
      const program = compileProgram(dsl, 'tc15_choice.vns');
      const target = dialogueIndex(program, 'target locked');
      const choice = firstIndexOfType(program, 'CHOICE');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target locked') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(vm.getState().variables['key']).toBe(true);

      expect(warningKinds(reached.warnings)).toEqual(['adjusted_condition']);
      expect(reached.warnings[0]).toMatchObject({
        kind: 'adjusted_condition',
        instructionIndex: choice,
        assignments: [{ name: 'key', value: true }],
      });
    });
  });

  describe('TC-16: unsolvable conditions are still forced, variables unchanged', () => {
    it('TC-16: `if a > b` (two variables) is forced with forced_condition, a and b unchanged', () => {
      const dsl = `
define a = 0
define b = 5

scene start {
  if a > b {
    "target true"
  }
  "after if"
  end
}
`;
      const program = compileProgram(dsl, 'tc16_if.vns');
      const target = dialogueIndex(program, 'target true');
      const condGoto = firstIndexOfType(program, 'CONDITIONAL_GOTO');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target true') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(reached.warnings).toHaveLength(1);
      expect(reached.warnings[0]?.kind).toBe('forced_condition');
      expect(reached.warnings[0]?.instructionIndex).toBe(condGoto);
      expect(reached.warnings[0]).not.toHaveProperty('assignments');
      expect(vm.getState().variables['a']).toBe(0);
      expect(vm.getState().variables['b']).toBe(5);
    });

    it('TC-16: a disabled option with `has_item("key", inv)` is forced with forced_choice', () => {
      const dsl = `
define inv = 0

scene start {
  choice {
    if has_item("key", inv) {
      "locked": goto .a
    }
    "open": goto .b
  }

  scene .a {
    "target locked"
    end
  }

  scene .b {
    "dead end"
    end
  }
}
`;
      const program = compileProgram(dsl, 'tc16_choice.vns');
      const target = dialogueIndex(program, 'target locked');
      const choice = firstIndexOfType(program, 'CHOICE');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target locked') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(reached.warnings).toHaveLength(1);
      expect(reached.warnings[0]?.kind).toBe('forced_choice');
      expect(reached.warnings[0]?.instructionIndex).toBe(choice);
      expect(vm.getState().variables['inv']).toBe(0);
    });
  });
});

describe('VisualNovelVM.runGuided repeated adjustment of one instruction (TASK-route-map-ui, Phase D)', () => {
  // Trace of the guided run (target "target loop", only inside the loop body):
  // 1. LOOP_START, n = 5: `n < 3` false -> the real branch exits to a dead end -> adjust,
  //    `&&` want true: `n < 3` needs n = 2, `n > 0` already true -> assignments [n = 2].
  // 2. Body: k = 1; `if k >= 2` is false, the real branch (skip) still reaches the target by
  //    looping again -> taken, no warning. n = 2 - 100 = -98.
  // 3. LOOP_START again, n = -98: `n < 3` already true, `n > 0` needs n = 1 -> assignments [n = 1].
  // 4. Body: k = 2; `if k >= 2` true -> "target loop" with n = 1.
  // n = 1 at the target is only possible through the second adjustment (the first one gives 2
  // and the body subtracts 100), and k = 2 shows the body ran twice.
  const loopDsl = `
define n = 5
define k = 0

scene start {
  while n < 3 && n > 0 {
    ~ k = k + 1
    if k >= 2 {
      "target loop"
    }
    ~ n = n - 100
  }
  "after loop"
  end
}
`;

  it('TC-23b: LOOP_START adjusted twice -> one adjusted_condition with the assignments of the last adjustment', () => {
    const program = compileProgram(loopDsl, 'tc23b_loop.vns');
    const target = dialogueIndex(program, 'target loop');
    const loopStart = firstIndexOfType(program, 'LOOP_START');
    const { vm, result } = guided(program, { line: lineOf(loopDsl, 'target loop') });

    const reached = asReached(result);
    expect(reached.targetIndex).toBe(target);
    expectStandingAt(vm, target);

    // The loop body ran twice, so LOOP_START was adjusted twice with different values.
    expect(vm.getState().variables['k']).toBe(2);
    expect(vm.getState().variables['n']).toBe(1);

    const loopWarnings = reached.warnings.filter(
      w => w.kind === 'adjusted_condition' && w.instructionIndex === loopStart,
    );
    expect(loopWarnings).toHaveLength(1);
    expect(warningKinds(reached.warnings)).toEqual(['adjusted_condition']);
    expect(reached.warnings[0]).toMatchObject({
      kind: 'adjusted_condition',
      instructionIndex: loopStart,
      assignments: [{ name: 'n', value: 1 }],
    });
    // The assignments match the variable at the target, not the first adjustment (n = 2).
    expect(reached.warnings[0]?.assignments).toEqual([
      { name: 'n', value: vm.getState().variables['n'] },
    ]);
    expect(reached.warnings[0]?.loc?.line).toBe(lineOf(loopDsl, 'while n < 3'));
  });
});
