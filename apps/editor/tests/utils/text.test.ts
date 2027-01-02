// TASK-beginner-usability, Phase 3: TC-16 (AC-13).
import { describe, it, expect } from 'vitest';
import { removeDiacritics } from '../../src/core/utils/text';

/** Each base letter with every marked Vietnamese letter that must become it. */
const VIETNAMESE_LETTERS: ReadonlyArray<[base: string, letters: string]> = [
  ['a', 'aàảãáạăằẳẵắặâầẩẫấậ'],
  ['e', 'eèẻẽéẹêềểễếệ'],
  ['i', 'iìỉĩíị'],
  ['o', 'oòỏõóọôồổỗốộơờởỡớợ'],
  ['u', 'uùủũúụưừửữứự'],
  ['y', 'yỳỷỹýỵ'],
  ['d', 'dđ'],
];

describe('removeDiacritics (TASK-beginner-usability)', () => {
  it('TC-16: the letter table holds all 12 vowels in 6 tones, plus d and đ', () => {
    const all = VIETNAMESE_LETTERS.map(([, letters]) => letters.normalize('NFC')).join('');
    expect(new Set(all).size).toBe(12 * 6 + 2);
    expect(all).toHaveLength(12 * 6 + 2);
  });

  it.each(VIETNAMESE_LETTERS)(
    'TC-16: every form of "%s" loses its marks, in both cases and both Unicode forms',
    (base, letters) => {
      for (const letter of letters.normalize('NFC')) {
        const upper = letter.toUpperCase();
        for (const form of ['NFC', 'NFD'] as const) {
          expect(removeDiacritics(letter.normalize(form)), `${letter} ${form}`).toBe(base);
          expect(removeDiacritics(upper.normalize(form)), `${upper} ${form}`).toBe(
            base.toUpperCase(),
          );
        }
      }
    },
  );

  it.each([
    ['Chuyến tàu cuối', 'Chuyen tau cuoi'],
    ['Nền ga', 'Nen ga'],
    ['Đêm khuya', 'Dem khuya'],
    ['Mẹ', 'Me'],
    ['Vui vẻ', 'Vui ve'],
  ])('TC-16: %s becomes %s from precomposed and from combining characters', (text, expected) => {
    expect(removeDiacritics(text.normalize('NFC'))).toBe(expected);
    expect(removeDiacritics(text.normalize('NFD'))).toBe(expected);
  });

  it('TC-16: a partly composed letter loses its marks too', () => {
    expect(removeDiacritics('\u00ea\u0301')).toBe('e');
    expect(removeDiacritics('\u01a1\u0323')).toBe('o');
  });

  it.each(['', 'My Story_01 - final.v2', '한국', 'が', 'ガンダム', '東京', '🎮 Game', '👨‍👩‍👧', '☀️'])(
    'TC-16: "%s" has no mark to remove and comes back unchanged',
    text => {
      const precomposed = text.normalize('NFC');
      const result = removeDiacritics(precomposed);
      expect(result).toBe(precomposed);
      expect(result).toHaveLength(precomposed.length);
    },
  );
});
