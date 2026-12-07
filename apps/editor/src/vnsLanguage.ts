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

  monaco.editor.defineTheme('taleforge-paper', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '66584f', fontStyle: 'italic' },
      { token: 'keyword', foreground: '35488a', fontStyle: 'bold' },
      { token: 'string', foreground: '24632a' },
      { token: 'string.escape', foreground: '24632a' },
      { token: 'tag', foreground: '693b85', fontStyle: 'bold' },
      { token: 'number', foreground: '734b24' },
      { token: 'number.duration', foreground: '734b24' },
      { token: 'type.identifier', foreground: '535916' },
      { token: 'identifier', foreground: '1f1814' },
      { token: 'operator', foreground: '443831' },
      { token: 'delimiter', foreground: '5c4f47' },
    ],
    colors: {
      'editor.background': '#fffdf9',
      'editor.foreground': '#1f1814',
      'editorLineNumber.foreground': '#a89684',
      'editorLineNumber.activeForeground': '#443831',
      'editor.lineHighlightBackground': '#fdf5ef',
      'editor.selectionBackground': '#fde8dc',
      'editorCursor.foreground': '#c94414',
      'editorError.foreground': '#a3144f',
      'editorWhitespace.foreground': '#d4c6b6',
    },
  });
}
