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
// Out of scope here (Phase I2): selecting a scene, pins, Run to Scene, the file filter.
// ============================================================================
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import type { Project, RouteMap, ScriptFile } from '@vn-engine/shared-types';
import { Compiler, buildRouteMap } from '@vn-engine/dsl-compiler';
import { layoutRouteMap, type RouteLayout } from '../src/core/services/routeLayout';
import { useRouteMapStore } from '../src/core/stores/routeMapStore';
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

function loadMap(status: 'ready' | 'stale' = 'ready'): { map: RouteMap; layout: RouteLayout } {
  const map = fixtureMap();
  const layout = layoutRouteMap(map);
  expect(layout.clusters.map(c => c.fileId)).toEqual(['f-main', 'f-ch']);
  useRouteMapStore.setState({ map, layout, status });
  return { map, layout };
}

function renderPane(): HTMLElement {
  render(<RouteMapPane />);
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
  it('TC-34: renders the pane with data-testid="route-map-pane"', () => {
    loadMap();
    expect(renderPane()).toBeInTheDocument();
  });

  it('TC-34: draws one cluster per file labelled with the file name from the project', () => {
    loadMap();
    const pane = renderPane();
    expect(labelsWithText(pane, 'main.vns')).toHaveLength(1);
    expect(labelsWithText(pane, 'chapter.vns')).toHaveLength(1);
  });

  it('TC-34: a cluster whose fileId is not in the project falls back to the fileId as label', () => {
    // Project only knows main.vns; the chapter cluster has no file name to show.
    setupTestStore({ project: { project: makeProject(scriptFiles().slice(0, 1)) } });
    loadMap();
    const pane = renderPane();
    expect(labelsWithText(pane, 'main.vns')).toHaveLength(1);
    expect(labelsWithText(pane, 'f-ch')).toHaveLength(1);
  });

  it('TC-34: each node is a <button data-scene> showing displayName and L<line>', () => {
    const { map } = loadMap();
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

  it('TC-34: ENTRY / END / UNREACHABLE badges sit on the right nodes', () => {
    const { map } = loadMap();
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

  it('TC-34: every edge has a hit area [data-edge-id="<id>"] (AC-21)', () => {
    const { map } = loadMap();
    const pane = renderPane();
    const ids = Array.from(pane.querySelectorAll('[data-edge-id]')).map(el =>
      el.getAttribute('data-edge-id'),
    );
    expect([...ids].sort()).toEqual(map.edges.map(e => e.id).sort());
  });

  it('TC-34: the transparent 12 px hit path of every edge takes clicks on its stroke (pointer-events="stroke") (AC-21)', () => {
    const { map } = loadMap();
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

  it('TC-34: only choice and if edges show text; a 30-character label is cut to 24 + "…" with the full text in <title>', () => {
    loadMap();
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

  it('TC-34: edges are coloured with the route tokens for choice, goto, call/return, if and next', () => {
    loadMap();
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

  it('TC-34: the legend has the five entries choice, goto, call/ret, if, next', () => {
    loadMap();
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

  it('TC-37: status stale shows "Showing the last successful build." and still draws the last map', () => {
    const { map } = loadMap('stale');
    const pane = renderPane();
    expect(within(pane).getByText('Showing the last successful build.')).toBeInTheDocument();
    expect(pane.querySelectorAll('[data-scene]')).toHaveLength(map.nodes.length);
    expect(sceneButton(pane, 'start')).toBeInTheDocument();
    expect(within(pane).queryByText('Route Map appears after the script compiles.')).toBeNull();
  });

  it('TC-37: status ready shows neither status line', () => {
    loadMap('ready');
    const pane = renderPane();
    expect(within(pane).queryByText('Showing the last successful build.')).toBeNull();
    expect(within(pane).queryByText('Route Map appears after the script compiles.')).toBeNull();
  });

  it('TC-37: zoom defaults to 90%; Zoom in six times reaches 150% and disables Zoom in', () => {
    loadMap();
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

  it('TC-37: Zoom out steps by 10% down to 40% and then is disabled', () => {
    loadMap();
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

  it('TC-37: the zoom label follows the store value (setZoom from elsewhere)', () => {
    loadMap();
    useRouteMapStore.setState({ zoom: 1.2 });
    const pane = renderPane();
    expect(within(pane).getByText('120%')).toBeInTheDocument();
  });
});

// ---------- TC-39 (AC-20, drawing part): accessibility ----------

describe('TC-39: RouteMapPane accessibility, drawing part (AC-20)', () => {
  it('TC-39: scene buttons have aria-label "<displayName>, <file> line <n>[, entry][, ends][, unreachable]"', () => {
    loadMap();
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

  it('TC-39: the drawing area is role="group" with aria-label "Route Map" and holds the scene buttons', () => {
    const { map } = loadMap();
    const pane = renderPane();
    const group = within(pane).getByRole('group', { name: 'Route Map' });
    for (const node of map.nodes) {
      expect(group).toContainElement(sceneButton(pane, node.name));
    }
  });

  it('TC-39: the edge <svg> has aria-hidden="true"', () => {
    loadMap();
    const pane = renderPane();
    const hits = Array.from(pane.querySelectorAll('[data-edge-id]'));
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      expect(hit.closest('svg')).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('TC-39: zoom buttons show icons from Icons.tsx (svg with stroke="currentColor")', () => {
    loadMap();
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
