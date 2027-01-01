// @vitest-environment jsdom
// ============================================================================
// TASK-route-map-ui, Phase I1 (draw the route map): TC-34, and the drawing, zoom and status parts
// of TC-37 and TC-39 (AC-07, AC-09, AC-13 zoom, AC-20, AC-21).
//
// RouteMapPane reads map, layout, status and zoom from routeMapStore and the file names from
// projectStore (cluster label and node aria-label use the file name; unknown fileId falls back to
// the fileId). The map and layout come from the real compiler (buildRouteMap) and the real
// layoutRouteMap on a two-file project.
//
// Phase I2 (bottom of the file): TC-35, TC-36, the file filter of TC-37 and the rest of TC-39
// (AC-10, AC-11, AC-13 filter, AC-14, AC-20, AC-21). RouteMapPane takes two required props,
// onRunToScene(sceneName) and onJumpToScene(fileId, line); the page wires them.
//
// TASK-route-map-loop-and-call-pins, Phase 2 (end of the file): TC-18, the drawn path goes back
// through the return edge of a pinned call (AC-09).
//
// TASK-route-map-elk-layout, Phase 2 (end of the file): layoutRouteMap returns a Promise, and its
// own TC-18, edges with rounded corners (AC-18).
//
// TASK-route-map-return-source, Phase 2 (end of the file): its own TC-18, TC-19 and TC-20, the
// labels of return edges (AC-06, AC-09, AC-10, AC-12, AC-13).
// ============================================================================
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import type React from 'react';
import type { Project, RouteMap, ScriptFile } from '@vn-engine/shared-types';
import { Compiler, buildRouteMap } from '@vn-engine/dsl-compiler';
import { layoutRouteMap, type RouteLayout } from '../src/core/services/routeLayout';
import { useRouteMapStore, type RoutePin } from '../src/core/stores/routeMapStore';
import * as Icons from '../src/components/common/Icons';
import { MinusIcon } from '../src/components/common/Icons';
import { RouteMapPane } from '../src/components/studio/RouteMapPane';
import { setupTestStore } from './testStoreHelpers';

// ---------- Fixture: two files with every edge kind and every node badge ----------

const LONG_CHOICE = 'Wait for the rain to stop now!'; // 30 characters
const LONG_CHOICE_SHORT = 'Wait for the rain to sto…'; // first 24 characters + "…"

const MAIN_VNS = `define flag = false

scene start {
  "hello"
  call .sub
  choice {
    "${LONG_CHOICE}": goto ending
    "Leave": goto side
  }
  scene .sub {
    "in sub"
    return
  }
}

scene side {
  "side"
  if flag {
    goto ending
  }
  goto bridge
}
`;

// bridge has no end and falls through to ending (next edge); orphan is never reached and ends.
const CHAPTER_VNS = `scene bridge {
  "walk"
}

scene ending {
  "bye"
  end
}

scene orphan {
  "never"
  end
}
`;

const PROJECT_ID = 'route-map-pane-project';

function scriptFiles(): ScriptFile[] {
  return [
    { id: 'f-main', name: 'main.vns', content: MAIN_VNS },
    { id: 'f-ch', name: 'chapter.vns', content: CHAPTER_VNS },
  ].map((f, order) => ({ ...f, order, version: 1 }));
}

function makeProject(files: ScriptFile[] = scriptFiles()): Project {
  return {
    id: PROJECT_ID,
    title: 'Route Map Pane Project',
    version: 1,
    ownerId: 'author-tdd',
    defaultLanguage: 'en',
    updatedAt: 1000,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: { width: 1920, height: 1080, orientation: 'landscape', lockAspectRatio: true },
    editorSettings: { autoSave: false, autoSaveDebounceMs: 1000 },
    files,
    assets: [],
  };
}

const EDGE_IDS = {
  call: 'start|call|start.sub|0',
  choiceLong: 'start|choice|ending|0',
  choiceLeave: 'start|choice|side|0',
  ifFlag: 'side|if|ending|0',
  goto: 'side|goto|bridge|0',
  next: 'bridge|next|ending|0',
  ret: 'start.sub|return|start|0',
} as const;

function fixtureMap(): RouteMap {
  const result = new Compiler().compile(scriptFiles());
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  const program = result.program;
  if (!program) throw new Error('expected a compiled program');
  const map = buildRouteMap(program);
  // Guard the fixture so a failure below is not fixture drift.
  expect(map.entryScene).toBe('start');
  expect(
    map.nodes.map(n => [n.name, n.displayName, n.fileId, n.line, n.isEntry, n.hasEnd, n.reachable]),
  ).toEqual([
    ['start', 'start', 'f-main', 3, true, false, true],
    ['start.sub', '.sub', 'f-main', 10, false, false, true],
    ['side', 'side', 'f-main', 16, false, false, true],
    ['bridge', 'bridge', 'f-ch', 1, false, false, true],
    ['ending', 'ending', 'f-ch', 5, false, true, true],
    ['orphan', 'orphan', 'f-ch', 10, false, true, false],
  ]);
  expect(map.edges.map(e => [e.id, e.label])).toEqual([
    [EDGE_IDS.call, undefined],
    [EDGE_IDS.choiceLong, LONG_CHOICE],
    [EDGE_IDS.choiceLeave, 'Leave'],
    [EDGE_IDS.ifFlag, 'if flag'],
    [EDGE_IDS.goto, undefined],
    [EDGE_IDS.next, undefined],
    [EDGE_IDS.ret, undefined],
  ]);
  return map;
}

async function loadMap(
  status: 'ready' | 'stale' = 'ready',
): Promise<{ map: RouteMap; layout: RouteLayout }> {
  const map = fixtureMap();
  const layout = await layoutRouteMap(map);
  expect(layout.clusters.map(c => c.fileId)).toEqual(['f-main', 'f-ch']);
  useRouteMapStore.setState({ map, layout, status });
  return { map, layout };
}

interface PaneHandlers {
  onRunToScene: ReturnType<typeof vi.fn<(sceneName: string) => void>>;
  onJumpToScene: ReturnType<typeof vi.fn<(fileId: string, line: number) => void>>;
}

let handlers: PaneHandlers;

function renderPane(): HTMLElement {
  handlers = {
    onRunToScene: vi.fn<(sceneName: string) => void>(),
    onJumpToScene: vi.fn<(fileId: string, line: number) => void>(),
  };
  render(
    <RouteMapPane onRunToScene={handlers.onRunToScene} onJumpToScene={handlers.onJumpToScene} />,
  );
  return screen.getByTestId('route-map-pane');
}

function sceneButton(pane: HTMLElement, name: string): HTMLElement {
  const el = pane.querySelector<HTMLElement>(`[data-scene="${name}"]`);
  if (!el) throw new Error(`no [data-scene="${name}"] in the pane`);
  return el;
}

/** The <svg> that holds the edge hit areas ([data-edge-id]). */
function edgeSvg(pane: HTMLElement): SVGSVGElement {
  const hit = pane.querySelector('[data-edge-id]');
  const svg = hit?.closest('svg');
  if (!svg) throw new Error('edge hit areas are not inside an <svg>');
  return svg;
}

/** Text in the edge <svg> outside <title> elements (the visible edge labels). */
function visibleSvgTexts(svg: SVGSVGElement): string[] {
  const texts: string[] = [];
  const walker = document.createTreeWalker(svg, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('title')) continue;
    const text = (node.textContent ?? '').trim();
    if (text) texts.push(text);
  }
  return texts;
}

/** Elements with exactly this text that are not options of a <select> (the I2 file filter). */
function labelsWithText(pane: HTMLElement, text: string): HTMLElement[] {
  return within(pane)
    .queryAllByText(text)
    .filter(el => !el.closest('option') && !el.closest('select'));
}

beforeEach(() => {
  setupTestStore({ project: { project: makeProject() } });
});

afterEach(() => {
  cleanup();
});

// ---------- TC-34 (AC-09, AC-21): drawing ----------

describe('TC-34: RouteMapPane draws clusters, nodes, edges and the legend (AC-09)', () => {
  it('TC-34: renders the pane with data-testid="route-map-pane"', async () => {
    await loadMap();
    expect(renderPane()).toBeInTheDocument();
  });

  it('TC-34: draws one cluster per file labelled with the file name from the project', async () => {
    await loadMap();
    const pane = renderPane();
    expect(labelsWithText(pane, 'main.vns')).toHaveLength(1);
    expect(labelsWithText(pane, 'chapter.vns')).toHaveLength(1);
  });

  it('TC-34: a cluster whose fileId is not in the project falls back to the fileId as label', async () => {
    // Project only knows main.vns; the chapter cluster has no file name to show.
    setupTestStore({ project: { project: makeProject(scriptFiles().slice(0, 1)) } });
    await loadMap();
    const pane = renderPane();
    expect(labelsWithText(pane, 'main.vns')).toHaveLength(1);
    expect(labelsWithText(pane, 'f-ch')).toHaveLength(1);
  });

  it('TC-34: each node is a <button data-scene> showing displayName and L<line>', async () => {
    const { map } = await loadMap();
    const pane = renderPane();
    for (const node of map.nodes) {
      const btn = sceneButton(pane, node.name);
      expect(btn.tagName).toBe('BUTTON');
      expect(within(btn).getByText(node.displayName)).toBeInTheDocument();
      expect(within(btn).getByText(`L${node.line}`)).toBeInTheDocument();
      // B4: the sub line has no file name.
      expect(btn).not.toHaveTextContent('main.vns');
      expect(btn).not.toHaveTextContent('chapter.vns');
    }
    expect(pane.querySelectorAll('[data-scene]')).toHaveLength(map.nodes.length);
  });

  it('TC-34: ENTRY / END / UNREACHABLE badges sit on the right nodes', async () => {
    const { map } = await loadMap();
    const pane = renderPane();
    for (const node of map.nodes) {
      const btn = within(sceneButton(pane, node.name));
      expect(btn.queryByText('ENTRY') !== null).toBe(node.isEntry);
      expect(btn.queryByText('END') !== null).toBe(node.hasEnd);
      expect(btn.queryByText('UNREACHABLE') !== null).toBe(!node.reachable);
    }
    // Spot checks against the fixture.
    expect(within(sceneButton(pane, 'start')).getByText('ENTRY')).toBeInTheDocument();
    expect(within(sceneButton(pane, 'ending')).getByText('END')).toBeInTheDocument();
    expect(within(sceneButton(pane, 'orphan')).getByText('END')).toBeInTheDocument();
    expect(within(sceneButton(pane, 'orphan')).getByText('UNREACHABLE')).toBeInTheDocument();
  });

  it('TC-34: every edge has a hit area [data-edge-id="<id>"] (AC-21)', async () => {
    const { map } = await loadMap();
    const pane = renderPane();
    const ids = Array.from(pane.querySelectorAll('[data-edge-id]')).map(el =>
      el.getAttribute('data-edge-id'),
    );
    expect([...ids].sort()).toEqual(map.edges.map(e => e.id).sort());
  });

  it('TC-34: the transparent 12 px hit path of every edge takes clicks on its stroke (pointer-events="stroke") (AC-21)', async () => {
    const { map } = await loadMap();
    const pane = renderPane();
    const groups = Array.from(pane.querySelectorAll('[data-edge-id]'));
    expect(groups).toHaveLength(map.edges.length);
    const wrong: string[] = [];
    for (const group of groups) {
      const hit = Array.from(group.querySelectorAll('path')).find(
        p => p.getAttribute('stroke') === 'transparent' && p.getAttribute('stroke-width') === '12',
      );
      const id = group.getAttribute('data-edge-id') ?? '?';
      if (!hit) {
        wrong.push(`${id}: no transparent 12 px hit path`);
        continue;
      }
      if (hit.getAttribute('pointer-events') !== 'stroke') {
        wrong.push(`${id}: pointer-events=${String(hit.getAttribute('pointer-events'))}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('TC-34: only choice and if edges show text; a 30-character label is cut to 24 + "…" with the full text in <title>', async () => {
    await loadMap();
    const pane = renderPane();
    const svg = edgeSvg(pane);

    // Visible labels: exactly the choice and if edges, the long one truncated.
    expect(visibleSvgTexts(svg).sort()).toEqual([LONG_CHOICE_SHORT, 'Leave', 'if flag'].sort());
    expect(LONG_CHOICE_SHORT).toBe(`${LONG_CHOICE.slice(0, 24)}…`);
    expect(within(pane).getByText(LONG_CHOICE_SHORT)).toBeInTheDocument();
    // Chữ đầy đủ chỉ được nằm trong <title> (dòng 268), nên bỏ qua <title> khi tìm chữ hiển thị.
    expect(within(pane).queryByText(LONG_CHOICE, { ignore: 'script, style, title' })).toBeNull();

    // Full text in <title> of the labelled edges only (goto/call/return/next have none).
    const titles = Array.from(svg.querySelectorAll('title')).map(t => t.textContent ?? '');
    expect([...titles].sort()).toEqual([LONG_CHOICE, 'Leave', 'if flag'].sort());
  });

  it('TC-34: edges are coloured with the route tokens for choice, goto, call/return, if and next', async () => {
    await loadMap();
    const pane = renderPane();
    const markup = edgeSvg(pane).outerHTML;
    for (const token of [
      'tf-route-choice',
      'tf-route-goto',
      'tf-route-call',
      'tf-route-if',
      'tf-route-next',
    ]) {
      expect(markup).toContain(token);
    }
  });

  it('TC-34: the legend has the five entries choice, goto, call/ret, if, next', async () => {
    await loadMap();
    const pane = renderPane();
    for (const entry of ['choice', 'goto', 'call/ret', 'if', 'next']) {
      expect(within(pane).getByText(entry)).toBeInTheDocument();
    }
  });
});

// ---------- TC-37 (AC-07, AC-13): status lines and zoom ----------

describe('TC-37: RouteMapPane status lines and zoom (AC-07, AC-13)', () => {
  it('TC-37: status empty shows "Route Map appears after the script compiles." and no nodes', () => {
    // setupTestStore resets routeMapStore: map null, status 'empty'.
    expect(useRouteMapStore.getState().status).toBe('empty');
    const pane = renderPane();
    expect(
      within(pane).getByText('Route Map appears after the script compiles.'),
    ).toBeInTheDocument();
    expect(pane.querySelectorAll('[data-scene]')).toHaveLength(0);
    expect(within(pane).queryByText('Showing the last successful build.')).toBeNull();
  });

  it('TC-37: status stale shows "Showing the last successful build." and still draws the last map', async () => {
    const { map } = await loadMap('stale');
    const pane = renderPane();
    expect(within(pane).getByText('Showing the last successful build.')).toBeInTheDocument();
    expect(pane.querySelectorAll('[data-scene]')).toHaveLength(map.nodes.length);
    expect(sceneButton(pane, 'start')).toBeInTheDocument();
    expect(within(pane).queryByText('Route Map appears after the script compiles.')).toBeNull();
  });

  it('TC-37: status ready shows neither status line', async () => {
    await loadMap('ready');
    const pane = renderPane();
    expect(within(pane).queryByText('Showing the last successful build.')).toBeNull();
    expect(within(pane).queryByText('Route Map appears after the script compiles.')).toBeNull();
  });

  it('TC-37: zoom defaults to 90%; Zoom in six times reaches 150% and disables Zoom in', async () => {
    await loadMap();
    const pane = renderPane();
    const zoomIn = within(pane).getByRole('button', { name: 'Zoom in' });
    const zoomOut = within(pane).getByRole('button', { name: 'Zoom out' });

    expect(within(pane).getByText('90%')).toBeInTheDocument();
    expect(zoomIn).toBeEnabled();
    expect(zoomOut).toBeEnabled();

    fireEvent.click(zoomIn);
    expect(within(pane).getByText('100%')).toBeInTheDocument();
    expect(useRouteMapStore.getState().zoom).toBeCloseTo(1.0);

    for (let i = 0; i < 5; i++) fireEvent.click(zoomIn);
    expect(within(pane).getByText('150%')).toBeInTheDocument();
    expect(useRouteMapStore.getState().zoom).toBeCloseTo(1.5);
    expect(zoomIn).toBeDisabled();
    expect(zoomOut).toBeEnabled();

    // A click on the disabled button changes nothing.
    fireEvent.click(zoomIn);
    expect(within(pane).getByText('150%')).toBeInTheDocument();
  });

  it('TC-37: Zoom out steps by 10% down to 40% and then is disabled', async () => {
    await loadMap();
    const pane = renderPane();
    const zoomIn = within(pane).getByRole('button', { name: 'Zoom in' });
    const zoomOut = within(pane).getByRole('button', { name: 'Zoom out' });

    fireEvent.click(zoomOut);
    expect(within(pane).getByText('80%')).toBeInTheDocument();
    fireEvent.click(zoomOut);
    expect(within(pane).getByText('70%')).toBeInTheDocument();
    fireEvent.click(zoomOut);
    expect(within(pane).getByText('60%')).toBeInTheDocument();
    expect(zoomOut).toBeEnabled();
    fireEvent.click(zoomOut);
    expect(within(pane).getByText('50%')).toBeInTheDocument();
    fireEvent.click(zoomOut);
    expect(within(pane).getByText('40%')).toBeInTheDocument();
    expect(useRouteMapStore.getState().zoom).toBeCloseTo(0.4);
    expect(zoomOut).toBeDisabled();
    expect(zoomIn).toBeEnabled();

    fireEvent.click(zoomOut);
    expect(within(pane).getByText('40%')).toBeInTheDocument();
  });

  it('TC-37: the zoom label follows the store value (setZoom from elsewhere)', async () => {
    await loadMap();
    useRouteMapStore.setState({ zoom: 1.2 });
    const pane = renderPane();
    expect(within(pane).getByText('120%')).toBeInTheDocument();
  });
});

// ---------- TC-39 (AC-20, drawing part): accessibility ----------

describe('TC-39: RouteMapPane accessibility, drawing part (AC-20)', () => {
  it('TC-39: scene buttons have aria-label "<displayName>, <file> line <n>[, entry][, ends][, unreachable]"', async () => {
    await loadMap();
    const pane = renderPane();
    const expected: Record<string, string> = {
      start: 'start, main.vns line 3, entry',
      'start.sub': '.sub, main.vns line 10',
      side: 'side, main.vns line 16',
      bridge: 'bridge, chapter.vns line 1',
      ending: 'ending, chapter.vns line 5, ends',
      orphan: 'orphan, chapter.vns line 10, ends, unreachable',
    };
    for (const [name, label] of Object.entries(expected)) {
      expect(sceneButton(pane, name)).toHaveAttribute('aria-label', label);
    }
    expect(within(pane).getByRole('button', { name: 'start, main.vns line 3, entry' })).toBe(
      sceneButton(pane, 'start'),
    );
  });

  it('TC-39: the drawing area is role="group" with aria-label "Route Map" and holds the scene buttons', async () => {
    const { map } = await loadMap();
    const pane = renderPane();
    const group = within(pane).getByRole('group', { name: 'Route Map' });
    for (const node of map.nodes) {
      expect(group).toContainElement(sceneButton(pane, node.name));
    }
  });

  it('TC-39: the edge <svg> has aria-hidden="true"', async () => {
    await loadMap();
    const pane = renderPane();
    const hits = Array.from(pane.querySelectorAll('[data-edge-id]'));
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      expect(hit.closest('svg')).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('TC-39: zoom buttons show icons from Icons.tsx (svg with stroke="currentColor")', async () => {
    await loadMap();
    const pane = renderPane();
    for (const name of ['Zoom in', 'Zoom out']) {
      const btn = within(pane).getByRole('button', { name });
      expect(btn.querySelector('svg[stroke="currentColor"]')).not.toBeNull();
    }
  });

  it('TC-39: MinusIcon renders an svg with stroke="currentColor"', () => {
    const { container } = render(<MinusIcon />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('fill', 'none');
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
  });
});

// ============================================================================
// Phase I2: selecting a scene, the path, pins, Run to Scene, Jump to Code, the file filter.
//
// Fixture paths (computeRoutePath on the fixture map, no pins):
//   start -> ending : start, ending via "Wait for the rain…" (1 branch)
//   start -> side   : start, side via "Leave" (1 branch)
//   orphan          : unreachable from start
// With the "Leave" edge pinned, start -> ending goes start, side, bridge, ending (goto + next).
// With the orphan scene pinned, no target has a path.
// ============================================================================

const SCENE_PIN = (scene: string): RoutePin => ({ type: 'scene', scene });
const EDGE_PIN = (edgeId: string): RoutePin => ({ type: 'edge', edgeId });

function selectScene(pane: HTMLElement, name: string): void {
  fireEvent.click(sceneButton(pane, name));
}

function inspectorButton(pane: HTMLElement, name: string): HTMLElement {
  return within(pane).getByRole('button', { name });
}

/** The transparent 12 px hit path of an edge (clicks on it bubble to the [data-edge-id] group). */
function edgeHitPath(pane: HTMLElement, id: string): Element {
  const group = pane.querySelector(`[data-edge-id="${id}"]`);
  if (!group) throw new Error(`no [data-edge-id="${id}"] in the pane`);
  const hit = Array.from(group.querySelectorAll('path')).find(
    p => p.getAttribute('stroke') === 'transparent',
  );
  return hit ?? group;
}

function nodeOnPath(pane: HTMLElement, name: string): boolean {
  return sceneButton(pane, name).getAttribute('data-on-path') === 'true';
}

/** The stroke element of an edge (inside its [data-edge-id] group, or the group itself) is on the path. */
function edgeOnPath(pane: HTMLElement, id: string): boolean {
  const group = pane.querySelector(`[data-edge-id="${id}"]`);
  if (!group) throw new Error(`no [data-edge-id="${id}"] in the pane`);
  return (
    group.getAttribute('data-on-path') === 'true' ||
    group.querySelector('[data-on-path="true"]') !== null
  );
}

/** Pane text with whitespace collapsed, for the pin list entries ("1. side", ...). */
function paneText(pane: HTMLElement): string {
  return (pane.textContent ?? '').replace(/\s+/g, ' ');
}

/** Dimmed by the file filter: an inline opacity below 1 or an `opacity-<n>` class (n < 100) on the element or an ancestor inside the pane. */
function isDimmed(el: Element, pane: HTMLElement): boolean {
  for (let cur: Element | null = el; cur && cur !== pane; cur = cur.parentElement) {
    const inline = (cur as HTMLElement).style?.opacity;
    if (inline !== undefined && inline !== '' && Number(inline) < 1) return true;
    const match = /(?:^|\s)opacity-(\d+)(?:\s|$)/.exec(cur.getAttribute('class') ?? '');
    if (match && Number(match[1]) < 100) return true;
  }
  return false;
}

function pins(): RoutePin[] {
  return useRouteMapStore.getState().pins;
}

// ---------- TC-35 (AC-10, AC-14, AC-21): select a scene, path, inspector ----------

describe('TC-35: selecting a scene shows its route and the inspector (AC-10, AC-14)', () => {
  it('TC-35: clicking a scene button selects it (aria-current="true", only one selected)', async () => {
    await loadMap();
    const pane = renderPane();
    selectScene(pane, 'side');

    expect(useRouteMapStore.getState().selectedScene).toBe('side');
    expect(sceneButton(pane, 'side')).toHaveAttribute('aria-current', 'true');
    for (const other of ['start', 'start.sub', 'bridge', 'ending', 'orphan']) {
      expect(sceneButton(pane, other)).not.toHaveAttribute('aria-current', 'true');
    }
    expect(within(pane).queryByText('Select a scene to see its route.')).toBeNull();

    selectScene(pane, 'ending');
    expect(sceneButton(pane, 'ending')).toHaveAttribute('aria-current', 'true');
    expect(sceneButton(pane, 'side')).not.toHaveAttribute('aria-current', 'true');
  });

  it('TC-35: the inspector shows the name, "<file>:L<line>" and "Path: 1 branch(es)"', async () => {
    await loadMap();
    const pane = renderPane();
    selectScene(pane, 'side');

    expect(within(pane).getByRole('heading', { name: 'side' })).toBeInTheDocument();
    expect(within(pane).getByText('main.vns:L16')).toBeInTheDocument();
    expect(within(pane).getByText('Path: 1 branch(es)')).toBeInTheDocument();

    selectScene(pane, 'start.sub');
    expect(within(pane).getByRole('heading', { name: '.sub' })).toBeInTheDocument();
    expect(within(pane).getByText('main.vns:L10')).toBeInTheDocument();
    expect(within(pane).getByText('Path: 0 branch(es)')).toBeInTheDocument();
  });

  it('TC-35: an unreachable scene shows "Unreachable from start" and a disabled Run to Scene with a title', async () => {
    await loadMap();
    const pane = renderPane();
    selectScene(pane, 'orphan');

    expect(within(pane).getByRole('heading', { name: 'orphan' })).toBeInTheDocument();
    expect(within(pane).getByText('chapter.vns:L10')).toBeInTheDocument();
    expect(within(pane).getByText('Unreachable from start')).toBeInTheDocument();
    expect(within(pane).queryByText(/^Path: /)).toBeNull();

    const run = inspectorButton(pane, 'Run to Scene');
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute('title', 'This scene is unreachable from start');
    fireEvent.click(run);
    expect(handlers.onRunToScene).not.toHaveBeenCalled();
  });

  it('TC-35: nodes and edge strokes on the path have data-on-path="true", the others do not', async () => {
    await loadMap();
    const pane = renderPane();
    selectScene(pane, 'ending');

    expect(nodeOnPath(pane, 'start')).toBe(true);
    expect(nodeOnPath(pane, 'ending')).toBe(true);
    for (const off of ['start.sub', 'side', 'bridge', 'orphan']) {
      expect(nodeOnPath(pane, off)).toBe(false);
    }
    expect(edgeOnPath(pane, EDGE_IDS.choiceLong)).toBe(true);
    for (const off of [
      EDGE_IDS.call,
      EDGE_IDS.choiceLeave,
      EDGE_IDS.ifFlag,
      EDGE_IDS.goto,
      EDGE_IDS.next,
      EDGE_IDS.ret,
    ]) {
      expect(edgeOnPath(pane, off)).toBe(false);
    }
  });

  it('TC-35: Show Path is pressed by default; turning it off removes every data-on-path', async () => {
    await loadMap();
    const pane = renderPane();
    selectScene(pane, 'ending');

    const toggle = inspectorButton(pane, 'Show Path');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(pane.querySelectorAll('[data-on-path]').length).toBeGreaterThan(0);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(useRouteMapStore.getState().showPath).toBe(false);
    expect(pane.querySelectorAll('[data-on-path]')).toHaveLength(0);
    // The inspector still describes the route.
    expect(within(pane).getByText('Path: 1 branch(es)')).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(nodeOnPath(pane, 'ending')).toBe(true);
  });

  it('TC-35: Run to Scene calls onRunToScene with the selected scene', async () => {
    await loadMap();
    const pane = renderPane();
    selectScene(pane, 'side');

    const run = inspectorButton(pane, 'Run to Scene');
    expect(run).toBeEnabled();
    fireEvent.click(run);
    expect(handlers.onRunToScene).toHaveBeenCalledTimes(1);
    expect(handlers.onRunToScene).toHaveBeenCalledWith('side');
  });

  it('TC-35: Jump to Code calls onJumpToScene with the fileId and line of the selected scene', async () => {
    await loadMap();
    const pane = renderPane();
    selectScene(pane, 'ending');

    fireEvent.click(inspectorButton(pane, 'Jump to Code'));
    expect(handlers.onJumpToScene).toHaveBeenCalledTimes(1);
    expect(handlers.onJumpToScene).toHaveBeenCalledWith('f-ch', 5);
  });
});

// ---------- TC-36 (AC-11, AC-20): pins ----------

describe('TC-36: pinning scenes and edges (AC-11, AC-20)', () => {
  it('TC-36: Shift+click on a node pins the scene; the node shows its pin number and the pin list has it', async () => {
    await loadMap();
    const pane = renderPane();

    fireEvent.click(sceneButton(pane, 'side'), { shiftKey: true });
    expect(pins()).toEqual([SCENE_PIN('side')]);
    expect(within(sceneButton(pane, 'side')).getByText('1')).toBeInTheDocument();
    expect(paneText(pane)).toMatch(/1\.\s*side/);

    // Shift+click again unpins.
    fireEvent.click(sceneButton(pane, 'side'), { shiftKey: true });
    expect(pins()).toEqual([]);
    expect(within(sceneButton(pane, 'side')).queryByText('1')).toBeNull();
  });

  it('TC-36: a scene pin is listed by displayName ("1. .sub")', async () => {
    await loadMap();
    const pane = renderPane();
    fireEvent.click(sceneButton(pane, 'start.sub'), { shiftKey: true });
    expect(pins()).toEqual([SCENE_PIN('start.sub')]);
    expect(paneText(pane)).toMatch(/1\.\s*\.sub/);
  });

  it('TC-36: clicking an edge [data-edge-id] pins it; a second click unpins it', async () => {
    await loadMap();
    const pane = renderPane();

    fireEvent.click(edgeHitPath(pane, EDGE_IDS.choiceLeave));
    expect(pins()).toEqual([EDGE_PIN(EDGE_IDS.choiceLeave)]);
    expect(paneText(pane)).toMatch(/1\.\s*start\s*→\s*side\s*"Leave"/);

    fireEvent.click(edgeHitPath(pane, EDGE_IDS.choiceLeave));
    expect(pins()).toEqual([]);
  });

  it('TC-36: clicking a return edge changes nothing', async () => {
    await loadMap();
    const pane = renderPane();
    fireEvent.click(edgeHitPath(pane, EDGE_IDS.ret));
    expect(pins()).toEqual([]);
    fireEvent.click(edgeHitPath(pane, EDGE_IDS.choiceLeave));
    fireEvent.click(edgeHitPath(pane, EDGE_IDS.ret));
    expect(pins()).toEqual([EDGE_PIN(EDGE_IDS.choiceLeave)]);
  });

  it('TC-36: pins are listed in pin order with "Remove pin <n>" buttons', async () => {
    await loadMap();
    const pane = renderPane();
    fireEvent.click(sceneButton(pane, 'side'), { shiftKey: true });
    fireEvent.click(edgeHitPath(pane, EDGE_IDS.choiceLeave));
    expect(pins()).toEqual([SCENE_PIN('side'), EDGE_PIN(EDGE_IDS.choiceLeave)]);

    const text = paneText(pane);
    expect(text).toMatch(/1\.\s*side/);
    expect(text).toMatch(/2\.\s*start\s*→\s*side\s*"Leave"/);
    expect(text.search(/1\.\s*side/)).toBeLessThan(text.search(/2\.\s*start\s*→/));
    expect(inspectorButton(pane, 'Remove pin 1')).toBeInTheDocument();
    expect(inspectorButton(pane, 'Remove pin 2')).toBeInTheDocument();
  });

  it('TC-36: "Remove pin 1" removes the first pin and keeps the rest in order; "Clear pins" empties the list', async () => {
    await loadMap();
    const pane = renderPane();
    fireEvent.click(sceneButton(pane, 'side'), { shiftKey: true });
    fireEvent.click(edgeHitPath(pane, EDGE_IDS.choiceLeave));
    fireEvent.click(sceneButton(pane, 'bridge'), { shiftKey: true });
    expect(pins()).toHaveLength(3);

    fireEvent.click(inspectorButton(pane, 'Remove pin 1'));
    expect(pins()).toEqual([EDGE_PIN(EDGE_IDS.choiceLeave), SCENE_PIN('bridge')]);
    expect(paneText(pane)).toMatch(/1\.\s*start\s*→\s*side\s*"Leave"/);
    expect(paneText(pane)).toMatch(/2\.\s*bridge/);
    expect(within(pane).queryByRole('button', { name: 'Remove pin 3' })).toBeNull();

    fireEvent.click(inspectorButton(pane, 'Clear pins'));
    expect(pins()).toEqual([]);
    expect(within(pane).queryByRole('button', { name: 'Remove pin 1' })).toBeNull();
  });

  it('TC-36: Pin scene / Unpin scene in the inspector toggles the selected scene pin (aria-pressed)', async () => {
    await loadMap();
    const pane = renderPane();
    selectScene(pane, 'side');

    const pin = inspectorButton(pane, 'Pin scene');
    expect(pin).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(pin);
    expect(pins()).toEqual([SCENE_PIN('side')]);

    const unpin = inspectorButton(pane, 'Unpin scene');
    expect(unpin).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(unpin);
    expect(pins()).toEqual([]);
    expect(inspectorButton(pane, 'Pin scene')).toHaveAttribute('aria-pressed', 'false');
  });

  it('TC-36: keyboard: the "Outgoing" list has a Pin button per outgoing edge; Enter on Pin pins the edge', async () => {
    await loadMap();
    const pane = renderPane();
    // Keyboard selection: the scene button is a native <button>, Enter activates it (click).
    const start = sceneButton(pane, 'start');
    start.focus();
    expect(document.activeElement).toBe(start);
    fireEvent.click(start);
    expect(useRouteMapStore.getState().selectedScene).toBe('start');

    const outgoing = within(pane).getByRole('list', { name: 'Outgoing' });
    // start has call, choice -> ending, choice -> side (the return edge leaves start.sub).
    expect(within(outgoing).getAllByRole('button', { name: 'Pin' })).toHaveLength(3);

    const leaveItem = within(outgoing)
      .getAllByRole('listitem')
      .find(li => /Leave/.test(li.textContent ?? ''));
    if (!leaveItem) throw new Error('no Outgoing item for the "Leave" choice');
    const pinLeave = within(leaveItem).getByRole('button', { name: 'Pin' });
    // A native, tabbable button: Tab reaches it and Enter activates it (click).
    expect(pinLeave.tagName).toBe('BUTTON');
    expect(pinLeave).not.toHaveAttribute('tabindex', '-1');
    pinLeave.focus();
    expect(document.activeElement).toBe(pinLeave);
    fireEvent.click(pinLeave);

    expect(pins()).toEqual([EDGE_PIN(EDGE_IDS.choiceLeave)]);
    const unpinLeave = within(leaveItem).getByRole('button', { name: 'Unpin' });
    fireEvent.click(unpinLeave);
    expect(pins()).toEqual([]);
  });

  it('TC-36: the Outgoing list leaves out return edges (start.sub has only a return edge)', async () => {
    await loadMap();
    const pane = renderPane();
    selectScene(pane, 'start.sub');
    // The inspector is shown for start.sub...
    expect(inspectorButton(pane, 'Pin scene')).toBeInTheDocument();
    // ...but its only outgoing edge is a return edge, which cannot be pinned.
    expect(within(pane).queryAllByRole('button', { name: 'Pin' })).toHaveLength(0);
    expect(within(pane).queryAllByRole('button', { name: 'Unpin' })).toHaveLength(0);
  });

  it('TC-36: the path goes through the pins (Leave pinned -> ending via side, bridge)', async () => {
    await loadMap();
    const pane = renderPane();
    fireEvent.click(edgeHitPath(pane, EDGE_IDS.choiceLeave));
    selectScene(pane, 'ending');

    expect(within(pane).getByText('Path: 1 branch(es)')).toBeInTheDocument();
    for (const on of ['start', 'side', 'bridge', 'ending']) {
      expect(nodeOnPath(pane, on)).toBe(true);
    }
    expect(edgeOnPath(pane, EDGE_IDS.choiceLeave)).toBe(true);
    expect(edgeOnPath(pane, EDGE_IDS.goto)).toBe(true);
    expect(edgeOnPath(pane, EDGE_IDS.next)).toBe(true);
    expect(edgeOnPath(pane, EDGE_IDS.choiceLong)).toBe(false);
  });

  it('TC-36: a pin that breaks the path shows "No path through pinned steps" and no path', async () => {
    await loadMap();
    const pane = renderPane();
    fireEvent.click(sceneButton(pane, 'orphan'), { shiftKey: true });
    selectScene(pane, 'ending');

    expect(within(pane).getByText('No path through pinned steps')).toBeInTheDocument();
    expect(within(pane).queryByText(/^Path: /)).toBeNull();
    expect(pane.querySelectorAll('[data-on-path="true"]')).toHaveLength(0);
    // ending itself is reachable: Run to Scene stays enabled (AC-14 blocks only unreachable scenes).
    expect(inspectorButton(pane, 'Run to Scene')).toBeEnabled();
  });
});

// ---------- TC-37 (AC-13): file filter ----------

describe('TC-37: file filter dims clusters and nodes of other files (AC-13)', () => {
  function filterSelect(pane: HTMLElement): HTMLSelectElement {
    return within(pane).getByRole('combobox', { name: 'Filter by script' }) as HTMLSelectElement;
  }

  function chooseFilter(pane: HTMLElement, optionText: string): void {
    const select = filterSelect(pane);
    const option = within(select).getByRole('option', { name: optionText }) as HTMLOptionElement;
    fireEvent.change(select, { target: { value: option.value } });
  }

  it('TC-37: the filter has "Cluster: All" (default) and one option per file name', async () => {
    await loadMap();
    const pane = renderPane();
    const select = filterSelect(pane);
    const options = within(select)
      .getAllByRole('option')
      .map(o => o.textContent);
    expect(options).toEqual(['Cluster: All', 'main.vns', 'chapter.vns']);
    expect(select.selectedOptions[0]?.textContent).toBe('Cluster: All');
    expect(useRouteMapStore.getState().fileFilter).toBe('all');
  });

  it('TC-37: choosing a file dims the other cluster and its nodes but keeps them in the DOM', async () => {
    const { map } = await loadMap();
    const pane = renderPane();

    // Nothing is dimmed with "Cluster: All".
    for (const node of map.nodes) expect(isDimmed(sceneButton(pane, node.name), pane)).toBe(false);

    chooseFilter(pane, 'main.vns');
    expect(useRouteMapStore.getState().fileFilter).toBe('f-main');

    for (const node of map.nodes) {
      const btn = sceneButton(pane, node.name);
      expect(btn).toBeInTheDocument();
      expect(isDimmed(btn, pane)).toBe(node.fileId !== 'f-main');
    }
    const [chapterLabel] = labelsWithText(pane, 'chapter.vns');
    const [mainLabel] = labelsWithText(pane, 'main.vns');
    if (!chapterLabel || !mainLabel) throw new Error('cluster labels are missing');
    expect(isDimmed(chapterLabel, pane)).toBe(true);
    expect(isDimmed(mainLabel, pane)).toBe(false);

    chooseFilter(pane, 'Cluster: All');
    expect(useRouteMapStore.getState().fileFilter).toBe('all');
    for (const node of map.nodes) expect(isDimmed(sceneButton(pane, node.name), pane)).toBe(false);
  });
});

// ---------- TC-39 (AC-20): rest of the accessibility checks ----------

describe('TC-39: RouteMapPane accessibility, interaction part (AC-20)', () => {
  it('TC-39: a scene pinned second has ", pinned 2" at the end of its aria-label', async () => {
    await loadMap();
    const pane = renderPane();
    fireEvent.click(sceneButton(pane, 'side'), { shiftKey: true });
    fireEvent.click(sceneButton(pane, 'ending'), { shiftKey: true });

    expect(sceneButton(pane, 'side')).toHaveAttribute(
      'aria-label',
      'side, main.vns line 16, pinned 1',
    );
    expect(sceneButton(pane, 'ending')).toHaveAttribute(
      'aria-label',
      'ending, chapter.vns line 5, ends, pinned 2',
    );
    expect(sceneButton(pane, 'start')).toHaveAttribute(
      'aria-label',
      'start, main.vns line 3, entry',
    );
  });

  it('TC-39: zoom and remove-pin buttons carry an aria-label', async () => {
    await loadMap();
    const pane = renderPane();
    fireEvent.click(sceneButton(pane, 'side'), { shiftKey: true });

    expect(inspectorButton(pane, 'Zoom in')).toHaveAttribute('aria-label', 'Zoom in');
    expect(inspectorButton(pane, 'Zoom out')).toHaveAttribute('aria-label', 'Zoom out');
    expect(inspectorButton(pane, 'Remove pin 1')).toHaveAttribute('aria-label', 'Remove pin 1');
  });

  it('TC-39: PinIcon renders an svg with stroke="currentColor"', () => {
    const PinIcon = (Icons as unknown as Record<string, React.FC | undefined>).PinIcon;
    expect(PinIcon).toBeTypeOf('function');
    if (!PinIcon) return;
    const { container } = render(<PinIcon />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('fill', 'none');
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
  });
});

// ---------- TASK-route-map-loop-and-call-pins TC-18 (AC-09): path through a pinned call ----------

describe('TC-18: the path through a pinned choice call is drawn with its return edge (AC-09)', () => {
  const CALL_EDGE = 'hub|choice|talk|0';
  const LEAVE_EDGE = 'hub|choice|finale|0';
  const RETURN_EDGE = 'talk|return|hub|0';

  const CALL_VNS = `scene hub {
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
`;

  async function loadCallMap(): Promise<void> {
    const files: ScriptFile[] = [
      { id: 'f-main', name: 'main.vns', content: CALL_VNS, order: 0, version: 1 },
    ];
    setupTestStore({ project: { project: makeProject(files) } });
    const result = new Compiler().compile(files);
    expect(result.errors).toBeUndefined();
    const program = result.program;
    if (!program) throw new Error('expected a compiled program');
    const map = buildRouteMap(program);
    expect(map.edges.map(e => [e.id, e.action])).toEqual([
      [CALL_EDGE, 'call'],
      [LEAVE_EDGE, 'goto'],
      [RETURN_EDGE, undefined],
    ]);
    useRouteMapStore.setState({ map, layout: await layoutRouteMap(map), status: 'ready' });
  }

  it('TC-18: pin the call option, select the scene after it -> "Path: 2 branch(es)", the return edge is on the path', async () => {
    await loadCallMap();
    const pane = renderPane();
    fireEvent.click(edgeHitPath(pane, CALL_EDGE));
    expect(pins()).toEqual([EDGE_PIN(CALL_EDGE)]);
    selectScene(pane, 'finale');

    expect(within(pane).queryByText('No path through pinned steps')).toBeNull();
    expect(within(pane).getByText('Path: 2 branch(es)')).toBeInTheDocument();
    for (const id of [CALL_EDGE, RETURN_EDGE, LEAVE_EDGE]) {
      expect(edgeOnPath(pane, id)).toBe(true);
    }
    for (const name of ['hub', 'talk', 'finale']) {
      expect(nodeOnPath(pane, name)).toBe(true);
    }
  });
});

// ---------- TASK-route-map-elk-layout TC-18 (AC-18): rounded corners ----------

describe('TC-18: edges are drawn with rounded corners (AC-18)', () => {
  type Point = [number, number];
  interface Curve {
    start: Point;
    corner: Point;
    end: Point;
  }

  /** Draws one goto edge a -> b through `points` and returns the `d` of its two paths. */
  function drawEdge(points: Point[]): string[] {
    const scene = (name: string, index: number): RouteMap['nodes'][number] => ({
      name,
      displayName: name,
      fileId: 'f-main',
      line: index + 1,
      sceneIndex: index,
      isEntry: index === 0,
      hasEnd: false,
      reachable: true,
    });
    const map: RouteMap = {
      entryScene: 'a',
      nodes: [scene('a', 0), scene('b', 1)],
      edges: [
        {
          id: 'a|goto|b|0',
          from: 'a',
          to: 'b',
          kind: 'goto',
          branchCost: 0,
          sourceIndex: 0,
          pinnable: true,
        },
      ],
    };
    const layout: RouteLayout = {
      width: 600,
      height: 400,
      clusters: [{ fileId: 'f-main', x: 0, y: 0, width: 600, height: 400 }],
      nodes: {
        a: { x: 10, y: 0, width: 190, height: 60 },
        b: { x: 10, y: 300, width: 190, height: 60 },
      },
      edges: { 'a|goto|b|0': { points } },
    };
    useRouteMapStore.setState({ map, layout, status: 'ready' });
    const group = renderPane().querySelector('[data-edge-id="a|goto|b|0"]');
    return Array.from(group?.querySelectorAll('path') ?? []).map(p => p.getAttribute('d') ?? '');
  }

  /** Reads "M x y", "L x y" and "Q cx cy x y" commands separated by single spaces. */
  function parsePath(d: string): { first: Point; last: Point; curves: Curve[]; stops: Point[] } {
    const tokens = d.split(' ');
    const number = (): number => {
      const token = tokens.shift();
      const value = Number(token);
      if (token === undefined || token === '' || !Number.isFinite(value)) {
        throw new Error(`"${String(token)}" is not a number in ${d}`);
      }
      return value;
    };
    const point = (): Point => [number(), number()];
    expect(tokens.shift()).toBe('M');
    const first = point();
    const stops: Point[] = [first];
    const curves: Curve[] = [];
    let last = first;
    while (tokens.length > 0) {
      const command = tokens.shift();
      if (command === 'Q') {
        const start = last;
        const corner = point();
        last = point();
        curves.push({ start, corner, end: last });
      } else if (command === 'L') {
        last = point();
      } else {
        throw new Error(`unexpected command "${String(command)}" in ${d}`);
      }
      stops.push(last);
    }
    return { first, last, curves, stops };
  }

  function drawnPath(points: Point[]): ReturnType<typeof parsePath> {
    const [hit, stroke, ...others] = drawEdge(points);
    expect(others).toEqual([]);
    expect(stroke).toBe(hit);
    return parsePath(stroke ?? '');
  }

  it('TC-18: every corner is a 6 px curve on both the hit path and the stroke', () => {
    const { first, last, curves } = drawnPath([
      [100, 60],
      [100, 150],
      [300, 150],
      [300, 300],
    ]);
    expect(first).toEqual([100, 60]);
    expect(last).toEqual([300, 300]);
    expect(curves).toEqual([
      { start: [100, 144], corner: [100, 150], end: [106, 150] },
      { start: [294, 150], corner: [300, 150], end: [300, 156] },
    ]);
  });

  it('TC-18: corners beside an 8 px segment use a radius of 4 px', () => {
    const { last, curves } = drawnPath([
      [100, 60],
      [100, 150],
      [108, 150],
      [108, 300],
    ]);
    expect(last).toEqual([108, 300]);
    expect(curves).toEqual([
      { start: [100, 146], corner: [100, 150], end: [104, 150] },
      { start: [104, 150], corner: [108, 150], end: [108, 154] },
    ]);
  });

  it('TC-18: only the corners beside the short segment get the smaller radius', () => {
    const { curves } = drawnPath([
      [100, 60],
      [100, 150],
      [90, 150],
      [90, 200],
      [300, 200],
      [300, 212],
    ]);
    const radii = curves.map(({ start, corner, end }) => [
      Math.hypot(corner[0] - start[0], corner[1] - start[1]),
      Math.hypot(end[0] - corner[0], end[1] - corner[1]),
    ]);
    expect(radii).toEqual([
      [5, 5],
      [5, 5],
      [6, 6],
      [6, 6],
    ]);
  });

  it.each<[string, Point[]]>([
    [
      'two points',
      [
        [100, 60],
        [100, 300],
      ],
    ],
    [
      'points in the middle of the line',
      [
        [100, 60],
        [100, 64],
        [100, 200],
        [100, 300],
      ],
    ],
    [
      'repeated points',
      [
        [100, 60],
        [100, 60],
        [100, 200],
        [100, 200],
        [100, 300],
        [100, 300],
      ],
    ],
  ])('TC-18: a straight edge with %s has no curve', (_name, points) => {
    const { first, last, curves, stops } = drawnPath(points);
    expect(first).toEqual([100, 60]);
    expect(last).toEqual([100, 300]);
    expect(curves).toEqual([]);
    expect(stops.every(([x]) => x === 100)).toBe(true);
  });
});

// ---------- TASK-route-map-return-source TC-18, TC-19, TC-20: labels of return edges ----------

describe('TASK-route-map-return-source: labels of return edges', () => {
  /** Compiles one file with the real compiler. */
  function compileMap(content: string): RouteMap {
    const files: ScriptFile[] = [{ id: 'f-main', name: 'main.vns', content, order: 0, version: 1 }];
    const result = new Compiler().compile(files);
    expect(result.errors).toBeUndefined();
    if (!result.program) throw new Error('expected a compiled program');
    return buildRouteMap(result.program);
  }

  /** Applies a map like a finished compile and waits until the store shows it. */
  async function applyMap(map: RouteMap): Promise<RouteLayout> {
    act(() => useRouteMapStore.getState().apply({ routeMap: map }));
    await waitFor(() => expect(useRouteMapStore.getState().map).toBe(map), { timeout: 10_000 });
    const { layout, status } = useRouteMapStore.getState();
    expect(status).toBe('ready');
    if (!layout) throw new Error('expected a layout');
    return layout;
  }

  function edgeGroup(pane: HTMLElement, id: string): Element {
    const group = pane.querySelector(`[data-edge-id="${id}"]`);
    if (!group) throw new Error(`no [data-edge-id="${id}"] in the pane`);
    return group;
  }

  /** The text drawn on an edge: labels and pin numbers, without the <title>. */
  function edgeTexts(pane: HTMLElement, id: string): string[] {
    return Array.from(edgeGroup(pane, id).querySelectorAll('text')).map(t => t.textContent ?? '');
  }

  function edgeTitles(pane: HTMLElement, id: string): string[] {
    return Array.from(edgeGroup(pane, id).querySelectorAll('title')).map(t => t.textContent ?? '');
  }

  function returnLabels(map: RouteMap): Record<string, string | undefined> {
    return Object.fromEntries(map.edges.filter(e => e.kind === 'return').map(e => [e.id, e.label]));
  }

  describe('TC-18: a changed list of called scenes lays the map out again (AC-12)', () => {
    // counter is the last scene of the file: without `return` only the direct call comes back.
    const script = (line: string, end: string): string => `scene start {
  "start"
  call counter
  call shop
}

scene shop {
  goto counter
}

scene counter {
  "${line}"
${end}}
`;
    const WITHOUT_RETURN = script('counter', '');
    const WITH_RETURN = script('counter', '  return\n');
    const RETURN_EDGE = 'counter|return|start|0';
    const LABEL = 'return (counter, shop)';

    it('TC-18: adding `return` keeps the edge ids, and the new label shows at its place', async () => {
      const before = compileMap(WITHOUT_RETURN);
      const after = compileMap(WITH_RETURN);
      // Precondition: only the label tells the two maps apart.
      expect(after.edges.map(e => e.id)).toEqual(before.edges.map(e => e.id));
      expect(after.nodes.map(n => n.name)).toEqual(before.nodes.map(n => n.name));
      expect(returnLabels(before)).toEqual({ [RETURN_EDGE]: undefined });
      expect(returnLabels(after)).toEqual({ [RETURN_EDGE]: LABEL });

      const pane = renderPane();
      const oldLayout = await applyMap(before);
      expect(edgeTexts(pane, RETURN_EDGE)).toEqual([]);

      const newLayout = await applyMap(after);
      expect(newLayout).not.toBe(oldLayout);
      const labelAt = newLayout.edges[RETURN_EDGE]?.labelAt;
      if (!labelAt) throw new Error('the return edge has no labelAt');
      expect(edgeTexts(pane, RETURN_EDGE)).toEqual([LABEL]);
      const text = edgeGroup(pane, RETURN_EDGE).querySelector('text');
      expect(Number(text?.getAttribute('x'))).toBeCloseTo(labelAt[0]);
      expect(Math.abs(Number(text?.getAttribute('y')) - labelAt[1])).toBeLessThan(9);
    });

    it('TC-18: editing a line of dialogue keeps the layout', async () => {
      renderPane();
      const oldLayout = await applyMap(compileMap(WITH_RETURN));
      const newLayout = await applyMap(compileMap(script('another line', '  return\n')));
      expect(newLayout).toBe(oldLayout);
    });
  });

  describe('TC-19: the label and the <title> of return edges (AC-09, AC-10)', () => {
    async function drawMap(
      content: string,
      labels: Record<string, string | undefined>,
    ): Promise<HTMLElement> {
      const map = compileMap(content);
      expect(returnLabels(map)).toEqual(labels);
      const pane = renderPane();
      await applyMap(map);
      return pane;
    }

    it('TC-19: one called scene: `return (shop)` in the call colour, the sentence in <title>; a plain return edge has neither', async () => {
      const pane = await drawMap(
        `scene start {
  call shop
  call bell
  end
}

scene shop {
  goto counter
}

scene counter {
  return
}

scene bell {
  return
}
`,
        { 'counter|return|start|0': 'return (shop)', 'bell|return|start|0': undefined },
      );
      expect(edgeTexts(pane, 'counter|return|start|0')).toEqual(['return (shop)']);
      expect(edgeTitles(pane, 'counter|return|start|0')).toEqual([
        "Returns to 'start' after 'call shop'",
      ]);
      expect(
        edgeGroup(pane, 'counter|return|start|0').querySelector('text')?.getAttribute('fill'),
      ).toBe('var(--tf-route-call)');

      expect(edgeTexts(pane, 'bell|return|start|0')).toEqual([]);
      expect(edgeTitles(pane, 'bell|return|start|0')).toEqual([]);
    });

    it('TC-19: two called scenes are joined with " or " in <title>', async () => {
      const pane = await drawMap(
        `scene start {
  call shop
  call bank
  end
}

scene shop {
  goto counter
}

scene bank {
  goto counter
}

scene counter {
  return
}
`,
        { 'counter|return|start|0': 'return (shop, bank)' },
      );
      expect(edgeTexts(pane, 'counter|return|start|0')).toEqual(['return (shop, bank)']);
      expect(edgeTitles(pane, 'counter|return|start|0')).toEqual([
        "Returns to 'start' after 'call shop' or 'call bank'",
      ]);
    });

    it('TC-19: sub-scenes have their short name in the label and their full name in <title>', async () => {
      const pane = await drawMap(
        `scene start {
  call .guard
  end
  scene .guard {
    call shop
    goto vault
  }
}

scene shop {
  goto counter
}

scene counter {
  return
}

scene vault {
  return
}
`,
        {
          'vault|return|start|0': 'return (.guard)',
          'counter|return|start.guard|0': 'return (shop)',
        },
      );
      expect(edgeTexts(pane, 'vault|return|start|0')).toEqual(['return (.guard)']);
      expect(edgeTitles(pane, 'vault|return|start|0')).toEqual([
        "Returns to 'start' after 'call start.guard'",
      ]);
      expect(edgeTitles(pane, 'counter|return|start.guard|0')).toEqual([
        "Returns to 'start.guard' after 'call shop'",
      ]);
    });

    it('TC-19: a label longer than 24 characters is cut, <title> keeps every scene', async () => {
      const full = 'return (shop, bank, library)';
      const pane = await drawMap(
        `scene start {
  call shop
  call bank
  call library
  end
}

scene shop {
  goto counter
}

scene bank {
  goto counter
}

scene library {
  goto counter
}

scene counter {
  return
}
`,
        { 'counter|return|start|0': full },
      );
      expect(edgeTexts(pane, 'counter|return|start|0')).toEqual([`${full.slice(0, 24)}…`]);
      expect(edgeTitles(pane, 'counter|return|start|0')).toEqual([
        "Returns to 'start' after 'call shop' or 'call bank' or 'call library'",
      ]);
    });
  });

  describe('TC-20: clicks and the drawn path (AC-06, AC-13)', () => {
    const CALL_EDGE = 'hub|choice|shop|0';
    const LEAVE_EDGE = 'hub|choice|finale|0';
    const GOTO_EDGE = 'shop|goto|counter|0';
    const RETURN_EDGE = 'counter|return|hub|0';

    async function drawHub(): Promise<HTMLElement> {
      const map = compileMap(`scene hub {
  choice {
    "Shop": call shop
    "Leave": goto finale
  }
  end
}

scene shop {
  goto counter
}

scene counter {
  return
}

scene finale {
  end
}
`);
      expect(map.edges.map(e => [e.id, e.label])).toEqual([
        [CALL_EDGE, 'Shop'],
        [LEAVE_EDGE, 'Leave'],
        [GOTO_EDGE, undefined],
        [RETURN_EDGE, 'return (shop)'],
      ]);
      const pane = renderPane();
      await applyMap(map);
      return pane;
    }

    it('TC-20: clicking a labeled return edge pins nothing', async () => {
      const pane = await drawHub();
      fireEvent.click(edgeGroup(pane, RETURN_EDGE));
      fireEvent.click(edgeHitPath(pane, RETURN_EDGE));
      expect(pins()).toEqual([]);

      // Control: the same click on a goto edge pins it, and the return edge leaves the pin alone.
      fireEvent.click(edgeGroup(pane, GOTO_EDGE));
      expect(pins()).toEqual([EDGE_PIN(GOTO_EDGE)]);
      fireEvent.click(edgeGroup(pane, RETURN_EDGE));
      expect(pins()).toEqual([EDGE_PIN(GOTO_EDGE)]);
    });

    it('TC-20: clicking the label of a return edge pins nothing', async () => {
      const pane = await drawHub();
      fireEvent.click(within(pane).getByText('return (shop)'));
      expect(pins()).toEqual([]);
    });

    it('TC-20: with the call option pinned, the goto inside the call and the return edge are on the path', async () => {
      const pane = await drawHub();
      fireEvent.click(edgeHitPath(pane, CALL_EDGE));
      expect(pins()).toEqual([EDGE_PIN(CALL_EDGE)]);
      expect(edgeOnPath(pane, GOTO_EDGE)).toBe(false);
      selectScene(pane, 'finale');

      for (const id of [CALL_EDGE, GOTO_EDGE, RETURN_EDGE, LEAVE_EDGE]) {
        expect(edgeOnPath(pane, id), id).toBe(true);
      }
      for (const name of ['hub', 'shop', 'counter', 'finale']) {
        expect(nodeOnPath(pane, name), name).toBe(true);
      }
    });
  });
});
