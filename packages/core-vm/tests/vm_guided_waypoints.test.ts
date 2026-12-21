import { describe, it, expect } from 'vitest';
import { VisualNovelVM } from '../src/vm';
import type { GuidedRunResult, GuidedRunTarget } from '../src/vm';
import { compileString, createRouteGuide } from '@vn-engine/dsl-compiler';
import type {
  DialogueInstruction,
  Instruction,
  RouteGuide,
  RouteWaypoint,
  StepResult,
} from '@vn-engine/shared-types';

// Task: docs/tasks/TASK-route-map-ui.md, Phase C (waypoints in runGuided), TC-17 -> TC-20.
// runGuided({ ..., waypoints }) passes every waypoint in order before the target (AC-15):
// SCENE -> the pointer only has to reach it; CHOICE + optionIndex -> that option is taken;
// GOTO / CALL / SCENE_END -> the instruction runs as usual. Invalid or unreachable waypoints
// return reached: false, reason 'waypoint_unreachable', waypointIndex (AC-16, 4.2.5).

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
  predicate: (ins: Instruction, index: number) => boolean,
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

function sceneEndIndex(program: Instruction[], sceneName: string): number {
  return indexWhere(
    program,
    ins => ins.type === 'SCENE_END' && ins.sceneName === sceneName,
    `SCENE_END ${sceneName}`,
  );
}

function gotoIndex(program: Instruction[], targetScene: string): number {
  return indexWhere(
    program,
    ins => ins.type === 'GOTO' && ins.targetScene === targetScene,
    `GOTO ${targetScene}`,
  );
}

/** First instruction of `type` after the SCENE named `inScene`. */
function firstInScene(program: Instruction[], inScene: string, type: Instruction['type']): number {
  const start = sceneIndex(program, inScene);
  return indexWhere(program, (ins, i) => i > start && ins.type === type, `${type} in ${inScene}`);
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
  waypoints?: ReadonlyArray<RouteWaypoint>,
): { vm: VisualNovelVM; result: GuidedRunResult } {
  const vm = new VisualNovelVM(program);
  const result = vm.runGuided({
    target,
    createGuide: (idx: number): RouteGuide => createRouteGuide(program, idx),
    ...(waypoints !== undefined ? { waypoints } : {}),
  });
  return { vm, result };
}

function expectStandingAt(vm: VisualNovelVM, targetIndex: number): void {
  expect(vm.getState().instructionPointer).toBe(targetIndex);
  expect(vm.getState().activeExecutingPc).toBe(targetIndex);
}

/** Asserts a waypoint_unreachable result at `waypointIndex`. */
function expectWaypointUnreachable(result: GuidedRunResult, waypointIndex: number): void {
  const failed = asNotReached(result);
  expect(failed.reason).toBe('waypoint_unreachable');
  expect(failed.waypointIndex).toBe(waypointIndex);
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

// TC-17: two options both reach chapter1; option 1 sets path = 2 in an intermediate scene.
const choiceDsl = `
define path = 0

scene start {
  choice {
    "direct": goto chapter1
    "detour": goto .detour
  }

  scene .detour {
    ~ path = 2
    goto chapter1
  }
}

scene chapter1 {
  "target chapter1"
  end
}
`;

// TC-18 / TC-20: bell or courtyard, then a gate choice, then finale.
const courtyardDsl = `
define marker = 1
define bell_rung = false
define courtyard_seen = false
define picked = 0

scene start {
  choice {
    "bell": goto .bell
    "courtyard": goto .courtyard
  }

  scene .bell {
    ~ bell_rung = true
    goto .gate
  }

  scene .courtyard {
    ~ courtyard_seen = true
    goto .gate
  }

  scene .gate {
    choice {
      "left": goto .left
      "right": goto .right
    }
  }

  scene .left {
    ~ picked = 1
    goto finale
  }

  scene .right {
    ~ picked = 2
    goto finale
  }
}

scene finale {
  "target finale"
  end
}

scene orphan {
  "orphan line"
  goto finale
}
`;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VisualNovelVM.runGuided with waypoints (TASK-route-map-ui, Phase C)', () => {
  describe('TC-17: CHOICE waypoint takes the given option', () => {
    it('TC-17: without waypoints the shortest route takes option 0 (path stays 0)', () => {
      const program = compileProgram(choiceDsl, 'tc17_base.vns');
      const target = dialogueIndex(program, 'target chapter1');
      const { vm, result } = guided(program, { line: lineOf(choiceDsl, 'target chapter1') });

      expect(asReached(result).targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(vm.getState().variables['path']).not.toBe(2);
    });

    it('TC-17: waypoint { CHOICE, optionIndex: 1 } goes through .detour, path = 2 at the target', () => {
      const program = compileProgram(choiceDsl, 'tc17.vns');
      const target = dialogueIndex(program, 'target chapter1');
      const choice = firstIndexOfType(program, 'CHOICE');
      const { vm, result } = guided(program, { line: lineOf(choiceDsl, 'target chapter1') }, [
        { instructionIndex: choice, optionIndex: 1 },
      ]);

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expect(reached.warnings).toEqual([]);
      expectStandingAt(vm, target);
      expect(vm.getState().variables['path']).toBe(2);
    });
  });

  describe('TC-18: SCENE waypoints', () => {
    it('TC-18: without waypoints the shortest route goes through .bell', () => {
      const program = compileProgram(courtyardDsl, 'tc18_base.vns');
      const { vm, result } = guided(program, { scene: 'finale' });

      expect(asReached(result).targetIndex).toBe(sceneIndex(program, 'finale'));
      expect(vm.getState().variables['bell_rung']).toBe(true);
      expect(vm.getState().variables['courtyard_seen']).toBe(false);
    });

    it('TC-18: SCENE waypoint .courtyard: courtyard variable set, bell variable not', () => {
      const program = compileProgram(courtyardDsl, 'tc18.vns');
      const target = sceneIndex(program, 'finale');
      const { vm, result } = guided(program, { scene: 'finale' }, [
        { instructionIndex: sceneIndex(program, 'start.courtyard') },
      ]);

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expect(reached.warnings).toEqual([]);
      expectStandingAt(vm, target);
      expect(vm.getState().variables['courtyard_seen']).toBe(true);
      expect(vm.getState().variables['bell_rung']).toBe(false);
    });

    it('TC-18: two waypoints in order (SCENE .courtyard, then CHOICE option 1 in .gate)', () => {
      const program = compileProgram(courtyardDsl, 'tc18_two.vns');
      const target = dialogueIndex(program, 'target finale');
      const gateChoice = firstInScene(program, 'start.gate', 'CHOICE');
      const { vm, result } = guided(program, { line: lineOf(courtyardDsl, 'target finale') }, [
        { instructionIndex: sceneIndex(program, 'start.courtyard') },
        { instructionIndex: gateChoice, optionIndex: 1 },
      ]);

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expect(reached.warnings).toEqual([]);
      expectStandingAt(vm, target);
      const vars = vm.getState().variables;
      expect(vars['courtyard_seen']).toBe(true);
      expect(vars['bell_rung']).toBe(false);
      // Without the CHOICE waypoint the gate would take option 0 (picked = 1).
      expect(vars['picked']).toBe(2);
    });
  });

  describe('TC-19: GOTO, CALL and SCENE_END waypoints', () => {
    it('TC-19: GOTO waypoint inside an if with a solvable condition: reached, adjusted_condition', () => {
      const dsl = `
define trust = 0
define visited = 0

scene start {
  if trust > 10 {
    goto .secret
  }
  goto .plain

  scene .secret {
    ~ visited = 1
    goto finale
  }

  scene .plain {
    ~ visited = 2
    goto finale
  }
}

scene finale {
  "target finale"
  end
}
`;
      const program = compileProgram(dsl, 'tc19_goto.vns');
      const target = dialogueIndex(program, 'target finale');
      const condGoto = firstIndexOfType(program, 'CONDITIONAL_GOTO');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target finale') }, [
        { instructionIndex: gotoIndex(program, 'start.secret') },
      ]);

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expectStandingAt(vm, target);
      expect(reached.warnings).toHaveLength(1);
      const warning = reached.warnings[0];
      expect(warning?.kind).toBe('adjusted_condition');
      expect(warning?.instructionIndex).toBe(condGoto);
      expect(warning?.assignments).toEqual([{ name: 'trust', value: 11 }]);
      const vars = vm.getState().variables;
      expect(vars['trust']).toBe(11);
      expect(vars['visited']).toBe(1);
    });

    describe('TC-19: CALL waypoint', () => {
      const dsl = `
define via = 0

scene start {
  choice {
    "a": goto .a
    "b": goto .b
  }

  scene .a {
    ~ via = 1
    call .helper
    "back in a"
    goto .after
  }

  scene .b {
    ~ via = 2
    call .helper
    "back in b"
    goto .after
  }

  scene .after {
    "target after"
    end
  }

  scene .helper {
    "target helper"
    return
  }
}
`;

      it('TC-19: entering the called scene through the waypoint CALL keeps its frame; return goes back to it', () => {
        const program = compileProgram(dsl, 'tc19_call.vns');
        const target = dialogueIndex(program, 'target helper');
        const callInB = firstInScene(program, 'start.b', 'CALL');
        const { vm, result } = guided(program, { line: lineOf(dsl, 'target helper') }, [
          { instructionIndex: callInB },
        ]);

        const reached = asReached(result);
        expect(reached.targetIndex).toBe(target);
        expect(reached.warnings).toEqual([]);
        expectStandingAt(vm, target);
        expect(vm.getState().variables['via']).toBe(2);
        const callStack = vm.getState().callStack;
        expect(callStack).toHaveLength(1);
        expect(callStack[0]?.ip).toBe(callInB + 1);
        expect(callStack[0]?.targetScene).toBe('start.helper');

        // Play on: the target line, then RETURN pops back to the line after the CALL in .b.
        expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('target helper');
        expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('back in b');
        expect(vm.getState().callStack).toHaveLength(0);
      });

      it('TC-19: target after the call: the run returns to the caller of the waypoint CALL', () => {
        const program = compileProgram(dsl, 'tc19_call_after.vns');
        const target = dialogueIndex(program, 'target after');
        const callInB = firstInScene(program, 'start.b', 'CALL');
        const { vm, result } = guided(program, { line: lineOf(dsl, 'target after') }, [
          { instructionIndex: callInB },
        ]);

        expect(asReached(result).targetIndex).toBe(target);
        expectStandingAt(vm, target);
        expect(vm.getState().callStack).toHaveLength(0);
        expect(vm.getState().variables['via']).toBe(2);
      });
    });

    it('TC-19: SCENE_END waypoint of a scene that runs on: the run continues into the next scene', () => {
      const dsl = `
define via = 0

scene start {
  choice {
    "jump": goto .c
    "walk": goto .b
  }

  scene .b {
    ~ via = 2
  }

  scene .c {
    "target c"
    end
  }
}
`;
      const program = compileProgram(dsl, 'tc19_scene_end.vns');
      const target = dialogueIndex(program, 'target c');
      const { vm, result } = guided(program, { line: lineOf(dsl, 'target c') }, [
        { instructionIndex: sceneEndIndex(program, 'start.b') },
      ]);

      const reached = asReached(result);
      expect(reached.targetIndex).toBe(target);
      expect(reached.warnings).toEqual([]);
      expectStandingAt(vm, target);
      // Without the waypoint the choice takes option 0 straight to .c (via stays 0).
      expect(vm.getState().variables['via']).toBe(2);
      expect(vm.getState().callStack).toHaveLength(0);
    });
  });

  describe('TC-20: invalid or unreachable waypoints', () => {
    describe('TC-20: invalid waypoints fail before any instruction runs', () => {
      type InvalidCase = {
        name: string;
        waypoints: (program: Instruction[]) => RouteWaypoint[];
        waypointIndex: number;
      };
      const cases: InvalidCase[] = [
        {
          name: 'negative instruction index',
          waypoints: () => [{ instructionIndex: -1 }],
          waypointIndex: 0,
        },
        {
          name: 'instruction index past the program',
          waypoints: program => [
            { instructionIndex: sceneIndex(program, 'start.courtyard') },
            { instructionIndex: program.length },
          ],
          waypointIndex: 1,
        },
        {
          name: 'index of a DIALOGUE',
          waypoints: program => [{ instructionIndex: dialogueIndex(program, 'target finale') }],
          waypointIndex: 0,
        },
        {
          name: 'CHOICE without optionIndex',
          waypoints: program => [
            { instructionIndex: sceneIndex(program, 'start.courtyard') },
            { instructionIndex: firstInScene(program, 'start.gate', 'CHOICE') },
          ],
          waypointIndex: 1,
        },
        {
          name: 'CHOICE with optionIndex 5 of 2 options',
          waypoints: program => [
            { instructionIndex: firstInScene(program, 'start.gate', 'CHOICE'), optionIndex: 5 },
          ],
          waypointIndex: 0,
        },
        {
          name: 'GOTO with optionIndex',
          waypoints: program => [
            { instructionIndex: sceneIndex(program, 'start.courtyard') },
            { instructionIndex: gotoIndex(program, 'start.gate'), optionIndex: 0 },
          ],
          waypointIndex: 1,
        },
      ];

      for (const c of cases) {
        it(`TC-20: ${c.name} -> waypoint_unreachable at ${c.waypointIndex}, preamble not run`, () => {
          const program = compileProgram(courtyardDsl, 'tc20_invalid.vns');
          const { vm, result } = guided(program, { scene: 'finale' }, c.waypoints(program));

          expectWaypointUnreachable(result, c.waypointIndex);
          // Checked before the preamble: no instruction ran, so `define marker = 1` did not.
          expect(vm.getState().variables['marker']).toBeUndefined();
        });
      }
    });

    it('TC-20: waypoint in a scene the start cannot reach -> waypoint_unreachable at 0', () => {
      const program = compileProgram(courtyardDsl, 'tc20_orphan.vns');
      const { result } = guided(program, { scene: 'finale' }, [
        { instructionIndex: sceneIndex(program, 'orphan') },
      ]);

      expectWaypointUnreachable(result, 0);
    });

    it('TC-20: second waypoint before the first with no way back -> waypoint_unreachable at 1', () => {
      const program = compileProgram(courtyardDsl, 'tc20_order.vns');
      const gateChoice = firstInScene(program, 'start.gate', 'CHOICE');
      const { result } = guided(program, { scene: 'finale' }, [
        { instructionIndex: gateChoice, optionIndex: 1 },
        { instructionIndex: sceneIndex(program, 'start.courtyard') },
      ]);

      expectWaypointUnreachable(result, 1);
    });

    it('TC-20: CHOICE waypoint option leads to a dead end while another option reaches the target -> waypoint_unreachable at 0, not no_route', () => {
      const dsl = `
scene start {
  choice {
    "go": goto finale
    "die": goto .dead
  }

  scene .dead {
    "dead end"
    end
  }
}

scene finale {
  "target finale"
  end
}
`;
      const program = compileProgram(dsl, 'tc20_dead_end.vns');
      const choice = firstIndexOfType(program, 'CHOICE');
      // The target itself is reachable (through option 0).
      expect(asReached(guided(program, { scene: 'finale' }).result).targetIndex).toBe(
        sceneIndex(program, 'finale'),
      );

      const { result } = guided(program, { scene: 'finale' }, [
        { instructionIndex: choice, optionIndex: 1 },
      ]);

      expectWaypointUnreachable(result, 0);
    });

    it('TC-20: waypoints: [] gives the same result and state as a run without waypoints', () => {
      const program = compileProgram(courtyardDsl, 'tc20_empty.vns');
      const target: GuidedRunTarget = { line: lineOf(courtyardDsl, 'target finale') };
      const plain = guided(program, target);
      const empty = guided(program, target, []);

      expect(empty.result).toEqual(plain.result);
      expect(empty.vm.getState().variables).toEqual(plain.vm.getState().variables);
      expect(empty.vm.getState().instructionPointer).toBe(plain.vm.getState().instructionPointer);
    });
  });
});
