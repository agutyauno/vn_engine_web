// apps/editor/tests/services/route_pins.test.ts
// Task: docs/tasks/TASK-route-map-ui.md, Phase G (pins and running along the route).
// AC-11 (path through pins), AC-14 (waypoints), 4.1 (routePins.ts: RoutePathResult,
// computeRoutePath, toRouteWaypoints), 4.2.1 step 5 (normal vs call-only reach). TC-30.
// Task: docs/tasks/TASK-route-map-loop-and-call-pins.md, Phase 2 (pins across calls): TC-10..TC-17
// at the bottom of the file (AC-06..AC-10).
// Task: docs/tasks/TASK-scene-endings.md, Phase 2: TC-19 (no `next` edge from call-only scenes).
// Task: docs/tasks/TASK-route-map-return-source.md, Phase 1: TC-12..TC-15 (same ids, different task),
// in the last describe.
// Maps are built by the real buildRouteMap from real .vns, so sourceIndex / sceneIndex match
// codegen.ts.
import { describe, it, expect } from 'vitest';
import type {
  Instruction,
  RouteMap,
  RouteMapEdge,
  RouteMapNode,
  ScriptFile,
} from '@vn-engine/shared-types';
import { Compiler, buildRouteMap } from '@vn-engine/dsl-compiler';
import type { RoutePin } from '../../src/core/stores/routeMapStore';
import { computeRoutePath, toRouteWaypoints } from '../../src/core/services/routePins';

function compileProgram(content: string, fileName = 'main.vns'): Instruction[] {
  const files: ScriptFile[] = [{ id: 'file-main', name: fileName, content, order: 0, version: 1 }];
  const result = new Compiler().compile(files);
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

function sceneIndexOf(program: Instruction[], name: string): number {
  return indexWhere(program, ins => ins.type === 'SCENE' && ins.name === name, `SCENE ${name}`);
}

function sceneEndIndexOf(program: Instruction[], name: string): number {
  return indexWhere(
    program,
    ins => ins.type === 'SCENE_END' && ins.sceneName === name,
    `SCENE_END ${name}`,
  );
}

function gotoIndexOf(program: Instruction[], targetScene: string): number {
  return indexWhere(
    program,
    ins => ins.type === 'GOTO' && ins.targetScene === targetScene,
    `GOTO ${targetScene}`,
  );
}

function firstChoiceIndex(program: Instruction[]): number {
  return indexWhere(program, ins => ins.type === 'CHOICE', 'CHOICE');
}

/** Fails loudly when the fixture does not produce the edge the test relies on. */
function expectEdge(map: RouteMap, id: string): void {
  expect(map.edges.map(e => e.id)).toContain(id);
}

const scenePin = (scene: string): RoutePin => ({ type: 'scene', scene });
const edgePin = (edgeId: string): RoutePin => ({ type: 'edge', edgeId });

// ---------------------------------------------------------------------------
// Main fixture (entry = prologue, the first SCENE):
//   prologue -choice "Courtyard" (opt 0, cost 1)-> courtyard
//   prologue -choice "Library"   (opt 1, cost 1)-> library
//   courtyard -goto (cost 0)-> ending
//   library -if met (cost 1)-> courtyard
//   library -if trust >= 15 (cost 1)-> ending
//   library -goto (cost 0)-> rain
//   orphan: no incoming edge (unreachable).
// Branch costs to `ending`: via courtyard 1, via library 2, via library -> courtyard 3.
// ---------------------------------------------------------------------------
const MAIN_VNS = `
define trust = 0
define met = false

scene prologue {
  "Start"
  choice {
    "Courtyard": goto courtyard
    "Library": goto library
  }
}

scene courtyard {
  "courtyard"
  goto ending
}

scene library {
  "library"
  if met {
    goto courtyard
  }
  if trust >= 15 {
    goto ending
  }
  goto rain
}

scene ending {
  "the end"
  end
}

scene rain {
  "rain"
  end
}

scene orphan {
  "nobody comes here"
  end
}
`;

const E_PRO_COURT = 'prologue|choice|courtyard|0';
const E_PRO_LIB = 'prologue|choice|library|0';
const E_COURT_END = 'courtyard|goto|ending|0';
const E_LIB_COURT = 'library|if|courtyard|0';
const E_LIB_END = 'library|if|ending|0';
const E_LIB_RAIN = 'library|goto|rain|0';

describe('computeRoutePath / toRouteWaypoints (TASK-route-map-ui, Phase G)', () => {
  describe('TC-30: computeRoutePath on the main fixture', () => {
    const program = compileProgram(MAIN_VNS);
    const map = buildRouteMap(program);

    it('TC-30: fixture sanity: entry is prologue and every edge the tests rely on exists', () => {
      expect(map.entryScene).toBe('prologue');
      for (const id of [E_PRO_COURT, E_PRO_LIB, E_COURT_END, E_LIB_COURT, E_LIB_END, E_LIB_RAIN]) {
        expectEdge(map, id);
      }
      expect(map.nodes.find(n => n.name === 'orphan')?.reachable).toBe(false);
    });

    it('TC-30: no pins -> shortest path by branchCost, nodes and edgeIds in path order, branches = sum of branchCost', () => {
      const result = computeRoutePath(map, [], 'ending');
      expect(result).toEqual({
        reachable: true,
        nodes: ['prologue', 'courtyard', 'ending'],
        edgeIds: [E_PRO_COURT, E_COURT_END],
        branches: 1,
      });
    });

    it('TC-30: no pins, a cost-0 goto after a choice counts one branch', () => {
      const result = computeRoutePath(map, [], 'rain');
      expect(result).toEqual({
        reachable: true,
        nodes: ['prologue', 'library', 'rain'],
        edgeIds: [E_PRO_LIB, E_LIB_RAIN],
        branches: 1,
      });
    });

    it('TC-30: target is the entry -> path is only the entry, no edges, 0 branches', () => {
      const result = computeRoutePath(map, [], 'prologue');
      expect(result).toEqual({
        reachable: true,
        nodes: ['prologue'],
        edgeIds: [],
        branches: 0,
      });
    });

    it('TC-30: pin on the other choice edge -> the path goes through that edge', () => {
      const result = computeRoutePath(map, [edgePin(E_PRO_LIB)], 'ending');
      expect(result).toEqual({
        reachable: true,
        nodes: ['prologue', 'library', 'ending'],
        edgeIds: [E_PRO_LIB, E_LIB_END],
        branches: 2,
      });
    });

    it('TC-30: scene pin then edge pin are visited in pin order', () => {
      const result = computeRoutePath(map, [scenePin('library'), edgePin(E_COURT_END)], 'ending');
      expect(result).toEqual({
        reachable: true,
        nodes: ['prologue', 'library', 'courtyard', 'ending'],
        edgeIds: [E_PRO_LIB, E_LIB_COURT, E_COURT_END],
        branches: 2,
      });
    });

    it('TC-30: same two pins in the other order break the path -> reachable false', () => {
      // After courtyard -> ending there is no way back to library.
      const result = computeRoutePath(map, [edgePin(E_COURT_END), scenePin('library')], 'ending');
      expect(result.reachable).toBe(false);
    });

    it('TC-30: a pin that cannot reach the target breaks the path -> reachable false', () => {
      const result = computeRoutePath(map, [scenePin('rain')], 'ending');
      expect(result.reachable).toBe(false);
    });

    it('TC-30: target unreachable from the entry -> reachable false', () => {
      const result = computeRoutePath(map, [], 'orphan');
      expect(result.reachable).toBe(false);
    });
  });

  describe('TC-30: computeRoutePath and call-only scenes (`return` with pins, no `next`)', () => {
    // main -call-> main.sub (cost 0); main.sub -return-> main.
    // main.sub is only called, so it has no next edge to main.after.
    const CALL_ONLY_VNS = `
scene main {
  call .sub
  end
  scene .sub {
    "in sub"
  }
  scene .after {
    "nobody names this"
  }
}
`;

    // Same, plus a goto option to .sub (cost 1): main.sub is then reached on a normal path.
    const CALL_AND_GOTO_VNS = `
scene main {
  call .sub
  choice {
    "Again": goto .sub
    "Stop": goto finale
  }
  end
  scene .sub {
    "in sub"
  }
  scene .after {
    "after"
  }
}

scene finale {
  end
}
`;

    it('TC-30: a return edge is used after its call: pin main.sub, target main -> back through the return', () => {
      const program = compileProgram(CALL_ONLY_VNS, 'call_only.vns');
      const map = buildRouteMap(program);
      expectEdge(map, 'main|call|main.sub|0');
      expectEdge(map, 'main.sub|return|main|0');

      const result = computeRoutePath(map, [scenePin('main.sub')], 'main');
      expect(result).toEqual({
        reachable: true,
        nodes: ['main', 'main.sub', 'main'],
        edgeIds: ['main|call|main.sub|0', 'main.sub|return|main|0'],
        branches: 0,
      });
    });

    it('TC-19 (TC-30): scene reached only through a call has no next edge -> reachable false, pinned or not', () => {
      const program = compileProgram(CALL_ONLY_VNS, 'call_only.vns');
      const map = buildRouteMap(program);
      expect(map.edges.map(e => e.id)).not.toContain('main.sub|next|main.after|0');

      expect(computeRoutePath(map, [], 'main.after').reachable).toBe(false);
      // A pin on an edge that is not in the map makes the whole path unreachable.
      expect(computeRoutePath(map, [edgePin('main.sub|next|main.after|0')], 'main.after')).toEqual({
        reachable: false,
        nodes: [],
        edgeIds: [],
        branches: 0,
      });
    });

    it('TC-30: next edge is used only after a normal (goto) arrival, even if the call is cheaper', () => {
      const program = compileProgram(CALL_AND_GOTO_VNS, 'call_and_goto.vns');
      const map = buildRouteMap(program);
      expectEdge(map, 'main|call|main.sub|0');
      expectEdge(map, 'main|choice|main.sub|0');
      expectEdge(map, 'main.sub|next|main.after|0');

      const result = computeRoutePath(map, [], 'main.after');
      expect(result).toEqual({
        reachable: true,
        nodes: ['main', 'main.sub', 'main.after'],
        edgeIds: ['main|choice|main.sub|0', 'main.sub|next|main.after|0'],
        branches: 1,
      });
    });
  });

  describe('TC-30: toRouteWaypoints', () => {
    const program = compileProgram(MAIN_VNS);
    const map = buildRouteMap(program);

    it('TC-30: scene pin -> { instructionIndex: sceneIndex } (the SCENE instruction)', () => {
      const libraryAt = sceneIndexOf(program, 'library');
      expect(map.nodes.find(n => n.name === 'library')?.sceneIndex).toBe(libraryAt);

      expect(toRouteWaypoints(map, [scenePin('library')])).toStrictEqual([
        { instructionIndex: libraryAt },
      ]);
    });

    it('TC-30: choice edge pin -> { instructionIndex: CHOICE index, optionIndex }', () => {
      const choiceAt = firstChoiceIndex(program);
      expect(toRouteWaypoints(map, [edgePin(E_PRO_LIB)])).toStrictEqual([
        { instructionIndex: choiceAt, optionIndex: 1 },
      ]);
      expect(toRouteWaypoints(map, [edgePin(E_PRO_COURT)])).toStrictEqual([
        { instructionIndex: choiceAt, optionIndex: 0 },
      ]);
    });

    it('TC-30: goto edge pin -> { instructionIndex: GOTO index } without optionIndex', () => {
      const gotoAt = gotoIndexOf(program, 'ending');
      expect(program[gotoAt]?.type).toBe('GOTO');
      expect(toRouteWaypoints(map, [edgePin(E_COURT_END)])).toStrictEqual([
        { instructionIndex: gotoAt },
      ]);
    });

    it('TC-30: next edge pin -> the SCENE_END index of the source scene, without optionIndex', () => {
      const nextProgram = compileProgram(
        `
scene a {
  "a"
}

scene b {
  "b"
  end
}
`,
        'next.vns',
      );
      const nextMap = buildRouteMap(nextProgram);
      expectEdge(nextMap, 'a|next|b|0');

      expect(toRouteWaypoints(nextMap, [edgePin('a|next|b|0')])).toStrictEqual([
        { instructionIndex: sceneEndIndexOf(nextProgram, 'a') },
      ]);
    });

    it('TC-30: several pins keep pin order; pins no longer in the map are dropped', () => {
      const choiceAt = firstChoiceIndex(program);
      const libraryAt = sceneIndexOf(program, 'library');
      const gotoAt = gotoIndexOf(program, 'ending');

      const waypoints = toRouteWaypoints(map, [
        edgePin(E_PRO_LIB),
        scenePin('ghost_scene'),
        scenePin('library'),
        edgePin('library|goto|nowhere|0'),
        edgePin(E_COURT_END),
      ]);
      expect(waypoints).toStrictEqual([
        { instructionIndex: choiceAt, optionIndex: 1 },
        { instructionIndex: libraryAt },
        { instructionIndex: gotoAt },
      ]);
    });

    it('TC-30: no pins -> empty array', () => {
      expect(toRouteWaypoints(map, [])).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------
// TASK-route-map-loop-and-call-pins, Phase 2. With pins, the search keeps the chain of open calls
// (at most 4): call / choice-call pushes the caller, `return` B -> A needs A on top of the chain,
// any other edge clears the chain.
// ---------------------------------------------------------------------------
describe('computeRoutePath across calls (TASK-route-map-loop-and-call-pins, Phase 2)', () => {
  function mapOf(content: string, fileName: string, edgeIds: readonly string[]): RouteMap {
    const map = buildRouteMap(compileProgram(content, fileName));
    for (const id of edgeIds) expectEdge(map, id);
    return map;
  }

  describe('TC-10: pin a call, then go on from the calling scene (AC-06, AC-09)', () => {
    it('TC-10: pinned choice call, target after the call -> goes back through the return edge', () => {
      const map = mapOf(
        `
scene hub {
  choice {
    "Talk": call talk
    "Leave": goto finale
  }
  end
}

scene talk {
  "talk"
  return
}

scene finale {
  end
}
`,
        'choice_call.vns',
        ['hub|choice|talk|0', 'hub|choice|finale|0', 'talk|return|hub|0'],
      );
      expect(map.edges.find(e => e.id === 'hub|choice|talk|0')?.action).toBe('call');

      expect(computeRoutePath(map, [edgePin('hub|choice|talk|0')], 'finale')).toEqual({
        reachable: true,
        nodes: ['hub', 'talk', 'hub', 'finale'],
        edgeIds: ['hub|choice|talk|0', 'talk|return|hub|0', 'hub|choice|finale|0'],
        branches: 2,
      });
    });

    it('TC-10: pinned scene reached by a `call` command, target after the call -> 0 branches', () => {
      const map = mapOf(
        `
scene main {
  call helper
  goto finale
}

scene helper {
  "help"
  return
}

scene finale {
  end
}
`,
        'plain_call.vns',
        ['main|call|helper|0', 'main|goto|finale|0', 'helper|return|main|0'],
      );

      expect(computeRoutePath(map, [scenePin('helper')], 'finale')).toEqual({
        reachable: true,
        nodes: ['main', 'helper', 'main', 'finale'],
        edgeIds: ['main|call|helper|0', 'helper|return|main|0', 'main|goto|finale|0'],
        branches: 0,
      });
    });
  });

  it('TC-11: nested calls a -> b -> c, pin c, target after a -> returns to b, then to a (AC-06)', () => {
    const map = mapOf(
      `
scene a {
  call b
  goto finale
}

scene b {
  call c
  return
}

scene c {
  "deep"
  return
}

scene finale {
  end
}
`,
      'nested.vns',
      ['a|call|b|0', 'b|call|c|0', 'c|return|b|0', 'b|return|a|0', 'a|goto|finale|0'],
    );

    expect(computeRoutePath(map, [scenePin('c')], 'finale')).toEqual({
      reachable: true,
      nodes: ['a', 'b', 'c', 'b', 'a', 'finale'],
      edgeIds: ['a|call|b|0', 'b|call|c|0', 'c|return|b|0', 'b|return|a|0', 'a|goto|finale|0'],
      branches: 0,
    });
  });

  // a1 (entry) and a2 both call b; nothing but b's return edge leads into a2.
  const TWO_CALLERS_VNS = `
scene a1 {
  call b
  goto after_one
}

scene a2 {
  call b
  goto after_two
}

scene b {
  "shared"
  return
}

scene after_one {
  end
}

scene after_two {
  end
}
`;
  const TWO_CALLERS_EDGES = [
    'a1|call|b|0',
    'a1|goto|after_one|0',
    'a2|call|b|0',
    'a2|goto|after_two|0',
    'b|return|a1|0',
    'b|return|a2|0',
  ];

  describe('TC-12: a return goes only to the scene that made the call (AC-07)', () => {
    it('TC-12: b called from a1, target only reachable from a2 -> reachable false', () => {
      const map = mapOf(TWO_CALLERS_VNS, 'two_callers.vns', TWO_CALLERS_EDGES);
      expect(map.entryScene).toBe('a1');
      expect(map.edges.filter(e => e.to === 'a2').map(e => e.id)).toEqual(['b|return|a2|0']);

      expect(computeRoutePath(map, [edgePin('a1|call|b|0')], 'after_two').reachable).toBe(false);
    });

    it('TC-12: control: same pin, target after a1 -> returns to a1', () => {
      const map = mapOf(TWO_CALLERS_VNS, 'two_callers.vns', TWO_CALLERS_EDGES);

      expect(computeRoutePath(map, [edgePin('a1|call|b|0')], 'after_one')).toEqual({
        reachable: true,
        nodes: ['a1', 'b', 'a1', 'after_one'],
        edgeIds: ['a1|call|b|0', 'b|return|a1|0', 'a1|goto|after_one|0'],
        branches: 0,
      });
    });
  });

  describe('TC-13: no return after an arrival that is not a call (AC-07)', () => {
    const GOTO_OR_CALL_VNS = `
scene a {
  choice {
    "Walk": goto b
    "Visit": call b
  }
  goto finale
}

scene b {
  "b"
  return
}

scene finale {
  end
}
`;
    const GOTO_OR_CALL_EDGES = ['a|choice|b|0', 'a|choice|b|1', 'a|goto|finale|0', 'b|return|a|0'];

    it('TC-13: b reached by the pinned goto option, target after a -> reachable false', () => {
      const map = mapOf(GOTO_OR_CALL_VNS, 'goto_or_call.vns', GOTO_OR_CALL_EDGES);
      expect(map.edges.find(e => e.id === 'a|choice|b|0')?.action).toBe('goto');

      expect(computeRoutePath(map, [edgePin('a|choice|b|0')], 'finale').reachable).toBe(false);
    });

    it('TC-13: control: b reached by the pinned call option -> returns to a', () => {
      const map = mapOf(GOTO_OR_CALL_VNS, 'goto_or_call.vns', GOTO_OR_CALL_EDGES);
      expect(map.edges.find(e => e.id === 'a|choice|b|1')?.action).toBe('call');

      expect(computeRoutePath(map, [edgePin('a|choice|b|1')], 'finale')).toEqual({
        reachable: true,
        nodes: ['a', 'b', 'a', 'finale'],
        edgeIds: ['a|choice|b|1', 'b|return|a|0', 'a|goto|finale|0'],
        branches: 1,
      });
    });

    it('TC-13: a calls b, b goes to wing by the pinned goto: the open call is dropped, wing cannot return to a', () => {
      // a also calls wing, so the edge wing -> a exists and only the cleared chain forbids it.
      const map = mapOf(
        `
scene a {
  call b
  call wing
  goto finale
}

scene b {
  goto wing
}

scene wing {
  "wing"
  return
}

scene finale {
  end
}
`,
        'call_then_goto.vns',
        ['a|call|b|0', 'a|call|wing|0', 'b|goto|wing|0', 'wing|return|a|0', 'a|goto|finale|0'],
      );

      expect(computeRoutePath(map, [edgePin('b|goto|wing|0')], 'wing').reachable).toBe(true);
      expect(computeRoutePath(map, [edgePin('b|goto|wing|0')], 'finale').reachable).toBe(false);
    });
  });

  describe('TC-14: the caller gets back the state it had before the call (AC-06)', () => {
    // a has no return or end: it runs on into `after`, unless it is only called.
    const callerVns = (enterA: string): string => `
scene main {
  ${enterA}
  end
}

scene a {
  call b
}

scene after {
  end
}

scene b {
  "b"
  return
}
`;
    const SHARED_EDGES = ['a|call|b|0', 'b|return|a|0'];

    it('TC-19 (TC-14): a reached by a call, calls b and gets back: no next edge, and one added by hand is not used', () => {
      const content = callerVns('call a');
      const map = mapOf(content, 'a_called.vns', ['main|call|a|0', ...SHARED_EDGES]);
      expect(map.edges.map(e => e.id)).not.toContain('a|next|after|0');
      expect(computeRoutePath(map, [scenePin('b')], 'after').reachable).toBe(false);

      // Without the edge the check above is trivial, so put it back in a copy of the map: the search
      // itself must also refuse a next edge when a is entered by a call.
      const nextEdge: RouteMapEdge = {
        id: 'a|next|after|0',
        from: 'a',
        to: 'after',
        kind: 'next',
        branchCost: 0,
        sourceIndex: sceneEndIndexOf(compileProgram(content, 'a_called.vns'), 'a'),
        pinnable: true,
      };
      const mapWithNext: RouteMap = { ...map, edges: [...map.edges, nextEdge] };
      expect(computeRoutePath(mapWithNext, [scenePin('b')], 'after').reachable).toBe(false);
    });

    it('TC-14: control: a reached by goto, calls b and gets back: its next edge is used', () => {
      const map = mapOf(callerVns('goto a'), 'a_walked.vns', [
        'main|goto|a|0',
        ...SHARED_EDGES,
        'a|next|after|0',
      ]);

      expect(computeRoutePath(map, [scenePin('b')], 'after')).toEqual({
        reachable: true,
        nodes: ['main', 'a', 'b', 'a', 'after'],
        edgeIds: ['main|goto|a|0', 'a|call|b|0', 'b|return|a|0', 'a|next|after|0'],
        branches: 0,
      });
    });
  });

  describe('TC-15: five nested calls s0 -> ... -> s5 keep only the last four (AC-08)', () => {
    const map = mapOf(
      `
define flag = false

scene s0 {
  call s1
  goto after_s0
}

scene s1 {
  call s2
  if flag {
    goto after_s1
  }
  return
}

scene s2 {
  call s3
  return
}

scene s3 {
  call s4
  return
}

scene s4 {
  call s5
  return
}

scene s5 {
  "deepest"
  return
}

scene after_s0 {
  end
}

scene after_s1 {
  end
}
`,
      'five_calls.vns',
      [
        ...[0, 1, 2, 3, 4].flatMap(i => [`s${i}|call|s${i + 1}|0`, `s${i + 1}|return|s${i}|0`]),
        's0|goto|after_s0|0',
        's1|if|after_s1|0',
      ],
    );
    const calls = ['s0|call|s1|0', 's1|call|s2|0', 's2|call|s3|0', 's3|call|s4|0', 's4|call|s5|0'];

    it('TC-15: target s5 -> the fifth call is still followed', () => {
      expect(computeRoutePath(map, [scenePin('s5')], 's5')).toEqual({
        reachable: true,
        nodes: ['s0', 's1', 's2', 's3', 's4', 's5'],
        edgeIds: calls,
        branches: 0,
      });
    });

    it('TC-15: target only reachable from s1 after its call -> four returns, then the if edge', () => {
      expect(map.edges.filter(e => e.to === 'after_s1').map(e => e.from)).toEqual(['s1']);

      expect(computeRoutePath(map, [scenePin('s5')], 'after_s1')).toEqual({
        reachable: true,
        nodes: ['s0', 's1', 's2', 's3', 's4', 's5', 's4', 's3', 's2', 's1', 'after_s1'],
        edgeIds: [
          ...calls,
          's5|return|s4|0',
          's4|return|s3|0',
          's3|return|s2|0',
          's2|return|s1|0',
          's1|if|after_s1|0',
        ],
        branches: 1,
      });
    });

    it('TC-15: target only reachable from s0 after its call -> the oldest call was dropped, reachable false', () => {
      expect(map.edges.filter(e => e.to === 'after_s0').map(e => e.from)).toEqual(['s0']);

      expect(computeRoutePath(map, [scenePin('s5')], 'after_s0').reachable).toBe(false);
    });
  });

  describe('TC-16: unchanged results (AC-08)', () => {
    it('TC-16: no pins: a target behind a return edge only stays unreachable', () => {
      const map = mapOf(TWO_CALLERS_VNS, 'two_callers.vns', TWO_CALLERS_EDGES);

      expect(computeRoutePath(map, [], 'a2').reachable).toBe(false);
      expect(computeRoutePath(map, [], 'after_two').reachable).toBe(false);
      expect(computeRoutePath(map, [], 'after_one')).toEqual({
        reachable: true,
        nodes: ['a1', 'after_one'],
        edgeIds: ['a1|goto|after_one|0'],
        branches: 0,
      });
    });

    it('TC-16: a pinned return edge -> reachable false, even right after its call', () => {
      const map = mapOf(TWO_CALLERS_VNS, 'two_callers.vns', TWO_CALLERS_EDGES);

      const returnPin = edgePin('b|return|a1|0');
      expect(computeRoutePath(map, [returnPin], 'a1').reachable).toBe(false);
      expect(computeRoutePath(map, [edgePin('a1|call|b|0'), returnPin], 'after_one')).toEqual(
        expect.objectContaining({ reachable: false }),
      );
    });
  });

  describe('TC-17: performance (AC-10)', () => {
    function makeNodes(names: readonly string[], endScene: string): RouteMapNode[] {
      return names.map((name, i) => ({
        name,
        displayName: name,
        fileId: 'file-main',
        line: i + 1,
        sceneIndex: i * 10,
        isEntry: i === 0,
        hasEnd: name === endScene,
        reachable: true,
      }));
    }

    function edgeBuilder() {
      const edges: RouteMapEdge[] = [];
      const add = (
        from: string,
        kind: RouteMapEdge['kind'],
        to: string,
        extra: Pick<RouteMapEdge, 'optionIndex' | 'action' | 'label'> = {},
      ): void => {
        edges.push({
          id: `${from}|${kind}|${to}|0`,
          from,
          to,
          kind,
          branchCost: kind === 'choice' ? 1 : 0,
          sourceIndex: edges.length,
          pinnable: kind !== 'return',
          ...extra,
        });
      };
      const addOption = (from: string, to: string, optionIndex: number): void =>
        add(from, 'choice', to, { optionIndex, action: 'goto', label: to });
      return { edges, add, addOption };
    }

    // Story: s0 -> s1 -> ... -> s474 (goto) plus 116 shortcuts (choice, cost 1).
    // Call block: 5 layers of 5 scenes; every scene calls every scene of the next layer (100 calls,
    // 100 returns). Only layer 0 is entered from the story (s40) and only layer 0 leads back (s300),
    // so a pin in a deeper layer can be left through return edges only.
    const STORY = 475;
    const LAYERS = 5;
    const WIDTH = 5;

    function syntheticMap(): RouteMap {
      const names: string[] = [];
      for (let i = 0; i < STORY; i++) names.push(`s${i}`);
      for (let layer = 0; layer < LAYERS; layer++) {
        for (let k = 0; k < WIDTH; k++) names.push(`c${layer}_${k}`);
      }
      const nodes = makeNodes(names, `s${STORY - 1}`);
      const { edges, add, addOption } = edgeBuilder();

      for (let i = 0; i + 1 < STORY; i++) add(`s${i}`, 'goto', `s${i + 1}`);
      for (let i = 0; i < 116; i++) addOption(`s${i + 100}`, `s${i + 103}`, 0);
      for (let k = 0; k < WIDTH; k++) {
        addOption('s40', `c0_${k}`, k);
        add(`c0_${k}`, 'goto', 's300');
      }
      for (let layer = 0; layer + 1 < LAYERS; layer++) {
        for (let j = 0; j < WIDTH; j++) {
          for (let k = 0; k < WIDTH; k++) {
            add(`c${layer}_${j}`, 'call', `c${layer + 1}_${k}`);
            add(`c${layer + 1}_${k}`, 'return', `c${layer}_${j}`);
          }
        }
      }
      return { entryScene: 's0', nodes, edges };
    }

    it('TC-17: 500 nodes, 800 edges (100 calls with their returns), 5 pins: found in under 200 ms (median of 3)', () => {
      const map = syntheticMap();
      expect(map.nodes).toHaveLength(500);
      expect(map.edges).toHaveLength(800);
      expect(new Set(map.edges.map(e => e.id)).size).toBe(800);
      expect(map.edges.filter(e => e.kind === 'call')).toHaveLength(100);
      expect(map.edges.filter(e => e.kind === 'return')).toHaveLength(100);

      const pins = [
        scenePin('s20'),
        scenePin('c4_2'),
        edgePin('c3_1|call|c4_3|0'),
        scenePin('s400'),
        edgePin('s450|goto|s451|0'),
      ];

      const warmUp = computeRoutePath(map, pins, 's474');
      expect(warmUp.reachable).toBe(true);
      // One option into the call block; four calls and returns at least to visit layer 4 and leave.
      expect(warmUp.branches).toBe(1);
      const callsUsed = warmUp.edgeIds.filter(id => id.includes('|call|')).length;
      const returnsUsed = warmUp.edgeIds.filter(id => id.includes('|return|')).length;
      expect(returnsUsed).toBeGreaterThanOrEqual(5);
      expect(returnsUsed).toBe(callsUsed);

      const times: number[] = [];
      for (let run = 0; run < 3; run++) {
        const start = performance.now();
        const result = computeRoutePath(map, pins, 's474');
        times.push(performance.now() - start);
        expect(result.reachable).toBe(true);
      }
      times.sort((a, b) => a - b);
      expect(times[1]).toBeLessThan(200);
    });

    describe('ten scenes that all call each other', () => {
      // Trunk s0 -> ... -> s239, tail s240 -> ... -> s479 (goto), 120 shortcuts (choice, cost 1).
      // s40 enters the cluster at k0 (cost 0). Every k scene calls every other one (90 calls), and
      // the only way out is the option k0 -> s240 (cost 1). Ten trunk scenes call one helper each.
      const CLUSTER = 10;
      const PINS = [
        scenePin('k1'),
        edgePin('k2|call|k3|0'),
        scenePin('k4'),
        scenePin('k5'),
        edgePin('k6|call|k7|0'),
      ];

      function clusterMap(): RouteMap {
        const names: string[] = [];
        for (let i = 0; i < 480; i++) names.push(`s${i}`);
        for (let k = 0; k < CLUSTER; k++) names.push(`k${k}`);
        for (let i = 0; i < 10; i++) names.push(`h${i}`);
        const { edges, add, addOption } = edgeBuilder();
        const addCall = (from: string, to: string): void => {
          add(from, 'call', to);
          add(to, 'return', from);
        };

        for (let i = 0; i < 479; i++) if (i !== 239) add(`s${i}`, 'goto', `s${i + 1}`);
        for (let i = 0; i < 60; i++) {
          addOption(`s${i + 100}`, `s${i + 103}`, 0);
          addOption(`s${i + 300}`, `s${i + 303}`, 0);
        }
        add('s40', 'goto', 'k0');
        addOption('k0', 's240', 0);
        for (let j = 0; j < CLUSTER; j++) {
          for (let k = 0; k < CLUSTER; k++) if (j !== k) addCall(`k${j}`, `k${k}`);
        }
        for (let i = 0; i < 10; i++) addCall(`s${i + 50}`, `h${i}`);

        const map: RouteMap = { entryScene: 's0', nodes: makeNodes(names, 's479'), edges };
        expect(map.nodes).toHaveLength(500);
        expect(new Set(edges.map(e => e.id)).size).toBe(800);
        expect(edges).toHaveLength(800);
        expect(edges.filter(e => e.kind === 'call')).toHaveLength(100);
        expect(edges.filter(e => e.kind === 'return')).toHaveLength(100);
        return map;
      }

      /** Median time of 3 runs; the caller has already made the warm-up run. */
      function medianMs(map: RouteMap, target: string): number {
        const times: number[] = [];
        for (let run = 0; run < 3; run++) {
          const start = performance.now();
          computeRoutePath(map, PINS, target);
          times.push(performance.now() - start);
        }
        times.sort((a, b) => a - b);
        return times[1] ?? Infinity;
      }

      it('TC-17: five pins inside the cluster, target after it: found in under 200 ms (median of 3)', () => {
        const map = clusterMap();

        const warmUp = computeRoutePath(map, PINS, 's479');
        expect(warmUp.reachable).toBe(true);
        expect(warmUp.branches).toBe(1);
        expect(warmUp.edgeIds).toEqual(
          expect.arrayContaining(['s40|goto|k0|0', 'k2|call|k3|0', 'k6|call|k7|0']),
        );
        expect(warmUp.edgeIds).toContain('k0|choice|s240|0');

        expect(medianMs(map, 's479')).toBeLessThan(200);
      }, 30_000);

      it('TC-17: same pins, target only before the cluster: no path, in under 200 ms (median of 3)', () => {
        const map = clusterMap();
        expect(computeRoutePath(map, [], 's20').reachable).toBe(true);

        expect(computeRoutePath(map, PINS, 's20').reachable).toBe(false);

        expect(medianMs(map, 's20')).toBeLessThan(200);
      }, 30_000);
    });

    // Every call below is a choice option (cost 1), so an extra trip would show in the path.
    const TRIP_VNS = `
scene a {
  choice {
    "Visit": call b
  }
  goto finale
}

scene b {
  choice {
    "First": call c
    "Second": call d
  }
  return
}

scene c {
  "c"
  return
}

scene d {
  "d"
  return
}

scene finale {
  end
}
`;
    const TRIP_EDGES = [
      'a|choice|b|0',
      'b|choice|c|0',
      'b|choice|d|0',
      'b|return|a|0',
      'c|return|b|0',
      'd|return|b|0',
      'a|goto|finale|0',
    ];

    it('TC-17: pins in two nested calls of one trip are visited in pin order, without a second trip', () => {
      const map = mapOf(TRIP_VNS, 'one_trip.vns', TRIP_EDGES);

      expect(computeRoutePath(map, [scenePin('c'), scenePin('d')], 'finale')).toEqual({
        reachable: true,
        nodes: ['a', 'b', 'c', 'b', 'd', 'b', 'a', 'finale'],
        edgeIds: [
          'a|choice|b|0',
          'b|choice|c|0',
          'c|return|b|0',
          'b|choice|d|0',
          'd|return|b|0',
          'b|return|a|0',
          'a|goto|finale|0',
        ],
        branches: 3,
      });
      expect(computeRoutePath(map, [scenePin('d'), scenePin('c')], 'finale').nodes).toEqual([
        'a',
        'b',
        'd',
        'b',
        'c',
        'b',
        'a',
        'finale',
      ]);
    });

    it('TC-17: the same call edge pinned twice in a row -> the call is made twice', () => {
      const map = mapOf(TRIP_VNS, 'one_trip.vns', TRIP_EDGES);

      const callPin = edgePin('a|choice|b|0');
      expect(computeRoutePath(map, [callPin, callPin], 'finale')).toEqual({
        reachable: true,
        nodes: ['a', 'b', 'a', 'b', 'a', 'finale'],
        edgeIds: [
          'a|choice|b|0',
          'b|return|a|0',
          'a|choice|b|0',
          'b|return|a|0',
          'a|goto|finale|0',
        ],
        branches: 2,
      });
    });
  });
});

describe('the way back from a call is drawn without gaps (TASK-route-map-return-source, Phase 1)', () => {
  function mapOf(content: string, fileName: string, edgeIds: readonly string[]): RouteMap {
    const map = buildRouteMap(compileProgram(content, fileName));
    for (const id of edgeIds) expectEdge(map, id);
    return map;
  }

  /** nodes[i] -edgeIds[i]-> nodes[i + 1] for every edge, from the entry to the last node. */
  function expectConnected(map: RouteMap, path: ReturnType<typeof computeRoutePath>): void {
    expect(path.reachable).toBe(true);
    expect(path.edgeIds.length).toBeGreaterThan(0);
    expect(path.nodes[0]).toBe(map.entryScene);

    const edges = path.edgeIds.map(id => {
      const edge = map.edges.find(e => e.id === id);
      if (!edge) throw new Error(`edge ${id} is not in the map`);
      return edge;
    });
    expect(edges.map(e => e.from)).toEqual(path.nodes.slice(0, -1));
    expect(edges.map(e => e.to)).toEqual(path.nodes.slice(1));
    expect(path.branches).toBe(edges.reduce((sum, e) => sum + e.branchCost, 0));
  }

  const START_AND_FINALE = `
define flag = false

scene start {
  call shop
  goto finale
}

scene finale {
  end
}
`;
  const COUNTER = `
scene counter {
  "counter"
  return
}
`;
  const VAULT = `
scene vault {
  "vault"
  return
}
`;
  const SHOP_COUNTER_VNS = `${START_AND_FINALE}
scene shop {
  goto counter
}
${COUNTER}`;
  const SHOP_COUNTER_EDGES = ['start|call|shop|0', 'shop|goto|counter|0', 'start|goto|finale|0'];

  describe('TC-12: pin a called scene that returns through another scene (AC-06)', () => {
    it('TC-12: pin shop, target start, then the scene after the call', () => {
      const map = mapOf(SHOP_COUNTER_VNS, 'rs12.vns', SHOP_COUNTER_EDGES);

      const back = computeRoutePath(map, [scenePin('shop')], 'start');
      expect(back).toEqual({
        reachable: true,
        nodes: ['start', 'shop', 'counter', 'start'],
        edgeIds: ['start|call|shop|0', 'shop|goto|counter|0', 'counter|return|start|0'],
        branches: 0,
      });
      expectConnected(map, back);

      const after = computeRoutePath(map, [scenePin('shop')], 'finale');
      expect(after).toEqual({
        reachable: true,
        nodes: ['start', 'shop', 'counter', 'start', 'finale'],
        edgeIds: [
          'start|call|shop|0',
          'shop|goto|counter|0',
          'counter|return|start|0',
          'start|goto|finale|0',
        ],
        branches: 0,
      });
      expectConnected(map, after);
      // Pinning the call edge instead of the scene gives the same path.
      expect(computeRoutePath(map, [edgePin('start|call|shop|0')], 'finale')).toEqual(after);
    });

    it('TC-12: counter runs on into secret, which returns -> the way back uses the next edge', () => {
      const map = mapOf(
        `${START_AND_FINALE}
scene shop {
  goto counter
}

scene counter {
  "counter"
}

scene secret {
  "secret"
  return
}
`,
        'rs12_next.vns',
        [...SHOP_COUNTER_EDGES, 'counter|next|secret|0'],
      );

      const path = computeRoutePath(map, [scenePin('shop')], 'finale');
      expect(path.nodes).toEqual(['start', 'shop', 'counter', 'secret', 'start', 'finale']);
      expect(path.edgeIds).toContain('counter|next|secret|0');
      expectConnected(map, path);
    });
  });

  describe('TC-13: the way back with the fewest branches is used, and its branches count (AC-07)', () => {
    it('TC-13: the choice on the way back is counted in branches', () => {
      const map = mapOf(
        `
scene start {
  choice {
    "Shop": call shop
    "Leave": goto finale
  }
  goto finale
}

scene finale {
  end
}

scene shop {
  choice {
    "Pay": goto counter
    "Look around": goto counter
  }
}
${COUNTER}`,
        'rs13_choice.vns',
        ['start|choice|shop|0', 'shop|choice|counter|0', 'start|goto|finale|0'],
      );

      const path = computeRoutePath(map, [scenePin('shop')], 'finale');
      expect(path).toEqual({
        reachable: true,
        nodes: ['start', 'shop', 'counter', 'start', 'finale'],
        edgeIds: [
          'start|choice|shop|0',
          'shop|choice|counter|0',
          'counter|return|start|0',
          'start|goto|finale|0',
        ],
        branches: 2,
      });
      expectConnected(map, path);
    });

    it('TC-13: two returning scenes: three edges without a branch win over one edge with a branch', () => {
      const map = mapOf(
        `${START_AND_FINALE}
scene shop {
  if flag {
    goto counter
  }
  goto hall
}
${COUNTER}
scene hall {
  goto stairs
}

scene stairs {
  goto vault
}
${VAULT}`,
        'rs13_cheapest.vns',
        ['shop|if|counter|0', 'shop|goto|hall|0', 'hall|goto|stairs|0', 'stairs|goto|vault|0'],
      );
      // Both ends of the choice are there, so picking vault is a decision.
      expectEdge(map, 'counter|return|start|0');
      expectEdge(map, 'vault|return|start|0');

      const path = computeRoutePath(map, [scenePin('shop')], 'finale');
      expect(path.nodes).toEqual(['start', 'shop', 'hall', 'stairs', 'vault', 'start', 'finale']);
      expect(path.branches).toBe(0);
      expectConnected(map, path);
    });

    it('TC-13: same number of branches: the way back with fewer edges is used', () => {
      const map = mapOf(
        `${START_AND_FINALE}
scene shop {
  choice {
    "Hall": goto hall
    "Vault": goto vault
  }
}

scene hall {
  goto counter
}
${COUNTER}${VAULT}`,
        'rs13_shortest.vns',
        ['shop|choice|hall|0', 'hall|goto|counter|0', 'shop|choice|vault|0'],
      );
      expectEdge(map, 'counter|return|start|0');

      const path = computeRoutePath(map, [scenePin('shop')], 'finale');
      expect(path.nodes).toEqual(['start', 'shop', 'vault', 'start', 'finale']);
      expect(path.branches).toBe(1);
      expectConnected(map, path);
    });

    it('TC-13: the way back does not cut through a scene that shop only calls', () => {
      // shop -call-> bank -goto-> counter is shorter, but leaves the call to bank open.
      const map = mapOf(
        `${START_AND_FINALE}
scene shop {
  call bank
  goto hall
}

scene bank {
  goto counter
}

scene hall {
  goto stairs
}

scene stairs {
  goto counter
}
${COUNTER}`,
        'rs13_call.vns',
        ['shop|call|bank|0', 'bank|goto|counter|0', 'shop|goto|hall|0', 'stairs|goto|counter|0'],
      );

      const path = computeRoutePath(map, [scenePin('shop')], 'finale');
      expect(path.nodes).toEqual(['start', 'shop', 'hall', 'stairs', 'counter', 'start', 'finale']);
      expectConnected(map, path);
    });
  });

  describe('TC-14: own return first, and nested calls (AC-06)', () => {
    it('TC-14: shop can return by itself and through counter -> its own return edge is used', () => {
      const map = mapOf(
        `${START_AND_FINALE}
scene shop {
  if flag {
    return
  }
  goto counter
}
${COUNTER}`,
        'rs14_own.vns',
        [...SHOP_COUNTER_EDGES, 'shop|return|start|0'],
      );
      // The other way back exists and is free too, so using shop's own edge is a decision.
      expectEdge(map, 'counter|return|start|0');

      const path = computeRoutePath(map, [scenePin('shop')], 'finale');
      expect(path).toEqual({
        reachable: true,
        nodes: ['start', 'shop', 'start', 'finale'],
        edgeIds: ['start|call|shop|0', 'shop|return|start|0', 'start|goto|finale|0'],
        branches: 0,
      });
      expectConnected(map, path);
    });

    it('TC-14: two nested calls that both return through another scene -> still no gap', () => {
      const map = mapOf(
        `${START_AND_FINALE}
scene shop {
  call bank
  goto counter
}
${COUNTER}
scene bank {
  choice {
    "Vault": goto vault
    "Vault again": goto vault
  }
}
${VAULT}`,
        'rs14_nested.vns',
        [...SHOP_COUNTER_EDGES, 'shop|call|bank|0', 'bank|choice|vault|0'],
      );

      const path = computeRoutePath(map, [scenePin('bank')], 'finale');
      expect(path).toEqual({
        reachable: true,
        nodes: ['start', 'shop', 'bank', 'vault', 'shop', 'counter', 'start', 'finale'],
        edgeIds: [
          'start|call|shop|0',
          'shop|call|bank|0',
          'bank|choice|vault|0',
          'vault|return|shop|0',
          'shop|goto|counter|0',
          'counter|return|start|0',
          'start|goto|finale|0',
        ],
        branches: 1,
      });
      expectConnected(map, path);
      // Same trip when the inner call is pinned by its edge.
      expect(computeRoutePath(map, [edgePin('shop|call|bank|0')], 'finale')).toEqual(path);
    });
  });

  describe('TC-15: unchanged results (AC-06, AC-07)', () => {
    it('TC-15: no pins: the return edges are not used', () => {
      const map = mapOf(SHOP_COUNTER_VNS, 'rs15.vns', SHOP_COUNTER_EDGES);

      expect(computeRoutePath(map, [], 'finale')).toEqual({
        reachable: true,
        nodes: ['start', 'finale'],
        edgeIds: ['start|goto|finale|0'],
        branches: 0,
      });
      expect(computeRoutePath(map, [], 'counter')).toEqual({
        reachable: true,
        nodes: ['start', 'shop', 'counter'],
        edgeIds: ['start|call|shop|0', 'shop|goto|counter|0'],
        branches: 0,
      });
    });

    it('TC-15: a pinned goto or scene inside the call still has no way back', () => {
      const map = mapOf(SHOP_COUNTER_VNS, 'rs15.vns', SHOP_COUNTER_EDGES);

      for (const pin of [edgePin('shop|goto|counter|0'), scenePin('counter')]) {
        expect(computeRoutePath(map, [pin], 'counter').reachable).toBe(true);
        expect(computeRoutePath(map, [pin], 'finale').reachable).toBe(false);
      }
    });

    describe('maps made by hand', () => {
      const handEdge = (
        from: string,
        kind: RouteMapEdge['kind'],
        to: string,
        extra: Partial<RouteMapEdge> = {},
      ): RouteMapEdge => ({
        id: `${from}|${kind}|${to}|0`,
        from,
        to,
        kind,
        branchCost: 0,
        sourceIndex: 0,
        pinnable: kind !== 'return',
        ...extra,
      });
      const handMap = (names: string[], edges: RouteMapEdge[]): RouteMap => ({
        entryScene: names[0] ?? null,
        nodes: names.map((name, i): RouteMapNode => ({
          name,
          displayName: name,
          fileId: 'file-main',
          line: i + 1,
          sceneIndex: i,
          isEntry: i === 0,
          hasEnd: false,
          reachable: true,
        })),
        edges,
      });

      it('TC-15: a return edge without callees belongs to the call of its own scene, as before', () => {
        const map = handMap(
          ['start', 'shop', 'counter', 'finale'],
          [
            handEdge('start', 'call', 'shop'),
            handEdge('shop', 'goto', 'counter'),
            handEdge('start', 'goto', 'finale'),
            handEdge('shop', 'return', 'start'),
          ],
        );
        const path = computeRoutePath(map, [scenePin('shop')], 'finale');
        expect(path).toEqual({
          reachable: true,
          nodes: ['start', 'shop', 'start', 'finale'],
          edgeIds: ['start|call|shop|0', 'shop|return|start|0', 'start|goto|finale|0'],
          branches: 0,
        });

        // Only counter -> start, without callees: it says nothing about the call to shop.
        const otherReturn: RouteMap = {
          ...map,
          edges: [
            ...map.edges.filter(e => e.kind !== 'return'),
            handEdge('counter', 'return', 'start'),
          ],
        };
        expect(computeRoutePath(otherReturn, [scenePin('shop')], 'finale').reachable).toBe(false);
      });

      it('TC-15: callees name shop but nothing leads from shop to counter -> the return edge alone is used', () => {
        const map = handMap(
          ['start', 'shop', 'counter', 'finale'],
          [
            handEdge('start', 'call', 'shop'),
            handEdge('start', 'goto', 'finale'),
            handEdge('counter', 'return', 'start', { callees: ['shop'], label: 'return (shop)' }),
          ],
        );
        expect(computeRoutePath(map, [scenePin('shop')], 'finale')).toEqual({
          reachable: true,
          nodes: ['start', 'shop', 'start', 'finale'],
          edgeIds: ['start|call|shop|0', 'counter|return|start|0', 'start|goto|finale|0'],
          branches: 0,
        });
      });
    });
  });
});
