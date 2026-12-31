// apps/editor/tests/services/unreachable_diagnostics.test.ts
// Task: docs/tasks/TASK-unreachable-scene-warning.md, TC-01..TC-05.
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { EngineDiagnostic, ScriptFile } from '@vn-engine/shared-types';
import { buildRouteMap } from '@vn-engine/dsl-compiler';
import { CompilerService, type CompileOutput } from '../../src/core/services/compilerService';

// Stays real: TC-05 makes one buildRouteMap call throw.
vi.mock('@vn-engine/dsl-compiler', async importOriginal => {
  const actual = await importOriginal<typeof import('@vn-engine/dsl-compiler')>();
  return { ...actual, buildRouteMap: vi.fn(actual.buildRouteMap) };
});

const UNREACHABLE = 'W_SCENE_UNREACHABLE';

function scriptFiles(...files: Array<[id: string, name: string, lines: string[]]>): ScriptFile[] {
  return files.map(([id, name, lines], order) => ({
    id,
    name,
    content: lines.join('\n'),
    order,
    version: 1,
  }));
}

function compile(files: ScriptFile[], entryScene?: string): Promise<CompileOutput> {
  return new CompilerService().compile(files, { assets: [], forceSync: true, entryScene });
}

function unreachableIn(output: CompileOutput): EngineDiagnostic[] {
  return output.diagnostics.filter(d => d.code === UNREACHABLE);
}

/** The rest of the list, without the fields that change on every run. */
function othersIn(output: CompileOutput) {
  return output.diagnostics
    .filter(d => d.code !== UNREACHABLE)
    .map(({ id: _id, timestamp: _ts, ...rest }) => rest);
}

function messageFor(scene: string, entry: string): string {
  return `Scene '${scene}' is never reached from '${entry}'. Add a 'goto', 'choice' or 'call' that leads to it.`;
}

/** Names of the scenes that the Route Map of the same compile marks as unreachable. */
function unreachableNodes(output: CompileOutput): string[] {
  if (!output.routeMap) throw new Error('expected a route map');
  return output.routeMap.nodes.filter(n => !n.reachable).map(n => n.name);
}

describe('Unreachable scene warnings (TASK-unreachable-scene-warning)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('TC-01: reports only the scene nothing leads to, with the exact message and the span of its name', async () => {
    const output = await compile(
      scriptFiles([
        'file-main',
        'main.vns',
        [
          'scene start {',
          '  call .guard',
          '  end',
          '',
          '  scene .guard {',
          '    "Halt!"',
          '    return',
          '  }',
          '',
          '  scene .locker {',
          '    "Dusty."',
          '    end',
          '  }',
          '}',
        ],
      ]),
    );

    expect(output.success).toBe(true);
    expect(unreachableNodes(output)).toEqual(['start.locker']);
    expect(output.diagnostics).toEqual([
      {
        id: expect.stringMatching(/^diag-unreachable-\d+-\d+$/),
        timestamp: expect.any(Number),
        category: 'compiler',
        severity: 'warning',
        code: UNREACHABLE,
        message:
          "Scene 'start.locker' is never reached from 'start'. Add a 'goto', 'choice' or 'call' that leads to it.",
        fileId: 'file-main',
        line: 10,
        col: 9,
        endLine: 10,
        endCol: 16,
      },
    ]);
    expect(output.diagnostics[0]).not.toHaveProperty('quickFix');
  });

  it('TC-02: reports every scene of a group that only leads to itself, matching the route map', async () => {
    const output = await compile(
      scriptFiles([
        'file-main',
        'main.vns',
        [
          'scene start {',
          '  goto finale',
          '}',
          'scene a {',
          '  goto b',
          '}',
          'scene b {',
          '  goto a',
          '}',
          'scene finale {',
          '  end',
          '}',
        ],
      ]),
    );

    expect(output.success).toBe(true);
    const diagnostics = unreachableIn(output);
    expect(diagnostics.map(d => [d.message, d.line])).toEqual([
      [messageFor('a', 'start'), 4],
      [messageFor('b', 'start'), 7],
    ]);
    expect(new Set(diagnostics.map(d => d.id)).size).toBe(2);
    expect(diagnostics.map(d => d.message)).toEqual(
      unreachableNodes(output).map(name => messageFor(name, 'start')),
    );
  });

  it('TC-03: reports nothing when every scene is reached, or when there is only one scene', async () => {
    const connected = [
      'scene start {',
      '  choice {',
      '    "Hall": goto hall',
      '    "Ask": call ask',
      '  }',
      '  end',
      '}',
      'scene hall {',
      '  end',
      '}',
      'scene ask {',
      '  return',
      '}',
    ];
    const single = ['scene start {', '  "Hello."', '  end', '}'];

    for (const lines of [connected, single]) {
      const output = await compile(scriptFiles(['file-main', 'main.vns', lines]));
      expect(output.success).toBe(true);
      expect(output.routeMap).toBeDefined();
      expect(output.diagnostics).toEqual([]);

      // Control: the same script with one unconnected scene is reported.
      const withOrphan = await compile(
        scriptFiles(['file-main', 'main.vns', [...lines, 'scene orphan {', '  end', '}']]),
      );
      expect(unreachableIn(withOrphan).map(d => d.message)).toEqual([
        messageFor('orphan', 'start'),
      ]);
    }
  });

  it('TC-04: the warnings and the entry name in them follow entryScene and new links', async () => {
    const chapterTwo = ['scene chap_two {', '  "Two."', '  end', '}'];
    const files = scriptFiles(
      ['file-main', 'main.vns', ['scene start {', '  "One."', '  end', '}']],
      ['file-two', 'chapter2.vns', chapterTwo],
    );
    const report = (output: CompileOutput) => {
      expect(output.success).toBe(true);
      return unreachableIn(output).map(d => ({ message: d.message, fileId: d.fileId }));
    };

    expect(report(await compile(files, 'main.vns'))).toEqual([
      { message: messageFor('chap_two', 'start'), fileId: 'file-two' },
    ]);
    expect(report(await compile(files, 'chapter2.vns'))).toEqual([
      { message: messageFor('start', 'chap_two'), fileId: 'file-main' },
    ]);

    // Adding a link to the scene clears its warning on the next compile.
    const linked = scriptFiles(
      ['file-main', 'main.vns', ['scene start {', '  "One."', '  goto chap_two', '}']],
      ['file-two', 'chapter2.vns', chapterTwo],
    );
    expect(report(await compile(linked, 'main.vns'))).toEqual([]);
  });

  describe('TC-05: no route map, no unreachable warnings', () => {
    const lines = [
      'scene start {',
      '  background bg_missing',
      '  end',
      '}',
      'scene orphan {',
      '  end',
      '}',
    ];
    const files = scriptFiles(['file-main', 'main.vns', lines]);

    it('TC-05: a syntax error leaves only the compiler errors', async () => {
      // Control: without the error, the scene is reported.
      expect(unreachableIn(await compile(files))).toHaveLength(1);

      const failed = await compile(
        scriptFiles(['file-main', 'main.vns', [...lines, 'scene broken {', '  show', '']]),
      );
      expect(failed.success).toBe(false);
      expect(failed).not.toHaveProperty('routeMap');
      expect(unreachableIn(failed)).toEqual([]);
      expect(failed.diagnostics.some(d => d.severity === 'error')).toBe(true);
    });

    it('TC-05: a throw from buildRouteMap keeps the compile successful and the other diagnostics', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const normal = await compile(files);
      expect(unreachableIn(normal)).toHaveLength(1);
      expect(othersIn(normal).map(d => d.code)).toEqual(['W_ASSET_MISSING']);

      vi.mocked(buildRouteMap).mockImplementationOnce(() => {
        throw new Error('buildRouteMap exploded');
      });
      const failed = await compile(files);

      expect(consoleError).toHaveBeenCalled();
      expect(failed.success).toBe(true);
      expect(failed.bytecode).toEqual(normal.bytecode);
      expect(failed).not.toHaveProperty('routeMap');
      expect(unreachableIn(failed)).toEqual([]);
      expect(othersIn(failed)).toEqual(othersIn(normal));
    });
  });
});
