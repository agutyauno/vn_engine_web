import { describe, it, expect } from 'vitest';
import type {
  Instruction,
  RouteMap,
  RouteMapEdge,
  RouteMapEdgeKind,
  ScriptFile,
} from '@vn-engine/shared-types';
import { Compiler, compileString } from '../src/compiler';
import { createReturnCostLookup } from '../src/route_guide';
import { buildRouteMap, findSceneAtLine } from '../src/route_map';

// Task: docs/tasks/TASK-route-map-ui.md, Phase A (scene-level route map), TC-01 -> TC-11.
// Task: docs/tasks/TASK-route-map-return-source.md, Phase 1: TC-01 -> TC-11, in its own describe at
// the end of the file (same ids, different task).
// Fixtures are real .vns compiled by the compiler, so the tests stay in step with codegen.ts.

function compileProgram(dsl: string, fileName: string): Instruction[] {
  const result = compileString(dsl, fileName);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  const program = result.program;
  if (!program) throw new Error(`expected a compiled program for ${fileName}`);
  return program;
}

function compileFiles(files: Array<{ id: string; name: string; content: string }>): Instruction[] {
  const scriptFiles: ScriptFile[] = files.map((f, order) => ({ ...f, order, version: 1 }));
  const result = new Compiler().compile(scriptFiles);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  const program = result.program;
  if (!program) throw new Error('expected a compiled program');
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

function sceneIndex(program: Instruction[], name: string): number {
  return indexWhere(program, ins => ins.type === 'SCENE' && ins.name === name, `SCENE ${name}`);
}

function sceneEndIndex(program: Instruction[], name: string): number {
  return indexWhere(
    program,
    ins => ins.type === 'SCENE_END' && ins.sceneName === name,
    `SCENE_END ${name}`,
  );
}

function gotoIndex(program: Instruction[], targetScene: string): number {
  return indexWhere(
    program,
    ins => ins.type === 'GOTO' && ins.targetScene === targetScene,
    `GOTO ${targetScene}`,
  );
}

function callIndices(program: Instruction[], targetScene: string): number[] {
  const out: number[] = [];
  program.forEach((ins, i) => {
    if (ins.type === 'CALL' && ins.targetScene === targetScene) out.push(i);
  });
  return out;
}

function choiceIndex(program: Instruction[], nth = 0): number {
  const all: number[] = [];
  program.forEach((ins, i) => {
    if (ins.type === 'CHOICE') all.push(i);
  });
  const index = all[nth];
  if (index === undefined) throw new Error(`CHOICE #${nth} not found`);
  return index;
}

function edgesWhere(
  map: RouteMap,
  from: string,
  kind?: RouteMapEdgeKind,
  to?: string,
): RouteMapEdge[] {
  return map.edges.filter(
    e =>
      e.from === from &&
      (kind === undefined || e.kind === kind) &&
      (to === undefined || e.to === to),
  );
}

function oneEdge(map: RouteMap, from: string, kind: RouteMapEdgeKind, to: string): RouteMapEdge {
  const found = edgesWhere(map, from, kind, to);
  expect(found).toHaveLength(1);
  const edge = found[0];
  if (!edge) throw new Error(`edge ${from} -${kind}-> ${to} not found`);
  return edge;
}

/** Ids of all `next` edges, in map order. */
function nextEdgeIds(map: RouteMap): string[] {
  return map.edges.filter(e => e.kind === 'next').map(e => e.id);
}

function nodeOf(map: RouteMap, name: string) {
  const node = map.nodes.find(n => n.name === name);
  if (!node) throw new Error(`node ${name} not found`);
  return node;
}

describe('buildRouteMap / findSceneAtLine (TASK-route-map-ui, Phase A)', () => {
  describe('TC-01: nodes', () => {
    const mainVns = [
      'scene prologue {', // 1
      '  "hello"', // 2
      '  scene .bell {', // 3
      '    "ring"', // 4
      '  }', // 5
      '  goto good', // 6
      '}', // 7
      '',
    ].join('\n');
    const endingVns = [
      '', // 1
      'scene good {', // 2
      '  "the end"', // 3
      '  end', // 4
      '}', // 5
      '',
    ].join('\n');
    const files = [
      { id: 'f-main', name: 'main.vns', content: mainVns },
      { id: 'f-ending', name: 'ending.vns', content: endingVns },
    ];

    it('TC-01: one node per SCENE in bytecode order with name, displayName, fileId, line, sceneIndex', () => {
      const program = compileFiles(files);
      const map = buildRouteMap(program);

      expect(map.entryScene).toBe('prologue');
      expect(map.nodes).toEqual([
        {
          name: 'prologue',
          displayName: 'prologue',
          fileId: 'f-main',
          line: 1,
          sceneIndex: sceneIndex(program, 'prologue'),
          isEntry: true,
          hasEnd: false,
          reachable: true,
        },
        {
          name: 'prologue.bell',
          displayName: '.bell',
          fileId: 'f-main',
          line: 3,
          sceneIndex: sceneIndex(program, 'prologue.bell'),
          isEntry: false,
          hasEnd: false,
          // Nobody calls .bell, and prologue's SCENE_END is unreachable (goto good).
          reachable: false,
        },
        {
          name: 'good',
          displayName: 'good',
          fileId: 'f-ending',
          line: 2,
          sceneIndex: sceneIndex(program, 'good'),
          isEntry: false,
          hasEnd: true,
          reachable: true,
        },
      ]);
    });

    it('TC-01: entryScene option selects the entry node', () => {
      const program = compileFiles(files);
      const map = buildRouteMap(program, { entryScene: 'good' });

      expect(map.entryScene).toBe('good');
      expect(nodeOf(map, 'good').isEntry).toBe(true);
      expect(nodeOf(map, 'prologue').isEntry).toBe(false);
      expect(nodeOf(map, 'prologue.bell').isEntry).toBe(false);
      // From good (which ends with `end`) nothing else is reachable.
      expect(nodeOf(map, 'good').reachable).toBe(true);
      expect(nodeOf(map, 'prologue').reachable).toBe(false);
    });

    it('TC-01: unknown entryScene falls back to the first SCENE', () => {
      const program = compileFiles(files);
      const map = buildRouteMap(program, { entryScene: 'missing_scene' });

      expect(map.entryScene).toBe('prologue');
      expect(nodeOf(map, 'prologue').isEntry).toBe(true);
      expect(map.nodes.filter(n => n.isEntry)).toHaveLength(1);
    });

    it('TC-01: program without SCENE gives an empty map with entryScene null', () => {
      const program = compileProgram('define x = 0\n', 'no_scene.vns');
      expect(program.some(ins => ins.type === 'SCENE')).toBe(false);

      expect(buildRouteMap(program)).toEqual({ entryScene: null, nodes: [], edges: [] });
      expect(buildRouteMap([])).toEqual({ entryScene: null, nodes: [], edges: [] });
    });
  });

  describe('TC-02: goto and if/else/while edges', () => {
    const vns = `
define trust = 0
define met = false
define n = 0

scene start {
  "s"
  goto branchy
}

scene branchy {
  if trust >= 15 {
    goto warm
  } else if met {
    goto friend
  } else {
    goto rain
  }
}

scene looper {
  while n < 3 {
    goto tail
  }
  end
}

scene warm {
  end
}

scene friend {
  end
}

scene rain {
  end
}

scene tail {
  end
}
`;

    it('TC-02: plain goto is kind goto, no label, branchCost 0, sourceIndex is the GOTO', () => {
      const program = compileProgram(vns, 'tc02.vns');
      const map = buildRouteMap(program);
      const source = gotoIndex(program, 'branchy');

      const edge = oneEdge(map, 'start', 'goto', 'branchy');
      expect(edge.id).toBe('start|goto|branchy|0');
      expect(edge.label).toBeUndefined();
      expect(edge.branchCost).toBe(0);
      expect(edge.sourceIndex).toBe(source);
      expect(edge.optionIndex).toBeUndefined();
      expect(edge.pinnable).toBe(true);
      expect(edge.loc).toEqual(program[source]?.loc);
    });

    it('TC-02: goto inside `if trust >= 15` is kind if with label "if trust >= 15", branchCost 1', () => {
      const program = compileProgram(vns, 'tc02.vns');
      const map = buildRouteMap(program);
      const source = gotoIndex(program, 'warm');

      const edge = oneEdge(map, 'branchy', 'if', 'warm');
      expect(edge.id).toBe('branchy|if|warm|0');
      expect(edge.label).toBe('if trust >= 15');
      expect(edge.branchCost).toBe(1);
      expect(edge.sourceIndex).toBe(source);
      expect(edge.pinnable).toBe(true);
      expect(edge.loc).toEqual(program[source]?.loc);
    });

    it('TC-02: goto inside `else if met` is labelled "if met", goto inside else is labelled "else"', () => {
      const program = compileProgram(vns, 'tc02.vns');
      const map = buildRouteMap(program);

      const elseIf = oneEdge(map, 'branchy', 'if', 'friend');
      expect(elseIf.id).toBe('branchy|if|friend|0');
      expect(elseIf.label).toBe('if met');
      expect(elseIf.branchCost).toBe(1);
      expect(elseIf.sourceIndex).toBe(gotoIndex(program, 'friend'));

      const elseEdge = oneEdge(map, 'branchy', 'if', 'rain');
      expect(elseEdge.id).toBe('branchy|if|rain|0');
      expect(elseEdge.label).toBe('else');
      expect(elseEdge.branchCost).toBe(1);
      expect(elseEdge.sourceIndex).toBe(gotoIndex(program, 'rain'));
    });

    it('TC-02: jumps to internal if/while labels are not edges', () => {
      const program = compileProgram(vns, 'tc02.vns');
      const map = buildRouteMap(program);
      const sceneNames = new Set(map.nodes.map(n => n.name));

      // branchy has exactly the three scene gotos; both if/else branches goto, so no `next`.
      expect(edgesWhere(map, 'branchy').map(e => e.to)).toEqual(
        expect.arrayContaining(['warm', 'friend', 'rain']),
      );
      expect(edgesWhere(map, 'branchy')).toHaveLength(3);
      for (const edge of map.edges) {
        expect(sceneNames.has(edge.from)).toBe(true);
        expect(sceneNames.has(edge.to)).toBe(true);
      }
    });

    it('TC-02: goto inside a while body is kind goto, no label, branchCost 1', () => {
      const program = compileProgram(vns, 'tc02.vns');
      const map = buildRouteMap(program);

      const edge = oneEdge(map, 'looper', 'goto', 'tail');
      expect(edge.id).toBe('looper|goto|tail|0');
      expect(edge.label).toBeUndefined();
      expect(edge.branchCost).toBe(1);
      expect(edge.sourceIndex).toBe(gotoIndex(program, 'tail'));
    });
  });

  describe('TC-03: choice edges', () => {
    const vns = `
scene start {
  "pick"
  choice {
    "Go left": goto left
    "Go right": goto right
  }
}

scene twin {
  choice {
    "Yes": goto same
    "Also yes": goto same
  }
}

scene left {
  end
}

scene right {
  end
}

scene same {
  end
}
`;

    it('TC-03: two options to two scenes give two choice edges with label, optionIndex, branchCost 1', () => {
      const program = compileProgram(vns, 'tc03.vns');
      const map = buildRouteMap(program);
      const source = choiceIndex(program, 0);

      const left = oneEdge(map, 'start', 'choice', 'left');
      expect(left.id).toBe('start|choice|left|0');
      expect(left.label).toBe('Go left');
      expect(left.optionIndex).toBe(0);
      expect(left.branchCost).toBe(1);
      expect(left.sourceIndex).toBe(source);
      expect(left.pinnable).toBe(true);
      expect(left.loc).toEqual(program[source]?.loc);

      const right = oneEdge(map, 'start', 'choice', 'right');
      expect(right.id).toBe('start|choice|right|0');
      expect(right.label).toBe('Go right');
      expect(right.optionIndex).toBe(1);
      expect(right.branchCost).toBe(1);
      expect(right.sourceIndex).toBe(source);
      expect(right.loc).toEqual(program[source]?.loc);
    });

    it('TC-03: two options to the same scene get ids ending |0 and |1 in optionIndex order', () => {
      const program = compileProgram(vns, 'tc03.vns');
      const map = buildRouteMap(program);
      const source = choiceIndex(program, 1);

      const edges = edgesWhere(map, 'twin', 'choice', 'same');
      expect(edges).toHaveLength(2);
      const byOption = [...edges].sort((a, b) => (a.optionIndex ?? -1) - (b.optionIndex ?? -1));
      expect(byOption.map(e => e.id)).toEqual(['twin|choice|same|0', 'twin|choice|same|1']);
      expect(byOption.map(e => e.label)).toEqual(['Yes', 'Also yes']);
      expect(byOption.map(e => e.optionIndex)).toEqual([0, 1]);
      expect(byOption.every(e => e.sourceIndex === source)).toBe(true);
    });
  });

  describe('TC-04: call and return edges', () => {
    it('TC-04: call .sub where .sub has return gives one call edge and one return edge', () => {
      const program = compileProgram(
        `
scene main {
  call .sub
  end
  scene .sub {
    "in sub"
    return
  }
}
`,
        'tc04_return.vns',
      );
      const map = buildRouteMap(program);
      const calls = callIndices(program, 'main.sub');
      expect(calls).toHaveLength(1);
      const callAt = calls[0] ?? -1;

      const call = oneEdge(map, 'main', 'call', 'main.sub');
      expect(call.id).toBe('main|call|main.sub|0');
      expect(call.label).toBeUndefined();
      expect(call.branchCost).toBe(0);
      expect(call.sourceIndex).toBe(callAt);
      expect(call.pinnable).toBe(true);
      expect(call.loc).toEqual(program[callAt]?.loc);

      const ret = oneEdge(map, 'main.sub', 'return', 'main');
      expect(ret.id).toBe('main.sub|return|main|0');
      expect(ret.pinnable).toBe(false);
      expect(ret.label).toBeUndefined();
      expect(ret.sourceIndex).toBe(callAt);
      expect(ret.loc).toEqual(program[callAt]?.loc);

      expect(map.edges.filter(e => e.kind === 'return')).toHaveLength(1);
    });

    it('TC-04: called scene that only ends with `end` has no return edge', () => {
      const program = compileProgram(
        `
scene main {
  call .sub
  end
  scene .sub {
    "in sub"
    end
  }
}
`,
        'tc04_halt.vns',
      );
      const map = buildRouteMap(program);

      oneEdge(map, 'main', 'call', 'main.sub');
      expect(map.edges.filter(e => e.kind === 'return')).toHaveLength(0);
    });

    it('TC-04: called scene without return that runs to its own SCENE_END has a return edge', () => {
      const program = compileProgram(
        `
scene main {
  call .sub
  end
  scene .sub {
    "in sub"
  }
}
`,
        'tc04_scene_end.vns',
      );
      const map = buildRouteMap(program);

      oneEdge(map, 'main', 'call', 'main.sub');
      const ret = oneEdge(map, 'main.sub', 'return', 'main');
      expect(ret.pinnable).toBe(false);
    });

    it('TC-04: choice option of kind call to a returning scene gives a choice edge and a return edge', () => {
      const program = compileProgram(
        `
scene main {
  choice {
    "Detour": call .detour
    "Leave": goto finale
  }
  end
  scene .detour {
    "d"
    return
  }
}

scene finale {
  end
}
`,
        'tc04_choice_call.vns',
      );
      const map = buildRouteMap(program);
      const source = choiceIndex(program, 0);

      const detour = oneEdge(map, 'main', 'choice', 'main.detour');
      expect(detour.optionIndex).toBe(0);
      expect(detour.label).toBe('Detour');
      expect(detour.pinnable).toBe(true);
      const leave = oneEdge(map, 'main', 'choice', 'finale');
      expect(leave.optionIndex).toBe(1);

      const ret = oneEdge(map, 'main.detour', 'return', 'main');
      expect(ret.pinnable).toBe(false);
      expect(ret.sourceIndex).toBe(source);
      expect(map.edges.filter(e => e.kind === 'return')).toHaveLength(1);
      // A choice `call` is not a `call` edge.
      expect(edgesWhere(map, 'main', 'call')).toHaveLength(0);
    });

    it('TC-04: two `call .sub` in main give two call edges and one return edge', () => {
      const program = compileProgram(
        `
scene main {
  call .sub
  "between"
  call .sub
  end
  scene .sub {
    "in sub"
    return
  }
}
`,
        'tc04_two_calls.vns',
      );
      const map = buildRouteMap(program);
      const calls = callIndices(program, 'main.sub');
      expect(calls).toHaveLength(2);

      const callEdges = edgesWhere(map, 'main', 'call', 'main.sub');
      expect(callEdges).toHaveLength(2);
      const bySource = [...callEdges].sort((a, b) => a.sourceIndex - b.sourceIndex);
      expect(bySource.map(e => e.sourceIndex)).toEqual(calls);
      expect(bySource.map(e => e.id)).toEqual(['main|call|main.sub|0', 'main|call|main.sub|1']);

      const ret = oneEdge(map, 'main.sub', 'return', 'main');
      // The return edge points at the first call in main.
      expect(ret.sourceIndex).toBe(calls[0]);
      expect(ret.id).toBe('main.sub|return|main|0');
    });
  });

  describe('TC-05: next edges', () => {
    const vns = `
define flag = false

scene a {
  "a"
}

scene b {
  "b"
  goto d
}

scene c {
  if flag {
    goto d
  } else {
    goto e
  }
}

scene d {
  "d"
}

scene e {
  "last"
}
`;

    it('TC-05: scene that runs to its SCENE_END with a SCENE right after gets a next edge', () => {
      const program = compileProgram(vns, 'tc05.vns');
      const map = buildRouteMap(program);
      const source = sceneEndIndex(program, 'a');

      const edge = oneEdge(map, 'a', 'next', 'b');
      expect(edge.id).toBe('a|next|b|0');
      expect(edge.label).toBeUndefined();
      expect(edge.branchCost).toBe(0);
      expect(edge.sourceIndex).toBe(source);
      expect(edge.pinnable).toBe(true);
      expect(edge.loc).toEqual(program[source]?.loc);

      oneEdge(map, 'd', 'next', 'e');
    });

    it('TC-05: scene ending with goto, or with if/else that both goto, has no next edge', () => {
      const program = compileProgram(vns, 'tc05.vns');
      const map = buildRouteMap(program);

      // The scenes do have their goto / if edges, just no `next`.
      oneEdge(map, 'b', 'goto', 'd');
      oneEdge(map, 'c', 'if', 'd');
      oneEdge(map, 'c', 'if', 'e');
      expect(edgesWhere(map, 'b', 'next')).toHaveLength(0);
      expect(edgesWhere(map, 'c', 'next')).toHaveLength(0);
    });

    it('TC-05: last scene of the program has no next edge', () => {
      const program = compileProgram(vns, 'tc05.vns');
      const map = buildRouteMap(program);

      expect(nodeOf(map, 'e').reachable).toBe(true);
      expect(edgesWhere(map, 'e')).toHaveLength(0);
    });
  });

  describe('TC-06: reachability of the source instruction inside its scene', () => {
    const vns = `
scene main {
  "x"
  end
  goto lost
}

scene caller {
  call .helper
  goto found
  scene .helper {
    "help"
    return
  }
}

scene lost {
  end
}

scene found {
  end
}
`;

    it('TC-06: goto after `end` in the same scene gives no edge', () => {
      const program = compileProgram(vns, 'tc06.vns');
      const map = buildRouteMap(program);

      expect(nodeOf(map, 'main').hasEnd).toBe(true);
      expect(edgesWhere(map, 'main')).toHaveLength(0);
      expect(map.edges.filter(e => e.to === 'lost')).toHaveLength(0);
      expect(nodeOf(map, 'lost').reachable).toBe(false);
    });

    it('TC-06: goto after a call to a returning scene gives an edge', () => {
      const program = compileProgram(vns, 'tc06.vns');
      const map = buildRouteMap(program);

      const edge = oneEdge(map, 'caller', 'goto', 'found');
      expect(edge.sourceIndex).toBe(gotoIndex(program, 'found'));
      oneEdge(map, 'caller', 'call', 'caller.helper');
    });
  });

  describe('TC-07: reachable and hasEnd', () => {
    const vns = `
define flag = false

scene start {
  if flag {
    end
  }
  goto mid
}

scene mid {
  goto finish
  end
}

scene orphan {
  "nobody comes here"
  end
}

scene finish {
  end
}
`;

    it('TC-07: scene nobody refers to (and not after a fall-through scene) is unreachable', () => {
      const program = compileProgram(vns, 'tc07.vns');
      const map = buildRouteMap(program);

      expect(nodeOf(map, 'orphan').reachable).toBe(false);
      expect(nodeOf(map, 'start').reachable).toBe(true);
      expect(nodeOf(map, 'mid').reachable).toBe(true);
      expect(nodeOf(map, 'finish').reachable).toBe(true);
    });

    it('TC-07: `end` inside an if branch counts for hasEnd; `end` after goto does not', () => {
      const program = compileProgram(vns, 'tc07.vns');
      const map = buildRouteMap(program);

      expect(nodeOf(map, 'start').hasEnd).toBe(true);
      expect(nodeOf(map, 'mid').hasEnd).toBe(false);
      expect(nodeOf(map, 'finish').hasEnd).toBe(true);
    });

    it('TC-07: return edges do not count for reachable (orphan that calls a shared scene stays unreachable)', () => {
      const program = compileProgram(
        `
scene main {
  call shared
  end
}

scene shared {
  "shared"
  return
}

scene orphan {
  call shared
  end
}
`,
        'tc07_return.vns',
      );
      const map = buildRouteMap(program);

      // The return edge back to orphan is still drawn...
      expect(map.edges.map(e => e.id)).toContain('shared|return|orphan|0');
      // ...but it does not make orphan reachable from the entry.
      expect(nodeOf(map, 'orphan').reachable).toBe(false);
      expect(nodeOf(map, 'main').reachable).toBe(true);
      expect(nodeOf(map, 'shared').reachable).toBe(true);
    });
  });

  describe('TC-07b: next edges of scenes reached only through a call', () => {
    it('TC-07b / TC-15: `call .sub` then `end`: no next edge main.sub -> main.after, main.after is unreachable', () => {
      const program = compileProgram(
        `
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
`,
        'tc07b_call.vns',
      );
      // Codegen puts main.after right after main.sub's SCENE_END.
      expect(sceneIndex(program, 'main.after')).toBe(sceneEndIndex(program, 'main.sub') + 1);
      const map = buildRouteMap(program);

      expect(nextEdgeIds(map)).toEqual([]);
      expect(nodeOf(map, 'main').reachable).toBe(true);
      expect(nodeOf(map, 'main.sub').reachable).toBe(true);
      expect(nodeOf(map, 'main.after').reachable).toBe(false);
    });

    it('TC-07b: same fixture plus a `goto .sub` option: main.after is reachable', () => {
      const program = compileProgram(
        `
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
    "nobody names this"
  }
}

scene finale {
  end
}
`,
        'tc07b_goto_option.vns',
      );
      expect(sceneIndex(program, 'main.after')).toBe(sceneEndIndex(program, 'main.sub') + 1);
      const map = buildRouteMap(program);

      expect(map.edges.map(e => e.id)).toContain('main.sub|next|main.after|0');
      const again = oneEdge(map, 'main', 'choice', 'main.sub');
      expect(again.action).toBe('goto');
      const stop = oneEdge(map, 'main', 'choice', 'finale');
      expect(stop.action).toBe('goto');
      expect(nodeOf(map, 'main.after').reachable).toBe(true);
    });

    it('TC-07b / TC-15: choice option of kind call instead of `call .sub`: no next edge from main.sub, main.after unreachable, choice edges carry action', () => {
      const program = compileProgram(
        `
scene main {
  choice {
    "Detour": call .sub
    "Leave": goto finale
  }
  end
  scene .sub {
    "in sub"
  }
  scene .after {
    "nobody names this"
  }
}

scene finale {
  end
}
`,
        'tc07b_call_option.vns',
      );
      expect(sceneIndex(program, 'main.after')).toBe(sceneEndIndex(program, 'main.sub') + 1);
      const map = buildRouteMap(program);

      const detour = oneEdge(map, 'main', 'choice', 'main.sub');
      expect(detour.optionIndex).toBe(0);
      expect(detour.action).toBe('call');
      const leave = oneEdge(map, 'main', 'choice', 'finale');
      expect(leave.optionIndex).toBe(1);
      expect(leave.action).toBe('goto');

      // Nobody leads to main.after, so it keeps its own next edge (AC-12).
      expect(nextEdgeIds(map)).toEqual(['main.after|next|finale|0']);
      expect(nodeOf(map, 'main.sub').reachable).toBe(true);
      expect(nodeOf(map, 'main.after').reachable).toBe(false);
    });

    it('TC-07b: called scene that gotos .mid: .mid runs on into .tail, so .tail is reachable', () => {
      const program = compileProgram(
        `
scene main {
  call .sub
  end
  scene .sub {
    goto main.mid
  }
  scene .mid {
    "mid"
  }
  scene .tail {
    "tail"
  }
}
`,
        'tc07b_call_then_goto.vns',
      );
      expect(sceneIndex(program, 'main.tail')).toBe(sceneEndIndex(program, 'main.mid') + 1);
      const map = buildRouteMap(program);

      oneEdge(map, 'main', 'call', 'main.sub');
      oneEdge(map, 'main.sub', 'goto', 'main.mid');
      oneEdge(map, 'main.mid', 'next', 'main.tail');
      expect(nodeOf(map, 'main.mid').reachable).toBe(true);
      expect(nodeOf(map, 'main.tail').reachable).toBe(true);
    });
  });

  // Task: docs/tasks/TASK-scene-endings.md, Phase 2 (AC-10 -> AC-13).
  describe('TC-16: scenes that keep their next edge (TASK-scene-endings)', () => {
    it('TC-16: scene reached by both a call and a goto keeps its next edge', () => {
      const map = buildRouteMap(
        compileProgram(
          `
scene main {
  call .sub
  goto .sub
  scene .sub {
    "in sub"
  }
  scene .after {
    end
  }
}
`,
          'tc16_call_and_goto.vns',
        ),
      );

      oneEdge(map, 'main', 'call', 'main.sub');
      oneEdge(map, 'main', 'goto', 'main.sub');
      expect(nextEdgeIds(map)).toEqual(['main.sub|next|main.after|0']);
      expect(nodeOf(map, 'main.after').reachable).toBe(true);
    });

    it('TC-16: scene reached by both a call and a goto inside `if` keeps its next edge', () => {
      const map = buildRouteMap(
        compileProgram(
          `
define flag = false

scene main {
  call .sub
  if flag {
    goto .sub
  }
  end
  scene .sub {
    "in sub"
  }
  scene .after {
    end
  }
}
`,
          'tc16_call_and_if.vns',
        ),
      );

      oneEdge(map, 'main', 'call', 'main.sub');
      oneEdge(map, 'main', 'if', 'main.sub');
      expect(nextEdgeIds(map)).toEqual(['main.sub|next|main.after|0']);
      expect(nodeOf(map, 'main.after').reachable).toBe(true);
    });

    it('TC-16: scene nobody leads to keeps its next edge, and both scenes stay unreachable', () => {
      const map = buildRouteMap(
        compileProgram(
          `
scene main {
  end
}

scene draft {
  "nobody comes here yet"
}

scene after {
  end
}
`,
          'tc16_orphan.vns',
        ),
      );

      expect(map.edges.map(e => e.id)).toEqual(['draft|next|after|0']);
      expect(nodeOf(map, 'draft').reachable).toBe(false);
      expect(nodeOf(map, 'after').reachable).toBe(false);
    });

    it('TC-16: called scene that the scene above runs into keeps its next edge', () => {
      const map = buildRouteMap(
        compileProgram(
          `
scene main {
  call shared
  goto above
}

scene above {
  "runs on into shared"
}

scene shared {
  "shared"
}

scene after {
  end
}
`,
          'tc16_run_into.vns',
        ),
      );

      oneEdge(map, 'main', 'call', 'shared');
      expect(map.edges.filter(e => e.to === 'shared').map(e => e.id)).toEqual([
        'main|call|shared|0',
        'above|next|shared|0',
      ]);
      expect(nextEdgeIds(map)).toEqual(['above|next|shared|0', 'shared|next|after|0']);
      expect(nodeOf(map, 'after').reachable).toBe(true);
    });

    describe('entry that is not the first scene and is also called elsewhere', () => {
      const vns = `
scene helper {
  call opening
  end
}

scene opening {
  "opening"
}

scene after {
  end
}
`;

      it('TC-16: entry keeps its next edge even when its only incoming edge is a call', () => {
        const program = compileProgram(vns, 'tc16_entry.vns');
        const map = buildRouteMap(program, { entryScene: 'opening' });

        expect(map.entryScene).toBe('opening');
        oneEdge(map, 'helper', 'call', 'opening');
        expect(nextEdgeIds(map)).toEqual(['opening|next|after|0']);
        expect(nodeOf(map, 'after').reachable).toBe(true);
      });

      it('TC-16: control: same program without entryScene, the called scene has no next edge', () => {
        const program = compileProgram(vns, 'tc16_entry.vns');
        const map = buildRouteMap(program);

        expect(map.entryScene).toBe('helper');
        oneEdge(map, 'helper', 'call', 'opening');
        expect(nextEdgeIds(map)).toEqual([]);
        expect(nodeOf(map, 'opening').reachable).toBe(true);
        expect(nodeOf(map, 'after').reachable).toBe(false);
      });
    });
  });

  describe('TC-17: no next edge across a file boundary (TASK-scene-endings)', () => {
    const partOne = `
scene start {
  goto last
}

scene last {
  "last scene of part one"
}
`;
    const partTwo = `
scene far {
  "nobody names this"
}
`;

    it('TC-17: two files: no next edge, first scene of file two unreachable, last scene of file one has hasEnd false', () => {
      const map = buildRouteMap(
        compileFiles([
          { id: 'f-one', name: 'one.vns', content: partOne },
          { id: 'f-two', name: 'two.vns', content: partTwo },
        ]),
      );

      expect(map.nodes.map(n => [n.name, n.fileId])).toEqual([
        ['start', 'f-one'],
        ['last', 'f-one'],
        ['far', 'f-two'],
      ]);
      expect(nextEdgeIds(map)).toEqual([]);
      expect(nodeOf(map, 'last').reachable).toBe(true);
      expect(nodeOf(map, 'far').reachable).toBe(false);
      expect(nodeOf(map, 'last').hasEnd).toBe(false);
    });

    it('TC-17: control: same scenes in one file: the next edge is drawn and the scene is reachable', () => {
      const map = buildRouteMap(compileProgram(partOne + partTwo, 'one_file.vns'));

      expect(nextEdgeIds(map)).toEqual(['last|next|far|0']);
      expect(nodeOf(map, 'far').reachable).toBe(true);
      expect(nodeOf(map, 'last').hasEnd).toBe(false);
    });
  });

  it('TC-18: sample project (shortened): exact set of next edges and reachable scenes (TASK-scene-endings)', () => {
    // Shortened from test-assets/route-map-check/{main,school}.vns; same relations between scenes.
    const mainVns = `
define trust = 0

scene start {
  choice {
    "Go to the yard": goto .yard
    "Ask the guard": call .guard
    "Sneak into the lab": goto mirror_hall
  }
  goto hallway

  scene .yard {
    "yard"
    goto hallway
  }

  scene .guard {
    "the guard tells an old story"
  }

  scene .locker {
    "nobody may come in here"
    goto hallway
  }
}

scene hallway {
  call bell
  if trust >= 15 {
    goto gate
  } else {
    goto classroom
  }
}

scene bell {
  "ring"
  return
}
`;
    const schoolVns = `
define again = true

scene classroom {
  "runs on into canteen"
}

scene canteen {
  "canteen"
  goto gate
}

scene mirror_hall {
  choice {
    "Look into the mirror": goto mirror_in
    "Walk around it": goto behind_mirror
  }
}

scene mirror_in {
  call mirror
  "back out of the mirror"
  end
}

scene mirror_back {
  ~ again = false
  goto mirror
}

scene mirror {
  "in the mirror"
  if again {
    goto mirror_back
  }
}

scene behind_mirror {
  "behind the mirror"
  goto gate
}

scene gate {
  end
}
`;
    const map = buildRouteMap(
      compileFiles([
        { id: 'f-main', name: 'main.vns', content: mainVns },
        { id: 'f-school', name: 'school.vns', content: schoolVns },
      ]),
    );

    // .guard is only called; .locker has no goto, choice or call leading to it.
    expect(map.edges.filter(e => e.to === 'start.guard').map(e => [e.kind, e.action])).toEqual([
      ['choice', 'call'],
    ]);
    expect(
      map.edges.filter(e => e.to === 'start.locker' && e.kind !== 'next').map(e => e.id),
    ).toEqual([]);

    expect(nextEdgeIds(map)).toEqual(['classroom|next|canteen|0', 'mirror|next|behind_mirror|0']);
    expect(map.nodes.filter(n => !n.reachable).map(n => n.name)).toEqual(['start.locker']);
    expect(nodeOf(map, 'canteen').reachable).toBe(true);
    expect(nodeOf(map, 'behind_mirror').reachable).toBe(true);
  });

  describe('TC-08: condition and choice labels', () => {
    const vns = `
define a = false
define b = false
define c = false
define met = false
define name = "Mai"
define x = 0
define inv = 0

scene start {
  if a || b && c {
    goto t1
  }
  if (a || b) && c {
    goto t2
  }
  if !met {
    goto t3
  }
  if name == "Mai" {
    goto t4
  }
  if x != -1 {
    goto t5
  }
  if has_item("key", inv) == true {
    goto t6
  }
  choice {
    "Hi {name}": goto t1
    "Bye": goto t2
  }
}

scene t1 {
  end
}

scene t2 {
  end
}

scene t3 {
  end
}

scene t4 {
  end
}

scene t5 {
  end
}

scene t6 {
  end
}
`;

    it('TC-08: conditions are printed back with minimal parentheses and spaced binary operators', () => {
      const program = compileProgram(vns, 'tc08.vns');
      const map = buildRouteMap(program);

      expect(oneEdge(map, 'start', 'if', 't1').label).toBe('if a || b && c');
      expect(oneEdge(map, 'start', 'if', 't2').label).toBe('if (a || b) && c');
      expect(oneEdge(map, 'start', 'if', 't3').label).toBe('if !met');
      expect(oneEdge(map, 'start', 'if', 't4').label).toBe('if name == "Mai"');
      expect(oneEdge(map, 'start', 'if', 't5').label).toBe('if x != -1');
      expect(oneEdge(map, 'start', 'if', 't6').label).toBe('if has_item("key", inv) == true');
    });

    it('TC-08: choice text with interpolation keeps the raw text', () => {
      const program = compileProgram(vns, 'tc08.vns');
      const map = buildRouteMap(program);

      const hi = oneEdge(map, 'start', 'choice', 't1');
      expect(hi.label).toBe('Hi {name}');
      expect(hi.optionIndex).toBe(0);
    });
  });

  describe('TC-09: stable edge ids', () => {
    const base = `
define flag = false

scene start {
  "hello"
  if flag {
    goto left
  } else {
    goto right
  }
}

scene left {
  call .side
  choice {
    "Again": goto start
    "Stop": goto right
  }
  scene .side {
    "side"
    return
  }
}

scene right {
  "fall"
}

scene tail {
  end
}
`;
    // Same structure; extra dialogue and blank lines above shift `line` and `sourceIndex`.
    const shifted = `
define flag = false


scene start {
  "a new first line"

  "another new line"
  "hello"
  if flag {
    goto left
  } else {
    goto right
  }
}

scene left {
  call .side
  choice {
    "Again": goto start
    "Stop": goto right
  }
  scene .side {
    "side"
    return
  }
}

scene right {
  "fall"
}

scene tail {
  end
}
`;

    it('TC-09: adding dialogue and blank lines above changes line/sourceIndex but keeps the set of ids', () => {
      const before = buildRouteMap(compileProgram(base, 'tc09.vns'));
      const after = buildRouteMap(compileProgram(shifted, 'tc09.vns'));

      const idsBefore = before.edges.map(e => e.id).sort();
      const idsAfter = after.edges.map(e => e.id).sort();
      expect(idsBefore.length).toBeGreaterThan(0);
      expect(idsAfter).toEqual(idsBefore);
      expect(idsBefore).toEqual(
        expect.arrayContaining([
          'start|if|left|0',
          'start|if|right|0',
          'left|call|left.side|0',
          'left.side|return|left|0',
          'left|choice|start|0',
          'left|choice|right|0',
          'right|next|tail|0',
        ]),
      );

      // Positions really moved.
      const beforeById = new Map(before.edges.map(e => [e.id, e]));
      const moved = after.edges.filter(e => {
        const old = beforeById.get(e.id);
        return (
          old !== undefined && old.sourceIndex !== e.sourceIndex && old.loc?.line !== e.loc?.line
        );
      });
      expect(moved.length).toBeGreaterThan(0);
      expect(nodeOf(after, 'left').line).not.toBe(nodeOf(before, 'left').line);
    });
  });

  describe('TC-10: findSceneAtLine', () => {
    const fileA = [
      'scene main {', // 1
      '  "m1"', // 2
      '  call .sub', // 3
      '  "m2"', // 4
      '  scene .sub {', // 5
      '    "in sub"', // 6
      '    return', // 7
      '  }', // 8
      '}', // 9
      '', // 10
      'scene second {', // 11
      '  "s1"', // 12
      '}', // 13
      '',
    ].join('\n');
    const otherLines = ['scene other {'];
    for (let i = 2; i <= 20; i++) otherLines.push(`  "o${i}"`);
    otherLines.push('}', '');
    const fileB = otherLines.join('\n'); // dialogue on lines 2..20

    const files = [
      { id: 'f-a', name: 'a.vns', content: fileA },
      { id: 'f-b', name: 'b.vns', content: fileB },
    ];

    it('TC-10: a line inside .sub returns main.sub', () => {
      const program = compileFiles(files);
      expect(findSceneAtLine(program, 6, 'f-a')).toBe('main.sub');
    });

    it('TC-10: a blank line between two scenes returns the scene of the next instruction', () => {
      const program = compileFiles(files);
      expect(findSceneAtLine(program, 10, 'f-a')).toBe('second');
    });

    it('TC-10: with fileId, instructions of other files are ignored', () => {
      const program = compileFiles(files);
      // Without fileId, line 2 matches "m1" of a.vns first (bytecode order).
      expect(findSceneAtLine(program, 2)).toBe('main');
      expect(findSceneAtLine(program, 2, 'f-b')).toBe('other');
    });

    it('TC-10: a line after the last instruction of the file returns null', () => {
      const program = compileFiles(files);
      expect(findSceneAtLine(program, 15, 'f-a')).toBeNull();
      // b.vns still has instructions at line 15, so the filter is what makes it null.
      expect(findSceneAtLine(program, 15)).toBe('other');
    });
  });

  it('TC-11: buildRouteMap on a ~20,000 instruction program runs under 200 ms', () => {
    const sceneCount = 400;
    const parts: string[] = ['define flag = false', ''];
    for (let s = 0; s < sceneCount; s++) {
      parts.push(`scene s${s} {`);
      for (let d = 0; d < 42; d++) parts.push(`  "scene ${s} line ${d}"`);
      if (s + 2 < sceneCount) {
        parts.push('  if flag {', `    goto s${s + 2}`, '  }');
        parts.push(
          '  choice {',
          `    "Next ${s}": goto s${s + 1}`,
          `    "Skip ${s}": goto s${s + 2}`,
          '  }',
        );
      } else {
        parts.push('  end');
      }
      parts.push('}', '');
    }
    const program = compileProgram(parts.join('\n'), 'tc11_big.vns');
    expect(program.length).toBeGreaterThanOrEqual(20_000);
    expect(program.length).toBeLessThanOrEqual(25_000);

    // Warm-up (JIT), then the median of three timed runs; compile time is not measured.
    buildRouteMap(program);
    const times: number[] = [];
    let map: RouteMap | undefined;
    for (let run = 0; run < 3; run++) {
      const t0 = performance.now();
      map = buildRouteMap(program);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);

    expect(map?.nodes).toHaveLength(sceneCount);
    expect(times[1]).toBeLessThan(200);
  }, 60_000);
});

describe('return edges leave the scene that really returns (TASK-route-map-return-source, Phase 1)', () => {
  interface ExpectedReturn {
    from: string;
    to: string;
    /** Index of the first CALL / CHOICE in `to` that calls one of the scenes in the list. */
    sourceIndex: number;
    /** Left out: the plain edge, without `callees` and `label`. */
    via?: { callees: string[]; label: string };
  }

  /** The whole expected edge, so that any extra or missing key shows up in toEqual. */
  function returnEdge(program: Instruction[], spec: ExpectedReturn): RouteMapEdge {
    const loc = program[spec.sourceIndex]?.loc;
    if (!loc) throw new Error(`instruction ${spec.sourceIndex} has no loc`);
    return {
      id: `${spec.from}|return|${spec.to}|0`,
      from: spec.from,
      to: spec.to,
      kind: 'return',
      branchCost: 0,
      sourceIndex: spec.sourceIndex,
      pinnable: false,
      loc,
      ...spec.via,
    };
  }

  /** All `return` edges sorted by id: the order between edges is not part of the contract. */
  function returnEdges(map: RouteMap): RouteMapEdge[] {
    return map.edges
      .filter(e => e.kind === 'return')
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** toEqual ignores keys set to undefined, so check the keys themselves. */
  function expectPlain(edge: RouteMapEdge): void {
    expect(edge).not.toHaveProperty('callees');
    expect(edge).not.toHaveProperty('label');
  }

  function firstCall(program: Instruction[], targetScene: string): number {
    const index = callIndices(program, targetScene)[0];
    if (index === undefined) throw new Error(`CALL ${targetScene} not found`);
    return index;
  }

  function returningScenes(program: Instruction[], scene: string, calledAs = scene): string[] {
    const index = sceneIndex(program, scene);
    return [...createReturnCostLookup(program).getReturningScenes(index, calledAs)];
  }

  function canReturn(program: Instruction[], scene: string, calledAs = scene): boolean {
    return createReturnCostLookup(program).canSceneReturn(sceneIndex(program, scene), calledAs);
  }

  const DEFINES = `
define flag = false
define done = false
`;
  const FINALE = `
scene finale {
  end
}
`;
  const SHOP_GOTO = `
scene shop {
  "shop"
  goto counter
}
`;
  const COUNTER_RETURN = `
scene counter {
  "counter"
  return
}
`;
  const START_CALLS_SHOP = `
scene start {
  call shop
  goto finale
}
`;
  const VIA_SHOP = { callees: ['shop'], label: 'return (shop)' };

  const BASIC_VNS = [START_CALLS_SHOP, SHOP_GOTO, COUNTER_RETURN, FINALE].join('');

  /** `counter` has no ending and runs on into `secret`. */
  const fallThroughVns = (secretEnding: 'end' | 'return'): string =>
    [
      START_CALLS_SHOP,
      SHOP_GOTO,
      `
scene counter {
  "counter"
}

scene secret {
  "secret"
  ${secretEnding}
}
`,
      FINALE,
    ].join('');

  /** `vault` is found first when walking `shop`, but comes after `counter` in the bytecode. */
  const branchingVns = (selfReturn: string): string =>
    [
      DEFINES,
      START_CALLS_SHOP,
      `
scene shop {
  ${selfReturn}
  if flag {
    goto vault
  }
  choice {
    "Pay": goto counter
    "Ask again": goto counter
  }
}
`,
      COUNTER_RETURN,
      `
scene vault {
  "vault"
  return
}
`,
      FINALE,
    ].join('');

  /** `bank` is declared before `shop` but called after it. */
  const sharedCounterVns = (calls: string[]): string =>
    [
      `
scene start {
  ${calls.join('\n  ')}
  goto finale
}

scene bank {
  "bank"
  goto counter
}
`,
      SHOP_GOTO,
      COUNTER_RETURN,
      FINALE,
    ].join('');

  const nestedVns = (bankEnding: 'end' | 'return'): string =>
    [
      START_CALLS_SHOP,
      `
scene shop {
  call bank
  goto counter
}

scene bank {
  "bank"
  ${bankEnding}
}
`,
      COUNTER_RETURN,
      FINALE,
    ].join('');

  const RECURSIVE_VNS = [
    DEFINES,
    START_CALLS_SHOP,
    `
scene shop {
  if flag {
    call shop
  }
  goto counter
}
`,
    COUNTER_RETURN,
    FINALE,
  ].join('');

  const BACK_TO_SHOP_VNS = [
    DEFINES,
    START_CALLS_SHOP,
    `
scene shop {
  "shop"
  if flag {
    goto counter
  }
}

scene counter {
  "counter"
  goto shop
}
`,
    FINALE,
  ].join('');

  const SELF_LOOP_VNS = `
define flag = false

scene start {
  if flag {
    return
  }
  call shop
  end
}

scene shop {
  goto start
}
`;

  it('TC-01: shop goes to counter and counter returns -> one edge, counter -> start, labelled with shop', () => {
    const program = compileProgram(BASIC_VNS, 'rs01.vns');
    const map = buildRouteMap(program);

    expect(returnEdges(map)).toEqual([
      returnEdge(program, {
        from: 'counter',
        to: 'start',
        sourceIndex: firstCall(program, 'shop'),
        via: VIA_SHOP,
      }),
    ]);
    expect(edgesWhere(map, 'shop').map(e => e.id)).toEqual(['shop|goto|counter|0']);
  });

  describe('TC-02: the end of a scene other than the called one runs on into the next scene', () => {
    it('TC-02: counter runs on into secret, which ends the story -> no return edge', () => {
      const program = compileProgram(fallThroughVns('end'), 'rs02_end.vns');
      const map = buildRouteMap(program);

      oneEdge(map, 'start', 'call', 'shop');
      oneEdge(map, 'counter', 'next', 'secret');
      expect(returnEdges(map)).toEqual([]);
    });

    it('TC-02: control: secret returns -> the edge leaves secret', () => {
      const program = compileProgram(fallThroughVns('return'), 'rs02_return.vns');
      const map = buildRouteMap(program);

      oneEdge(map, 'counter', 'next', 'secret');
      expect(returnEdges(map)).toEqual([
        returnEdge(program, {
          from: 'secret',
          to: 'start',
          sourceIndex: firstCall(program, 'shop'),
          via: VIA_SHOP,
        }),
      ]);
    });
  });

  describe('TC-03: one call with several returning scenes', () => {
    it('TC-03: shop branches to counter and vault -> two edges with the same label', () => {
      const program = compileProgram(branchingVns(''), 'rs03.vns');
      const sourceIndex = firstCall(program, 'shop');

      expect(returnEdges(buildRouteMap(program))).toEqual([
        returnEdge(program, { from: 'counter', to: 'start', sourceIndex, via: VIA_SHOP }),
        returnEdge(program, { from: 'vault', to: 'start', sourceIndex, via: VIA_SHOP }),
      ]);
    });

    it('TC-03: shop can also return by itself -> one more edge from shop, without callees and label', () => {
      const program = compileProgram(branchingVns('if done {\n    return\n  }'), 'rs03_self.vns');
      const map = buildRouteMap(program);
      const sourceIndex = firstCall(program, 'shop');

      expect(returnEdges(map)).toEqual([
        returnEdge(program, { from: 'counter', to: 'start', sourceIndex, via: VIA_SHOP }),
        returnEdge(program, { from: 'shop', to: 'start', sourceIndex }),
        returnEdge(program, { from: 'vault', to: 'start', sourceIndex, via: VIA_SHOP }),
      ]);
      expectPlain(oneEdge(map, 'shop', 'return', 'start'));
    });

    it('TC-03: getReturningScenes lists the scenes in bytecode order, not in the order they are found', () => {
      const program = compileProgram(branchingVns(''), 'rs03.vns');
      expect(returningScenes(program, 'shop')).toEqual(['counter', 'vault']);

      const withSelf = compileProgram(branchingVns('if done {\n    return\n  }'), 'rs03_self.vns');
      expect(returningScenes(withSelf, 'shop')).toEqual(['shop', 'counter', 'vault']);
    });
  });

  describe('TC-04: several calls from one scene return through the same scene', () => {
    it('TC-04: shop, bank, then shop again -> one edge, callees in call order without repeats', () => {
      const program = compileProgram(
        sharedCounterVns(['call shop', 'call bank', 'call shop']),
        'rs04.vns',
      );
      expect(callIndices(program, 'shop')).toHaveLength(2);

      expect(returnEdges(buildRouteMap(program))).toEqual([
        returnEdge(program, {
          from: 'counter',
          to: 'start',
          sourceIndex: firstCall(program, 'shop'),
          via: { callees: ['shop', 'bank'], label: 'return (shop, bank)' },
        }),
      ]);
    });

    it('TC-04: start also calls counter itself -> counter is in the list too, at its place in call order', () => {
      const last = compileProgram(sharedCounterVns(['call shop', 'call counter']), 'rs04_last.vns');
      expect(returnEdges(buildRouteMap(last))).toEqual([
        returnEdge(last, {
          from: 'counter',
          to: 'start',
          sourceIndex: firstCall(last, 'shop'),
          via: { callees: ['shop', 'counter'], label: 'return (shop, counter)' },
        }),
      ]);

      const first = compileProgram(
        sharedCounterVns(['call counter', 'call shop']),
        'rs04_first.vns',
      );
      expect(returnEdges(buildRouteMap(first))).toEqual([
        returnEdge(first, {
          from: 'counter',
          to: 'start',
          sourceIndex: firstCall(first, 'counter'),
          via: { callees: ['counter', 'shop'], label: 'return (counter, shop)' },
        }),
      ]);
    });
  });

  it('TC-05: start and street both call shop -> counter has one edge to each of them', () => {
    const program = compileProgram(
      [
        `
scene start {
  call shop
  goto street
}

scene street {
  call shop
  goto finale
}
`,
        SHOP_GOTO,
        COUNTER_RETURN,
        FINALE,
      ].join(''),
      'rs05.vns',
    );
    const [fromStart, fromStreet] = callIndices(program, 'shop');
    if (fromStart === undefined || fromStreet === undefined) throw new Error('expected two calls');

    expect(returnEdges(buildRouteMap(program))).toEqual([
      returnEdge(program, {
        from: 'counter',
        to: 'start',
        sourceIndex: fromStart,
        via: VIA_SHOP,
      }),
      returnEdge(program, {
        from: 'counter',
        to: 'street',
        sourceIndex: fromStreet,
        via: VIA_SHOP,
      }),
    ]);
  });

  describe('TC-06: nested and recursive calls', () => {
    it('TC-06: shop calls bank, which returns, then goes to counter -> counter -> start', () => {
      const program = compileProgram(nestedVns('return'), 'rs06_return.vns');
      const map = buildRouteMap(program);

      expect(returnEdges(map)).toEqual([
        returnEdge(program, {
          from: 'bank',
          to: 'shop',
          sourceIndex: firstCall(program, 'bank'),
        }),
        returnEdge(program, {
          from: 'counter',
          to: 'start',
          sourceIndex: firstCall(program, 'shop'),
          via: VIA_SHOP,
        }),
      ]);
      expectPlain(oneEdge(map, 'bank', 'return', 'shop'));
    });

    it('TC-06: bank only ends the story -> shop never gets to counter, no return edge', () => {
      const program = compileProgram(nestedVns('end'), 'rs06_end.vns');
      const map = buildRouteMap(program);

      oneEdge(map, 'start', 'call', 'shop');
      oneEdge(map, 'shop', 'call', 'bank');
      expect(returnEdges(map)).toEqual([]);
      expect(returningScenes(program, 'shop')).toEqual([]);
    });

    it('TC-06: shop calls itself -> finishes, counter returns to start and to shop', () => {
      const program = compileProgram(RECURSIVE_VNS, 'rs06_recursive.vns');
      const [fromStart, fromShop] = callIndices(program, 'shop');
      if (fromStart === undefined || fromShop === undefined) throw new Error('expected two calls');

      expect(returnEdges(buildRouteMap(program))).toEqual([
        returnEdge(program, {
          from: 'counter',
          to: 'shop',
          sourceIndex: fromShop,
          via: VIA_SHOP,
        }),
        returnEdge(program, {
          from: 'counter',
          to: 'start',
          sourceIndex: fromStart,
          via: VIA_SHOP,
        }),
      ]);
    });

    it('TC-06: shop always calls itself first -> can never return, no edge', () => {
      const program = compileProgram(
        [
          START_CALLS_SHOP,
          `
scene shop {
  call shop
  goto counter
}
`,
          COUNTER_RETURN,
          FINALE,
        ].join(''),
        'rs06_endless.vns',
      );
      const map = buildRouteMap(program);

      oneEdge(map, 'shop', 'call', 'shop');
      expect(returnEdges(map)).toEqual([]);
    });

    it('TC-06: hand-made bytecode with CALL ".sub": the scene called as ".sub" cannot return by running out', () => {
      const compiled = compileProgram(
        `
scene start {
  call outer
  end
}

scene outer {
  call .sub
  return

  scene .sub {
    "runs out"
  }
}
`,
        'rs06_raw.vns',
      );
      // The compiler writes the full name; nothing but this rewrite gives the raw one.
      expect(callIndices(compiled, 'outer.sub')).toHaveLength(1);
      const raw = compiled.map(ins =>
        ins.type === 'CALL' && ins.targetScene === 'outer.sub'
          ? { ...ins, targetScene: '.sub' }
          : ins,
      );

      // Control: with full names both calls return.
      expect(returningScenes(compiled, 'outer.sub')).toEqual(['outer.sub']);
      expect(returningScenes(compiled, 'outer')).toEqual(['outer']);
      expect(canReturn(compiled, 'outer')).toBe(true);

      expect(returningScenes(raw, 'outer.sub', '.sub')).toEqual([]);
      expect(canReturn(raw, 'outer.sub', '.sub')).toBe(false);
      // The nested call is looked up with the raw name too, so `outer` never gets to its return.
      expect(returningScenes(raw, 'outer')).toEqual([]);
      expect(canReturn(raw, 'outer')).toBe(false);
    });
  });

  it('TC-07: counter goes back to shop, which runs out -> the edge leaves shop only, without callees', () => {
    const program = compileProgram(BACK_TO_SHOP_VNS, 'rs07.vns');
    const map = buildRouteMap(program);

    oneEdge(map, 'shop', 'if', 'counter');
    oneEdge(map, 'counter', 'goto', 'shop');
    expect(returnEdges(map)).toEqual([
      returnEdge(program, { from: 'shop', to: 'start', sourceIndex: firstCall(program, 'shop') }),
    ]);
    expectPlain(oneEdge(map, 'shop', 'return', 'start'));
  });

  describe('TC-08: names, choice calls and files', () => {
    it('TC-08: sub-scenes: the label uses the short name, callees the full name', () => {
      const program = compileProgram(
        `
scene start {
  call .guard
  end

  scene .guard {
    goto .post
  }

  scene .post {
    "post"
    return
  }
}
`,
        'rs08_sub.vns',
      );

      expect(returnEdges(buildRouteMap(program))).toEqual([
        returnEdge(program, {
          from: 'start.post',
          to: 'start',
          sourceIndex: firstCall(program, 'start.guard'),
          via: { callees: ['start.guard'], label: 'return (.guard)' },
        }),
      ]);
    });

    it('TC-08: a choice option of kind call gives the same edge as `call`', () => {
      const program = compileProgram(
        [
          `
scene start {
  choice {
    "Shop": call shop
    "Leave": goto finale
  }
  goto finale
}
`,
          SHOP_GOTO,
          COUNTER_RETURN,
          FINALE,
        ].join(''),
        'rs08_choice.vns',
      );

      expect(returnEdges(buildRouteMap(program))).toEqual([
        returnEdge(program, {
          from: 'counter',
          to: 'start',
          sourceIndex: choiceIndex(program),
          via: VIA_SHOP,
        }),
      ]);
    });

    it('TC-08: the returning scene is in another file', () => {
      const program = compileFiles([
        { id: 'f-main', name: 'main.vns', content: [START_CALLS_SHOP, SHOP_GOTO].join('') },
        { id: 'f-town', name: 'town.vns', content: [COUNTER_RETURN, FINALE].join('') },
      ]);
      const map = buildRouteMap(program);

      expect(nodeOf(map, 'counter').fileId).toBe('f-town');
      expect(returnEdges(map)).toEqual([
        returnEdge(program, {
          from: 'counter',
          to: 'start',
          sourceIndex: firstCall(program, 'shop'),
          via: VIA_SHOP,
        }),
      ]);
    });
  });

  it('TC-09: shop goes back to start, which returns in one branch -> start -> start, labelled with shop', () => {
    const program = compileProgram(SELF_LOOP_VNS, 'rs09.vns');

    expect(returnEdges(buildRouteMap(program))).toEqual([
      returnEdge(program, {
        from: 'start',
        to: 'start',
        sourceIndex: firstCall(program, 'shop'),
        via: VIA_SHOP,
      }),
    ]);
  });

  it('TC-10: sample project (shortened): the three return edges, reachable and hasEnd are unchanged', () => {
    // The scenes around the three calls of test-assets/route-map-check/{main,school}.vns.
    const program = compileFiles([
      {
        id: 'f-main',
        name: 'main.vns',
        content: `
scene start {
  choice {
    "Ask the guard": call .guard
    "Sneak into the lab": goto mirror_in
  }
  goto hallway

  scene .guard {
    "the guard tells an old story"
  }

  scene .locker {
    "nobody may come in here"
    goto hallway
  }
}

scene hallway {
  call bell
  goto gate
}

scene bell {
  "ring"
  return
}
`,
      },
      {
        id: 'f-school',
        name: 'school.vns',
        content: `
define again = true

scene mirror_in {
  call mirror
  end
}

scene mirror_back {
  ~ again = false
  goto mirror
}

scene mirror {
  "in the mirror"
  if again {
    goto mirror_back
  }
}

scene gate {
  end
}
`,
      },
    ]);
    const map = buildRouteMap(program);

    const returns = returnEdges(map);
    expect(returns).toEqual([
      returnEdge(program, {
        from: 'bell',
        to: 'hallway',
        sourceIndex: firstCall(program, 'bell'),
      }),
      returnEdge(program, {
        from: 'mirror',
        to: 'mirror_in',
        sourceIndex: firstCall(program, 'mirror'),
      }),
      returnEdge(program, {
        from: 'start.guard',
        to: 'start',
        sourceIndex: choiceIndex(program),
      }),
    ]);
    returns.forEach(expectPlain);

    expect(map.nodes.filter(n => !n.reachable).map(n => n.name)).toEqual(['start.locker']);
    expect(map.nodes.filter(n => n.hasEnd).map(n => n.name)).toEqual(['mirror_in', 'gate']);
  });

  it('a call has a return edge that lists the called scene exactly when canSceneReturn says so (AC-01, AC-02)', () => {
    const fixtures: Array<[name: string, source: string]> = [
      ['basic', BASIC_VNS],
      ['fall_end', fallThroughVns('end')],
      ['fall_return', fallThroughVns('return')],
      ['branching', branchingVns('if done {\n    return\n  }')],
      ['shared', sharedCounterVns(['call shop', 'call bank', 'call counter'])],
      ['nested_return', nestedVns('return')],
      ['nested_end', nestedVns('end')],
      ['recursive', RECURSIVE_VNS],
      ['back_to_shop', BACK_TO_SHOP_VNS],
      ['self_loop', SELF_LOOP_VNS],
    ];
    const seen = { returning: 0, notReturning: 0 };

    for (const [name, source] of fixtures) {
      const program = compileProgram(source, `${name}.vns`);
      const map = buildRouteMap(program);
      const calls = map.edges.filter(
        e => e.kind === 'call' || (e.kind === 'choice' && e.action === 'call'),
      );
      expect(calls.length, name).toBeGreaterThan(0);
      const returns = returnEdges(map);

      for (const call of calls) {
        const expected = canReturn(program, call.to);
        seen[expected ? 'returning' : 'notReturning']++;
        const sources = returns
          .filter(e => e.to === call.from && (e.callees ?? [e.from]).includes(call.to))
          .map(e => e.from);
        expect(sources.length > 0, `${name}: ${call.id}`).toBe(expected);
        expect([...sources].sort(), `${name}: ${call.id}`).toEqual(
          returningScenes(program, call.to).sort(),
        );
      }
      // The other way round: one edge per (from, to), and no scene listed that `to` does not call.
      expect(new Set(returns.map(e => `${e.from}>${e.to}`)).size, name).toBe(returns.length);
      for (const edge of returns) {
        for (const callee of edge.callees ?? [edge.from]) {
          expect(
            calls.some(c => c.from === edge.to && c.to === callee),
            `${name}: ${edge.id} lists ${callee}`,
          ).toBe(true);
        }
      }
    }

    expect(seen.returning).toBeGreaterThan(0);
    expect(seen.notReturning).toBeGreaterThan(0);
  });

  it('TC-11: 200 called scenes that each go through a chain of 100 scenes before returning: under 400 ms', () => {
    const CALLERS = 100;
    const CALLED = 200;
    const CHAIN = 100;
    const parts: string[] = [];
    const addScene = (name: string, lastLines: string[]): void => {
      parts.push(`scene ${name} {`);
      for (let d = 0; d < 49; d++) parts.push(`  "${name} line ${d}"`);
      parts.push(...lastLines.map(line => `  ${line}`), '}', '');
    };
    for (let c = 0; c < CALLERS; c++) {
      addScene(`caller${c}`, [
        `call called${2 * c}`,
        `call called${2 * c + 1}`,
        c + 1 < CALLERS ? `goto caller${c + 1}` : 'end',
      ]);
    }
    for (let c = 0; c < CALLED; c++) addScene(`called${c}`, ['goto chain0']);
    for (let c = 0; c < CHAIN; c++) {
      addScene(`chain${c}`, [c + 1 < CHAIN ? `goto chain${c + 1}` : 'return']);
    }
    const program = compileProgram(parts.join('\n'), 'rs11_chain.vns');
    expect(program.length).toBeGreaterThanOrEqual(20_000);
    expect(program.length).toBeLessThanOrEqual(25_000);

    // Warm-up (JIT), then the median of three timed runs; compile time is not measured.
    buildRouteMap(program);
    const times: number[] = [];
    let map: RouteMap | undefined;
    for (let run = 0; run < 3; run++) {
      const t0 = performance.now();
      map = buildRouteMap(program);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    if (!map) throw new Error('expected a map');

    expect(map.nodes).toHaveLength(CALLERS + CALLED + CHAIN);
    const returns = map.edges.filter(e => e.kind === 'return');
    expect(returns).toHaveLength(CALLERS);
    expect(new Set(returns.map(e => e.from))).toEqual(new Set([`chain${CHAIN - 1}`]));
    expect(returns.find(e => e.to === 'caller7')?.callees).toEqual(['called14', 'called15']);
    expect(times[1]).toBeLessThan(400);
  }, 60_000);
});
