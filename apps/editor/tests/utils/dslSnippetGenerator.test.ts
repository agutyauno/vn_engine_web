// TASK-asset-identity AC-13: đoạn chèn DSL sinh theo category và id của asset.
import { describe, it, expect } from 'vitest';
import { generateDslSnippet } from '../../src/core/utils/dslSnippetGenerator';

describe('generateDslSnippet (AC-13)', () => {
  it('TC-17: background asset gives "background <id>"', () => {
    expect(generateDslSnippet({ id: 'bg_forest', category: 'background' })).toBe(
      'background bg_forest',
    );
  });

  it('TC-17: default sprite gives "show <character>"', () => {
    expect(generateDslSnippet({ id: 'alice', category: 'sprite' })).toBe('show alice');
  });

  it('TC-17: sprite expression gives "show <character>.<expression>"', () => {
    expect(generateDslSnippet({ id: 'alice.happy', category: 'sprite' })).toBe('show alice.happy');
  });

  it('TC-17: bgm asset gives "play music <id>" without quotes', () => {
    expect(generateDslSnippet({ id: 'bgm_theme', category: 'bgm' })).toBe('play music bgm_theme');
  });

  it('TC-17: sfx asset gives "play sound <id>" without quotes', () => {
    expect(generateDslSnippet({ id: 'sfx_door', category: 'sfx' })).toBe('play sound sfx_door');
  });

  it('TC-17: voice asset gives "play voice <id>" without quotes', () => {
    expect(generateDslSnippet({ id: 'voice_alice_01', category: 'voice' })).toBe(
      'play voice voice_alice_01',
    );
  });

  it('TC-17: ui asset has no snippet', () => {
    expect(generateDslSnippet({ id: 'ui_button', category: 'ui' })).toBeNull();
  });

  it('TC-17: snippets never contain quotes', () => {
    const snippets = [
      generateDslSnippet({ id: 'bg_room', category: 'background' }),
      generateDslSnippet({ id: 'alice.sad', category: 'sprite' }),
      generateDslSnippet({ id: 'theme', category: 'bgm' }),
      generateDslSnippet({ id: 'click', category: 'sfx' }),
      generateDslSnippet({ id: 'hello', category: 'voice' }),
    ];
    for (const snippet of snippets) {
      expect(snippet).not.toBeNull();
      expect(snippet).not.toMatch(/["']/);
    }
  });
});
