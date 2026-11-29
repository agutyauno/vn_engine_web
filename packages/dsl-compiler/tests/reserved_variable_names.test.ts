import { describe, it, expect } from 'vitest';
import { compileString, type CompileResult } from '../src/compiler';

// Task: docs/tasks/TASK-reserved-variables-literal-braces.md, Phase 1 (compiler), TC-01 -> TC-04.

type CompileError = NonNullable<CompileResult['errors']>[number];

// The constant does not exist yet in VNS_ERROR_CODES; compare by string on purpose.
const RESERVED = 'ERR_SEMANTIC_RESERVED_VAR_NAME';
const UNDEFINED = 'ERR_SEMANTIC_UNDEFINED_VAR';

function errorsWithCode(result: CompileResult, code: string): CompileError[] {
  return (result.errors ?? []).filter(e => e.code === code);
}

function reservedErrorsFor(result: CompileResult, name: string): CompileError[] {
  return errorsWithCode(result, RESERVED).filter(e => e.targetId === name);
}

function undefinedErrorsFor(result: CompileResult, name: string): CompileError[] {
  return errorsWithCode(result, UNDEFINED).filter(e => e.targetId === name);
}

describe('Reserved variable names (TASK-reserved-variables-literal-braces, Phase 1)', () => {
  describe('TC-01: define with a reserved name', () => {
    it('TC-01: top-level `define __proto__ = 1` yields exactly one reserved-name error on its line', () => {
      const dsl = `
define __proto__ = 1
scene main {
  alice: "Xin chào"
}
`;
      const result = compileString(dsl, 'tc01_top.vns');
      expect(result.success).toBe(false);
      const errs = reservedErrorsFor(result, '__proto__');
      expect(errs).toHaveLength(1);
      expect(errs[0]?.loc?.line).toBe(2);
      expect(errorsWithCode(result, RESERVED)).toHaveLength(1);
    });

    it('TC-01: `define constructor = 1` inside a scene yields exactly one reserved-name error on its line', () => {
      const dsl = `
scene main {
  define constructor = 1
  alice: "Xin chào"
}
`;
      const result = compileString(dsl, 'tc01_scene.vns');
      expect(result.success).toBe(false);
      const errs = reservedErrorsFor(result, 'constructor');
      expect(errs).toHaveLength(1);
      expect(errs[0]?.loc?.line).toBe(3);
      expect(errorsWithCode(result, RESERVED)).toHaveLength(1);
    });
  });

  describe('TC-02: assignment and input targets with a reserved name', () => {
    it('TC-02: `~ prototype = 2` in a scene yields a reserved-name error and no undefined-var error for it', () => {
      const dsl = `
scene main {
  ~ prototype = 2
  alice: "Xin chào"
}
`;
      const result = compileString(dsl, 'tc02_assign.vns');
      expect(result.success).toBe(false);
      const errs = reservedErrorsFor(result, 'prototype');
      expect(errs.length).toBeGreaterThanOrEqual(1);
      expect(errs[0]?.loc?.line).toBe(3);
      expect(undefinedErrorsFor(result, 'prototype')).toEqual([]);
    });

    it('TC-02: `input __proto__ "Tên?"` in a scene yields a reserved-name error and no undefined-var error for it', () => {
      const dsl = `
scene main {
  input __proto__ "Tên?"
  alice: "Xin chào"
}
`;
      const result = compileString(dsl, 'tc02_input.vns');
      expect(result.success).toBe(false);
      const errs = reservedErrorsFor(result, '__proto__');
      expect(errs.length).toBeGreaterThanOrEqual(1);
      expect(errs[0]?.loc?.line).toBe(3);
      expect(undefinedErrorsFor(result, '__proto__')).toEqual([]);
    });
  });

  describe('TC-03: reserved names used in expressions and interpolation', () => {
    it('TC-03: `if constructor == 1 { ... }` yields a reserved-name error instead of undefined-var', () => {
      const dsl = `
scene main {
  if constructor == 1 {
    alice: "Một"
  }
}
`;
      const result = compileString(dsl, 'tc03_if.vns');
      expect(result.success).toBe(false);
      const errs = reservedErrorsFor(result, 'constructor');
      expect(errs.length).toBeGreaterThanOrEqual(1);
      expect(errs[0]?.loc?.line).toBe(3);
      expect(undefinedErrorsFor(result, 'constructor')).toEqual([]);
    });

    it('TC-03: `define x = __proto__` yields a reserved-name error instead of undefined-var', () => {
      const dsl = `
define x = __proto__
scene main {
  alice: "Xin chào"
}
`;
      const result = compileString(dsl, 'tc03_define_rhs.vns');
      expect(result.success).toBe(false);
      const errs = reservedErrorsFor(result, '__proto__');
      expect(errs.length).toBeGreaterThanOrEqual(1);
      expect(errs[0]?.loc?.line).toBe(2);
      expect(undefinedErrorsFor(result, '__proto__')).toEqual([]);
    });

    it('TC-03: `~ x = prototype + 1` yields a reserved-name error instead of undefined-var', () => {
      const dsl = `
define x = 0
scene main {
  ~ x = prototype + 1
  alice: "Xin chào"
}
`;
      const result = compileString(dsl, 'tc03_assign_rhs.vns');
      expect(result.success).toBe(false);
      const errs = reservedErrorsFor(result, 'prototype');
      expect(errs.length).toBeGreaterThanOrEqual(1);
      expect(errs[0]?.loc?.line).toBe(4);
      expect(undefinedErrorsFor(result, 'prototype')).toEqual([]);
    });

    it('TC-03: `"Xin chào {constructor}"` yields a reserved-name error instead of undefined-var', () => {
      const dsl = `
scene main {
  alice: "Xin chào {constructor}"
}
`;
      const result = compileString(dsl, 'tc03_interp.vns');
      expect(result.success).toBe(false);
      const errs = reservedErrorsFor(result, 'constructor');
      expect(errs.length).toBeGreaterThanOrEqual(1);
      expect(errs[0]?.loc?.line).toBe(3);
      expect(undefinedErrorsFor(result, 'constructor')).toEqual([]);
    });
  });

  describe('TC-04: names that only resemble reserved names are allowed', () => {
    it('TC-04: proto, my_constructor, prototype_2, Constructor compile without reserved-name errors', () => {
      const dsl = `
define proto = 1
define my_constructor = 1
define prototype_2 = 1
define Constructor = 1
scene main {
  ~ proto = proto + 1
  ~ my_constructor = prototype_2 + Constructor
  input Constructor "Tên?"
  if my_constructor == 2 {
    alice: "Giá trị {proto} {my_constructor} {prototype_2} {Constructor}"
  }
}
`;
      const result = compileString(dsl, 'tc04_similar.vns');
      expect(errorsWithCode(result, RESERVED)).toEqual([]);
      expect(result.errors).toBeUndefined();
      expect(result.success).toBe(true);
    });
  });
});
