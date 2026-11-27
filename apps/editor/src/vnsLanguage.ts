// ================================================================
// MONACO EDITOR - VNS LANGUAGE DEFINITION & THEME
// ================================================================

import * as monaco from 'monaco-editor';

export function registerVnsLanguage(): void {
  monaco.languages.register({ id: 'vns' });

  monaco.languages.setLanguageConfiguration('vns', {
    comments: {
      lineComment: '#',
    },
    brackets: [
      ['{', '}'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
    ],
  });

  monaco.languages.setMonarchTokensProvider('vns', {
    defaultToken: '',
    tokenPostfix: '.vns',

    keywords: [
      'scene',
      'background',
      'show',
      'hide',
      'play',
      'stop',
      'choice',
      'goto',
      'call',
      'return',
      'end',
      'if',
      'else',
      'while',
      'wait',
      'pause',
      'input',
      'dialogue',
      'inspect',
      'title',
      'volume',
      'fade_in',
      'fadeIn',
      'fade_out',
      'fadeOut',
      'position',
      'transition',
      'duration',
      'loop',
      'ui',
      'true',
      'false',
      'scale',
      'scaleX',
      'scaleY',
      'scale_x',
      'scale_y',
      'rotate',
      'rotation',
      'flipX',
      'flipY',
      'flip_x',
      'flip_y',
      'x',
      'y',
      'anchorX',
      'anchorY',
      'anchor_x',
      'anchor_y',
      'offsetX',
      'offsetY',
      'offset_x',
      'offset_y',
      'alpha',
      'opacity',
      'easing',
      'default',
    ],

    tokenizer: {
      root: [
        // Comments
        [/#.*$/, 'comment'],

        // Triple-quoted multiline strings
        [/"""/, 'string', '@tripleQuoteString'],

        // Strings (supports multiline and rich tags)
        [/"/, 'string', '@stringLiteral'],

        // Duration literals (1s, 2.5s)
        [/[0-9]+(\.[0-9]+)?s\b/, 'number.duration'],

        // Dot identifier (.local_scene, .1, .c1)
        [/\.[a-zA-Z0-9_]+/, 'type.identifier'],

        // Alphanumeric identifier starting with numbers (1_intro, 2nd)
        [/[0-9]+[a-zA-Z_][a-zA-Z0-9_]*/, 'identifier'],

        // Number literals
        [/[0-9]+(\.[0-9]+)?/, 'number'],

        // Tilde variable assignment
        [/~/, 'delimiter'],

        // Keywords and Identifiers
        [
          /[a-zA-Z_][a-zA-Z0-9_]*/,
          {
            cases: {
              '@keywords': 'keyword',
              '@default': 'identifier',
            },
          },
        ],

        // Brackets & Delimiters
        [/[{}()]/, '@brackets'],
        [/[:,]/, 'delimiter'],

        // Operators
        [/<=|>=|==|!=|&&|\|\||[=+\-*/<>!]/, 'operator'],
      ],

      tripleQuoteString: [
        [/\{[a-zA-Z0-9_:#\/\.\s\-]+\}/, 'tag'],
        [/"""/, 'string', '@pop'],
        [/\\./, 'string.escape'],
        [/[^\\"{]+/, 'string'],
        [/["\\{]/, 'string'],
      ],

      stringLiteral: [
        [/\{[a-zA-Z0-9_:#\/\.\s\-]+\}/, 'tag'],
        [/"/, 'string', '@pop'],
        [/\\./, 'string.escape'],
        [/[^\\"{]+/, 'string'],
        [/["\\{]/, 'string'],
      ],
    },
  });

  monaco.editor.defineTheme('vns-wireframe-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '71717a', fontStyle: 'italic' },
      { token: 'keyword', foreground: '38bdf8', fontStyle: 'bold' },
      { token: 'string', foreground: '4ade80' },
      { token: 'string.escape', foreground: '34d399' },
      { token: 'tag', foreground: 'f472b6', fontStyle: 'bold' },
      { token: 'number', foreground: 'fbbf24' },
      { token: 'number.duration', foreground: 'f59e0b' },
      { token: 'type.identifier', foreground: 'c084fc' },
      { token: 'identifier', foreground: 'f4f4f5' },
      { token: 'operator', foreground: 'e4e4e7' },
      { token: 'delimiter', foreground: 'a1a1aa' },
    ],
    colors: {
      'editor.background': '#080808',
      'editor.foreground': '#f4f4f5',
      'editorLineNumber.foreground': '#3f3f46',
      'editorLineNumber.activeForeground': '#ffffff',
      'editor.lineHighlightBackground': '#121212',
      'editor.selectionBackground': '#27272a',
      'editorCursor.foreground': '#38bdf8',
      'editorWhitespace.foreground': '#27272a',
    },
  });
}
