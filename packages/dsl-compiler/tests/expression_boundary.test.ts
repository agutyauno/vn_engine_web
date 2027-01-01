import { describe, it, expect } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { compileString } from '../src/compiler';

// A statement on the line after an expression must not be read as part of the expression.

function compileScene(body: string): Instruction[] {
  const result = compileString(
    `define v = 0
define x = 1
define end = 2
define scale = 3
scene a {
${body}
}
scene b {
  return
}
`,
    'boundary.vns',
  );
  expect(result.errors).toBeUndefined();
  if (!result.program) throw new Error('expected a compiled program');
  const start = result.program.findIndex(ins => ins.type === 'SCENE' && ins.name === 'a');
  const stop = result.program.findIndex(ins => ins.type === 'SCENE_END' && ins.sceneName === 'a');
  return result.program.slice(start + 1, stop);
}

const types = (body: string): string[] => compileScene(body).map(ins => ins.type);

describe('statements right after an expression', () => {
  const values = ['false', '1', '"text"', 'v', '(v + 1)', 'v * x', 'x', 'end', 'scale'];
  const statements: Array<[statement: string, type: string]> = [
    ['end', 'HALT'],
    ['pause', 'PAUSE'],
    ['return', 'RETURN'],
    ['goto b', 'GOTO'],
    ['"narration"', 'DIALOGUE'],
    ['end: "a speaker named end"', 'DIALOGUE'],
  ];

  for (const value of values) {
    it(`"~ v = ${value}" ends at the line break before every kind of statement`, () => {
      for (const [statement, type] of statements) {
        expect(types(`  ~ v = ${value}\n  ${statement}`), statement).toEqual(['ASSIGN', type]);
      }
    });
  }

  it('a scene-local define can be followed by end', () => {
    expect(types('  define done = true\n  end')).toEqual(['ASSIGN', 'HALT']);
  });

  it('blank lines and comments between the two lines make no difference', () => {
    expect(types('  ~ v = 1 # last change\n\n  # the end\n  end')).toEqual(['ASSIGN', 'HALT']);
  });

  it('an expression that is not finished still goes on over the line break', () => {
    const [assign, ...rest] = compileScene('  ~ v = x +\n    end\n  end');
    expect(assign).toMatchObject({
      type: 'ASSIGN',
      value: {
        type: 'BinaryExpression',
        operator: '+',
        left: { type: 'Identifier', name: 'x' },
        right: { type: 'Identifier', name: 'end' },
      },
    });
    expect(rest.map(ins => ins.type)).toEqual(['HALT']);
  });

  it('a condition can start with a string or with a variable named end', () => {
    expect(types('  if "a" == "a" {\n    end\n  }')).toContain('HALT');
    expect(types('  while end == 1 {\n    pause\n  }')).toContain('PAUSE');
  });
});
