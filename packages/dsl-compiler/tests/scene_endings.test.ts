import { describe, it, expect, vi } from 'vitest';
import type { Instruction, ScriptFile, SourceLocation } from '@vn-engine/shared-types';
import { Compiler, type CompileResult, type CompilerOptions } from '../src/compiler';
import { generateBytecode } from '../src/codegen';
import type { CompileDiagnostic } from '../src/semantic';

// Task: docs/tasks/TASK-scene-endings.md, Phase 1 (TC-05 -> TC-13) and Phase 3 (TC-20 -> TC-22).
// Everything goes through the public compiler API; `scene_flow.ts` is internal.

const RUNS_ON = 'W_SCENE_RUNS_ON';
const FILE_END = 'W_SCENE_ENDS_AT_FILE_END';
const NO_ENDING = 'E_SCENE_NO_ENDING';
const SCENE_ENDING_CODES: ReadonlyArray<string | undefined> = [RUNS_ON, FILE_END];

interface SourceFile {
  id: string;
  content: string;
}

type LeadKind = 'a choice' | 'goto' | 'call';

function runsOnMessage(a: string, b: string, kind: LeadKind): string {
  return `Scene '${a}' continues into '${b}', which is also reached by ${kind}. Add 'goto' or 'end' at the end of '${a}'.`;
}

function fileEndMessage(a: string): string {
  return `The story ends after '${a}', the last scene in this file. Add 'goto' to continue in another scene, or 'end' to finish.`;
}

function compileFiles(files: SourceFile[], options?: CompilerOptions): CompileResult {
  const scriptFiles: ScriptFile[] = files.map((f, order) => ({
    id: f.id,
    name: f.id,
    content: f.content,
    order,
    version: 1,
  }));
  return new Compiler().compile(scriptFiles, options);
}

function programOf(result: CompileResult): Instruction[] {
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  if (!result.program) throw new Error('expected a compiled program');
  return result.program;
}

/** The two new warnings of a successful compile, in the order they were reported. */
function endingWarnings(files: SourceFile[], options?: CompilerOptions): CompileDiagnostic[] {
  const result = compileFiles(files, options);
  programOf(result);
  return (result.warnings ?? []).filter(w => SCENE_ENDING_CODES.includes(w.code));
}

function endingMessages(files: SourceFile[], options?: CompilerOptions): string[] {
  return endingWarnings(files, options).map(w => w.message);
}

function main(content: string): SourceFile[] {
  return [{ id: 'main.vns', content }];
}

function types(program: Instruction[]): string[] {
  return program.map(ins => ins.type);
}

function sceneLoc(program: Instruction[], name: string): SourceLocation {
  const scene = program.find(ins => ins.type === 'SCENE' && ins.name === name);
  if (!scene?.loc) throw new Error(`no SCENE with a location: ${name}`);
  return scene.loc;
}

describe('Bytecode at file boundaries (TASK-scene-endings, Phase 1)', () => {
  const twoScenes = 'scene a {\n  "a"\n}\nscene b {\n  "b"\n}\n';
  const oneScene = 'scene c {\n  "c"\n}\n';

  it('TC-05: puts exactly one HALT after the SCENE_END at the file boundary, located at the scene before it', () => {
    const program = programOf(
      compileFiles([
        { id: 'one.vns', content: twoScenes },
        { id: 'two.vns', content: oneScene },
      ]),
    );

    expect(types(program)).toEqual([
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
      'HALT',
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
    ]);
    expect(program[6]).toEqual({ type: 'HALT', loc: sceneLoc(program, 'b') });
    expect(program[6]?.loc).toEqual({
      fileId: 'one.vns',
      line: 4,
      col: 7,
      endLine: 4,
      endCol: 8,
    });
  });

  it('TC-05: gives one HALT per boundary, none for a file without scenes, none at the end of the program', () => {
    const program = programOf(
      compileFiles([
        { id: 'one.vns', content: twoScenes },
        { id: 'vars.vns', content: 'define score = 1\n' },
        { id: 'two.vns', content: oneScene },
        { id: 'three.vns', content: 'scene d {\n  scene .sub {\n    "sub"\n  }\n}\n' },
      ]),
    );

    expect(types(program)).toEqual([
      'ASSIGN',
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
      'HALT',
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
      'HALT',
      'SCENE',
      'SCENE_END',
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
    ]);
    expect(program[7]?.loc).toEqual(sceneLoc(program, 'b'));
    expect(program[11]?.loc).toEqual(sceneLoc(program, 'c'));
  });

  it('TC-05: a single file compiles to the same bytecode as before', () => {
    const program = programOf(
      compileFiles(
        main('scene a {\n  "a"\n  scene .sub {\n    "sub"\n  }\n}\nscene b {\n  "b"\n}\n'),
      ),
    );

    expect(types(program)).toEqual([
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
      'SCENE',
      'DIALOGUE',
      'SCENE_END',
    ]);
  });

  it('TC-05: scenes without a location count as the same file', () => {
    const locAt = (fileId: string): SourceLocation => ({ fileId, line: 1, col: 7 });
    const build = (locA?: SourceLocation, locB?: SourceLocation): string[] =>
      types(
        generateBytecode({
          type: 'Program',
          scenes: [
            { type: 'Scene', name: 'a', body: [], loc: locA },
            { type: 'Scene', name: 'b', body: [], loc: locB },
          ],
        }),
      );
    const sameFile = ['SCENE', 'SCENE_END', 'SCENE', 'SCENE_END'];

    expect(build(locAt('one.vns'), locAt('two.vns'))).toEqual([
      'SCENE',
      'SCENE_END',
      'HALT',
      'SCENE',
      'SCENE_END',
    ]);
    expect(build(undefined, locAt('two.vns'))).toEqual(sameFile);
    expect(build(locAt('one.vns'), undefined)).toEqual(sameFile);
    expect(build(undefined, undefined)).toEqual(sameFile);
  });
});

describe('W_SCENE_RUNS_ON (TASK-scene-endings, Phase 1)', () => {
  /** `north` (line 2) runs on into `south`; `hub` holds the commands that also lead to `south`. */
  function leadBy(hubBody: string): SourceFile[] {
    return main(`define flag = true
scene north {
  "north"
}
scene south {
  "south"
  end
}
scene hub {
${hubBody}
  end
}
`);
  }

  const northLoc: SourceLocation = {
    fileId: 'main.vns',
    line: 2,
    col: 7,
    endLine: 2,
    endCol: 12,
  };

  const leads: Array<{ title: string; hub: string; kind: LeadKind }> = [
    { title: 'a goto option', hub: '  choice {\n    "Go": goto south\n  }', kind: 'a choice' },
    { title: 'a call option', hub: '  choice {\n    "Go": call south\n  }', kind: 'a choice' },
    { title: 'goto', hub: '  if flag {\n    goto south\n  }', kind: 'goto' },
    { title: 'call', hub: '  call south', kind: 'call' },
    {
      title: 'call, goto and a choice (choice wins)',
      hub: '  call south\n  if flag {\n    goto south\n  }\n  choice {\n    "Go": call south\n  }',
      kind: 'a choice',
    },
    {
      title: 'call and a choice (choice wins)',
      hub: '  call south\n  choice {\n    "Go": goto south\n  }',
      kind: 'a choice',
    },
    {
      title: 'call and goto (goto wins)',
      hub: '  call south\n  if flag {\n    goto south\n  }',
      kind: 'goto',
    },
  ];

  for (const lead of leads) {
    it(`TC-06: warns at the name of A when B is also reached by ${lead.title}`, () => {
      const warnings = endingWarnings(leadBy(lead.hub));

      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.code).toBe(RUNS_ON);
      expect(warnings[0]?.message).toBe(runsOnMessage('north', 'south', lead.kind));
      expect(warnings[0]?.loc).toEqual(northLoc);
      expect(warnings[0]?.targetId).toBeUndefined();
      expect(warnings[0]?.severity).not.toBe('error');
    });
  }

  it('TC-07: a call option inside A itself counts when A then runs into that sub-scene', () => {
    const warnings = endingWarnings(
      main(`scene gate {
  choice {
    "Ask the guard": call .guard
  }
  "done"

  scene .guard {
    "guard"
    end
  }
}
`),
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.code).toBe(RUNS_ON);
    expect(warnings[0]?.message).toBe(runsOnMessage('gate', 'gate.guard', 'a choice'));
    expect(warnings[0]?.loc).toEqual({
      fileId: 'main.vns',
      line: 1,
      col: 7,
      endLine: 1,
      endCol: 11,
    });
  });

  it('TC-07: commands that only live inside B do not count', () => {
    const script = (finaleBody: string): SourceFile[] =>
      main(`define flag = true
scene north {
  "north"
}
scene south {
  if flag {
    goto south
  }
  call south
  choice {
    "Again": goto south
    "Stop": goto finale
  }
}
scene finale {
  ${finaleBody}
}
`);

    expect(endingMessages(script('end'))).toEqual([]);
    // Control: the same command from another scene does count.
    expect(endingMessages(script('goto south'))).toEqual([runsOnMessage('north', 'south', 'goto')]);
  });

  describe('TC-08: no warning', () => {
    it('TC-08: a story written straight through', () => {
      const script = (lastLine: string): SourceFile[] =>
        main(`scene a {
  "a"
  scene .one {
    "one"
  }
  scene .two {
    "two"
  }
}
scene b {
  "b"
}
scene c {
  "c"
  ${lastLine}
}
`);

      expect(endingMessages(script('"the end"'))).toEqual([]);
      // Control: as soon as something leads to `b`, the scene above it is reported.
      expect(endingMessages(script('goto b'))).toEqual([runsOnMessage('a.two', 'b', 'goto')]);
    });

    it('TC-08: A is only called, by `call` or by a call option', () => {
      const script = (startBody: string): SourceFile[] =>
        main(`define flag = true
scene start {
${startBody}
  goto finale
}
scene helper {
  "helper"
}
scene finale {
  end
}
`);

      expect(endingMessages(script('  call helper'))).toEqual([]);
      expect(endingMessages(script('  choice {\n    "Help": call helper\n  }'))).toEqual([]);
      // A `goto` that can never run does not make the scene more than "only called".
      expect(
        endingMessages(script('  call helper\n  if flag {\n    end\n    goto helper\n  }')),
      ).toEqual([]);

      // Controls: a live goto, or no live call at all, ends the exemption.
      const reported = [runsOnMessage('helper', 'finale', 'goto')];
      expect(endingMessages(script('  call helper\n  if flag {\n    goto helper\n  }'))).toEqual(
        reported,
      );
      expect(endingMessages(script('  if flag {\n    end\n    call helper\n  }'))).toEqual(
        reported,
      );
    });

    it('TC-08: A ends with an if/else where both branches goto', () => {
      const script = (elseBody: string): SourceFile[] =>
        main(`define flag = true
scene a {
  if flag {
    goto b
  } else {
    ${elseBody}
  }
}
scene b {
  end
}
scene c {
  end
}
`);

      expect(endingMessages(script('goto c'))).toEqual([]);
      expect(endingMessages(script('"stay"'))).toEqual([runsOnMessage('a', 'b', 'goto')]);
    });

    it('TC-08: A ends with a choice whose options are all goto', () => {
      const script = (action: 'goto' | 'call'): SourceFile[] =>
        main(`scene a {
  choice {
    "B": goto b
    "C": ${action} c
  }
}
scene b {
  end
}
scene c {
  return
}
`);

      expect(endingMessages(script('goto'))).toEqual([]);
      expect(endingMessages(script('call'))).toEqual([runsOnMessage('a', 'b', 'a choice')]);
    });

    it('TC-08: the command leading to B sits after a goto, so it never runs', () => {
      const script = (hubBody: string): SourceFile[] =>
        main(`scene a {
  "a"
}
scene b {
  end
}
scene hub {
  ${hubBody}
}
scene finale {
  end
}
`);

      expect(endingMessages(script('goto finale\n  goto b'))).toEqual([]);
      expect(endingMessages(script('goto finale\n  call b'))).toEqual([]);
      expect(endingMessages(script('goto finale\n  choice {\n    "B": goto b\n  }'))).toEqual([]);
      expect(endingMessages(script('goto b\n  goto finale'))).toEqual([
        runsOnMessage('a', 'b', 'goto'),
      ]);
    });
  });

  it('TC-09: a choice mixing call and goto with nothing after it can reach the end of A', () => {
    const files = main(`scene a {
  choice {
    "Help": call helper
    "B": goto b
  }
}
scene b {
  end
}
scene helper {
  return
}
`);

    expect(endingMessages(files)).toEqual([runsOnMessage('a', 'b', 'a choice')]);
  });

  it('TC-09: a while loop containing goto can be skipped, so A can reach its end', () => {
    const files = main(`define flag = true
scene a {
  while flag {
    goto b
  }
}
scene b {
  end
}
`);

    expect(endingMessages(files)).toEqual([runsOnMessage('a', 'b', 'goto')]);
  });
});

describe('W_SCENE_ENDS_AT_FILE_END (TASK-scene-endings, Phase 1)', () => {
  const one: SourceFile = {
    id: 'one.vns',
    content: 'scene one_a {\n  "1a"\n}\nscene one_b {\n  "1b"\n}\n',
  };
  const two: SourceFile = {
    id: 'two.vns',
    content: 'scene two_a {\n  "2a"\n\n  scene .sub {\n    "2 sub"\n  }\n}\n',
  };

  it('TC-10: reports the last scene of both files, at its name', () => {
    const warnings = endingWarnings([one, two]);

    expect(warnings.map(w => ({ code: w.code, message: w.message, loc: w.loc }))).toEqual([
      {
        code: FILE_END,
        message: fileEndMessage('one_b'),
        loc: { fileId: 'one.vns', line: 4, col: 7, endLine: 4, endCol: 12 },
      },
      {
        code: FILE_END,
        message: fileEndMessage('two_a.sub'),
        loc: { fileId: 'two.vns', line: 4, col: 9, endLine: 4, endCol: 13 },
      },
    ]);
    for (const w of warnings) {
      expect(w.targetId).toBeUndefined();
      expect(w.severity).not.toBe('error');
    }
  });

  it('TC-10: swapping the files gives the same set of warnings', () => {
    const key = (w: CompileDiagnostic): string => JSON.stringify([w.code, w.message, w.loc]);
    const original = endingWarnings([one, two]).map(key).sort();
    const swapped = endingWarnings([two, one]).map(key).sort();

    expect(original).toHaveLength(2);
    expect(swapped).toEqual(original);
  });

  it('TC-10: no warning when only one file has scenes', () => {
    expect(endingMessages([one])).toEqual([]);
    expect(endingMessages([one, { id: 'vars.vns', content: 'define score = 1\n' }])).toEqual([]);
    expect(endingMessages([{ id: 'vars.vns', content: 'define score = 1\n' }, one])).toEqual([]);
    // Control: one scene in the second file is enough.
    expect(
      endingMessages([one, { id: 'extra.vns', content: 'scene extra {\n  end\n}\n' }]),
    ).toEqual([fileEndMessage('one_b')]);
  });

  it('TC-10: no warning when the last scene is only called', () => {
    const files = (startBody: string): SourceFile[] => [
      { id: 'main.vns', content: `define flag = true\nscene start {\n${startBody}\n  end\n}\n` },
      { id: 'helpers.vns', content: 'scene greet {\n  "hi"\n}\n' },
    ];

    expect(endingMessages(files('  call greet'))).toEqual([]);
    expect(endingMessages(files('  choice {\n    "Greet": call greet\n  }'))).toEqual([]);
    // Control: a goto to the same scene makes it reportable.
    expect(endingMessages(files('  call greet\n  if flag {\n    goto greet\n  }'))).toEqual([
      fileEndMessage('greet'),
    ]);
  });
});

describe('Fixing the warnings (TASK-scene-endings, Phase 1)', () => {
  it('TC-11: `goto B` or `end` at the end of A removes W_SCENE_RUNS_ON', () => {
    const script = (lastLine: string): SourceFile[] =>
      main(`scene a {
  "a"
  ${lastLine}
}
scene b {
  end
}
scene hub {
  goto b
}
`);

    expect(endingMessages(script('"still a"'))).toEqual([runsOnMessage('a', 'b', 'goto')]);
    expect(endingMessages(script('goto b'))).toEqual([]);
    expect(endingMessages(script('end'))).toEqual([]);
  });

  it('TC-11: `end` or a goto to another file removes W_SCENE_ENDS_AT_FILE_END', () => {
    const files = (lastLine: string): SourceFile[] => [
      { id: 'one.vns', content: `scene a {\n  "a"\n  ${lastLine}\n}\n` },
      { id: 'two.vns', content: 'scene b {\n  "b"\n  end\n}\n' },
    ];

    expect(endingMessages(files('"still a"'))).toEqual([fileEndMessage('a')]);
    expect(endingMessages(files('end'))).toEqual([]);
    expect(endingMessages(files('goto b'))).toEqual([]);
  });
});

describe('Scenes that are only called, and the entry scene (TASK-scene-endings, Phase 1)', () => {
  it('TC-12: a sub-scene below an only-called sub-scene is not treated as run into', () => {
    const script = (guardLead: string): SourceFile[] =>
      main(`define flag = true
scene gate {
  call .guard
  call .locker
${guardLead}
  goto yard

  scene .guard {
    "guard"
  }

  scene .locker {
    "locker"
  }
}
scene yard {
  end
}
`);

    // `.guard` returns to its caller, so `.locker` stays only-called and does not run into `yard`.
    expect(endingMessages(script('  "wait"'))).toEqual([]);
    // Control: a goto to `.guard` makes it run into `.locker`, which then runs into `yard`.
    expect(endingMessages(script('  if flag {\n    goto .guard\n  }'))).toEqual([
      runsOnMessage('gate.guard', 'gate.locker', 'call'),
      runsOnMessage('gate.locker', 'yard', 'goto'),
    ]);
  });

  it('TC-12: without an entry, the first scene is the entry and is reported even if it is called', () => {
    const files = main(`scene first {
  "first"
}
scene menu {
  call first
  goto hub
}
scene hub {
  goto menu
}
`);
    const reported = [runsOnMessage('first', 'menu', 'goto')];

    expect(endingMessages(files)).toEqual(reported);
    // An entry that cannot be resolved falls back to the first scene.
    expect(endingMessages(files, { resolveEntryScene: () => undefined })).toEqual(reported);
    // With another entry, the first scene is only called.
    expect(endingMessages(files, { resolveEntryScene: () => 'menu' })).toEqual([]);
  });

  it('TC-12: the entry passed in is never "only called", even when it is not the first scene', () => {
    const files = main(`scene intro {
  call hub
  goto finale
}
scene hub {
  "hub"
}
scene finale {
  end
}
`);

    expect(endingMessages(files)).toEqual([]);
    expect(endingMessages(files, { resolveEntryScene: () => 'hub' })).toEqual([
      runsOnMessage('hub', 'finale', 'goto'),
    ]);
  });

  it('TC-12: the entry also decides W_SCENE_ENDS_AT_FILE_END for a helper file placed first', () => {
    const files: SourceFile[] = [
      { id: 'helpers.vns', content: 'scene greet {\n  "hi"\n}\n' },
      { id: 'main.vns', content: 'scene start {\n  call greet\n  end\n}\n' },
    ];

    expect(endingMessages(files)).toEqual([fileEndMessage('greet')]);
    expect(endingMessages(files, { resolveEntryScene: () => 'start' })).toEqual([]);
  });

  it('TC-12: resolveEntryScene receives the compiled program', () => {
    const resolveEntryScene = vi.fn((_program: Instruction[]): string | undefined => undefined);
    const result = compileFiles(main('scene first {\n  end\n}\n'), { resolveEntryScene });
    const program = programOf(result);

    expect(resolveEntryScene).toHaveBeenCalledWith(program);
  });
});

describe('Scene ending warnings next to other diagnostics (TASK-scene-endings, Phase 1)', () => {
  /** Would report `a` (runs on) and `b` / `c` (file end) if it compiled on its own. */
  const story = (extraLine: string): SourceFile[] => [
    {
      id: 'one.vns',
      content: `scene a {\n  background bg_room\n  "a"\n  ${extraLine}\n}\nscene b {\n  "b"\n}\n`,
    },
    { id: 'two.vns', content: 'scene c {\n  choice {\n    "B": call b\n  }\n}\n' },
  ];

  function codes(diagnostics: CompileDiagnostic[] | undefined): Array<string | undefined> {
    return (diagnostics ?? []).map(d => d.code);
  }

  function expectNoEndingCodes(result: CompileResult): void {
    const all = [...codes(result.errors), ...codes(result.warnings)];
    expect(all.filter(code => SCENE_ENDING_CODES.includes(code))).toEqual([]);
  }

  it('TC-13: asset warnings stay in front of the new warnings on success', () => {
    const result = compileFiles(story('"fine"'), { assets: [] });

    programOf(result);
    expect(codes(result.warnings)).toEqual(['W_ASSET_MISSING', RUNS_ON, FILE_END, FILE_END]);
  });

  it('TC-13: a syntax error reports none of the new codes', () => {
    // Control: the same story without the error does report them.
    expect(endingWarnings(story('"fine"'))).toHaveLength(3);

    const result = compileFiles(story('show'), { assets: [] });
    expect(result.success).toBe(false);
    expect(result.errors?.length).toBeGreaterThan(0);
    expectNoEndingCodes(result);
  });

  it('TC-13: a semantic error reports none of the new codes and keeps the asset warning', () => {
    expect(endingWarnings(story('"fine"'))).toHaveLength(3);

    const result = compileFiles(story('"{missing_variable}"'), { assets: [] });
    expect(result.success).toBe(false);
    expect(codes(result.errors)).toEqual(['ERR_SEMANTIC_UNDEFINED_VAR']);
    expect(codes(result.warnings)).toEqual(['W_ASSET_MISSING']);
  });

  it('TC-13: the new warnings follow the scene order of the bytecode, not their code', () => {
    const messages = endingMessages([
      {
        id: 'one.vns',
        content:
          'define flag = true\nscene a {\n  if flag {\n    goto d\n  }\n}\nscene b {\n  "b"\n}\n',
      },
      {
        id: 'two.vns',
        content: 'scene c {\n  if flag {\n    goto b\n  }\n}\nscene d {\n  "d"\n}\n',
      },
    ]);

    expect(messages).toEqual([
      runsOnMessage('a', 'b', 'goto'),
      fileEndMessage('b'),
      runsOnMessage('c', 'd', 'goto'),
      fileEndMessage('d'),
    ]);
  });
});

describe('requireExplicitSceneEndings (TASK-scene-endings, Phase 3)', () => {
  function noEndingMessage(name: string): string {
    return `Scene '${name}' can finish without an ending. Add 'goto', 'end' or 'return' to every path.`;
  }

  function onlyCalledMessage(name: string): string {
    return `Scene '${name}' can finish without an ending. Add 'return' at the end.`;
  }

  function codes(diagnostics: CompileDiagnostic[] | undefined): Array<string | undefined> {
    return (diagnostics ?? []).map(d => d.code);
  }

  function strict(files: SourceFile[], options?: CompilerOptions): CompileResult {
    return compileFiles(files, { ...options, requireExplicitSceneEndings: true });
  }

  function errorMessages(files: SourceFile[], options?: CompilerOptions): string[] {
    return (strict(files, options).errors ?? []).map(e => e.message);
  }

  /** Six scenes that can finish without an ending, and `done`, which cannot. */
  const loose: SourceFile[] = [
    {
      id: 'one.vns',
      content: `define flag = true
scene start {
  background bg_room
  call helper
  if flag {
    goto empty
  }

  scene .sub {
    "sub"
  }
}
scene empty {
}
scene done {
  end
}
scene helper {
  "helper"
}
`,
    },
    {
      id: 'two.vns',
      content: `scene orphan {
  "nothing leads here"
}
scene last {
  "last"
}
`,
    },
  ];

  it('TC-20: reports every scene that can finish without an ending, at its name, in scene order', () => {
    const result = strict(loose);

    expect(
      (result.errors ?? []).map(e => ({ code: e.code, message: e.message, loc: e.loc })),
    ).toEqual([
      {
        code: NO_ENDING,
        message: noEndingMessage('start'),
        loc: { fileId: 'one.vns', line: 2, col: 7, endLine: 2, endCol: 12 },
      },
      {
        code: NO_ENDING,
        message: noEndingMessage('start.sub'),
        loc: { fileId: 'one.vns', line: 9, col: 9, endLine: 9, endCol: 13 },
      },
      {
        code: NO_ENDING,
        message: noEndingMessage('empty'),
        loc: { fileId: 'one.vns', line: 13, col: 7, endLine: 13, endCol: 12 },
      },
      {
        code: NO_ENDING,
        message: onlyCalledMessage('helper'),
        loc: { fileId: 'one.vns', line: 18, col: 7, endLine: 18, endCol: 13 },
      },
      {
        code: NO_ENDING,
        message: noEndingMessage('orphan'),
        loc: { fileId: 'two.vns', line: 1, col: 7, endLine: 1, endCol: 13 },
      },
      {
        code: NO_ENDING,
        message: noEndingMessage('last'),
        loc: { fileId: 'two.vns', line: 4, col: 7, endLine: 4, endCol: 11 },
      },
    ]);
    for (const error of result.errors ?? []) {
      expect(error.targetId).toBeUndefined();
      expect(error.severity).not.toBe('warning');
    }
  });

  it('TC-20: drops the two warnings and keeps the other ones', () => {
    // Control: with the option off, the same story has both warnings and no error.
    for (const options of [{ assets: [] }, { assets: [], requireExplicitSceneEndings: false }]) {
      const off = compileFiles(loose, options);
      programOf(off);
      expect(codes(off.warnings)).toEqual(['W_ASSET_MISSING', RUNS_ON, FILE_END]);
    }

    const on = strict(loose, { assets: [] });
    expect(codes(on.errors)).toEqual(Array.from({ length: 6 }, () => NO_ENDING));
    expect(codes(on.warnings)).toEqual(['W_ASSET_MISSING']);
  });

  it('TC-20: one path without an ending is enough', () => {
    const script = (elseBody: string): SourceFile[] =>
      main(`define flag = true
scene a {
  if flag {
    goto b
  } else {
    ${elseBody}
  }
}
scene b {
  end
}
`);

    expect(errorMessages(script('"stay"'))).toEqual([noEndingMessage('a')]);
    expect(errorMessages(script('end'))).toEqual([]);
  });

  it('TC-20: the entry scene decides which message a called scene gets', () => {
    const files = main('scene helper {\n  "hi"\n}\nscene menu {\n  call helper\n  end\n}\n');

    expect(errorMessages(files, { resolveEntryScene: () => 'menu' })).toEqual([
      onlyCalledMessage('helper'),
    ]);
    expect(errorMessages(files, { resolveEntryScene: () => 'helper' })).toEqual([
      noEndingMessage('helper'),
    ]);
    // Without an entry that can be resolved, the first scene is the entry.
    expect(errorMessages(files, { resolveEntryScene: () => undefined })).toEqual([
      noEndingMessage('helper'),
    ]);
    expect(errorMessages(files)).toEqual([noEndingMessage('helper')]);
  });

  it('TC-20: a scene that is called and also reached by goto is asked for an ending on every path', () => {
    const script = (hubBody: string): SourceFile[] =>
      main(`define flag = true
scene hub {
${hubBody}
  end
}
scene helper {
  "helper"
}
`);

    expect(errorMessages(script('  choice {\n    "Help": call helper\n  }'))).toEqual([
      onlyCalledMessage('helper'),
    ]);
    expect(errorMessages(script('  call helper\n  if flag {\n    goto helper\n  }'))).toEqual([
      noEndingMessage('helper'),
    ]);
  });

  it('TC-20: a syntax or semantic error hides the new code', () => {
    const story = (extraLine: string): SourceFile[] =>
      main(`scene a {\n  background bg_room\n  ${extraLine}\n}\n`);
    // Control: without the other error, the scene is reported.
    expect(codes(strict(story('"fine"'), { assets: [] }).errors)).toEqual([NO_ENDING]);

    const semantic = strict(story('"{missing_variable}"'), { assets: [] });
    expect(semantic.success).toBe(false);
    expect(codes(semantic.errors)).toEqual(['ERR_SEMANTIC_UNDEFINED_VAR']);
    expect(codes(semantic.warnings)).toEqual(['W_ASSET_MISSING']);

    const syntax = strict(story('show'), { assets: [] });
    expect(syntax.success).toBe(false);
    expect(syntax.errors?.length).toBeGreaterThan(0);
    expect([...codes(syntax.errors), ...codes(syntax.warnings)]).not.toContain(NO_ENDING);
  });

  it('TC-21: fails without a program, and still returns the AST and the asset references', () => {
    const off = compileFiles(loose, { assets: [] });
    programOf(off);
    expect(off.bytecodeChecksum).toBeDefined();

    const on = strict(loose, { assets: [] });
    expect(on.success).toBe(false);
    expect(on.program).toBeUndefined();
    expect(on.bytecodeChecksum).toBeUndefined();
    expect(on.ast).toBeDefined();
    expect(on.ast).toEqual(off.ast);
    expect(on.assetReferences?.map(ref => ref.assetId)).toEqual(['bg_room']);
    expect(on.assetReferences).toEqual(off.assetReferences);
  });

  it('TC-22: a story with every ending written compiles to the same bytecode with the option on', () => {
    const story = (greetEnding: string): SourceFile[] => [
      {
        id: 'one.vns',
        content: `define flag = true
scene start {
  call greet
  while flag {
    "again"
  }
  if flag {
    goto .sub
  } else {
    choice {
      "Two": goto two
      "Sub": goto .sub
    }
  }

  scene .sub {
    goto two
  }
}
scene greet {
  "hi"
  ${greetEnding}
}
`,
      },
      { id: 'two.vns', content: 'scene two {\n  "2"\n  end\n}\n' },
    ];

    const off = compileFiles(story('return'));
    const on = strict(story('return'));
    expect(programOf(on)).toEqual(programOf(off));
    expect(on.bytecodeChecksum).toBe(off.bytecodeChecksum);
    expect(on.warnings).toEqual(off.warnings);

    // Control: the option is really on, so one missing ending fails the same story.
    expect(errorMessages(story('"bye"'))).toEqual([onlyCalledMessage('greet')]);
  });
});
