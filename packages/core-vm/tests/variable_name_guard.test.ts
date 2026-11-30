import { describe, it, expect } from 'vitest';
import { VisualNovelVM, PrototypePollutionError } from '../src/index';
import type { Instruction, ExpressionAST, VMState } from '@vn-engine/shared-types';

// TASK-reserved-variables-literal-braces, Pha 2 (TC-05..TC-11, AC-04..AC-06).

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FORBIDDEN = ['__proto__', 'constructor', 'prototype'] as const;

function lit(value: string | number | boolean | null): ExpressionAST {
  return { type: 'Literal', value };
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Reads the VM's live (non-cloned) state. `getState()` returns a JSON clone, which
 * cannot show whether the prototype of the live `variables` object was replaced.
 */
function liveState(vm: VisualNovelVM): VMState {
  const state: unknown = Reflect.get(vm, 'state');
  if (!state || typeof state !== 'object') {
    throw new Error('VM has no state object');
  }
  return state as VMState;
}

/** Asserts that no forbidden name is an own key and the prototype is intact. */
function expectCleanRecord(record: object): void {
  for (const key of FORBIDDEN) {
    expect(hasOwn(record, key)).toBe(false);
  }
  expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
}

function expectCleanVariables(vm: VisualNovelVM): void {
  const live = liveState(vm);
  expectCleanRecord(live.variables);
  expectCleanRecord(live.localVariables);
  const cloned = vm.getState();
  expectCleanRecord(cloned.variables);
  expectCleanRecord(cloned.localVariables);
}

function expectPollutionError(fn: () => void): void {
  let caught: unknown = undefined;
  try {
    fn();
  } catch (err: unknown) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(PrototypePollutionError);
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} is not an object`);
  }
  return value as Record<string, unknown>;
}

/** Adds an own enumerable key (works for "__proto__" too, unlike plain assignment). */
function defineOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

// ---------------------------------------------------------------------------
// TC-05 / TC-06: ASSIGN
// ---------------------------------------------------------------------------

describe('Variable name guard: ASSIGN (AC-04)', () => {
  it('TC-05: preamble ASSIGN __proto__ (global, before the first SCENE) makes executePreamble() throw PrototypePollutionError', () => {
    const program: Instruction[] = [
      { type: 'ASSIGN', variable: 'gold', value: lit(5), scope: 'global' },
      { type: 'ASSIGN', variable: '__proto__', value: lit(1), scope: 'global' },
      { type: 'SCENE', name: 'main' },
      { type: 'DIALOGUE', character: 'a', text: 'Hello' },
    ];
    const vm = new VisualNovelVM(program);

    expectPollutionError(() => vm.executePreamble());

    const live = liveState(vm);
    expect(Object.getPrototypeOf(live.variables)).toBe(Object.prototype);
    expect(hasOwn(live.variables, '__proto__')).toBe(false);
    expectCleanVariables(vm);
  });

  it('TC-06: global ASSIGN constructor inside a scene makes runUntilInteractive() throw; variables unchanged', () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'main' },
      { type: 'ASSIGN', variable: 'gold', value: lit(5), scope: 'global' },
      { type: 'ASSIGN', variable: 'hp', value: lit(3), scope: 'local' },
      { type: 'DIALOGUE', character: 'a', text: 'Before' },
      { type: 'ASSIGN', variable: 'constructor', value: lit(1), scope: 'global' },
      { type: 'DIALOGUE', character: 'a', text: 'After' },
    ];
    const vm = new VisualNovelVM(program);
    vm.runUntilInteractive();
    const before = vm.getState();

    expectPollutionError(() => vm.runUntilInteractive());

    const after = vm.getState();
    expect(after.variables).toEqual(before.variables);
    expect(after.localVariables).toEqual(before.localVariables);
    expectCleanVariables(vm);
  });

  it('TC-06: local ASSIGN prototype inside a scene makes runUntilInteractive() throw; localVariables unchanged', () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'main' },
      { type: 'ASSIGN', variable: 'gold', value: lit(5), scope: 'global' },
      { type: 'ASSIGN', variable: 'hp', value: lit(3), scope: 'local' },
      { type: 'DIALOGUE', character: 'a', text: 'Before' },
      { type: 'ASSIGN', variable: 'prototype', value: lit(2), scope: 'local' },
      { type: 'DIALOGUE', character: 'a', text: 'After' },
    ];
    const vm = new VisualNovelVM(program);
    vm.runUntilInteractive();
    const before = vm.getState();

    expectPollutionError(() => vm.runUntilInteractive());

    const after = vm.getState();
    expect(after.variables).toEqual(before.variables);
    expect(after.localVariables).toEqual(before.localVariables);
    expectCleanVariables(vm);
  });

  it('TC-06: scene ASSIGN __proto__ whose right-hand side evaluates to null still throws', () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'main' },
      { type: 'DIALOGUE', character: 'a', text: 'Before' },
      { type: 'ASSIGN', variable: '__proto__', value: lit(null), scope: 'global' },
      { type: 'DIALOGUE', character: 'a', text: 'After' },
    ];
    const vm = new VisualNovelVM(program);
    vm.runUntilInteractive();
    const before = vm.getState();

    expectPollutionError(() => vm.runUntilInteractive());

    expect(vm.getState().variables).toEqual(before.variables);
    expectCleanVariables(vm);
  });

  it('TC-06: preamble ASSIGN __proto__ whose right-hand side evaluates to null still throws', () => {
    const program: Instruction[] = [
      { type: 'ASSIGN', variable: '__proto__', value: lit(null), scope: 'global' },
      { type: 'SCENE', name: 'main' },
      { type: 'DIALOGUE', character: 'a', text: 'Hello' },
    ];
    const vm = new VisualNovelVM(program);

    expectPollutionError(() => vm.executePreamble());

    expectCleanVariables(vm);
  });
});

// ---------------------------------------------------------------------------
// TC-07: submitInput
// ---------------------------------------------------------------------------

function buildInputProgram(variable: string, scope: 'global' | 'local'): Instruction[] {
  return [
    { type: 'SCENE', name: 'main' },
    { type: 'ASSIGN', variable: 'gold', value: lit(5), scope: 'global' },
    { type: 'ASSIGN', variable: 'hp', value: lit(3), scope: 'local' },
    { type: 'DIALOGUE', character: 'a', text: 'D1' },
    { type: 'INPUT', variable, prompt: 'Name?', scope },
    { type: 'DIALOGUE', character: 'a', text: 'D-after-input' },
    { type: 'SCENE', name: 'other' },
    { type: 'DIALOGUE', character: 'a', text: 'D2' },
    { type: 'DIALOGUE', character: 'a', text: 'D3' },
  ];
}

describe('Variable name guard: submitInput (AC-04)', () => {
  it('TC-07: INPUT __proto__ (global) makes submitInput() throw; state unchanged, prototype intact', () => {
    const vm = new VisualNovelVM(buildInputProgram('__proto__', 'global'));
    vm.runUntilInteractive(); // D1
    const suspended = vm.runUntilInteractive(); // INPUT
    expect(suspended.stepResult.type).toBe('SUSPEND_INPUT');
    const before = vm.getState();

    expectPollutionError(() => vm.submitInput('x'));

    const after = vm.getState();
    expect(after.variables).toEqual(before.variables);
    expect(after.localVariables).toEqual(before.localVariables);
    expect(after.instructionPointer).toBe(before.instructionPointer);
    expectCleanVariables(vm);
  });

  it('TC-07: INPUT __proto__ (scope local) makes submitInput() throw; state unchanged, prototype intact', () => {
    const vm = new VisualNovelVM(buildInputProgram('__proto__', 'local'));
    vm.runUntilInteractive(); // D1
    vm.runUntilInteractive(); // INPUT
    const before = vm.getState();

    expectPollutionError(() => vm.submitInput('x'));

    const after = vm.getState();
    expect(after.variables).toEqual(before.variables);
    expect(after.localVariables).toEqual(before.localVariables);
    expect(after.instructionPointer).toBe(before.instructionPointer);
    expectCleanVariables(vm);
  });

  it('TC-07: a rejected submitInput() at INPUT __proto__ keeps the roll-forward history', () => {
    const vm = new VisualNovelVM(buildInputProgram('__proto__', 'global'));
    vm.runUntilInteractive(); // D1 snapshot
    vm.runUntilInteractive(); // INPUT snapshot
    // Leave the INPUT without submitting so a later snapshot exists after it.
    vm.jumpToScene('other');
    const d2 = vm.runUntilInteractive(); // D2 snapshot
    expect(d2.stepResult.type).toBe('SUSPEND_DIALOGUE');

    // history [D1, INPUT, D2] -> back to D1 -> forward to INPUT
    expect(vm.rollback().success).toBe(true);
    expect(vm.rollback().success).toBe(true);
    expect(vm.rollforward()).toBe(true);

    const inputIndex = 4;
    expect(vm.getState().instructionPointer).toBe(inputIndex);
    expect(vm.runUntilInteractive().stepResult.type).toBe('SUSPEND_INPUT');
    expect(vm.canRollforward()).toBe(true);
    const before = vm.getState();

    expectPollutionError(() => vm.submitInput('x'));

    expect(vm.canRollforward()).toBe(true);
    expect(vm.getState().variables).toEqual(before.variables);
    expect(vm.getState().instructionPointer).toBe(inputIndex);
    expectCleanVariables(vm);
  });
});

// ---------------------------------------------------------------------------
// TC-08 / TC-09: setVariable
// ---------------------------------------------------------------------------

function buildDialogueProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'main' },
    { type: 'ASSIGN', variable: 'gold', value: lit(5), scope: 'global' },
    { type: 'DIALOGUE', character: 'a', text: 'Hello' },
  ];
}

describe('Variable name guard: setVariable (AC-05)', () => {
  it.each([
    ['__proto__', undefined],
    ['constructor', 'global'],
    ['prototype', 'local'],
  ] as const)(
    'TC-08: setVariable(%s, 1, %s) throws PrototypePollutionError and leaves state unchanged',
    (name, scope) => {
      const vm = new VisualNovelVM(buildDialogueProgram());
      vm.runUntilInteractive();
      const before = vm.getState();

      expectPollutionError(() => vm.setVariable(name, 1, scope));

      expect(vm.getState()).toEqual(before);
      expectCleanVariables(vm);
    },
  );

  it('TC-09: setVariable("toString", 5) without scope writes an own key into variables, not localVariables', () => {
    const vm = new VisualNovelVM(buildDialogueProgram());
    vm.runUntilInteractive();
    expect(Object.keys(vm.getState().localVariables)).toEqual([]);

    vm.setVariable('toString', 5);

    const state = vm.getState();
    expect(hasOwn(state.variables, 'toString')).toBe(true);
    expect(state.variables['toString']).toBe(5);
    expect(hasOwn(state.localVariables, 'toString')).toBe(false);
    expect(hasOwn(liveState(vm).localVariables, 'toString')).toBe(false);
  });

  it('TC-09: setVariable("hp", 3) without scope still writes into localVariables when hp is an own local key', () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'main' },
      { type: 'ASSIGN', variable: 'hp', value: lit(10), scope: 'local' },
      { type: 'DIALOGUE', character: 'a', text: 'Hello' },
    ];
    const vm = new VisualNovelVM(program);
    vm.runUntilInteractive();

    vm.setVariable('hp', 3);

    const state = vm.getState();
    expect(state.localVariables['hp']).toBe(3);
    expect(hasOwn(state.variables, 'hp')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// TC-10 / TC-11: restore() and constructor filtering
// ---------------------------------------------------------------------------

/** main: gold = 5 (global), temp = 1 (local), CALL sub; sub: DIALOGUE (VM stops with one call frame). */
function buildCallProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'main' },
    { type: 'ASSIGN', variable: 'gold', value: lit(5), scope: 'global' },
    { type: 'ASSIGN', variable: 'temp', value: lit(1), scope: 'local' },
    { type: 'CALL', targetScene: 'sub' },
    { type: 'DIALOGUE', character: 'a', text: 'Back in main' },
    { type: 'SCENE', name: 'sub' },
    { type: 'ASSIGN', variable: 'inner', value: lit(7), scope: 'local' },
    { type: 'DIALOGUE', character: 'a', text: 'In sub' },
    { type: 'RETURN' },
  ];
}

describe('Variable name guard: restore and constructor (AC-06)', () => {
  it('TC-10: restore() drops forbidden own keys from variables, localVariables and callStack savedLocalVariables', () => {
    const program = buildCallProgram();
    const source = new VisualNovelVM(program);
    source.runUntilInteractive();
    expect(source.getState().callStack.length).toBe(1);

    const save = asRecord(JSON.parse(source.serialize()), 'save');
    const state = asRecord(save['state'], 'save.state');
    const variables = asRecord(state['variables'], 'save.state.variables');
    const localVariables = asRecord(state['localVariables'], 'save.state.localVariables');
    const callStack = state['callStack'];
    if (!Array.isArray(callStack)) throw new Error('save.state.callStack is not an array');
    const frame = asRecord(callStack[0], 'save.state.callStack[0]');
    const savedLocals = asRecord(frame['savedLocalVariables'], 'savedLocalVariables');

    defineOwn(variables, '__proto__', { polluted: true });
    defineOwn(variables, 'constructor', 1);
    defineOwn(localVariables, 'prototype', 2);
    defineOwn(savedLocals, '__proto__', { polluted: true });
    const tampered = JSON.stringify(save);
    expect(tampered).toContain('"__proto__":{"polluted":true}');
    expect(tampered).toContain('"constructor":1');
    expect(tampered).toContain('"prototype":2');

    const vm = new VisualNovelVM(program);
    expect(() => vm.restore(tampered)).not.toThrow();

    const restored = vm.getState();
    const live = liveState(vm);
    for (const record of [
      restored.variables,
      restored.localVariables,
      live.variables,
      live.localVariables,
    ]) {
      expectCleanRecord(record);
    }
    const restoredFrame = restored.callStack[0];
    const liveFrame = live.callStack[0];
    if (!restoredFrame?.savedLocalVariables || !liveFrame?.savedLocalVariables) {
      throw new Error('restored call frame lost savedLocalVariables');
    }
    expectCleanRecord(restoredFrame.savedLocalVariables);
    expectCleanRecord(liveFrame.savedLocalVariables);

    expect(restored.variables['gold']).toBe(5);
    expect(restored.localVariables['inner']).toBe(7);
    expect(restoredFrame.savedLocalVariables['temp']).toBe(1);
    expect(Reflect.get({}, 'polluted')).toBeUndefined();
    expect(Reflect.get(live.variables, 'polluted')).toBeUndefined();
    expect(Reflect.get(restored.variables, 'polluted')).toBeUndefined();
  });

  it('TC-11: constructor filters forbidden keys from initialState.variables and initialState.localVariables', () => {
    const variables: Record<string, string | number | boolean> = JSON.parse(
      '{"__proto__":{"x":1},"hp":3}',
    );
    const localVariables: Record<string, string | number | boolean> =
      JSON.parse('{"constructor":1}');
    expect(hasOwn(variables, '__proto__')).toBe(true);

    const vm = new VisualNovelVM(buildDialogueProgram(), { variables, localVariables });

    const state = vm.getState();
    const live = liveState(vm);
    expectCleanRecord(state.variables);
    expectCleanRecord(state.localVariables);
    expectCleanRecord(live.variables);
    expectCleanRecord(live.localVariables);
    expect(state.variables['hp']).toBe(3);
    expect(Reflect.get(live.variables, 'x')).toBeUndefined();
    expect(Reflect.get(state.variables, 'x')).toBeUndefined();
  });

  it('TC-11: constructor filters forbidden keys from options.initialVariables, also after restore() of a valid save', () => {
    const program = buildDialogueProgram();
    const initialVariables: Record<string, string | number | boolean> = JSON.parse(
      '{"prototype":1,"gold":5}',
    );
    const vm = new VisualNovelVM(program, undefined, { initialVariables });

    expect(hasOwn(vm.getState().variables, 'prototype')).toBe(false);
    expect(hasOwn(liveState(vm).variables, 'prototype')).toBe(false);
    expect(vm.getState().variables['gold']).toBe(5);

    const clean = new VisualNovelVM(program);
    clean.runUntilInteractive();
    vm.restore(clean.serialize());

    expect(hasOwn(vm.getState().variables, 'prototype')).toBe(false);
    expect(hasOwn(liveState(vm).variables, 'prototype')).toBe(false);
    expect(vm.getState().variables['gold']).toBe(5);
    expectCleanVariables(vm);
  });

  it('constructor filters forbidden keys from initialState.callStack[i].savedLocalVariables', () => {
    const savedLocalVariables: Record<string, string | number | boolean> = JSON.parse(
      '{"__proto__":{"x":1},"constructor":2,"temp":7}',
    );
    expect(hasOwn(savedLocalVariables, '__proto__')).toBe(true);

    const vm = new VisualNovelVM(buildDialogueProgram(), {
      callStack: [{ scene: 'main', ip: 0, savedLocalVariables }],
    });

    const liveFrame = liveState(vm).callStack[0];
    const clonedFrame = vm.getState().callStack[0];
    expect(liveFrame).toBeDefined();
    expect(clonedFrame).toBeDefined();
    expectCleanRecord(liveFrame?.savedLocalVariables ?? {});
    expectCleanRecord(clonedFrame?.savedLocalVariables ?? {});
    expect(liveFrame?.savedLocalVariables?.['temp']).toBe(7);
    expect(Reflect.get(liveFrame?.savedLocalVariables ?? {}, 'x')).toBeUndefined();
  });
});
