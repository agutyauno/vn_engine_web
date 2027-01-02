// TASK-beginner-usability, Phase 3: TC-16 (AC-13).
import { describe, it, expect } from 'vitest';
import { backupFileName, fileSlug } from '../../src/core/utils/download';

describe('fileSlug with accented titles (TASK-beginner-usability)', () => {
  it.each([
    ['Chuyến tàu cuối', 'chuyen_tau_cuoi'],
    ['ĐÊM KHUYA', 'dem_khuya'],
    ['Mẹ & Đường về', 'me___duong_ve'],
  ])('TC-16: %s gives %s from precomposed and from combining characters', (title, slug) => {
    expect(fileSlug(title.normalize('NFC'))).toBe(slug);
    expect(fileSlug(title.normalize('NFD'))).toBe(slug);
    expect(backupFileName(title.normalize('NFC'))).toBe(`${slug}_backup.zip`);
    expect(backupFileName(title.normalize('NFD'))).toBe(`${slug}_backup.zip`);
  });

  // Values recorded from fileSlug before accents were handled: these must not change.
  it.each([
    ['My Story', 'my_story'],
    ['chapter-1_final', 'chapter-1_final'],
    ['A.B!', 'a_b_'],
    ['', ''],
    ['한국', '__'],
    ['が', '_'],
    ['ガンダム 2', '_____2'],
    ['東京 story', '___story'],
    ['🎮', '__'],
    ['🎮 Game', '___game'],
  ])('TC-16: "%s" still gives "%s"', (title, slug) => {
    expect(fileSlug(title.normalize('NFC'))).toBe(slug);
  });
});
