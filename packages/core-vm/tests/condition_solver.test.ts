import { describe, it, expect } from 'vitest';
import { solveCondition } from '../src/condition_solver';
import type { ConditionAssignment } from '../src/condition_solver';
import { SandboxEvaluator } from '../src/evaluator';
import { parseExpression } from '@vn-engine/dsl-compiler';

// Task: docs/tasks/TASK-route-map-ui.md, Phase B (condition solver), TC-12, TC-13.
// solveCondition(expr, want, context, evaluator) returns the assignments that make `expr`
// evaluate to `want`, or null when it cannot (table 4.2.4, AC-18). It never mutates `context`.

type Context = Record<string, string | number | boolean>;

const evaluator = new SandboxEvaluator();

function applyAssignments(context: Readonly<Context>, assignments: ConditionAssignment[]): Context {
  const next: Context = { ...context };
  for (const { name, value } of assignments) next[name] = value;
  return next;
}

/** Solves `source` for `want` on a frozen copy of `context` and checks the assignments. */
function expectSolved(
  source: string,
  want: boolean,
  context: Context,
  expected: ConditionAssignment[],
): void {
  const expr = parseExpression(source);
  const frozen = Object.freeze({ ...context });
  const result = solveCondition(expr, want, frozen, evaluator);

  expect(result).toEqual(expected);
  if (result === null) throw new Error(`expected assignments for "${source}"`);
  // Re-evaluating with the assignments applied gives `want` (AC-18).
  expect(Boolean(evaluator.evaluate(expr, applyAssignments(frozen, result)))).toBe(want);
  expect(frozen).toEqual(context);
}

function expectUnsolvable(source: string, want: boolean, context: Context): void {
  const expr = parseExpression(source);
  const frozen = Object.freeze({ ...context });
  expect(solveCondition(expr, want, frozen, evaluator)).toBeNull();
  expect(frozen).toEqual(context);
}

describe('solveCondition (TASK-route-map-ui, Phase B)', () => {
  describe('TC-12: every row of table 4.2.4, want true and want false', () => {
    it('TC-12: bare variable `x`', () => {
      expectSolved('x', true, { x: false }, [{ name: 'x', value: true }]);
      expectSolved('x', false, { x: true }, [{ name: 'x', value: false }]);
    });

    it('TC-12: negation `!e` solves `e` for the opposite value', () => {
      expectSolved('!x', true, { x: true }, [{ name: 'x', value: false }]);
      expectSolved('!x', false, { x: false }, [{ name: 'x', value: true }]);
      expectSolved('!(x > 5)', true, { x: 10 }, [{ name: 'x', value: 5 }]);
      expectSolved('!(x > 5)', false, { x: 0 }, [{ name: 'x', value: 6 }]);
    });

    it('TC-12: `x == c` sets x = c; want false behaves like `x != c`', () => {
      expectSolved('x == 3', true, { x: 0 }, [{ name: 'x', value: 3 }]);
      expectSolved('name == "bob"', true, { name: 'amy' }, [{ name: 'name', value: 'bob' }]);
      expectSolved('flag == true', true, { flag: false }, [{ name: 'flag', value: true }]);

      expectSolved('x == 3', false, { x: 3 }, [{ name: 'x', value: 4 }]);
      expectSolved('flag == true', false, { flag: true }, [{ name: 'flag', value: false }]);
      expectSolved('name == "bob"', false, { name: 'bob' }, [{ name: 'name', value: 'bob_' }]);
    });

    it('TC-12: `x != c`: number c + 1, bool !c, string c + "_"; want false sets x = c', () => {
      expectSolved('x != 3', true, { x: 3 }, [{ name: 'x', value: 4 }]);
      expectSolved('flag != true', true, { flag: true }, [{ name: 'flag', value: false }]);
      expectSolved('name != "bob"', true, { name: 'bob' }, [{ name: 'name', value: 'bob_' }]);

      expectSolved('x != 3', false, { x: 0 }, [{ name: 'x', value: 3 }]);
      expectSolved('flag != true', false, { flag: false }, [{ name: 'flag', value: true }]);
      expectSolved('name != "bob"', false, { name: 'amy' }, [{ name: 'name', value: 'bob' }]);
    });

    it('TC-12: `x > c` sets c + 1; want false behaves like `x <= c`', () => {
      expectSolved('x > 5', true, { x: 0 }, [{ name: 'x', value: 6 }]);
      expectSolved('x > 5', false, { x: 10 }, [{ name: 'x', value: 5 }]);
    });

    it('TC-12: `x >= c` sets c; want false behaves like `x < c`', () => {
      expectSolved('x >= 5', true, { x: 0 }, [{ name: 'x', value: 5 }]);
      expectSolved('x >= 5', false, { x: 10 }, [{ name: 'x', value: 4 }]);
    });

    it('TC-12: `x < c` sets c - 1; want false behaves like `x >= c`', () => {
      expectSolved('x < 5', true, { x: 10 }, [{ name: 'x', value: 4 }]);
      expectSolved('x < 5', false, { x: 0 }, [{ name: 'x', value: 5 }]);
    });

    it('TC-12: `x <= c` sets c; want false behaves like `x > c`', () => {
      expectSolved('x <= 5', true, { x: 10 }, [{ name: 'x', value: 5 }]);
      expectSolved('x <= 5', false, { x: 0 }, [{ name: 'x', value: 6 }]);
    });

    it("TC-12: `lit op x` is flipped to `x op' lit`", () => {
      expectSolved('5 < x', true, { x: 0 }, [{ name: 'x', value: 6 }]);
      expectSolved('10 >= x', true, { x: 20 }, [{ name: 'x', value: 10 }]);
      expectSolved('3 == x', true, { x: 0 }, [{ name: 'x', value: 3 }]);
      expectSolved('5 < x', false, { x: 10 }, [{ name: 'x', value: 5 }]);
    });

    it('TC-12: negative and unary-plus constants (UnaryExpression around a Literal)', () => {
      // Guard: the parser really produces a UnaryExpression for `-2`, so this row is exercised.
      const parsed = parseExpression('trust >= -2');
      expect(parsed).toMatchObject({
        type: 'BinaryExpression',
        right: { type: 'UnaryExpression', operator: '-', argument: { type: 'Literal', value: 2 } },
      });

      expectSolved('trust >= -2', true, { trust: -5 }, [{ name: 'trust', value: -2 }]);
      expectSolved('score != -1', false, { score: 0 }, [{ name: 'score', value: -1 }]);
      expectSolved('x < +3', true, { x: 10 }, [{ name: 'x', value: 2 }]);
    });

    it('TC-12: `a && b` want true solves a then b; want false solves a, else b', () => {
      expectSolved('x > 5 && y == 2', true, { x: 0, y: 0 }, [
        { name: 'x', value: 6 },
        { name: 'y', value: 2 },
      ]);
      expectSolved('x > 5 && y == 2', false, { x: 10, y: 2 }, [{ name: 'x', value: 5 }]);
      // `a` cannot be solved (two variables): fall back to `b` with false.
      expectSolved('x > z && y == 2', false, { x: 10, z: 0, y: 2 }, [{ name: 'y', value: 3 }]);
    });

    it('TC-12: `a || b` want true solves a, else b; want false solves a then b', () => {
      expectSolved('x > 5 || y == 2', true, { x: 0, y: 0 }, [{ name: 'x', value: 6 }]);
      // `a` cannot be solved (two variables): fall back to `b`.
      expectSolved('x > z || y == 2', true, { x: 0, z: 5, y: 0 }, [{ name: 'y', value: 2 }]);
      expectSolved('x > 5 || y == 2', false, { x: 10, y: 2 }, [
        { name: 'x', value: 5 },
        { name: 'y', value: 3 },
      ]);
    });
  });

  describe('TC-13: edge cases and unsolvable expressions', () => {
    it('TC-13: `a && b` with `a` already true only assigns `b`', () => {
      expectSolved('x > 5 && y == 2', true, { x: 10, y: 0 }, [{ name: 'y', value: 2 }]);
    });

    it('TC-13: an expression that already has the wanted value gives no assignment', () => {
      expectSolved('x > 5', true, { x: 10 }, []);
      expectSolved('x > 5', false, { x: 0 }, []);
    });

    it('TC-13: contradictory assignments to the same variable give null (`x > 5 && x < 3`)', () => {
      expectUnsolvable('x > 5 && x < 3', true, { x: 0 });
    });

    it('TC-13: two variables, function calls, arithmetic and string ordering give null', () => {
      expectUnsolvable('x > y', true, { x: 0, y: 5 });
      expectUnsolvable('has_item("key", inv)', true, { inv: 0 });
      expectUnsolvable('x + 1 > 3', true, { x: 0 });
      expectUnsolvable('name < "b"', true, { name: 'zed' });
    });

    it('TC-13: ordering against a bool and a `null` constant give null', () => {
      expectUnsolvable('flag > true', true, { flag: false });
      expectUnsolvable('x == null', true, { x: 0 });
    });

    it('TC-13: the input context is not changed', () => {
      const context: Context = { x: 0, y: 0 };
      const result = solveCondition(parseExpression('x > 5 && y == 2'), true, context, evaluator);
      expect(result).not.toBeNull();
      expect(context).toEqual({ x: 0, y: 0 });
    });
  });
});
