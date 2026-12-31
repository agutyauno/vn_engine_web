import { describe, it, expect, vi } from 'vitest';
import { VisualNovelVM } from '../src/vm';
import type { GuidedRunResult, GuidedRunTarget, GuidedRunWarning } from '../src/vm';
import { SceneNotFoundError, VariableNotFoundError } from '../src/errors';
import { compile, compileString, createRouteGuide } from '@vn-engine/dsl-compiler';
import type {
  DialogueInstruction,
  Instruction,
  RouteGuide,
  StepResult,
} from '@vn-engine/shared-types';

// Task: docs/tasks/TASK-route-map-seek.md, Phase B (guided run in the VM), TC-10 -> TC-21.
// runGuided runs on a fresh VM: it runs the preamble, puts the pointer on the start SCENE
// (startScene if it exists, else the first SCENE) and really executes every instruction on the
// way, deciding branch points with the route guide (AC-03..05).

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

function sceneIndex(program: Instruction[], name: string): number {
  return indexWhere(program, ins => ins.type === 'SCENE' && ins.name === name, `SCENE ${name}`);
}

function firstIndexOfType(program: Instruction[], type: Instruction['type']): number {
  return indexWhere(program, ins => ins.type === type, type);
}

function asDialogue(stepResult: StepResult): DialogueInstruction {
  if (stepResult.type !== 'SUSPEND_DIALOGUE') {
    throw new Error(`Expected SUSPEND_DIALOGUE, got ${stepResult.type}`);
  }
  const instr = stepResult.instruction;
  if (instr.type !== 'DIALOGUE') {
    throw new Error(`Expected DIALOGUE instruction, got ${instr.type}`);
  }
  return instr;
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
  extra?: { startScene?: string; maxSteps?: number },
): { vm: VisualNovelVM; result: GuidedRunResult } {
  const vm = new VisualNovelVM(program);
  const result = vm.runGuided({
    target,
    createGuide: (idx: number): RouteGuide => createRouteGuide(program, idx),
    ...extra,
  });
  return { vm, result };
}

/** Asserts the target postconditions shared by every reached run (decision 2). */
function expectStandingAt(vm: VisualNovelVM, targetIndex: number): void {
  expect(vm.getState().instructionPointer).toBe(targetIndex);
  expect(vm.getState().activeExecutingPc).toBe(targetIndex);
  expect(vm.canRollback()).toBe(false);
  expect(vm.canRollforward()).toBe(false);
}

function warningKinds(warnings: GuidedRunWarning[]): Array<GuidedRunWarning['kind']> {
  return warnings.map(w => w.kind);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VisualNovelVM.runGuided (TASK-route-map-seek, Phase B)', () => {
  describe('TC-10: global variable assigned in an earlier scene (SCOPE-07)', () => {
    const dsl = `
define gold = 0

scene start {
  "s1"
  ~ gold = 7
  goto second
}

scene second {
  "target second"
  end
}
`;

    it('TC-10: line target in the next scene sees gold assigned on the way', () => {
      const program = compileProgram(dsl, 'tc10.vns');
      const target = dialogueIndex(program, 'target second');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target second') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expect(reached.warnings).toEqual([]);
      expectStandingAt(vm, target);
      // start: "s1" (does not stop the run) -> gold = 7 -> goto second -> target.
      expect(vm.getState().variables['gold']).toBe(7);
    });

    it('TC-10: scene target resolves to the SCENE and also runs the assignment on the way', () => {
      const program = compileProgram(dsl, 'tc10_scene.vns');
      const target = sceneIndex(program, 'second');
      const { vm, result } = guided(program, { scene: 'second' });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(vm.getState().variables['gold']).toBe(7);
    });
  });

  it('TC-11: local define before the target line in the same scene exists at the target (SCOPE-08)', () => {
    const dsl = `
scene start {
  "s1"
  define mood = 2
  "target mood"
  end
}
`;
    const program = compileProgram(dsl, 'tc11.vns');
    const target = dialogueIndex(program, 'target mood');
    const { vm, result } = guided(program, { line: lineOf(dsl, 'target mood') });

    expect(asReached(result).targetIndex).toBe(target);
    expectStandingAt(vm, target);
    // The local ASSIGN really ran (jumpToLine would skip it).
    expect(vm.getState().localVariables['mood']).toBe(2);
  });

  it('TC-12: target inside a called .sub keeps a real frame, play continues through return (SCOPE-09)', () => {
    const dsl = `
scene main {
  "before"
  call .sub
  "after call"
  end

  scene .sub {
    "in sub target"
    return
  }
}
`;
    const program = compileProgram(dsl, 'tc12.vns');
    const target = dialogueIndex(program, 'in sub target');
    const { vm, result } = guided(program, { line: lineOf(dsl, 'in sub target') });

    expect(asReached(result).targetIndex).toBe(target);
    expectStandingAt(vm, target);
    // CALL pushed one frame on the way.
    const callStack = vm.getState().callStack;
    expect(callStack).toHaveLength(1);
    expect(callStack[0]?.targetScene).toBe('main.sub');

    // Play on: the target line, then RETURN pops the frame back to the caller (no throw).
    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('in sub target');
    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('after call');
    expect(vm.getState().callStack).toHaveLength(0);
  });

  it('TC-13: background, sprite and music follow the route, not file order (SCOPE-10)', () => {
    // File order: decoy (never run), early (has the target), late (the start scene).
    // A file-order scan up to the target would give bg_a / bob / bgm_a.
    const dsl = `
scene decoy {
  background bg_a
  show bob(position: "right")
  play music bgm_a loop: true
  "decoy line"
  end
}

scene early {
  "target early"
  end
}

scene late {
  background bg_b
  show alice.happy(position: "left")
  play music bgm_b loop: true
  "late line"
  goto early
}
`;
    const program = compileProgram(dsl, 'tc13.vns');
    const target = dialogueIndex(program, 'target early');
    const { vm, result } = guided(
      program,
      { line: lineOf(dsl, 'target early') },
      { startScene: 'late' },
    );

    expect(asReached(result).targetIndex).toBe(target);
    expectStandingAt(vm, target);

    const state = vm.getState();
    expect(state.activeBackground?.assetId).toBe('bg_b');
    expect(Object.keys(state.activeSprites ?? {})).toEqual(['alice']);
    expect(state.activeSprites?.['alice']?.variant).toBe('happy');
    expect(state.activeAudio?.['music']?.assetId).toBe('bgm_b');

    const catchUp = vm.getStateCatchUp();
    expect(catchUp.background?.assetId).toBe('bg_b');
    expect([...catchUp.sprites.keys()]).toEqual(['alice']);
    expect(catchUp.audio.get('music')?.assetId).toBe('bgm_b');
  });

  it('TC-14: the real branch of if/else still reaches the target, so it is taken without warning', () => {
    const dsl = `
define gold = 0

scene start {
  if gold >= 10 {
    ~ gold = 1
  } else {
    ~ gold = 2
  }
  "target after if"
  end
}
`;
    const program = compileProgram(dsl, 'tc14.vns');
    const target = dialogueIndex(program, 'target after if');
    const { vm, result } = guided(program, { line: lineOf(dsl, 'target after if') });

    const reached = asReached(result);
    expect(reached.targetIndex).toBe(target);
    expect(reached.warnings).toEqual([]);
    expectStandingAt(vm, target);
    // gold = 0 -> condition false -> else branch.
    expect(vm.getState().variables['gold']).toBe(2);
  });

  describe('TC-15: blocked condition is forced with one forced_condition warning', () => {
    it('TC-15: target only in the true branch of if, condition false', () => {
      const dsl = `
define gold = 0
define need = 10

scene start {
  if gold >= need {
    "target true"
  }
  "after if"
  end
}
`;
      const program = compileProgram(dsl, 'tc15_if.vns');
      const target = dialogueIndex(program, 'target true');
      const condGoto = firstIndexOfType(program, 'CONDITIONAL_GOTO');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target true') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(reached.warnings).toHaveLength(1);
      const warning = reached.warnings[0];
      expect(warning?.kind).toBe('forced_condition');
      expect(warning?.instructionIndex).toBe(condGoto);
      expect(warning?.loc?.line).toBe(lineOf(dsl, 'if gold >= need'));
      // Forcing a branch does not change variables.
      expect(vm.getState().variables['gold']).toBe(0);
      expect(vm.getState().variables['need']).toBe(10);
    });

    it('TC-15: target inside a while body whose condition is false on the first check', () => {
      const dsl = `
define n = 0
define floor = 0

scene start {
  while n > floor {
    "target body"
    ~ n = n - 1
  }
  "after loop"
  end
}
`;
      const program = compileProgram(dsl, 'tc15_while.vns');
      const target = dialogueIndex(program, 'target body');
      const loopStart = firstIndexOfType(program, 'LOOP_START');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target body') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      // n = 0 -> real branch exits the loop; the body is forced once.
      expect(reached.warnings).toHaveLength(1);
      expect(reached.warnings[0]?.kind).toBe('forced_condition');
      expect(reached.warnings[0]?.instructionIndex).toBe(loopStart);
      expect(reached.warnings[0]?.loc?.line).toBe(lineOf(dsl, 'while n > floor'));
    });
  });

  describe('TC-16: choice decisions', () => {
    it('TC-16: disabled option 0 and enabled option 1 both reach the target: option 1, no warning', () => {
      const dsl = `
define gold = 0
define picked = 0

scene start {
  choice {
    if gold > 5 {
      "locked": goto .a
    }
    "open": goto .b
  }

  scene .a {
    ~ picked = 1
    goto .goal
  }

  scene .b {
    ~ picked = 2
    goto .goal
  }

  scene .goal {
    "target goal"
    end
  }
}
`;
      const program = compileProgram(dsl, 'tc16_enabled.vns');
      const target = dialogueIndex(program, 'target goal');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target goal') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expect(reached.warnings).toEqual([]);
      expectStandingAt(vm, target);
      // Equal distance, but option 0 is disabled (gold = 0), so option 1 (.b) is taken.
      expect(vm.getState().variables['picked']).toBe(2);
    });

    it('TC-16: enabled options pick the smallest distance, ties go to the lower index', () => {
      const dsl = `
define gold = 0
define picked = 0

scene start {
  choice {
    "long": goto .a
    "short": goto .b
    "short too": goto .c
  }

  scene .a {
    ~ picked = 1
    if gold > 100 {
      "never"
    }
    goto .goal
  }

  scene .b {
    ~ picked = 2
    goto .goal
  }

  scene .c {
    ~ picked = 3
    goto .goal
  }

  scene .goal {
    "target goal"
    end
  }
}
`;
      const program = compileProgram(dsl, 'tc16_distance.vns');
      const target = dialogueIndex(program, 'target goal');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target goal') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expect(reached.warnings).toEqual([]);
      // Option 0 costs 1 (extra CONDITIONAL_GOTO), options 1 and 2 cost 0 -> lower index 1 (.b).
      expect(vm.getState().variables['picked']).toBe(2);
    });

    it('TC-16: only the disabled option reaches the target: it is forced with one forced_choice', () => {
      const dsl = `
define gold = 0
define need = 5

scene start {
  choice {
    if gold > need {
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
      const program = compileProgram(dsl, 'tc16_forced.vns');
      const target = dialogueIndex(program, 'target locked');
      const choice = firstIndexOfType(program, 'CHOICE');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target locked') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(reached.warnings).toHaveLength(1);
      expect(reached.warnings[0]?.kind).toBe('forced_choice');
      expect(reached.warnings[0]?.instructionIndex).toBe(choice);
      expect(reached.warnings[0]?.loc?.line).toBe(lineOf(dsl, 'choice {'));
    });

    it('TC-16: a `call` option pushes a frame like choose() (with targetScene) and play returns after the choice', () => {
      const dsl = `
scene start {
  choice {
    "visit": call .s
  }
  "after choice"
  end

  scene .s {
    "target in s"
    return
  }
}
`;
      const program = compileProgram(dsl, 'tc16_call.vns');
      const target = dialogueIndex(program, 'target in s');
      const choice = firstIndexOfType(program, 'CHOICE');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target in s') });

      expect(asReached(result).targetIndex).toBe(target);
      expectStandingAt(vm, target);
      const callStack = vm.getState().callStack;
      expect(callStack).toHaveLength(1);
      expect(callStack[0]?.ip).toBe(choice + 1);
      expect(callStack[0]?.targetScene).toBe('start.s');

      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('target in s');
      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('after choice');
    });

    it('TC-16: a `call` option to a scene without return reaches a target after the choice', () => {
      const dsl = `
scene start {
  choice {
    "visit": call .s
  }
  "target after choice"
  end

  scene .s {
    "in s"
  }

  scene .fallthrough {
    "fallthrough"
    end
  }
}
`;
      const program = compileProgram(dsl, 'tc16_call_no_return.vns');
      const target = dialogueIndex(program, 'target after choice');
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target after choice') });
      warnSpy.mockRestore();

      expect(asReached(result).targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(vm.getState().callStack).toHaveLength(0);
    });
  });

  describe('TC-17: input on the way uses the default value', () => {
    it('TC-17: input with and without default, global and local scope', () => {
      const dsl = `
define name = "x"
define code = "y"

scene start {
  define nick = "a"
  input name "Name?" default: "Ren"
  input code "Code?"
  input nick "Nick?" default: "N"
  "target {name}"
  end
}
`;
      const program = compileProgram(dsl, 'tc17.vns');
      const target = dialogueIndex(program, 'target {name}');
      const inputs = program.flatMap((ins, i) => (ins.type === 'INPUT' ? [i] : []));
      expect(inputs).toHaveLength(3);
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target {name}') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(vm.getState().variables['name']).toBe('Ren');
      expect(vm.getState().variables['code']).toBe('');
      expect(vm.getState().localVariables['nick']).toBe('N');
      // One input_default per INPUT, in the order they were passed.
      expect(warningKinds(reached.warnings)).toEqual([
        'input_default',
        'input_default',
        'input_default',
      ]);
      expect(reached.warnings.map(w => w.instructionIndex)).toEqual(inputs);
      expect(reached.warnings[0]?.loc?.line).toBe(lineOf(dsl, 'input name'));

      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('target Ren');
    });

    it('TC-17: an input passed several times inside a loop gives a single warning (decision 9)', () => {
      const dsl = `
define n = 0
define name = "x"

scene start {
  while n < 2 {
    ~ n = n + 1
    input name "Name?"
  }
  "target after loop"
  end
}
`;
      const program = compileProgram(dsl, 'tc17_loop.vns');
      const target = dialogueIndex(program, 'target after loop');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target after loop') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      // Real loop runs twice (n: 0 -> 1 -> 2), the INPUT is passed twice.
      expect(vm.getState().variables['n']).toBe(2);
      expect(vm.getState().variables['name']).toBe('');
      expect(warningKinds(reached.warnings)).toEqual(['input_default']);
    });
  });

  describe('TC-18: runs that do not reach the target', () => {
    it('TC-18: a line after every instruction gives target_not_found', () => {
      const dsl = `
scene start {
  "only"
  end
}
`;
      const program = compileProgram(dsl, 'tc18_line.vns');
      const { result } = guided(program, { line: 999 });

      const failed = asNotReached(result);
      expect(failed.reason).toBe('target_not_found');
      expect(failed.targetIndex).toBeNull();
      expect(failed.warnings).toEqual([]);
    });

    it('TC-18: an unknown scene target gives target_not_found', () => {
      const program = compileProgram(
        `
scene start {
  "only"
  end
}
`,
        'tc18_scene.vns',
      );
      const failed = asNotReached(guided(program, { scene: 'nope' }).result);
      expect(failed.reason).toBe('target_not_found');
      expect(failed.targetIndex).toBeNull();
    });

    it('TC-18: a target with no route from the start scene gives no_route', () => {
      const dsl = `
scene start {
  "s"
  end
}

scene orphan {
  "target orphan"
  end
}
`;
      const program = compileProgram(dsl, 'tc18_noroute.vns');
      const target = dialogueIndex(program, 'target orphan');
      const failed = asNotReached(guided(program, { line: lineOf(dsl, 'target orphan') }).result);

      // start HALTs before falling through into orphan.
      expect(failed.reason).toBe('no_route');
      expect(failed.targetIndex).toBe(target);
    });

    describe('TC-18: step limit', () => {
      const dsl = `
define n = 0

scene start {
  while n < 50 {
    ~ n = n + 1
  }
  "target after loop"
  end
}
`;

      it('TC-18: maxSteps smaller than the instructions needed gives step_limit', () => {
        // No loop to shorten: SCENE + 5 dialogues = 6 instructions before the target.
        const straightDsl = `
scene start {
  "l1"
  "l2"
  "l3"
  "l4"
  "l5"
  "target after lines"
  end
}
`;
        const program = compileProgram(straightDsl, 'tc18_limit.vns');
        const target = dialogueIndex(program, 'target after lines');
        const failed = asNotReached(
          guided(program, { line: lineOf(straightDsl, 'target after lines') }, { maxSteps: 5 })
            .result,
        );
        expect(failed.reason).toBe('step_limit');
        expect(failed.targetIndex).toBe(target);
      });

      it('TC-18: the default step limit is large enough for the same loop', () => {
        const program = compileProgram(dsl, 'tc18_limit_default.vns');
        const target = dialogueIndex(program, 'target after loop');
        const { vm, result } = guided(program, { line: lineOf(dsl, 'target after loop') });
        expect(asReached(result).targetIndex).toBe(target);
        expect(vm.getState().variables['n']).toBe(50);
      });
    });

    it('TC-18: a guide that always answers 0 and a path hitting `end` gives halted', () => {
      const dsl = `
scene start {
  "s"
  end
}

scene other {
  "target other"
  end
}
`;
      const program = compileProgram(dsl, 'tc18_halted.vns');
      const target = dialogueIndex(program, 'target other');
      const vm = new VisualNovelVM(program);
      const result = vm.runGuided({
        target: { line: lineOf(dsl, 'target other') },
        createGuide: (idx: number): RouteGuide => ({ targetIndex: idx, distance: () => 0 }),
      });

      const failed = asNotReached(result);
      expect(failed.reason).toBe('halted');
      expect(failed.targetIndex).toBe(target);
    });
  });

  describe('TC-19: state at the target', () => {
    it('TC-19: dialogues, wait and pause before the target do not stop the run; play resumes at the target', () => {
      const dsl = `
scene start {
  "first"
  wait 1s
  pause
  "second"
  "target line"
  "after target"
  end
}
`;
      const program = compileProgram(dsl, 'tc19.vns');
      const target = dialogueIndex(program, 'target line');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target line') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expect(reached.warnings).toEqual([]);
      // Pointer on the target, no rollback/rollforward to before the target.
      expectStandingAt(vm, target);

      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('target line');
      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('after target');
    });

    it('TC-19: a target on a preamble define counts as reached at the start scene, no warning', () => {
      const dsl = `
define gold = 3

scene start {
  "first"
  end
}
`;
      const program = compileProgram(dsl, 'tc19_preamble.vns');
      const start = sceneIndex(program, 'start');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'define gold') });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(start);
      expect(reached.warnings).toEqual([]);
      expect(vm.getState().instructionPointer).toBe(start);
      // The preamble ran.
      expect(vm.getState().variables['gold']).toBe(3);
      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('first');
    });

    it('TC-19: a preamble target with startScene stands on that start scene', () => {
      const dsl = `
define gold = 3

scene first {
  "in first"
  end
}

scene second {
  "in second"
  end
}
`;
      const program = compileProgram(dsl, 'tc19_preamble_start.vns');
      const second = sceneIndex(program, 'second');
      const { vm, result } = guided(
        program,
        { line: lineOf(dsl, 'define gold') },
        { startScene: 'second' },
      );

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(second);
      expect(reached.warnings).toEqual([]);
      expect(vm.getState().instructionPointer).toBe(second);
    });
  });

  describe('TC-20: start scene', () => {
    const dsl = `
define gold = 0

scene first {
  ~ gold = 5
  "target first"
  goto second
}

scene second {
  "target second {gold}"
  end
}
`;

    it('TC-20: startScene = second does not run the assignment in the first scene', () => {
      const program = compileProgram(dsl, 'tc20_start.vns');
      const target = dialogueIndex(program, 'target second {gold}');
      const { vm, result } = guided(
        program,
        { line: lineOf(dsl, 'target second') },
        { startScene: 'second' },
      );

      expect(asReached(result).targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(vm.getState().variables['gold']).toBe(0);
    });

    it('TC-20: a target in the first scene is not reachable from startScene = second: no_route', () => {
      const program = compileProgram(dsl, 'tc20_noroute.vns');
      const target = dialogueIndex(program, 'target first');
      const failed = asNotReached(
        guided(program, { line: lineOf(dsl, 'target first') }, { startScene: 'second' }).result,
      );
      // second HALTs; nothing goes back to first.
      expect(failed.reason).toBe('no_route');
      expect(failed.targetIndex).toBe(target);
    });

    it('TC-20: an unknown startScene falls back to the first SCENE without throwing', () => {
      const program = compileProgram(dsl, 'tc20_missing.vns');
      const target = dialogueIndex(program, 'target second {gold}');
      const { vm, result } = guided(
        program,
        { line: lineOf(dsl, 'target second') },
        { startScene: 'missing' },
      );

      expect(asReached(result).targetIndex).toBe(target);
      expectStandingAt(vm, target);
      // Started at first: gold = 5 -> goto second.
      expect(vm.getState().variables['gold']).toBe(5);
    });
  });

  describe('TC-21: line target with a fileId in a multi-file project', () => {
    // Both files have a dialogue on line 2.
    const fileA = `scene a_start {
  "a one"
  goto b_start
}
`;
    const fileB = `scene b_start {
  "b one"
  end
}
`;

    function compileTwoFiles(): Instruction[] {
      const result = compile([
        { id: 'tc21-file-a', name: 'a.vns', content: fileA, order: 0, version: 1 },
        { id: 'tc21-file-b', name: 'b.vns', content: fileB, order: 1, version: 1 },
      ]);
      expect(result.errors).toBeUndefined();
      expect(result.success).toBe(true);
      if (!result.program) throw new Error('expected a compiled program for TC-21');
      return result.program;
    }

    it('TC-21: fileId selects the dialogue in the second file', () => {
      const program = compileTwoFiles();
      expect(lineOf(fileA, 'a one')).toBe(2);
      expect(lineOf(fileB, 'b one')).toBe(2);
      const { vm, result } = guided(program, { line: 2, fileId: 'tc21-file-b' });

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(dialogueIndex(program, 'b one'));
      expect(program[reached.targetIndex]?.loc?.fileId).toBe('tc21-file-b');
      expectStandingAt(vm, reached.targetIndex);
    });

    it('TC-21: fileId of the first file selects the dialogue in the first file', () => {
      const program = compileTwoFiles();
      const reached = asReached(guided(program, { line: 2, fileId: 'tc21-file-a' }).result);
      expect(reached.targetIndex).toBe(dialogueIndex(program, 'a one'));
      expect(program[reached.targetIndex]?.loc?.fileId).toBe('tc21-file-a');
    });
  });

  describe('AC-11 (VM level): script errors on the way are thrown, not swallowed', () => {
    it('AC-11: an expression error in an assignment on the way throws VariableNotFoundError', () => {
      // Hand-built: the compiler would reject an undefined variable.
      const program: Instruction[] = [
        { type: 'SCENE', name: 'start' },
        {
          type: 'ASSIGN',
          variable: 'gold',
          value: { type: 'Identifier', name: 'missing_var' },
          scope: 'global',
        },
        {
          type: 'DIALOGUE',
          character: null,
          text: 'target',
          loc: { fileId: 'ac11.vns', line: 3 },
        },
        { type: 'HALT' },
        { type: 'SCENE_END', sceneName: 'start' },
      ];
      const vm = new VisualNovelVM(program);
      // SCENE -> ASSIGN (throws while evaluating) -> target: the real guide sees a straight route.
      expect(() =>
        vm.runGuided({
          target: { line: 3 },
          createGuide: (idx: number): RouteGuide => createRouteGuide(program, idx),
        }),
      ).toThrow(VariableNotFoundError);
    });

    it('AC-11: a goto to a missing scene on the way throws SceneNotFoundError', () => {
      const program: Instruction[] = [
        { type: 'SCENE', name: 'start' },
        { type: 'GOTO', targetScene: 'missing' },
        { type: 'SCENE', name: 'other' },
        {
          type: 'DIALOGUE',
          character: null,
          text: 'target',
          loc: { fileId: 'ac11_goto.vns', line: 3 },
        },
        { type: 'HALT' },
      ];
      const vm = new VisualNovelVM(program);
      expect(() =>
        vm.runGuided({
          target: { line: 3 },
          createGuide: (idx: number): RouteGuide => ({ targetIndex: idx, distance: () => 0 }),
        }),
      ).toThrow(SceneNotFoundError);
    });
  });
});
