// TASK-asset-identity AC-18, AC-21, AC-29: gợi ý id, category, ext khi nhập asset từ tên file.
import { describe, it, expect } from 'vitest';
import type { AssetCategory } from '@vn-engine/shared-types';
import {
  suggestAssetFromFileName,
  type AssetImportContext,
  type AssetSuggestion,
} from '../src/core/utils/assetImport';

type OkSuggestion = Extract<AssetSuggestion, { ok: true }>;

function expectOk(result: AssetSuggestion): OkSuggestion {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(`expected ok suggestion, got ${result.error}`);
  return result;
}

function expectSuggestion(
  fileName: string,
  expected: { id: string; category: AssetCategory; ext: string; needsReview: boolean },
  context?: AssetImportContext,
): void {
  const result = expectOk(suggestAssetFromFileName(fileName, context));
  expect({
    id: result.id,
    category: result.category,
    ext: result.ext,
    needsReview: result.needsReview,
  }).toEqual(expected);
}

describe('TC-22: suggestAssetFromFileName follows the AC-18 table', () => {
  it.each<[string, string, AssetCategory, string]>([
    ['bg_hall.png', 'bg_hall', 'background', 'png'],
    ['cg_ending.jpg', 'cg_ending', 'background', 'jpg'],
    ['bgm_theme.mp3', 'bgm_theme', 'bgm', 'mp3'],
    ['sfx_door.wav', 'sfx_door', 'sfx', 'wav'],
    ['se_click.ogg', 'se_click', 'sfx', 'ogg'],
    ['voice_alice_01.ogg', 'voice_alice_01', 'voice', 'ogg'],
    ['ui_button.png', 'ui_button', 'ui', 'png'],
  ])('TC-22: prefix file %s suggests %s (%s)', (fileName, id, category, ext) => {
    expectSuggestion(fileName, { id, category, ext, needsReview: false });
  });

  it('TC-22: alice.png suggests the default sprite alice', () => {
    expectSuggestion('alice.png', {
      id: 'alice',
      category: 'sprite',
      ext: 'png',
      needsReview: false,
    });
  });

  it('TC-22: alice_happy.png suggests sprite alice.happy', () => {
    expectSuggestion('alice_happy.png', {
      id: 'alice.happy',
      category: 'sprite',
      ext: 'png',
      needsReview: false,
    });
  });

  it('TC-22: alice_default.png suggests alice.default, not alice', () => {
    expectSuggestion('alice_default.png', {
      id: 'alice.default',
      category: 'sprite',
      ext: 'png',
      needsReview: false,
    });
  });

  it('TC-22: old_man_happy.png suggests old.man_happy and is marked for review', () => {
    expectSuggestion('old_man_happy.png', {
      id: 'old.man_happy',
      category: 'sprite',
      ext: 'png',
      needsReview: true,
    });
  });

  it('TC-22: "Alice Default.PNG" is slugged to alice.default with lowercase ext png', () => {
    expectSuggestion('Alice Default.PNG', {
      id: 'alice.default',
      category: 'sprite',
      ext: 'png',
      needsReview: false,
    });
  });

  it('TC-22: other audio files become bgm with id = slug', () => {
    expectSuggestion('theme.mp3', { id: 'theme', category: 'bgm', ext: 'mp3', needsReview: false });
    expectSuggestion('rainy_day_loop.m4a', {
      id: 'rainy_day_loop',
      category: 'bgm',
      ext: 'm4a',
      needsReview: false,
    });
  });

  it('TC-22: ext is always lowercase', () => {
    expect(expectOk(suggestAssetFromFileName('BG_HALL.JPEG')).ext).toBe('jpeg');
    expect(expectOk(suggestAssetFromFileName('Theme.MP3')).ext).toBe('mp3');
    expect(expectOk(suggestAssetFromFileName('icon.WebP')).ext).toBe('webp');
  });

  it('TC-22: file.txt is rejected as an unsupported extension', () => {
    expect(suggestAssetFromFileName('file.txt')).toEqual({
      ok: false,
      error: 'unsupported_extension',
      ext: 'txt',
    });
  });

  it('TC-22: other unsupported extensions are rejected too', () => {
    const result = suggestAssetFromFileName('movie.MP4');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe('unsupported_extension');
    expect(result.ext).toBe('mp4');
  });
});

describe('TC-22: slug and review rules (Pha B3 clarification)', () => {
  it('TC-22: non [a-z0-9] runs become one "_" and are trimmed at both ends', () => {
    expectSuggestion('--Hero--Smile!!.png', {
      id: 'hero.smile',
      category: 'sprite',
      ext: 'png',
      needsReview: false,
    });
    expectSuggestion('  BG -- Hall .png', {
      id: 'bg_hall',
      category: 'background',
      ext: 'png',
      needsReview: false,
    });
  });

  it('TC-22: a segment starting with a digit gets a leading "_"', () => {
    expectSuggestion('1girl.png', {
      id: '_1girl',
      category: 'sprite',
      ext: 'png',
      needsReview: false,
    });
    expectSuggestion('alice_2.png', {
      id: 'alice._2',
      category: 'sprite',
      ext: 'png',
      needsReview: false,
    });
    expectSuggestion('01_intro.mp3', {
      id: '_01_intro',
      category: 'bgm',
      ext: 'mp3',
      needsReview: false,
    });
  });

  it('TC-22: an empty slug becomes "asset" and is marked for review', () => {
    expectSuggestion('!!!.png', { id: 'asset', category: 'sprite', ext: 'png', needsReview: true });
    expectSuggestion('___.mp3', { id: 'asset', category: 'bgm', ext: 'mp3', needsReview: true });
  });

  it('TC-22: an audio prefix on an image falls back to "other image" and is marked', () => {
    expectSuggestion('bgm_x.png', {
      id: 'bgm.x',
      category: 'sprite',
      ext: 'png',
      needsReview: true,
    });
  });

  it('TC-22: an image prefix on an audio file falls back to bgm and is marked', () => {
    expectSuggestion('bg_rain.mp3', {
      id: 'bg_rain',
      category: 'bgm',
      ext: 'mp3',
      needsReview: true,
    });
  });

  it('TC-22: a DSL keyword id is kept but marked for review', () => {
    expectSuggestion('loop.png', { id: 'loop', category: 'sprite', ext: 'png', needsReview: true });
    expectSuggestion('show_happy.png', {
      id: 'show.happy',
      category: 'sprite',
      ext: 'png',
      needsReview: true,
    });
  });

  it('TC-22: ordinary suggestions are not marked', () => {
    for (const name of [
      'bg_hall.png',
      'alice.png',
      'alice_happy.png',
      'theme.mp3',
      'sfx_door.wav',
    ]) {
      expect(expectOk(suggestAssetFromFileName(name)).needsReview).toBe(false);
    }
  });
});

describe('TC-22: fixed Sprite context (AC-21)', () => {
  const ctx: AssetImportContext = { sprite: 'alice' };

  it('TC-22: happy.png dropped on alice suggests alice.happy', () => {
    expectSuggestion(
      'happy.png',
      { id: 'alice.happy', category: 'sprite', ext: 'png', needsReview: false },
      ctx,
    );
  });

  it('TC-22: alice_happy.png dropped on alice strips the sprite prefix', () => {
    expectSuggestion(
      'alice_happy.png',
      { id: 'alice.happy', category: 'sprite', ext: 'png', needsReview: false },
      ctx,
    );
  });

  it('TC-22: a file named like the sprite gives the bare sprite id', () => {
    expectSuggestion(
      'alice.png',
      { id: 'alice', category: 'sprite', ext: 'png', needsReview: false },
      ctx,
    );
  });

  it('TC-22: default.png gives <sprite>.default', () => {
    expectSuggestion(
      'default.png',
      { id: 'alice.default', category: 'sprite', ext: 'png', needsReview: false },
      ctx,
    );
  });

  it('TC-22: any other image name becomes <sprite>.<slug>', () => {
    expectSuggestion(
      'Big Smile.webp',
      { id: 'alice.big_smile', category: 'sprite', ext: 'webp', needsReview: false },
      ctx,
    );
  });

  it('TC-22: audio files ignore the Sprite context', () => {
    expectSuggestion(
      'theme.mp3',
      { id: 'theme', category: 'bgm', ext: 'mp3', needsReview: false },
      ctx,
    );
    expectSuggestion(
      'voice_hello.ogg',
      { id: 'voice_hello', category: 'voice', ext: 'ogg', needsReview: false },
      ctx,
    );
  });

  it('TC-22: the Sprite context wins over a sprites/<sprite>/ folder path', () => {
    expectSuggestion(
      'happy.png',
      { id: 'alice.happy', category: 'sprite', ext: 'png', needsReview: false },
      { sprite: 'alice', relativePath: 'assets/sprites/bob/happy.png' },
    );
  });
});

describe('TC-33: folder import with relativePath (AC-29)', () => {
  const at = (relativePath: string): AssetImportContext => ({ relativePath });

  it('TC-33: sprites/alice/happy.png suggests alice.happy', () => {
    expectSuggestion(
      'happy.png',
      { id: 'alice.happy', category: 'sprite', ext: 'png', needsReview: false },
      at('assets/sprites/alice/happy.png'),
    );
  });

  it('TC-33: sprites/alice/alice.png suggests alice', () => {
    expectSuggestion(
      'alice.png',
      { id: 'alice', category: 'sprite', ext: 'png', needsReview: false },
      at('assets/sprites/alice/alice.png'),
    );
  });

  it('TC-33: sprites/alice/default.png suggests alice.default', () => {
    expectSuggestion(
      'default.png',
      { id: 'alice.default', category: 'sprite', ext: 'png', needsReview: false },
      at('assets/sprites/alice/default.png'),
    );
  });

  it('TC-33: sprites/alice/alice_happy.png strips the sprite prefix', () => {
    expectSuggestion(
      'alice_happy.png',
      { id: 'alice.happy', category: 'sprite', ext: 'png', needsReview: false },
      at('sprites/alice/alice_happy.png'),
    );
  });

  it('TC-33: the "sprites" folder name is matched case-insensitively', () => {
    expectSuggestion(
      'happy.png',
      { id: 'alice.happy', category: 'sprite', ext: 'png', needsReview: false },
      at('assets/Sprites/alice/happy.png'),
    );
    expectSuggestion(
      'sad.png',
      { id: 'alice.sad', category: 'sprite', ext: 'png', needsReview: false },
      at('SPRITES/alice/sad.png'),
    );
  });

  it('TC-33: backslash separators are accepted', () => {
    expectSuggestion(
      'happy.png',
      { id: 'alice.happy', category: 'sprite', ext: 'png', needsReview: false },
      at('assets\\sprites\\alice\\happy.png'),
    );
  });

  it('TC-33: a file outside sprites/ follows AC-18', () => {
    expectSuggestion(
      'bg_hall.png',
      { id: 'bg_hall', category: 'background', ext: 'png', needsReview: false },
      at('assets/bg/bg_hall.png'),
    );
    expectSuggestion(
      'bob_sad.png',
      { id: 'bob.sad', category: 'sprite', ext: 'png', needsReview: false },
      at('assets/characters/bob/bob_sad.png'),
    );
  });

  it('TC-33: a file directly inside sprites/ (no sprite folder) follows AC-18', () => {
    expectSuggestion(
      'bob_sad.png',
      { id: 'bob.sad', category: 'sprite', ext: 'png', needsReview: false },
      at('assets/sprites/bob_sad.png'),
    );
  });

  it('TC-33: a file nested deeper than sprites/<sprite>/ follows AC-18', () => {
    expectSuggestion(
      'happy.png',
      { id: 'happy', category: 'sprite', ext: 'png', needsReview: false },
      at('assets/sprites/alice/extra/happy.png'),
    );
  });

  it('TC-33: audio files inside sprites/alice/ follow AC-18', () => {
    expectSuggestion(
      'theme.mp3',
      { id: 'theme', category: 'bgm', ext: 'mp3', needsReview: false },
      at('assets/sprites/alice/theme.mp3'),
    );
    expectSuggestion(
      'voice_hi.ogg',
      { id: 'voice_hi', category: 'voice', ext: 'ogg', needsReview: false },
      at('assets/sprites/alice/voice_hi.ogg'),
    );
  });
});

describe('TC-16: accented file names (TASK-beginner-usability, AC-13)', () => {
  const forms = ['NFC', 'NFD'] as const;

  it.each<[string, string, AssetCategory, string, boolean]>([
    ['Nền ga.png', 'nen.ga', 'sprite', 'png', false],
    ['Đêm khuya.mp3', 'dem_khuya', 'bgm', 'mp3', false],
    ['Mẹ.png', 'me', 'sprite', 'png', false],
    ['BG_Sân trường.JPG', 'bg_san_truong', 'background', 'jpg', false],
    // needsReview keeps its meaning: several "_", a DSL keyword, a prefix of the other group.
    ['Ông già vui.png', 'ong.gia_vui', 'sprite', 'png', true],
    ['Shów.png', 'show', 'sprite', 'png', true],
    ['BG_Mưa.mp3', 'bg_mua', 'bgm', 'mp3', true],
  ])('TC-16: %s suggests %s', (fileName, id, category, ext, needsReview) => {
    for (const form of forms) {
      expectSuggestion(fileName.normalize(form), { id, category, ext, needsReview });
    }
  });

  it('TC-16: sprites/Mẹ/Vui vẻ.png suggests me.vui_ve, whatever form the folder and file use', () => {
    for (const folderForm of forms) {
      for (const fileForm of forms) {
        const fileName = 'Vui vẻ.png'.normalize(fileForm);
        expectSuggestion(
          fileName,
          { id: 'me.vui_ve', category: 'sprite', ext: 'png', needsReview: false },
          { relativePath: `assets/sprites/${'Mẹ'.normalize(folderForm)}/${fileName}` },
        );
      }
    }
  });

  it('TC-16: an accented Sprite context is matched against the file name without accents', () => {
    expectSuggestion(
      'Mẹ_vui.png'.normalize('NFD'),
      { id: 'me.vui', category: 'sprite', ext: 'png', needsReview: false },
      { sprite: 'Mẹ'.normalize('NFC') },
    );
  });

  // Values recorded before accents were handled: these must not change.
  it.each<[string, string, boolean]>([
    ['한국.png', 'asset', true],
    ['が.png', 'asset', true],
    ['ガンダム 2.png', '_2', false],
    ['🎮.png', 'asset', true],
    ['🎮 Game.png', 'game', false],
    ['A.B!.png', 'a.b', false],
    ['chapter-1_final.png', 'chapter._1_final', true],
  ])('TC-16: %s still suggests %s', (fileName, id, needsReview) => {
    expectSuggestion(fileName.normalize('NFC'), {
      id,
      category: 'sprite',
      ext: 'png',
      needsReview,
    });
  });
});
