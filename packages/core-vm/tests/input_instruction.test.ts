import { describe, it, expect } from 'vitest';
import { VisualNovelVM, InvalidInputError, VMRuntimeError, isValidInstruction } from '../src/index';
import { compileString } from '@vn-engine/dsl-compiler';
import type {
  Instruction,
  InputInstruction,
  DialogueInstruction,
  StepResult,
  ExpressionAST,
} from '@vn-engine/shared-types';

// ---------------------------------------------------------------------------
// Helpers (type guards, no casts)
// ---------------------------------------------------------------------------

function asInput(stepResult: StepResult): InputInstruction {
  if (stepResult.type !== 'SUSPEND_INPUT') {
    throw new Error(`Expected SUSPEND_INPUT, got ${stepResult.type}`);
  }
  return stepResult.instruction;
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

function lit(value: string | number | boolean): ExpressionAST {
  return { type: 'Literal', value };
}

/** Rolls back until it fails and returns how many rollbacks succeeded (destructive). */
function countRollbacks(vm: VisualNovelVM): number {
  let count = 0;
  while (vm.rollback().success) {
    count++;
    if (count > 1000) throw new Error('rollback loop did not terminate');
  }
  return count;
}

/** Captures the error thrown by fn and asserts it is an InvalidInputError (and a VMRuntimeError). */
function expectInvalidInputError(fn: () => void): void {
  let caught: unknown = undefined;
  try {
    fn();
  } catch (err: unknown) {
    caught = err;
  }
  expect(typeof InvalidInputError).toBe('function');
  expect(caught).toBeInstanceOf(InvalidInputError);
  expect(caught).toBeInstanceOf(VMRuntimeError);
}

interface InputFixture {
  program: Instruction[];
  inputInstr: InputInstruction;
  inputIndex: number;
}

/**
 * SCENE main -> ASSIGN title (global) -> ASSIGN name (scope) -> DIALOGUE D1
 * -> INPUT name -> DIALOGUE 'Chào {name}'
 */
function buildInputProgram(options?: {
  scope?: 'global' | 'local';
  withDefault?: boolean;
}): InputFixture {
  const scope = options?.scope ?? 'global';
  const withDefault = options?.withDefault ?? true;
  const inputInstr: InputInstruction = withDefault
    ? { type: 'INPUT', variable: 'name', prompt: 'Tên {title}?', defaultValue: 'Ren', scope }
    : { type: 'INPUT', variable: 'name', prompt: 'Tên {title}?', scope };
  const program: Instruction[] = [
    { type: 'SCENE', name: 'main' },
    { type: 'ASSIGN', variable: 'title', value: lit('Lady'), scope: 'global' },
    { type: 'ASSIGN', variable: 'name', value: lit('old'), scope },
    { type: 'DIALOGUE', character: null, text: 'D1' },
    inputInstr,
    { type: 'DIALOGUE', character: null, text: 'Chào {name}' },
    { type: 'HALT' },
  ];
  return { program, inputInstr, inputIndex: 4 };
}

/** Runs the VM past D1 and stops at INPUT. */
function runToInput(vm: VisualNovelVM): StepResult {
  const d1 = vm.runUntilInteractive();
  expect(asDialogue(d1.stepResult).text).toBe('D1');
  return vm.runUntilInteractive().stepResult;
}

// ---------------------------------------------------------------------------
// TC-09 (AC-04)
// ---------------------------------------------------------------------------
describe('INPUT instruction in the VM (TASK-dsl-input-command, Phase 4)', () => {
  describe('TC-09: VM suspends at INPUT', () => {
    it('TC-09: returns SUSPEND_INPUT with interpolated prompt copy, keeps defaultValue, leaves program untouched and pointer at INPUT', () => {
      const { program, inputInstr, inputIndex } = buildInputProgram();
      const vm = new VisualNovelVM(program);

      const result = runToInput(vm);
      expect(result.type).toBe('SUSPEND_INPUT');
      const suspended = asInput(result);
      expect(suspended.prompt).toBe('Tên Lady?');
      expect(suspended.defaultValue).toBe('Ren');
      expect(suspended.variable).toBe('name');
      expect(suspended.scope).toBe('global');

      // The instruction in the program is not mutated
      expect(suspended).not.toBe(inputInstr);
      expect(inputInstr.prompt).toBe('Tên {title}?');
      const inProgram = program[inputIndex];
      expect(inProgram).toBe(inputInstr);
      expect(inProgram?.type === 'INPUT' ? inProgram.prompt : undefined).toBe('Tên {title}?');

      // Pointer stays on INPUT
      expect(vm.getState().instructionPointer).toBe(inputIndex);
    });

    it('TC-09: calling runUntilInteractive again at INPUT returns SUSPEND_INPUT and pushes no extra snapshot', () => {
      const { program, inputIndex } = buildInputProgram();

      const once = new VisualNovelVM(program);
      expect(runToInput(once).type).toBe('SUSPEND_INPUT');

      const twice = new VisualNovelVM(program);
      expect(runToInput(twice).type).toBe('SUSPEND_INPUT');
      const again = twice.runUntilInteractive();
      expect(again.stepResult.type).toBe('SUSPEND_INPUT');
      expect(asInput(again.stepResult).prompt).toBe('Tên Lady?');
      expect(again.sideEffects).toHaveLength(0);
      expect(twice.getState().instructionPointer).toBe(inputIndex);

      // Snapshots: D1 + INPUT => exactly one successful rollback, same in both VMs
      expect(countRollbacks(once)).toBe(1);
      expect(countRollbacks(twice)).toBe(1);
    });
  });

  // -------------------------------------------------------------------------
  // TC-10 (AC-05)
  // -------------------------------------------------------------------------
  describe('TC-10: submitInput stores the value and resumes', () => {
    it('TC-10: submitInput("Ren") writes the global variable and the next dialogue interpolates it', () => {
      const { program, inputIndex } = buildInputProgram();
      const vm = new VisualNovelVM(program);
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');

      vm.submitInput('Ren');
      const state = vm.getState();
      expect(state.variables.name).toBe('Ren');
      expect(state.instructionPointer).toBe(inputIndex + 1);

      const next = vm.runUntilInteractive();
      expect(asDialogue(next.stepResult).text).toBe('Chào Ren');
    });

    it('TC-10: scope local writes localVariables, not variables', () => {
      const { program } = buildInputProgram({ scope: 'local' });
      const vm = new VisualNovelVM(program);
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');

      vm.submitInput('Ren');
      const state = vm.getState();
      expect(state.localVariables.name).toBe('Ren');
      expect(state.variables.name).toBeUndefined();

      const next = vm.runUntilInteractive();
      expect(asDialogue(next.stepResult).text).toBe('Chào Ren');
    });

    function buildBranchProgram(): Instruction[] {
      // Mirrors codegen for: input name "?" / if name == "Ren" { yes } else { no }
      return [
        { type: 'SCENE', name: 'main' },
        { type: 'ASSIGN', variable: 'name', value: lit(''), scope: 'global' },
        { type: 'INPUT', variable: 'name', prompt: 'Tên?', scope: 'global' },
        {
          type: 'CONDITIONAL_GOTO',
          condition: {
            type: 'BinaryExpression',
            operator: '==',
            left: { type: 'Identifier', name: 'name' },
            right: lit('Ren'),
          },
          targetScene: 'main.__if_true_0',
        },
        { type: 'GOTO', targetScene: 'main.__if_else_0' },
        { type: 'SCENE', name: 'main.__if_true_0' },
        { type: 'DIALOGUE', character: null, text: 'yes' },
        { type: 'GOTO', targetScene: 'main.__if_end_0' },
        { type: 'SCENE', name: 'main.__if_else_0' },
        { type: 'DIALOGUE', character: null, text: 'no' },
        { type: 'GOTO', targetScene: 'main.__if_end_0' },
        { type: 'SCENE', name: 'main.__if_end_0' },
        { type: 'HALT' },
      ];
    }

    it('TC-10: if name == "Ren" takes the true branch after submitInput("Ren")', () => {
      const vm = new VisualNovelVM(buildBranchProgram());
      expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_INPUT');
      vm.submitInput('Ren');
      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('yes');
    });

    it('TC-10: if name == "Ren" takes the else branch after submitInput("Kai")', () => {
      const vm = new VisualNovelVM(buildBranchProgram());
      expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_INPUT');
      vm.submitInput('Kai');
      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('no');
    });
  });

  // -------------------------------------------------------------------------
  // TC-11 (AC-05)
  // -------------------------------------------------------------------------
  describe('TC-11: submitInput errors and empty string', () => {
    it('TC-11: throws InvalidInputError when the instruction at the pointer is not INPUT', () => {
      const { program } = buildInputProgram();
      const vm = new VisualNovelVM(program);

      // Fresh VM: pointer at SCENE
      expectInvalidInputError(() => vm.submitInput('Ren'));

      // After the input was consumed: pointer at the next DIALOGUE
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
      vm.submitInput('Ren');
      expectInvalidInputError(() => vm.submitInput('again'));
      expect(vm.getState().variables.name).toBe('Ren');
    });

    it('TC-11: throws InvalidInputError after the program has ended', () => {
      const program: Instruction[] = [{ type: 'SCENE', name: 'main' }, { type: 'HALT' }];
      const vm = new VisualNovelVM(program);
      vm.runUntilInteractive();
      expectInvalidInputError(() => vm.submitInput('x'));
    });

    it('TC-11: submitInput("") stores the empty string', () => {
      const { program } = buildInputProgram();
      const vm = new VisualNovelVM(program);
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');

      vm.submitInput('');
      expect(vm.getState().variables.name).toBe('');
      // interpolate() coi '' như giá trị thiếu: không có fallback `??` thì giữ nguyên `{name}`
      // (quy tắc có sẵn trong src/interpolation.ts; writer dùng `{name ?? "..."}`).
      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('Chào {name}');
    });
  });

  // -------------------------------------------------------------------------
  // TC-12 (AC-07, AC-05)
  // -------------------------------------------------------------------------
  describe('TC-12: rollback across INPUT', () => {
    it('TC-12: rollback from the dialogue after INPUT restores INPUT and the old value; next rollback pops INPUT back to D1', () => {
      const { program, inputIndex } = buildInputProgram();
      const vm = new VisualNovelVM(program);
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
      vm.submitInput('Ren');
      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('Chào Ren');

      const first = vm.rollback();
      expect(first.success).toBe(true);
      expect(first.poppedInteractionType).toBe('DIALOGUE');
      expect(first.restoredInteractionType).toBe('INPUT');
      expect(vm.getState().variables.name).toBe('old');
      expect(vm.getState().instructionPointer).toBe(inputIndex);

      const second = vm.rollback();
      expect(second.success).toBe(true);
      expect(second.poppedInteractionType).toBe('INPUT');
      expect(second.restoredInteractionType).toBe('DIALOGUE');
      expect(vm.getState().currentDialogue?.text).toBe('D1');
      expect(vm.getState().variables.name).toBe('old');
    });

    it('TC-12: submitInput after rolling back to INPUT clears roll-forward', () => {
      const { program } = buildInputProgram();
      const vm = new VisualNovelVM(program);
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
      vm.submitInput('Ren');
      vm.runUntilInteractive();

      const rb = vm.rollback();
      expect(rb.restoredInteractionType).toBe('INPUT');
      expect(vm.canRollforward()).toBe(true);

      vm.submitInput('Kai');
      expect(vm.canRollforward()).toBe(false);
      expect(vm.getState().variables.name).toBe('Kai');
      expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('Chào Kai');
    });
  });

  // -------------------------------------------------------------------------
  // TC-13 (AC-08)
  // -------------------------------------------------------------------------
  describe('TC-13: save/load at and after INPUT', () => {
    it('TC-13: serialize at INPUT and restore into a new VM stays at INPUT', () => {
      const { program } = buildInputProgram();
      const vm = new VisualNovelVM(program);
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
      const json = vm.serialize();

      const loaded = new VisualNovelVM(program);
      loaded.restore(json);
      expect(loaded.getActiveInput()).not.toBeNull();
      expect(loaded.getActiveInput()).toEqual({ prompt: 'Tên Lady?', defaultValue: 'Ren' });

      const resumed = loaded.runUntilInteractive();
      expect(resumed.stepResult.type).toBe('SUSPEND_INPUT');
      expect(asInput(resumed.stepResult).prompt).toBe('Tên Lady?');
    });

    it('TC-13: serialize after submitting keeps the value after restore', () => {
      const { program } = buildInputProgram();
      const vm = new VisualNovelVM(program);
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
      vm.submitInput('Ren');
      const json = vm.serialize();

      const loaded = new VisualNovelVM(program);
      loaded.restore(json);
      expect(loaded.getState().variables.name).toBe('Ren');
      expect(loaded.getActiveInput()).toBeNull();
      expect(asDialogue(loaded.runUntilInteractive().stepResult).text).toBe('Chào Ren');
    });
  });

  // -------------------------------------------------------------------------
  // TC-14 (AC-01)
  // -------------------------------------------------------------------------
  describe('TC-14: isValidInstruction for INPUT', () => {
    it('TC-14: accepts valid INPUT (with/without defaultValue, global/local scope)', () => {
      expect(
        isValidInstruction({
          type: 'INPUT',
          variable: 'name',
          prompt: 'Tên?',
          defaultValue: 'Ren',
          scope: 'global',
        }),
      ).toBe(true);
      expect(
        isValidInstruction({ type: 'INPUT', variable: 'name', prompt: 'Tên?', scope: 'global' }),
      ).toBe(true);
      expect(
        isValidInstruction({ type: 'INPUT', variable: 'name', prompt: 'Tên?', scope: 'local' }),
      ).toBe(true);
      expect(
        isValidInstruction({
          type: 'INPUT',
          variable: 'name',
          prompt: '',
          defaultValue: '',
          scope: 'local',
        }),
      ).toBe(true);
    });

    it('TC-14: rejects malformed INPUT', () => {
      const rejected: unknown[] = [
        { type: 'INPUT', prompt: 'Tên?', scope: 'global' },
        { type: 'INPUT', variable: '', prompt: 'Tên?', scope: 'global' },
        { type: 'INPUT', variable: '   ', prompt: 'Tên?', scope: 'global' },
        { type: 'INPUT', variable: 'name', scope: 'global' },
        { type: 'INPUT', variable: 'name', prompt: 'Tên?', defaultValue: 5, scope: 'global' },
        { type: 'INPUT', variable: 'name', prompt: 'Tên?' },
        { type: 'INPUT', variable: 'name', prompt: 'Tên?', scope: 'other' },
      ];
      for (const item of rejected) {
        expect(isValidInstruction(item)).toBe(false);
      }
    });
  });

  // -------------------------------------------------------------------------
  // TC-15 (AC-06)
  // -------------------------------------------------------------------------
  describe('TC-15: getActiveInput', () => {
    it('TC-15: returns null before reaching INPUT and after submitting', () => {
      const { program } = buildInputProgram();
      const vm = new VisualNovelVM(program);
      expect(vm.getActiveInput()).toBeNull();

      const d1 = vm.runUntilInteractive();
      expect(asDialogue(d1.stepResult).text).toBe('D1');
      expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_INPUT');
      vm.submitInput('Ren');
      expect(vm.getActiveInput()).toBeNull();
    });

    it('TC-15b: null on the dialogue right before INPUT, even though the pointer already points at INPUT', () => {
      const { program } = buildInputProgram();

      // Đang hiện D1: con trỏ lệnh đã tăng tới INPUT nhưng VM chưa dừng ở INPUT.
      const atD1 = new VisualNovelVM(program);
      expect(asDialogue(atD1.runUntilInteractive().stepResult).text).toBe('D1');
      expect(atD1.getActiveInput()).toBeNull();

      // Rollback từ INPUT về D1.
      const rolled = new VisualNovelVM(program);
      expect(runToInput(rolled).type).toBe('SUSPEND_INPUT');
      const result = rolled.rollback();
      expect(result.success).toBe(true);
      expect(result.restoredInteractionType).toBe('DIALOGUE');
      expect(rolled.getActiveInput()).toBeNull();

      // Save tại D1 rồi restore.
      const restored = new VisualNovelVM(program);
      restored.restore(atD1.serialize());
      expect(restored.getActiveInput()).toBeNull();
    });

    it('TC-15: at INPUT returns the interpolated prompt and defaultValue', () => {
      const { program } = buildInputProgram();
      const vm = new VisualNovelVM(program);
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
      expect(vm.getActiveInput()).toEqual({ prompt: 'Tên Lady?', defaultValue: 'Ren' });
    });

    it("TC-15: defaultValue is '' when the instruction has none", () => {
      const { program } = buildInputProgram({ withDefault: false });
      const vm = new VisualNovelVM(program);
      expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
      expect(vm.getActiveInput()).toEqual({ prompt: 'Tên Lady?', defaultValue: '' });
    });

    it('TC-15: does not change getState() or the rollback history', () => {
      const { program } = buildInputProgram();

      const probed = new VisualNovelVM(program);
      expect(runToInput(probed).type).toBe('SUSPEND_INPUT');
      const before = JSON.stringify(probed.getState());
      const canRollbackBefore = probed.canRollback();
      const canRollforwardBefore = probed.canRollforward();
      for (let i = 0; i < 3; i++) {
        expect(probed.getActiveInput()).not.toBeNull();
      }
      expect(JSON.stringify(probed.getState())).toBe(before);
      expect(probed.canRollback()).toBe(canRollbackBefore);
      expect(probed.canRollforward()).toBe(canRollforwardBefore);

      const control = new VisualNovelVM(program);
      expect(runToInput(control).type).toBe('SUSPEND_INPUT');

      expect(countRollbacks(probed)).toBe(countRollbacks(control));
    });
  });
});

// ---------------------------------------------------------------------------
// TASK-PLAYER-INPUT-FIXES, Phase 1 (VM): L1 rollback snapshots, L2 restore re-anchoring
// ---------------------------------------------------------------------------

function compileProgram(dsl: string, file: string): Instruction[] {
  const compiled = compileString(dsl, file);
  if (!compiled.success || !compiled.program) {
    throw new Error(`Compile failed for ${file}`);
  }
  return compiled.program;
}

/** D "Start" -> while pass != "ok" { input pass "Mật mã?" } -> D "Done {pass}" */
const WHILE_INPUT_DSL = `
define pass = ""
scene main {
  alice: "Start"
  while pass != "ok" {
    input pass "Mật mã?"
  }
  alice: "Done {pass}"
}
`;

const CHOICE_DSL = `
scene main {
  alice: "Line 1"
  alice: "Line 2"
  choice {
    "Option A": goto .opt_a
    "Option B": goto .opt_b
  }
  scene .opt_a {
    alice: "Chosen A"
  }
  scene .opt_b {
    alice: "Chosen B"
  }
}
`;

describe('TASK-PLAYER-INPUT-FIXES Phase 1: VM snapshot and restore fixes', () => {
  // -------------------------------------------------------------------------
  // TC-01 (AC-01, AC-02): a second stop at the same INPUT pushes its own snapshot
  // -------------------------------------------------------------------------
  it('TASK-PLAYER-INPUT-FIXES TC-01: rollback inside a while loop returns to the second stop at INPUT, then to the first', () => {
    const vm = new VisualNovelVM(compileProgram(WHILE_INPUT_DSL, 'fix_tc01_while.vns'));

    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('Start');
    const firstStop = vm.runUntilInteractive().stepResult;
    expect(asInput(firstStop).prompt).toBe('Mật mã?');
    const inputIp = vm.getState().instructionPointer;

    vm.submitInput('sai');
    const secondStop = vm.runUntilInteractive().stepResult;
    expect(secondStop.type).toBe('SUSPEND_INPUT');
    expect(vm.getState().instructionPointer).toBe(inputIp);
    expect(vm.getState().variables.pass).toBe('sai');

    // Leave the loop, then walk back: Done -> second stop -> first stop -> Start.
    vm.submitInput('ok');
    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('Done ok');

    const backToSecond = vm.rollback();
    expect(backToSecond.success).toBe(true);
    expect(backToSecond.restoredInteractionType).toBe('INPUT');
    expect(vm.getActiveInput()).not.toBeNull();
    expect(vm.getState().variables.pass).toBe('sai');

    const backToFirst = vm.rollback();
    expect(backToFirst.success).toBe(true);
    expect(backToFirst.restoredInteractionType).toBe('INPUT');
    expect(vm.getActiveInput()).not.toBeNull();
    expect(vm.getState().variables.pass).toBe('');

    const backToStart = vm.rollback();
    expect(backToStart.success).toBe(true);
    expect(backToStart.restoredInteractionType).toBe('DIALOGUE');
    expect(vm.getState().currentDialogue?.text).toBe('Start');
  });

  // -------------------------------------------------------------------------
  // TC-02 (AC-01): no duplicate snapshot while still suspended, including after rollback
  // -------------------------------------------------------------------------
  it('TASK-PLAYER-INPUT-FIXES TC-02: repeated runUntilInteractive at INPUT pushes no extra snapshot', () => {
    const { program } = buildInputProgram();
    const vm = new VisualNovelVM(program);
    expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
    for (let i = 0; i < 3; i++) {
      expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_INPUT');
    }
    const rb = vm.rollback();
    expect(rb.success).toBe(true);
    expect(rb.restoredInteractionType).toBe('DIALOGUE');
    expect(vm.getState().currentDialogue?.text).toBe('D1');
  });

  it('TASK-PLAYER-INPUT-FIXES TC-02: after rolling back to INPUT, runUntilInteractive there keeps roll-forward and the next rollback reaches D1', () => {
    const { program } = buildInputProgram();
    const vm = new VisualNovelVM(program);
    expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
    vm.submitInput('Ren');
    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('Chào Ren');

    expect(vm.rollback().restoredInteractionType).toBe('INPUT');
    expect(vm.canRollforward()).toBe(true);
    expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_INPUT');
    expect(vm.canRollforward()).toBe(true);

    const rb = vm.rollback();
    expect(rb.success).toBe(true);
    expect(rb.restoredInteractionType).toBe('DIALOGUE');
    expect(vm.getState().currentDialogue?.text).toBe('D1');
  });

  it('TASK-PLAYER-INPUT-FIXES TC-02: after rolling forward to INPUT, runUntilInteractive there pushes no extra snapshot', () => {
    const { program } = buildInputProgram();
    const vm = new VisualNovelVM(program);
    expect(runToInput(vm).type).toBe('SUSPEND_INPUT');
    vm.submitInput('Ren');
    vm.runUntilInteractive();

    expect(vm.rollback().restoredInteractionType).toBe('INPUT');
    expect(vm.rollback().restoredInteractionType).toBe('DIALOGUE');
    expect(vm.rollforward()).toBe(true);
    expect(vm.getActiveInput()).not.toBeNull();
    expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_INPUT');

    const rb = vm.rollback();
    expect(rb.restoredInteractionType).toBe('DIALOGUE');
    expect(vm.getState().currentDialogue?.text).toBe('D1');
  });

  it('TASK-PLAYER-INPUT-FIXES TC-02: after rolling back to CHOICE, runUntilInteractive there keeps roll-forward and the next rollback reaches Line 2', () => {
    const vm = new VisualNovelVM(compileProgram(CHOICE_DSL, 'fix_tc02_choice.vns'));
    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('Line 1');
    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('Line 2');
    expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_CHOICE');
    for (let i = 0; i < 2; i++) {
      expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_CHOICE');
    }
    vm.choose(0);
    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('Chosen A');

    expect(vm.rollback().restoredInteractionType).toBe('CHOICE');
    expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_CHOICE');
    expect(vm.canRollforward()).toBe(true);

    const rb = vm.rollback();
    expect(rb.success).toBe(true);
    expect(vm.getState().currentDialogue?.text).toBe('Line 2');
  });

  // -------------------------------------------------------------------------
  // TC-03 / TC-04 (AC-03): restore re-anchoring shifts activeExecutingPc
  // -------------------------------------------------------------------------
  const savedProgram: Instruction[] = [
    { type: 'SCENE', name: 'main' },
    { type: 'DIALOGUE', character: null, text: 'D1' },
    { type: 'INPUT', variable: 'name', prompt: 'Tên?', defaultValue: 'Ren', scope: 'global' },
    { type: 'DIALOGUE', character: null, text: 'Chào {name}' },
    { type: 'HALT' },
  ];

  function saveAtInput(): string {
    const vm = new VisualNovelVM(savedProgram);
    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('D1');
    expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_INPUT');
    expect(vm.getState().instructionPointer).toBe(2);
    return vm.serialize();
  }

  it('TASK-PLAYER-INPUT-FIXES TC-03: restore into a program with a scene inserted before main keeps the VM suspended at INPUT', () => {
    const json = saveAtInput();
    const editedProgram: Instruction[] = [
      { type: 'SCENE', name: 'prologue' },
      { type: 'DIALOGUE', character: null, text: 'Prologue line' },
      ...savedProgram,
    ];

    const loaded = new VisualNovelVM(editedProgram);
    const result = loaded.restore(json);
    expect(result.desyncWarning).toBe(true);
    expect(loaded.getState().instructionPointer).toBe(4);
    expect(editedProgram[4]?.type).toBe('INPUT');
    expect(loaded.getState().activeExecutingPc).toBe(loaded.getState().instructionPointer);
    expect(loaded.getActiveInput()).toEqual({ prompt: 'Tên?', defaultValue: 'Ren' });
  });

  it('TASK-PLAYER-INPUT-FIXES TC-04: restore into the same program keeps activeExecutingPc as saved', () => {
    const json = saveAtInput();
    const loaded = new VisualNovelVM(savedProgram);
    const result = loaded.restore(json);
    expect(result.desyncWarning).toBe(false);
    expect(loaded.getState().instructionPointer).toBe(2);
    expect(loaded.getState().activeExecutingPc).toBe(2);
    expect(loaded.getActiveInput()).toEqual({ prompt: 'Tên?', defaultValue: 'Ren' });
  });

  it('TASK-PLAYER-INPUT-FIXES TC-04: restore of a save taken on a dialogue keeps activeExecutingPc as saved', () => {
    const vm = new VisualNovelVM(savedProgram);
    expect(asDialogue(vm.runUntilInteractive().stepResult).text).toBe('D1');
    const savedPc = vm.getState().activeExecutingPc;
    const json = vm.serialize();

    const loaded = new VisualNovelVM(savedProgram);
    loaded.restore(json);
    expect(loaded.getState().activeExecutingPc).toBe(savedPc);
    expect(loaded.getActiveInput()).toBeNull();
  });
});
