// ============================================================================
// TASK-asset-identity, Pha A1: quy tắc id asset (AC-01) và bảng từ khoá cấm
// lấy từ lexer (mục 4.3). TC-01, TC-02, TC-03. Luật sprite default (AC-06,
// AC-33): resolveDefaultSpriteId (TC-38), findShadowedSpriteIds (TC-39).
// ============================================================================
import { describe, it, expect } from 'vitest';
import type { TokenType } from 'chevrotain';
import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import {
  allTokens,
  findShadowedSpriteIds,
  parseAssetId,
  resolveDefaultSpriteId,
  validateAssetId,
  RESERVED_ASSET_WORDS,
  type AssetIdError,
} from '../src';

type Existing = ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>;

const LOWERCASE_WORD = /^[a-z_][a-z0-9_]*$/;

/**
 * Các cách viết chữ thường của một token từ khoá có pattern dạng `\bword\b`
 * hoặc `\b(a|b)\b`. Trả null nếu pattern không có dạng đó.
 */
function keywordSpellings(token: TokenType): string[] | null {
  const pattern = token.PATTERN;
  if (!(pattern instanceof RegExp)) return null;
  const match = /^\\b(?:\(([A-Za-z0-9_|]+)\)|([A-Za-z0-9_]+))\\b$/.exec(pattern.source);
  if (!match) return null;
  const body = match[1] ?? match[2] ?? '';
  return body.split('|').filter(word => LOWERCASE_WORD.test(word));
}

/** Token có category Identifier (lexer cho dùng làm identifier). */
function isIdentifierCategory(token: TokenType): boolean {
  return (token.CATEGORIES ?? []).some(category => category.name === 'Identifier');
}

describe('TASK-asset-identity: asset id rules (AC-01)', () => {
  describe('TC-01: valid ids', () => {
    it.each<[string, AssetCategory]>([
      ['bg_hall', 'background'],
      ['alice', 'sprite'],
      ['alice.happy', 'sprite'],
      ['alice.default', 'sprite'],
      ['_x1', 'sfx'],
    ])('TC-01: accepts %s as %s', (id, category) => {
      expect(validateAssetId(id, category, [])).toBeNull();
    });

    it('TC-01: parseAssetId splits character and expression', () => {
      expect(parseAssetId('alice.happy')).toEqual({ character: 'alice', expression: 'happy' });
    });

    it('TC-01: parseAssetId of a default sprite has no expression', () => {
      const parsed = parseAssetId('alice');
      expect(parsed).toEqual({ character: 'alice' });
      expect(parsed.expression).toBeUndefined();
    });
  });

  describe('TC-02: invalid ids return the specific error code', () => {
    it.each<[string, AssetCategory, AssetIdError]>([
      ['', 'background', 'empty'],
      ['Alice', 'sprite', 'invalid_segment'],
      ['1bg', 'sprite', 'invalid_segment'],
      ['a b', 'sprite', 'invalid_segment'],
      ['alice.', 'sprite', 'invalid_segment'],
      ['.happy', 'sprite', 'invalid_segment'],
      ['alice-x', 'sprite', 'invalid_segment'],
      ['alice.happy.x', 'sprite', 'too_many_segments'],
      ['bg.x', 'background', 'non_sprite_has_expression'],
      ['bgm.a', 'bgm', 'non_sprite_has_expression'],
      ['loop', 'bgm', 'reserved_word'],
      ['title', 'background', 'reserved_word'],
      ['alice.end', 'sprite', 'reserved_word'],
      ['end.happy', 'sprite', 'reserved_word'],
      ['fade_in', 'sfx', 'reserved_word'],
      ['x', 'ui', 'reserved_word'],
    ])('TC-02: rejects %j as %s with %s', (id, category, error) => {
      expect(validateAssetId(id, category, [])).toBe(error);
    });
  });

  describe('TC-02: RESERVED_ASSET_WORDS comes from the lexer', () => {
    it.each(['loop', 'title', 'end', 'scale', 'true', 'fade_in', 'x'])(
      'TC-02: contains keyword %s',
      word => {
        expect(RESERVED_ASSET_WORDS).toContain(word);
      },
    );

    it.each(['intro', 'default'])(
      'TC-02: does not contain %s (lexer category Identifier)',
      word => {
        expect(RESERVED_ASSET_WORDS).not.toContain(word);
      },
    );

    it('TC-02: every entry is a lowercase identifier', () => {
      expect(RESERVED_ASSET_WORDS.length).toBeGreaterThan(0);
      for (const word of RESERVED_ASSET_WORDS) {
        expect(word).toMatch(LOWERCASE_WORD);
      }
    });

    it('TC-02: every lowercase spelling of every non-Identifier keyword token is reserved', () => {
      const expected = new Set<string>();
      for (const token of allTokens) {
        if (isIdentifierCategory(token)) continue;
        const spellings = keywordSpellings(token);
        if (!spellings) continue;
        for (const word of spellings) expected.add(word);
      }
      // Bảo đảm helper thật sự đọc được lexer (không pass rỗng).
      expect(expected.has('loop')).toBe(true);
      expect(expected.has('fade_in')).toBe(true);
      expect(expected.has('intro')).toBe(false);
      expect(expected.has('default')).toBe(false);

      const missing = [...expected].filter(word => !RESERVED_ASSET_WORDS.includes(word));
      expect(missing).toEqual([]);
    });
  });

  describe('TC-03: edge cases against existing assets', () => {
    it('TC-03: rejects a duplicate id', () => {
      const existing: Existing = [{ id: 'bg_hall', category: 'background' }];
      expect(validateAssetId('bg_hall', 'background', existing)).toBe('duplicate');
    });

    it('TC-03: ignoreId lets an asset keep its own id', () => {
      const existing: Existing = [{ id: 'bg_hall', category: 'background' }];
      expect(validateAssetId('bg_hall', 'background', existing, 'bg_hall')).toBeNull();
    });

    it('TC-03: sprite expression conflicts with a non-sprite asset of the character name', () => {
      const existing: Existing = [{ id: 'alice', category: 'background' }];
      expect(validateAssetId('alice.happy', 'sprite', existing)).toBe('character_conflict');
    });

    it('TC-03: non-sprite id conflicts with an existing sprite character', () => {
      const existing: Existing = [{ id: 'alice.happy', category: 'sprite' }];
      expect(validateAssetId('alice', 'background', existing)).toBe('character_conflict');
    });

    it('TC-03: default sprite of the same character does not conflict', () => {
      const existing: Existing = [{ id: 'alice.happy', category: 'sprite' }];
      expect(validateAssetId('alice', 'sprite', existing)).toBeNull();
    });

    it('TC-03: new expression of an existing character is valid', () => {
      const existing: Existing = [
        { id: 'alice', category: 'sprite' },
        { id: 'alice.happy', category: 'sprite' },
      ];
      expect(validateAssetId('alice.sad', 'sprite', existing)).toBeNull();
    });

    it('TC-03: format errors are reported before duplicate errors', () => {
      const existing: Existing = [{ id: 'bg_hall', category: 'background' }];
      expect(validateAssetId('Bg_hall', 'background', existing)).toBe('invalid_segment');
    });

    it('TC-03: ignoreId allows changing the category of the same asset', () => {
      const existing: Existing = [{ id: 'alice', category: 'background' }];
      expect(validateAssetId('alice', 'sprite', existing, 'alice')).toBeNull();
    });

    it('TC-03: alice.default is valid when sprite alice already exists', () => {
      const existing: Existing = [{ id: 'alice', category: 'sprite' }];
      expect(validateAssetId('alice.default', 'sprite', existing)).toBeNull();
    });

    it('TC-03: alice is valid when sprite alice.default already exists', () => {
      const existing: Existing = [{ id: 'alice.default', category: 'sprite' }];
      expect(validateAssetId('alice', 'sprite', existing)).toBeNull();
    });
  });
});

describe('TASK-asset-identity: default sprite resolution (AC-06)', () => {
  describe('TC-38: resolveDefaultSpriteId', () => {
    it.each<[string, Existing, string | null]>([
      ['only sprite alice', [{ id: 'alice', category: 'sprite' }], 'alice'],
      [
        'alice then alice.default',
        [
          { id: 'alice', category: 'sprite' },
          { id: 'alice.default', category: 'sprite' },
        ],
        'alice.default',
      ],
      [
        'alice.default then alice',
        [
          { id: 'alice.default', category: 'sprite' },
          { id: 'alice', category: 'sprite' },
        ],
        'alice.default',
      ],
      [
        'alice.sad then alice.happy (alphabetical fallback)',
        [
          { id: 'alice.sad', category: 'sprite' },
          { id: 'alice.happy', category: 'sprite' },
        ],
        'alice.happy',
      ],
      [
        'alice.default and alice.happy',
        [
          { id: 'alice.default', category: 'sprite' },
          { id: 'alice.happy', category: 'sprite' },
        ],
        'alice.default',
      ],
      [
        'alice and alice.happy',
        [
          { id: 'alice', category: 'sprite' },
          { id: 'alice.happy', category: 'sprite' },
        ],
        'alice',
      ],
      ['no assets', [], null],
      ['only background alice', [{ id: 'alice', category: 'background' }], null],
      [
        'only sprites of other characters (alicia.a, ali.b)',
        [
          { id: 'alicia.a', category: 'sprite' },
          { id: 'ali.b', category: 'sprite' },
        ],
        null,
      ],
      [
        'alicia.a is not mixed with alice.z',
        [
          { id: 'alicia.a', category: 'sprite' },
          { id: 'alice.z', category: 'sprite' },
        ],
        'alice.z',
      ],
      [
        'non-sprite asset with id alice.default is ignored',
        [
          { id: 'alice.default', category: 'background' },
          { id: 'alice', category: 'sprite' },
        ],
        'alice',
      ],
    ])('TC-38: %s', (_label, assets, expected) => {
      expect(resolveDefaultSpriteId('alice', assets)).toBe(expected);
    });
  });

  describe('TC-39: findShadowedSpriteIds (AC-33)', () => {
    it.each<[string, Existing, string[]]>([
      [
        'alice and alice.default',
        [
          { id: 'alice', category: 'sprite' },
          { id: 'alice.default', category: 'sprite' },
        ],
        ['alice'],
      ],
      ['only alice', [{ id: 'alice', category: 'sprite' }], []],
      ['only alice.default', [{ id: 'alice.default', category: 'sprite' }], []],
      [
        'background bob and sprite bob.default',
        [
          { id: 'bob', category: 'background' },
          { id: 'bob.default', category: 'sprite' },
        ],
        [],
      ],
      [
        'two shadowed characters in shuffled order, sorted by id',
        [
          { id: 'bob', category: 'sprite' },
          { id: 'alice.default', category: 'sprite' },
          { id: 'bob.default', category: 'sprite' },
          { id: 'alice', category: 'sprite' },
        ],
        ['alice', 'bob'],
      ],
    ])('TC-39: %s', (_label, assets, expected) => {
      expect(findShadowedSpriteIds(assets)).toEqual(expected);
    });
  });
});
