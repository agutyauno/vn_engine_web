import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, expectTypeOf } from 'vitest';
import {
  PUBLISHED_BUNDLE_FORMAT_VERSION,
  type PublishedGameBundle,
  type ProjectTitleSettings,
  type ProjectDisplaySettings,
  type ProjectGameplaySettings,
  type Instruction,
  type AssetRef,
} from '../src';

describe('PublishedGameBundle contract', () => {
  it('PUBLISHED_BUNDLE_FORMAT_VERSION equals 1', () => {
    expect(PUBLISHED_BUNDLE_FORMAT_VERSION).toBe(1);
    expectTypeOf(PUBLISHED_BUNDLE_FORMAT_VERSION).toEqualTypeOf<1>();
  });

  it('TC-00: PublishedGameBundle has exactly the expected fields and types', () => {
    expectTypeOf<PublishedGameBundle>().toEqualTypeOf<{
      formatVersion: 1;
      projectId: string;
      title: string;
      titleSettings?: ProjectTitleSettings;
      entryScene?: string;
      displaySettings?: ProjectDisplaySettings;
      gameplaySettings?: ProjectGameplaySettings;
      author?: string;
      gameVersion?: string;
      program: Instruction[];
      assets: AssetRef[];
      publishedAt: number;
    }>();

    expectTypeOf<PublishedGameBundle['formatVersion']>().toEqualTypeOf<1>();
    expectTypeOf<PublishedGameBundle['projectId']>().toEqualTypeOf<string>();
    expectTypeOf<PublishedGameBundle['title']>().toEqualTypeOf<string>();
    expectTypeOf<PublishedGameBundle['titleSettings']>().toEqualTypeOf<
      ProjectTitleSettings | undefined
    >();
    expectTypeOf<PublishedGameBundle['entryScene']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<PublishedGameBundle['displaySettings']>().toEqualTypeOf<
      ProjectDisplaySettings | undefined
    >();
    expectTypeOf<PublishedGameBundle['gameplaySettings']>().toEqualTypeOf<
      ProjectGameplaySettings | undefined
    >();
    expectTypeOf<PublishedGameBundle['author']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<PublishedGameBundle['gameVersion']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<PublishedGameBundle['program']>().toEqualTypeOf<Instruction[]>();
    expectTypeOf<PublishedGameBundle['assets']>().toEqualTypeOf<AssetRef[]>();
    expectTypeOf<PublishedGameBundle['publishedAt']>().toEqualTypeOf<number>();
  });

  it('a valid full bundle literal round-trips through JSON without changes', () => {
    const fullBundle: PublishedGameBundle = {
      formatVersion: 1,
      projectId: 'proj_alpha_001',
      title: 'Echoes of the Void',
      titleSettings: {
        backgroundAssetId: 'asset_bg_main',
        logoAssetId: 'asset_logo_title',
        bgmAssetId: 'asset_bgm_theme',
      },
      entryScene: 'scene_intro',
      program: [
        {
          type: 'SCENE',
          name: 'scene_intro',
        },
        {
          type: 'DIALOGUE',
          character: 'Narrator',
          text: 'The journey begins.',
        },
      ],
      assets: [
        {
          id: 'asset_bg_main',
          category: 'background',
          ext: 'png',
          storageUrl: 'assets/main_menu_bg.png',
          sizeBytes: 1048576,
        },
        {
          id: 'asset_bgm_theme',
          category: 'bgm',
          ext: 'mp3',
          storageUrl: 'assets/main_theme.mp3',
          sizeBytes: 3145728,
        },
      ],
      publishedAt: 1774345200000,
    };

    expect(JSON.parse(JSON.stringify(fullBundle))).toEqual(fullBundle);
  });

  it('a minimal bundle literal (without optional fields) round-trips through JSON', () => {
    const minimalBundle: PublishedGameBundle = {
      formatVersion: 1,
      projectId: 'proj_min_002',
      title: 'Minimal Project',
      program: [],
      assets: [],
      publishedAt: 1774345200000,
    };

    expect(minimalBundle.titleSettings).toBeUndefined();
    expect(minimalBundle.entryScene).toBeUndefined();
    expect(JSON.parse(JSON.stringify(minimalBundle))).toEqual(minimalBundle);
  });

  it('TC-00: bundle with author and gameVersion is assignable and round-trips through JSON; both stay optional', () => {
    const credited: PublishedGameBundle = {
      formatVersion: 1,
      projectId: 'proj_credits_003',
      title: 'Credited Project',
      author: 'Jane Writer',
      gameVersion: '1.2.0',
      program: [],
      assets: [],
      publishedAt: 1774345200000,
    };

    const roundTripped = JSON.parse(JSON.stringify(credited)) as PublishedGameBundle;
    expect(roundTripped).toEqual(credited);
    expect(roundTripped.author).toBe('Jane Writer');
    expect(roundTripped.gameVersion).toBe('1.2.0');

    const uncredited: PublishedGameBundle = {
      formatVersion: 1,
      projectId: 'proj_credits_004',
      title: 'Uncredited Project',
      program: [],
      assets: [],
      publishedAt: 1774345200000,
    };
    expect(uncredited.author).toBeUndefined();
    expect(uncredited.gameVersion).toBeUndefined();
    expect(JSON.parse(JSON.stringify(uncredited))).toEqual(uncredited);
  });

  it('TC-00: README lists author and gameVersion', () => {
    const readme = readFileSync(resolve(__dirname, '../src/README.md'), 'utf8');
    const bundleLine = readme.split(/\r?\n/).find(line => line.includes('`PublishedGameBundle`'));

    expect(bundleLine).toBeDefined();
    expect(bundleLine).toContain('`author?`');
    expect(bundleLine).toContain('`gameVersion?`');
  });
});
