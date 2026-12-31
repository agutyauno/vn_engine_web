// TASK-editor-ui-redesign, Pha 1: TC-01 (AC-01, AC-03) and TC-02 (AC-02).
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const EDITOR_ROOT = resolve(__dirname, '..');
const readEditorFile = (rel: string): string => readFileSync(resolve(EDITOR_ROOT, rel), 'utf8');

/**
 * Expected tokens: copied verbatim from the `:root` block of
 * design-preview/editor-design-preview.html (lines 17-176), every `--tf-*`
 * variable except the `--tf-route-*` group (Route Map is out of scope).
 * Values are whitespace-collapsed (multi-line --tf-shadow-float included).
 */
const EXPECTED_TOKENS: ReadonlyArray<readonly [string, string]> = [
  ['--tf-text-xs', '11px'],
  ['--tf-text-sm', '12px'],
  ['--tf-text-base', '13px'],
  ['--tf-text-lg', '15px'],
  ['--tf-text-xl', '18px'],
  ['--tf-header', '#2e241f'],
  ['--tf-header-ink', '#fff9f2'],
  ['--tf-header-muted', '#ddd0c5'],
  ['--tf-header-surface', '#40322b'],
  ['--tf-header-hover', '#524037'],
  ['--tf-header-border', '#948173'],
  ['--tf-tray-dark', '#211a16'],
  ['--tf-chrome-bg', '#342923'],
  ['--tf-chrome-header', '#2a201b'],
  ['--tf-chrome-card', '#40332c'],
  ['--tf-chrome-hover', '#4f3f36'],
  ['--tf-chrome-ink', '#faf3ec'],
  ['--tf-chrome-ink-2', '#e3d5c8'],
  ['--tf-chrome-muted', '#c8b6a6'],
  ['--tf-chrome-border', '#59483e'],
  ['--tf-chrome-border-strong', '#756154'],
  ['--tf-chrome-input-border', '#a38f7e'],
  ['--tf-chrome-active-bg', '#563222'],
  ['--tf-chrome-active-bd', '#f08f67'],
  ['--tf-chrome-active-fg', '#ffd8c4'],
  ['--tf-tray', '#e8e0d6'],
  ['--tf-dock-header', '#efe8df'],
  ['--tf-sidetab', '#f7f3ed'],
  ['--tf-canvas', '#fffdf9'],
  ['--tf-card', '#fffdf9'],
  ['--tf-hover', '#ebe2d7'],
  ['--tf-border', '#d4c6b6'],
  ['--tf-border-strong', '#a89684'],
  ['--tf-input-border', '#6e645b'],
  ['--tf-ink', '#1f1814'],
  ['--tf-ink-2', '#443831'],
  ['--tf-muted', '#5c4f47'],
  ['--tf-focus-ring', '#c94414'],
  ['--tf-focus-ring-header', '#fff9f2'],
  ['--tf-backdrop', 'rgba(35, 26, 22, 0.48)'],
  [
    '--tf-shadow-float',
    '0 18px 40px -12px rgba(35, 26, 22, 0.34), 0 4px 12px -2px rgba(35, 26, 22, 0.14)',
  ],
  ['--tf-apricot', '#c94414'],
  ['--tf-apricot-hover', '#a8360e'],
  ['--tf-apricot-on', '#ffffff'],
  ['--tf-apricot-bg', '#fde8dc'],
  ['--tf-apricot-bd', '#d47448'],
  ['--tf-apricot-fg', '#a8330a'],
  ['--tf-apricot-header', '#f08f67'],
  ['--tf-apricot-header-hover', '#f5a380'],
  ['--tf-apricot-header-ink', '#231a16'],
  ['--tf-danger', '#a3144f'],
  ['--tf-danger-on', '#ffffff'],
  ['--tf-danger-bg', '#fce2ec'],
  ['--tf-danger-bd', '#b8547c'],
  ['--tf-danger-fg', '#7f0d3c'],
  ['--tf-warning', '#945e00'],
  ['--tf-warning-bg', '#fae6b4'],
  ['--tf-warning-bd', '#ad791c'],
  ['--tf-warning-fg', '#5e3900'],
  ['--tf-neutral-bg', '#ebe3d9'],
  ['--tf-neutral-bd', '#a89684'],
  ['--tf-neutral-fg', '#3b2f28'],
  ['--tf-asset-bg', '#1f6649'],
  ['--tf-asset-bg-hover', '#175039'],
  ['--tf-asset-bg-on', '#fffdf9'],
  ['--tf-asset-bg-tint', '#d8ece1'],
  ['--tf-asset-bg-bd', '#5d9b7e'],
  ['--tf-asset-bg-fg', '#154a34'],
  ['--tf-asset-sprite', '#753363'],
  ['--tf-asset-sprite-hover', '#5c254d'],
  ['--tf-asset-sprite-on', '#fffdf9'],
  ['--tf-asset-sprite-tint', '#f0dced'],
  ['--tf-asset-sprite-bd', '#a86d97'],
  ['--tf-asset-sprite-fg', '#542046'],
  ['--tf-asset-audio', '#15616d'],
  ['--tf-asset-audio-hover', '#0f4b54'],
  ['--tf-asset-audio-on', '#fffdf9'],
  ['--tf-asset-audio-tint', '#d6ebee'],
  ['--tf-asset-audio-bd', '#5496a1'],
  ['--tf-asset-audio-fg', '#0e4650'],
  ['--tf-audio-deck', '#5b3a29'],
  ['--tf-audio-ink', '#fff4ec'],
  ['--tf-audio-accent', '#f08f67'],
  ['--tf-asset-ui', '#564782'],
  ['--tf-asset-ui-hover', '#423568'],
  ['--tf-asset-ui-on', '#fffdf9'],
  ['--tf-asset-ui-tint', '#e6e1f4'],
  ['--tf-asset-ui-bd', '#8c7eb5'],
  ['--tf-asset-ui-fg', '#3b2f61'],
  ['--tf-asset-bg-dot', '#52b788'],
  ['--tf-asset-sprite-dot', '#c988b8'],
  ['--tf-asset-audio-dot', '#5cc2d1'],
  ['--tf-asset-ui-dot', '#a396d6'],
  ['--tf-asset-other-dot', '#a38f7e'],
  ['--tf-checker-a', '#f5efe7'],
  ['--tf-checker-b', '#e6dcd0'],
  ['--tf-syn-kw', '#35488a'],
  ['--tf-syn-scene', '#535916'],
  ['--tf-syn-interp', '#693b85'],
  ['--tf-syn-str', '#24632a'],
  ['--tf-syn-num', '#734b24'],
  ['--tf-syn-comment', '#66584f'],
  ['--tf-syn-line-hl', '#fdf5ef'],
  ['--tf-syn-flash', '#e3ecd9'],
  ['--tf-syn-path-tint', '#e8ecf5'],
  ['--tf-error-wave', '#a3144f'],
  ['--tf-font-sans', "'Be Vietnam Pro', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"],
  ['--tf-font-mono', "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"],
];

/** Collapse whitespace, unify quote style and comma spacing so formatter output compares equal. */
function normalizeValue(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    .replace(/\s*,\s*/g, ', ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim();
}

/** Every `--tf-*: value;` declaration found in the stylesheet (last one wins). */
function parseTfDeclarations(css: string): Map<string, string> {
  const declarations = new Map<string, string>();
  const re = /(?<![\w-])(--tf-[\w-]+)\s*:\s*([^;{}]+);/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(css)) !== null) {
    const [, name, value] = match;
    if (name !== undefined && value !== undefined) declarations.set(name, normalizeValue(value));
  }
  return declarations;
}

function isColorValue(value: string): boolean {
  return /^#[0-9a-fA-F]{3,8}$/.test(value) || /^rgba?\(/.test(value);
}

function extractThemeBlock(css: string): string | null {
  const match = /@theme(?:\s+inline)?\s*\{([^}]*)\}/.exec(css);
  return match?.[1] ?? null;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('TC-01: design tokens in apps/editor/src/index.css', () => {
  const css = readEditorFile('src/index.css');
  const declared = parseTfDeclarations(css);

  it('TC-01: expected token table is complete (108 tokens, no --tf-route-*)', () => {
    expect(EXPECTED_TOKENS).toHaveLength(108);
    expect(EXPECTED_TOKENS.some(([name]) => name.startsWith('--tf-route-'))).toBe(false);
  });

  it.each(EXPECTED_TOKENS)('TC-01: declares %s with the preview value', (name, value) => {
    expect(declared.get(name)).toBe(normalizeValue(value));
  });

  // TASK-route-map-ui (mục 4.1, 3.2) thêm các token Route Map theo preview, thay cho khẳng định cũ
  // "không khai báo --tf-route-*" của TASK-editor-ui-redesign.
  it('TC-01: declares the Route Map --tf-route-* tokens with the preview values', () => {
    const expected: Array<[string, string]> = [
      ['--tf-route-choice', '#7c3668'],
      ['--tf-route-goto', '#c24b24'],
      ['--tf-route-call', '#245a7d'],
      ['--tf-route-if', '#9c6500'],
      ['--tf-route-next', '#6e645b'],
      ['--tf-route-path-bg', '#d0e5f2'],
      ['--tf-route-honey-bg', '#fde29b'],
      ['--tf-route-honey-bd', '#c99530'],
      ['--tf-route-honey-fg', '#693d02'],
      ['--tf-route-sage-bg', '#cee8d9'],
      ['--tf-route-sage-bd', '#6fa888'],
      ['--tf-route-sage-fg', '#174934'],
      ['--tf-route-rose-bg', '#facdd3'],
      ['--tf-route-rose-bd', '#d16b78'],
      ['--tf-route-rose-fg', '#8a1427'],
    ];
    for (const [name, value] of expected) {
      expect(css).toMatch(new RegExp(`${name}:\\s*${value};`, 'i'));
    }
    expect(css).not.toContain('--tf-route-teal-');
  });

  it('TC-01: maps every color token into a Tailwind @theme block as --color-tf-<x>', () => {
    const theme = extractThemeBlock(css);
    expect(theme, 'missing @theme { ... } block').not.toBeNull();
    const colorTokens = EXPECTED_TOKENS.filter(([, value]) => isColorValue(value));
    expect(colorTokens.length).toBeGreaterThan(80);
    const missing = colorTokens
      .map(([name]) => name.slice('--tf-'.length))
      .filter(
        x =>
          !new RegExp(
            `--color-tf-${escapeRegExp(x)}\\s*:\\s*var\\(\\s*--tf-${escapeRegExp(x)}\\s*\\)`,
          ).test(theme ?? ''),
      );
    expect(missing).toEqual([]);
  });

  it('TC-01: removes the legacy --vn-color-* and --vn-font-* variables', () => {
    expect(css).not.toContain('--vn-color-');
    expect(css).not.toContain('--vn-font-');
  });

  it.each([
    ['be-vietnam-pro', '400'],
    ['be-vietnam-pro', '500'],
    ['be-vietnam-pro', '600'],
    ['be-vietnam-pro', '700'],
    ['jetbrains-mono', '400'],
    ['jetbrains-mono', '500'],
    ['jetbrains-mono', '600'],
    ['jetbrains-mono', '700'],
  ])('TC-01: imports @fontsource/%s weight %s', (pkg, weight) => {
    const re = new RegExp(`@import\\s+(?:url\\()?['"]@fontsource/${pkg}/${weight}\\.css['"]`);
    expect(css).toMatch(re);
  });

  it.each(['src/index.css', 'index.html'])('TC-01: %s does not reference Google Fonts', rel => {
    const text = readEditorFile(rel);
    expect(text).not.toContain('fonts.googleapis.com');
    expect(text).not.toContain('fonts.gstatic.com');
  });

  it('TC-01: defines custom scrollbar styles for workspace and sidetab chrome', () => {
    expect(css).toContain('::-webkit-scrollbar');
    expect(css).toContain('::-webkit-scrollbar-thumb');
    expect(css).toContain('.tf-sidetab-container ::-webkit-scrollbar-thumb');
    expect(css).toContain('var(--tf-chrome-border-strong)');
    expect(css).toContain('var(--tf-chrome-muted)');
  });

  it('TC-01: defines sidetab container breakpoints aligned with 260px default width', () => {
    expect(css).toContain('@container sidetab (max-width: 285px)');
    expect(css).toContain('@container sidetab (max-width: 235px)');
    expect(css).toContain('@container sidetab (min-width: 360px)');
    expect(css).toContain('.tf-bg-sidetab-grid');
    expect(css).toContain('grid-template-columns: minmax(0, 1fr);');
    expect(css).not.toContain('.tf-bg-sidetab-card');
    expect(css).not.toContain('.tf-bg-sidetab-thumb-wrap');
    expect(css).toContain('.tf-audio-sidetab-card');
    expect(css).toContain('.tf-sprite-sidetab-card');
  });
});

/**
 * Files migrated to tokens (paths relative to apps/editor). Pha 12 completes
 * the migration: every .tsx under src/components/ plus src/App.tsx, scanned
 * from disk so a new component file is covered without editing this list.
 */
const listTsx = (relDir: string): string[] =>
  readdirSync(resolve(EDITOR_ROOT, relDir), { withFileTypes: true }).flatMap(entry => {
    const rel = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) return listTsx(rel);
    return entry.name.endsWith('.tsx') ? [rel] : [];
  });

const MIGRATED: readonly string[] = ['src/App.tsx', ...listTsx('src/components')].sort();

const COLOR_PREFIXES =
  'bg|text|border|ring|from|to|via|fill|stroke|outline|divide|placeholder|shadow|accent|caret|decoration';
const PALETTE_NAMES =
  'neutral|slate|gray|zinc|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';

const COLOR_RULES: ReadonlyArray<{ label: string; re: RegExp }> = [
  {
    label: 'tailwind palette class',
    re: new RegExp(`(?<![\\w-])(?:${COLOR_PREFIXES})-(?:${PALETTE_NAMES})-\\d+`, 'g'),
  },
  {
    // \b after white/black also catches opacity forms such as bg-black/60.
    label: 'white/black color class',
    re: new RegExp(`(?<![\\w-])(?:${COLOR_PREFIXES})-(?:white|black)\\b`, 'g'),
  },
  {
    // A hex color is `#` + 3..8 hex digits ending at a word boundary. The
    // migrated files contain hash routes ('#/editor/...', '#/projects') and
    // a regex /^#\/?/; none of them is followed by a hex digit, so they are
    // not matched. Ids like '#root' fail because 'r'/'o'/'t' are not hex.
    label: 'hex color',
    re: /#[0-9a-fA-F]{3,8}\b/g,
  },
  { label: 'rgb()/rgba()', re: /rgba?\(/g },
];

interface ColorViolation {
  line: number;
  rule: string;
  match: string;
}

/** Scans the full text (class strings and inline styles alike) for non-token colors. */
function scanForRawColors(text: string): ColorViolation[] {
  const violations: ColorViolation[] = [];
  text.split(/\r?\n/).forEach((lineText, index) => {
    for (const { label, re } of COLOR_RULES) {
      for (const match of lineText.matchAll(re)) {
        violations.push({ line: index + 1, rule: label, match: match[0] });
      }
    }
  });
  return violations;
}

describe('TC-02: raw color scanner self-check', () => {
  it.each(['bg-neutral-900', 'text-white', '#fff', 'bg-black/60', 'rgba(0,0,0,.5)'])(
    'TC-02: flags %s',
    sample => {
      expect(scanForRawColors(`className="${sample}"`).length).toBeGreaterThan(0);
    },
  );

  it.each(['bg-tf-canvas', 'text-tf-ink', 'border-tf-border'])(
    'TC-02: allows token class %s',
    sample => {
      expect(scanForRawColors(`className="p-2 ${sample} hover:${sample}"`)).toEqual([]);
    },
  );

  it('TC-02: reports the line number of each violation', () => {
    const violations = scanForRawColors('ok\n<div className="bg-slate-950" />');
    expect(violations).toEqual([
      { line: 2, rule: 'tailwind palette class', match: 'bg-slate-950' },
    ]);
  });
});

describe('TC-02: migrated files use only token colors', () => {
  it('TC-02: MIGRATED covers App.tsx and every component .tsx', () => {
    expect(MIGRATED).toContain('src/App.tsx');
    expect(MIGRATED).toContain('src/components/studio/AssetLibraryPane.tsx');
    expect(MIGRATED.length).toBeGreaterThanOrEqual(39);
  });

  it.each(MIGRATED)('TC-02: %s has no raw color classes, hex or rgb()', rel => {
    const report = scanForRawColors(readEditorFile(rel)).map(
      v => `${rel}:${v.line} ${v.rule} "${v.match}"`,
    );
    expect(report).toEqual([]);
  });
});
