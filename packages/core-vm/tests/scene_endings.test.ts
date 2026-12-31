import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Instruction, ScriptFile } from '@vn-engine/shared-types';
import { Compiler } from '@vn-engine/dsl-compiler';
import { VisualNovelVM } from '../src/vm';

// Task: docs/tasks/TASK-scene-endings.md, Phase 1, TC-01 -> TC-04.
// The story runs top to bottom inside one file and stops at the end of that file;
// a scene that is being called always returns to its caller.

interface SourceFile {
  id: string;
  content: string;
}

/** Compiles the files in the given array order (`order` = array index). */
function compileFiles(files: SourceFile[]): Instruction[] {
  const scriptFiles: ScriptFile[] = files.map((f, order) => ({
    id: f.id,
    name: f.id,
    content: f.content,
    order,
    version: 1,
  }));
  const result = new Compiler().compile(scriptFiles);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  if (!result.program) throw new Error('expected a compiled program');
  return result.program;
}

/**
 * Plays until the VM halts and returns every dialogue line in order.
 * `picks` holds the choice index to take at each choice, in order.
 */
function playToHalt(vm: VisualNovelVM, picks: number[] = []): string[] {
  const texts: string[] = [];
  const remainingPicks = [...picks];
  for (let i = 0; i < 50; i++) {
    const { stepResult } = vm.runUntilInteractive();
    if (stepResult.type === 'HALTED') {
      expect(remainingPicks).toEqual([]);
      return texts;
    }
    if (stepResult.type === 'SUSPEND_DIALOGUE' && stepResult.instruction.type === 'DIALOGUE') {
      texts.push(stepResult.instruction.text);
    } else if (stepResult.type === 'SUSPEND_CHOICE') {
      const pick = remainingPicks.shift();
      if (pick === undefined) throw new Error('unexpected choice');
      vm.choose(pick);
    } else {
      throw new Error(`unexpected step result: ${stepResult.type}`);
    }
  }
  throw new Error('the story did not halt');
}

function playFrom(program: Instruction[], scene: string, picks: number[] = []): string[] {
  const vm = new VisualNovelVM(program);
  expect(vm.startAt({ scene })).toBe(true);
  return playToHalt(vm, picks);
}

describe('Scene endings at runtime (TASK-scene-endings, Phase 1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('TC-01: scenes in one file run top to bottom', () => {
    it('TC-01: runs from a scene into the plain scene below it', () => {
      const program = compileFiles([
        { id: 'main.vns', content: 'scene morning {\n  "m"\n}\nscene noon {\n  "n"\n}\n' },
      ]);

      expect(playToHalt(new VisualNovelVM(program))).toEqual(['m', 'n']);
    });

    it('TC-01: runs parent -> first sub-scene -> next sub-scene -> plain scene after the last one', () => {
      const program = compileFiles([
        {
          id: 'main.vns',
          content: `
scene house {
  "parent"

  scene .kitchen {
    "first child"
  }

  scene .cellar {
    "second child"
  }
}
scene garden {
  "plain scene"
}
`,
        },
      ]);

      expect(playToHalt(new VisualNovelVM(program))).toEqual([
        'parent',
        'first child',
        'second child',
        'plain scene',
      ]);
    });
  });

  describe('TC-02: the story ends at the end of a file', () => {
    const fileOne: SourceFile = {
      id: 'one.vns',
      content: 'scene one_a {\n  "1a"\n}\nscene one_b {\n  "1b"\n}\n',
    };
    const fileTwo: SourceFile = {
      id: 'two.vns',
      content: 'scene two_a {\n  "2a"\n}\nscene two_b {\n  "2b"\n}\n',
    };

    it('TC-02: halts after the last scene of file one without playing file two', () => {
      const vm = new VisualNovelVM(compileFiles([fileOne, fileTwo]));

      expect(playToHalt(vm)).toEqual(['1a', '1b']);
      // Halted for good: advancing again does not leak into the next file.
      expect(vm.runUntilInteractive().stepResult.type).toBe('HALTED');
    });

    it('TC-02: with the two files swapped, each file still stops at its own end', () => {
      const original = compileFiles([fileOne, fileTwo]);
      const swapped = compileFiles([fileTwo, fileOne]);

      expect(playToHalt(new VisualNovelVM(swapped))).toEqual(['2a', '2b']);
      for (const program of [original, swapped]) {
        expect(playFrom(program, 'one_a')).toEqual(['1a', '1b']);
        expect(playFrom(program, 'two_a')).toEqual(['2a', '2b']);
      }
    });
  });

  describe('TC-03: a called scene returns even when it is the last scene of a file', () => {
    const helpers: SourceFile = {
      id: 'helpers.vns',
      content: 'scene greet {\n  "greet"\n}\n',
    };

    it('TC-03: `call` from file two comes back and continues after the call', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const program = compileFiles([
        helpers,
        { id: 'main.vns', content: 'scene start {\n  "before"\n  call greet\n  "after"\n}\n' },
      ]);

      expect(playFrom(program, 'start')).toEqual(['before', 'greet', 'after']);
    });

    it('TC-03: a `call` option from file two comes back and continues after the choice', () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const program = compileFiles([
        helpers,
        {
          id: 'main.vns',
          content: 'scene start {\n  choice {\n    "Greet": call greet\n  }\n  "after"\n}\n',
        },
      ]);

      expect(playFrom(program, 'start', [0])).toEqual(['greet', 'after']);
    });
  });

  describe('TC-04: goto across files and goto out of a called scene', () => {
    it('TC-04: `goto` from file one plays the target scene in file two', () => {
      const program = compileFiles([
        {
          id: 'one.vns',
          content: 'scene start {\n  "start"\n  goto city\n}\nscene unused {\n  "unused"\n}\n',
        },
        { id: 'two.vns', content: 'scene lobby {\n  "lobby"\n}\nscene city {\n  "city"\n}\n' },
      ]);

      expect(playToHalt(new VisualNovelVM(program))).toEqual(['start', 'city']);
    });

    it('TC-04: a called scene that goes to the last scene of the file halts there', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const vm = new VisualNovelVM(
        compileFiles([
          {
            id: 'one.vns',
            content: `
scene start {
  "start"
  call detour
  "never back"
}
scene detour {
  "detour"
  goto last
}
scene last {
  "last"
}
`,
          },
          { id: 'two.vns', content: 'scene other_file {\n  "other file"\n}\n' },
        ]),
      );

      expect(playToHalt(vm)).toEqual(['start', 'detour', 'last']);
      // The unfinished call is reported by the VM's existing `end` warning.
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining("Script executed 'end' while call stack is not empty"),
      );
    });
  });
});
