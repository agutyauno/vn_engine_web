import { describe, it, expect } from 'vitest';
import type { Instruction, RouteCallFrame, RoutePosition } from '@vn-engine/shared-types';
import { compileString } from '../src/compiler';
import { createRouteGuide } from '../src/route_guide';

// Task: docs/tasks/TASK-route-map-seek.md, Phase A (route guide), TC-01 -> TC-09, TC-05b.
// Cost rule (spec 3.2): 1 for every CHOICE / CONDITIONAL_GOTO / LOOP_START passed through
// (whichever branch is taken), 0 for every other edge. distance at the target itself = 0.

function compileProgram(dsl: string, fileName: string): Instruction[] {
  const result = compileString(dsl, fileName);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  const program = result.program;
  if (!program) throw new Error(`expected a compiled program for ${fileName}`);
  return program;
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

function labelIndexEndingWith(program: Instruction[], suffix: string): number {
  return indexWhere(
    program,
    ins => ins.type === 'LABEL' && ins.name.endsWith(suffix),
    `LABEL *${suffix}`,
  );
}

function firstIndexOfType(program: Instruction[], type: Instruction['type']): number {
  return indexWhere(program, ins => ins.type === type, type);
}

function at(instructionIndex: number, callStack: RouteCallFrame[] = []): RoutePosition {
  return { instructionIndex, callStack };
}

describe('createRouteGuide (TASK-route-map-seek, Phase A)', () => {
  it('TC-01: two scenes joined by goto, target in the second scene is reachable at cost 0', () => {
    const program = compileProgram(
      `
scene start {
  "s1"
  goto second
}

scene second {
  "target"
  end
}
`,
      'tc01.vns',
    );
    const target = dialogueIndex(program, 'target');
    const guide = createRouteGuide(program, target);

    expect(guide.targetIndex).toBe(target);
    // SCENE -> DIALOGUE -> GOTO -> SCENE second -> target: no branch point.
    expect(guide.distance(at(sceneIndex(program, 'start')))).toBe(0);
    // The target itself.
    expect(guide.distance(at(target))).toBe(0);
  });

  it('TC-02: choice with two options, target in b costs 1 from the start, unreachable from a', () => {
    const program = compileProgram(
      `
scene start {
  "pick"
  choice {
    "A": goto a
    "B": goto b
  }
}

scene a {
  "in a"
  end
}

scene b {
  "target b"
  end
}
`,
      'tc02.vns',
    );
    const target = dialogueIndex(program, 'target b');
    const guide = createRouteGuide(program, target);

    // One CHOICE on the way (option B).
    expect(guide.distance(at(sceneIndex(program, 'start')))).toBe(1);
    // Standing on the CHOICE counts that CHOICE.
    expect(guide.distance(at(firstIndexOfType(program, 'CHOICE')))).toBe(1);
    // Scene a ends with `end` (HALT) before falling through into b.
    expect(guide.distance(at(sceneIndex(program, 'a')))).toBeNull();
  });

  it('TC-03: if/else, target in else: reachable after CONDITIONAL_GOTO, not from the true branch', () => {
    const program = compileProgram(
      `
define x = 0

scene start {
  if x > 0 {
    "true branch"
  } else {
    "target else"
  }
  end
}
`,
      'tc03.vns',
    );
    const target = dialogueIndex(program, 'target else');
    const guide = createRouteGuide(program, target);
    const condGoto = firstIndexOfType(program, 'CONDITIONAL_GOTO');

    // Next of CONDITIONAL_GOTO is `GOTO <else>` -> LABEL else -> target: no branch point.
    expect(guide.distance(at(condGoto + 1))).toBe(0);
    // True branch: dialogue -> GOTO <end> -> LABEL end -> HALT.
    expect(guide.distance(at(labelIndexEndingWith(program, '_true')))).toBeNull();
    // From the scene start the CONDITIONAL_GOTO is passed once.
    expect(guide.distance(at(sceneIndex(program, 'start')))).toBe(1);
  });

  it('TC-04: while, targets after the loop and inside the body are both reachable from the scene start', () => {
    const program = compileProgram(
      `
define n = 0

scene start {
  while n < 3 {
    ~ n = n + 1
    "target body"
  }
  "target after"
  end
}
`,
      'tc04.vns',
    );
    const start = sceneIndex(program, 'start');

    // SCENE -> LABEL start -> LOOP_START (1, next) -> ASSIGN -> target body.
    const body = dialogueIndex(program, 'target body');
    expect(createRouteGuide(program, body).distance(at(start))).toBe(1);

    // SCENE -> LABEL start -> LOOP_START (1, jump) -> LABEL end -> target after.
    const after = dialogueIndex(program, 'target after');
    expect(createRouteGuide(program, after).distance(at(start))).toBe(1);
  });

  describe('TC-05: call into a sub-scene', () => {
    const vns = `
scene main {
  "before"
  call .sub
  "after call"
  end

  scene .sub {
    "in sub"
    return
  }
}
`;

    it('TC-05: target inside .sub is reachable at cost 0', () => {
      const program = compileProgram(vns, 'tc05.vns');
      const guide = createRouteGuide(program, dialogueIndex(program, 'in sub'));
      // SCENE main -> DIALOGUE -> CALL main.sub -> SCENE main.sub -> target.
      expect(guide.distance(at(sceneIndex(program, 'main')))).toBe(0);
    });

    it('TC-05: target right after `call` is reachable through the summary edge at cost 0', () => {
      const program = compileProgram(vns, 'tc05.vns');
      const guide = createRouteGuide(program, dialogueIndex(program, 'after call'));
      // CALL -> (summary: main.sub reaches RETURN with 0 branch points) -> target.
      expect(guide.distance(at(sceneIndex(program, 'main')))).toBe(0);
      expect(guide.distance(at(dialogueIndex(program, 'before')))).toBe(0);
    });

    // Hand-built bytecode (no merge pass): CALL keeps the relative name '.sub', and a decoy
    // scene `other.sub` sits before `main.sub`. '.sub' must resolve against the scene that
    // contains the CALL (main -> main.sub), like VM.resolveSceneIndex.
    const handBuilt: Instruction[] = [
      { type: 'SCENE', name: 'main' },
      { type: 'CALL', targetScene: '.sub' },
      { type: 'DIALOGUE', character: null, text: 'after' },
      { type: 'HALT' },
      { type: 'SCENE_END', sceneName: 'main' },
      { type: 'SCENE', name: 'other.sub' },
      { type: 'DIALOGUE', character: null, text: 'wrong sub' },
      { type: 'HALT' },
      { type: 'SCENE_END', sceneName: 'other.sub' },
      { type: 'SCENE', name: 'main.sub' },
      { type: 'DIALOGUE', character: null, text: 'in sub' },
      // Explicit RETURN: the frame pushed by CALL has targetScene '.sub' !== 'main.sub',
      // so the VM would not return implicitly at SCENE_END.
      { type: 'RETURN' },
      { type: 'SCENE_END', sceneName: 'main.sub' },
    ];

    it('TC-05: hand-built CALL with targetScene ".sub" reaches the target inside main.sub', () => {
      const guide = createRouteGuide(handBuilt, dialogueIndex(handBuilt, 'in sub'));
      // SCENE main -> CALL '.sub' => main.sub -> target. other.sub would HALT first.
      expect(guide.distance(at(sceneIndex(handBuilt, 'main')))).toBe(0);
    });

    it('TC-05: hand-built CALL with targetScene ".sub" reaches the instruction after the CALL', () => {
      const guide = createRouteGuide(handBuilt, dialogueIndex(handBuilt, 'after'));
      // Summary edge: main.sub reaches RETURN at cost 0 (other.sub never returns).
      expect(guide.distance(at(sceneIndex(handBuilt, 'main')))).toBe(0);
    });

    it('TC-05: hand-built CALL with targetScene ".sub" never enters the decoy other.sub', () => {
      const guide = createRouteGuide(handBuilt, dialogueIndex(handBuilt, 'wrong sub'));
      // main -> main.sub (RETURN inside the guide's own call is a dead end) and the summary
      // edge -> 'after' -> HALT. Nothing reaches other.sub.
      expect(guide.distance(at(sceneIndex(handBuilt, 'main')))).toBeNull();
    });
  });

  describe('TC-05b: summary edge edge cases', () => {
    it('TC-05b: called scene that only ends with `end` gives no route to the instruction after `call`', () => {
      const program = compileProgram(
        `
scene main {
  "before"
  call .sub
  "target after"
  end

  scene .sub {
    "in sub"
    end
  }
}
`,
        'tc05b_end.vns',
      );
      const guide = createRouteGuide(program, dialogueIndex(program, 'target after'));
      // main.sub HALTs: no RETURN / SCENE_END reachable, so no summary edge.
      expect(guide.distance(at(sceneIndex(program, 'main')))).toBeNull();
      expect(guide.distance(at(dialogueIndex(program, 'before')))).toBeNull();
    });

    it('TC-05b: called scene whose choice has one branch to `return` and one to `end` costs 1', () => {
      const program = compileProgram(
        `
scene main {
  call .sub
  "target after"
  end

  scene .sub {
    choice {
      "back": goto .back
      "stop": goto .stop
    }
  }

  scene .back {
    return
  }

  scene .stop {
    end
  }
}
`,
        'tc05b_choice.vns',
      );
      const guide = createRouteGuide(program, dialogueIndex(program, 'target after'));
      // Summary edge cost = cheapest way back: main.sub -> CHOICE (1) -> main.back -> RETURN.
      expect(guide.distance(at(sceneIndex(program, 'main')))).toBe(1);
    });

    // A choice option with action `call` pushes a frame WITH targetScene (like CALL), so the
    // called scene's SCENE_END returns implicitly: main.detour returns to CHOICE+1 -> goto .goal
    // instead of falling through into main.tail, which ends.
    // The target is placed in main.goal (and CHOICE+1 also jumps there) because a `goto`
    // option cannot land on CHOICE+1 itself.
    const choiceCallVns = `
scene main {
  choice {
    "detour": call .detour
    "direct": goto .direct
  }
  goto .goal

  scene .detour {
    "in detour"
  }

  scene .tail {
    "tail"
    end
  }

  scene .direct {
    "in direct"
    goto .goal
  }

  scene .goal {
    "target goal"
    end
  }
}
`;

    it('TC-05b: position after a choice `call` to a scene without return reaches the target through the implicit return', () => {
      const program = compileProgram(choiceCallVns, 'tc05b_choice_call.vns');
      const guide = createRouteGuide(program, dialogueIndex(program, 'target goal'));
      const choice = firstIndexOfType(program, 'CHOICE');
      // detour -> SCENE_END (frame targetScene matches: implicit return) -> CHOICE+1 -> goto .goal.
      expect(
        guide.distance(
          at(sceneIndex(program, 'main.detour'), [
            { returnIndex: choice + 1, targetScene: 'main.detour' },
          ]),
        ),
      ).toBe(0);
    });

    it('TC-05b: position after a choice `goto` has a route at cost 0', () => {
      const program = compileProgram(choiceCallVns, 'tc05b_choice_call.vns');
      const guide = createRouteGuide(program, dialogueIndex(program, 'target goal'));
      // main.direct -> DIALOGUE -> GOTO main.goal -> target.
      expect(guide.distance(at(sceneIndex(program, 'main.direct')))).toBe(0);
    });

    it('TC-05b: from the CHOICE the `call` option alone reaches the target at cost 1', () => {
      const tailOnly = choiceCallVns.replace('"direct": goto .direct', '"direct": goto .tail');
      const program = compileProgram(tailOnly, 'tc05b_choice_call_only.vns');
      const guide = createRouteGuide(program, dialogueIndex(program, 'target goal'));
      // Only the `call` option leads to the target now (via its implicit return): 1 + 0.
      expect(guide.distance(at(firstIndexOfType(program, 'CHOICE')))).toBe(1);
      expect(guide.distance(at(sceneIndex(program, 'main')))).toBe(1);
    });
  });

  describe('TC-06: position inside a called scene, target in the caller after the call', () => {
    const vns = `
scene main {
  "before"
  call .sub
  "after call"
  end

  scene .sub {
    "in sub"
    return
  }
}
`;

    it('TC-06: with a frame {returnIndex} the target is reachable through RETURN', () => {
      const program = compileProgram(vns, 'tc06.vns');
      const guide = createRouteGuide(program, dialogueIndex(program, 'after call'));
      const call = firstIndexOfType(program, 'CALL');
      // "in sub" -> RETURN pops the real frame -> CALL+1 = target.
      expect(
        guide.distance(at(dialogueIndex(program, 'in sub'), [{ returnIndex: call + 1 }])),
      ).toBe(0);
    });

    it('TC-06: with an empty call stack the target is unreachable', () => {
      const program = compileProgram(vns, 'tc06.vns');
      const guide = createRouteGuide(program, dialogueIndex(program, 'after call'));
      // RETURN with an empty call stack is a dead end.
      expect(guide.distance(at(dialogueIndex(program, 'in sub')))).toBeNull();
    });
  });

  describe('TC-05/TC-06: nested calls and returning choice calls (goldfish-diff F1)', () => {
    const nestedVns = `
scene main {
  call .a
  "after a"
  end

  scene .a {
    call .b
    "in a after b"
    return
  }

  scene .b {
    "in b"
    return
  }
}
`;

    it('TC-05: summary edge of a CALL whose callee itself calls (nested summary) costs 0', () => {
      const program = compileProgram(nestedVns, 'tc05_nested.vns');
      const guide = createRouteGuide(program, dialogueIndex(program, 'after a'));
      // CALL main.a -> summary: main.a -> CALL main.b (summary: RETURN, 0) -> RETURN = 0.
      expect(guide.distance(at(sceneIndex(program, 'main')))).toBe(0);
    });

    it('TC-05: nested summary where the code after the inner call costs more than the inner return', () => {
      const program = compileProgram(
        `
define flag = 0

scene main {
  call .a
  "after a"
  end

  scene .a {
    call .b
    if flag > 0 {
      "flag on"
    }
    return
  }

  scene .b {
    "in b"
    return
  }
}
`,
        'tc05_nested_cost.vns',
      );
      const guide = createRouteGuide(program, dialogueIndex(program, 'after a'));
      // main.a: CALL main.b (summary 0) -> CONDITIONAL_GOTO (1) -> RETURN, so the summary of
      // CALL main.a costs 1 (inner callee cost 0 settles before the more expensive continuation).
      expect(guide.distance(at(sceneIndex(program, 'main')))).toBe(1);
    });

    it('TC-06: position two calls deep pops both real frames to reach the caller', () => {
      const program = compileProgram(nestedVns, 'tc06_nested.vns');
      const guide = createRouteGuide(program, dialogueIndex(program, 'after a'));
      const callA = indexWhere(
        program,
        ins => ins.type === 'CALL' && ins.targetScene === 'main.a',
        'CALL main.a',
      );
      const callB = indexWhere(
        program,
        ins => ins.type === 'CALL' && ins.targetScene === 'main.b',
        'CALL main.b',
      );
      const stack: RouteCallFrame[] = [
        { returnIndex: callA + 1, targetScene: 'main.a' },
        { returnIndex: callB + 1, targetScene: 'main.b' },
      ];
      // "in b" -> RETURN pops main.b frame -> "in a after b" -> RETURN pops main.a frame -> target.
      expect(guide.distance(at(dialogueIndex(program, 'in b'), stack))).toBe(0);
      // Only the inner frame: after main.a returns there is no frame left, so no route.
      expect(guide.distance(at(dialogueIndex(program, 'in b'), stack.slice(1)))).toBeNull();
    });

    it('TC-07: two calls deep, the top frame decides the implicit return at SCENE_END', () => {
      const program = compileProgram(
        `
scene main {
  call .a
  "after a"
  end

  scene .a {
    call .b
    return
  }

  scene .b {
    "in b"
  }

  scene .c {
    "in c"
    end
  }
}
`,
        'tc07_nested_implicit.vns',
      );
      const guide = createRouteGuide(program, dialogueIndex(program, 'after a'));
      const callA = indexWhere(
        program,
        ins => ins.type === 'CALL' && ins.targetScene === 'main.a',
        'CALL main.a',
      );
      const callB = indexWhere(
        program,
        ins => ins.type === 'CALL' && ins.targetScene === 'main.b',
        'CALL main.b',
      );
      const stack: RouteCallFrame[] = [
        { returnIndex: callA + 1, targetScene: 'main.a' },
        { returnIndex: callB + 1, targetScene: 'main.b' },
      ];
      // SCENE_END main.b matches the TOP frame (main.b) -> back in main.a -> RETURN -> target.
      // Matching against the bottom frame (main.a) would fall through into main.c and HALT.
      expect(guide.distance(at(dialogueIndex(program, 'in b'), stack))).toBe(0);
    });

    it('TC-05: choice `call` to a scene with return reaches the instruction after the CHOICE, cost 1', () => {
      const program = compileProgram(
        `
scene main {
  choice {
    "x": call .s
    "y": goto .z
  }
  "after choice"
  end

  scene .s {
    "in s"
    return
  }

  scene .z {
    "in z"
    end
  }
}
`,
        'tc05_choice_call_return.vns',
      );
      const guide = createRouteGuide(program, dialogueIndex(program, 'after choice'));
      // Option x: CHOICE (1) + summary (main.s reaches RETURN, 0) -> target. Option y: HALT.
      expect(guide.distance(at(firstIndexOfType(program, 'CHOICE')))).toBe(1);
    });
  });

  describe('TC-07: implicit SCENE_END', () => {
    // main.sub has no `return`: its SCENE_END either returns implicitly (frame from CALL with
    // targetScene 'main.sub') or falls through into main.next.
    const vns = `
scene main {
  "before"
  call .sub
  "target caller"
  end

  scene .sub {
    "in sub"
  }

  scene .next {
    "target next"
    end
  }
}
`;

    it('TC-07: frame with matching targetScene returns implicitly to the caller', () => {
      const program = compileProgram(vns, 'tc07.vns');
      const call = firstIndexOfType(program, 'CALL');
      const inSub = dialogueIndex(program, 'in sub');
      const frame: RouteCallFrame = { returnIndex: call + 1, targetScene: 'main.sub' };

      const toCaller = createRouteGuide(program, dialogueIndex(program, 'target caller'));
      // "in sub" -> SCENE_END main.sub pops the frame -> CALL+1 = target.
      expect(toCaller.distance(at(inSub, [frame]))).toBe(0);

      const toNext = createRouteGuide(program, dialogueIndex(program, 'target next'));
      // SCENE_END returns to the caller instead of falling through; caller then HALTs.
      expect(toNext.distance(at(inSub, [frame]))).toBeNull();
    });

    it('TC-07: frame without targetScene falls through into the next scene in bytecode', () => {
      const program = compileProgram(vns, 'tc07.vns');
      const call = firstIndexOfType(program, 'CALL');
      const inSub = dialogueIndex(program, 'in sub');
      const frame: RouteCallFrame = { returnIndex: call + 1 };

      const toNext = createRouteGuide(program, dialogueIndex(program, 'target next'));
      // SCENE_END main.sub -> SCENE main.next -> target.
      expect(toNext.distance(at(inSub, [frame]))).toBe(0);

      const toCaller = createRouteGuide(program, dialogueIndex(program, 'target caller'));
      // Fall through -> main.next -> HALT; nothing returns to the caller.
      expect(toCaller.distance(at(inSub, [frame]))).toBeNull();
    });

    it('TC-07: CALL summary edge accepts the called scene reaching its own SCENE_END', () => {
      const program = compileProgram(vns, 'tc07.vns');
      const start = sceneIndex(program, 'main');

      const toCaller = createRouteGuide(program, dialogueIndex(program, 'target caller'));
      // CALL -> summary (main.sub reaches its own SCENE_END, cost 0) -> target.
      expect(toCaller.distance(at(start))).toBe(0);

      const toNext = createRouteGuide(program, dialogueIndex(program, 'target next'));
      // Inside the guide's own CALL, SCENE_END main.sub is the implicit return (dead end);
      // the summary edge leads to the caller, which HALTs.
      expect(toNext.distance(at(start))).toBeNull();
    });
  });

  describe('TC-08: unreachable targets', () => {
    it('TC-08: target after `end` is unreachable', () => {
      const program = compileProgram(
        `
scene start {
  "s"
  end
  "target after end"
}
`,
        'tc08_after_end.vns',
      );
      const guide = createRouteGuide(program, dialogueIndex(program, 'target after end'));
      expect(guide.distance(at(sceneIndex(program, 'start')))).toBeNull();
    });

    it('TC-08: target in a scene nobody refers to and not reached by fall-through is unreachable', () => {
      const program = compileProgram(
        `
scene start {
  "s"
  end
}

scene orphan {
  "target orphan"
  end
}
`,
        'tc08_orphan.vns',
      );
      const guide = createRouteGuide(program, dialogueIndex(program, 'target orphan'));
      // start HALTs before its SCENE_END, so nothing falls through into orphan.
      expect(guide.distance(at(sceneIndex(program, 'start')))).toBeNull();
    });
  });

  it('TC-09: two routes (through 2 choices and through 1 choice) give the minimum, 1', () => {
    const program = compileProgram(
      `
scene start {
  choice {
    "long": goto .long
    "short": goto .short
  }

  scene .long {
    choice {
      "go": goto .goal
      "stop": goto .stop
    }
  }

  scene .short {
    goto .goal
  }

  scene .stop {
    end
  }

  scene .goal {
    "target"
    end
  }
}
`,
      'tc09.vns',
    );
    const guide = createRouteGuide(program, dialogueIndex(program, 'target'));
    // long: CHOICE (1) -> start.long CHOICE (1) -> goal = 2; short: CHOICE (1) -> goal = 1.
    expect(guide.distance(at(sceneIndex(program, 'start')))).toBe(1);
    // From inside start.long only the 2nd choice remains: 1.
    expect(guide.distance(at(sceneIndex(program, 'start.long')))).toBe(1);
  });
});
