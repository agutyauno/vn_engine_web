// apps/editor/tests/services/route_pins.test.ts
// Task: docs/tasks/TASK-route-map-ui.md, Phase G (pins and running along the route).
// AC-11 (path through pins), AC-14 (waypoints), 4.1 (routePins.ts: RoutePathResult,
// computeRoutePath, toRouteWaypoints), 4.2.1 step 5 (normal vs call-only reach). TC-30.
// Maps are built by the real buildRouteMap from real .vns, so sourceIndex / sceneIndex match
// codegen.ts.
import { describe, it, expect } from 'vitest';
import type { Instruction, RouteMap, ScriptFile } from '@vn-engine/shared-types';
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

  describe('TC-30: computeRoutePath never uses `return`, nor `next` from a call-only scene', () => {
    // main -call-> main.sub (cost 0); main.sub -return-> main; main.sub -next-> main.after.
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

    it('TC-30: a return edge is not used: pin main.sub, target main (only a return leads back) -> reachable false', () => {
      const program = compileProgram(CALL_ONLY_VNS, 'call_only.vns');
      const map = buildRouteMap(program);
      expectEdge(map, 'main|call|main.sub|0');
      expectEdge(map, 'main.sub|return|main|0');

      const result = computeRoutePath(map, [scenePin('main.sub')], 'main');
      expect(result.reachable).toBe(false);
    });

    it('TC-30: next edge from a scene reached only through a call is not used -> reachable false', () => {
      const program = compileProgram(CALL_ONLY_VNS, 'call_only.vns');
      const map = buildRouteMap(program);
      expectEdge(map, 'main.sub|next|main.after|0');

      expect(computeRoutePath(map, [], 'main.after').reachable).toBe(false);
      expect(computeRoutePath(map, [edgePin('main.sub|next|main.after|0')], 'main.after')).toEqual(
        expect.objectContaining({ reachable: false }),
      );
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
