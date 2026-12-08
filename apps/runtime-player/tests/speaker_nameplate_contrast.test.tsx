// TASK-player-ui-redesign Pha 4, AC-30 / TC-46: kernel không còn gán màu tên mặc định (#ffffff).
// Khung tên không có màu inline thì dùng chữ --pf-ink trên nền panel sáng (token --pf-*);
// có màu nhân vật thì vẫn gán inline như cũ.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/preact';
import { SpeakerNameplate } from '../src/ui/components/SpeakerNameplate';

const css = readFileSync(resolve(__dirname, '../src/wireframe.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
);

/** Bodies of every rule whose whole selector is exactly `selector`. */
function ruleBodies(selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|[};])\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g');
  return Array.from(css.matchAll(re), m => m[1] ?? '');
}

/** Last value declared for `prop` (e.g. `background`, `color`) across the rule bodies. */
function declaredValue(bodies: string[], prop: RegExp): string | undefined {
  let value: string | undefined;
  for (const body of bodies) {
    for (const decl of body.split(';')) {
      const idx = decl.indexOf(':');
      if (idx < 0) continue;
      if (prop.test(decl.slice(0, idx).trim())) value = decl.slice(idx + 1).trim();
    }
  }
  return value;
}

describe('TC-46: SpeakerNameplate colors without a kernel default speaker color (AC-30)', () => {
  afterEach(() => {
    cleanup();
  });

  const bodies = ruleBodies('.speaker-nameplate');
  const background = declaredValue(bodies, /^background(-color)?$/);
  const textColor = declaredValue(bodies, /^color$/);

  it('TC-46: defines a .speaker-nameplate rule with a background and a text color', () => {
    expect(bodies.length).toBeGreaterThan(0);
    expect(background).toBeDefined();
    expect(textColor).toBeDefined();
  });

  it('TC-46: .speaker-nameplate text color is var(--pf-ink)', () => {
    expect(textColor?.replace(/\s+/g, '')).toBe('var(--pf-ink)');
  });

  it('TC-46: .speaker-nameplate background is a --pf-* token (light panel), not a fixed color', () => {
    expect(background).toMatch(/^var\(\s*--pf-[\w-]+/);
  });

  it('TC-46: renders no inline text color when the speaker has no color', () => {
    const { container } = render(<SpeakerNameplate speakerName="Bob" />);
    const nameplate = container.querySelector<HTMLElement>('#speaker-nameplate');
    expect(nameplate).not.toBeNull();
    expect(nameplate!.textContent).toBe('Bob');
    expect(nameplate!.style.color).toBe('');
  });

  it('TC-46: renders no inline text color when speakerColorHex is explicitly undefined', () => {
    const { container } = render(
      <SpeakerNameplate speakerName="Bob" speakerColorHex={undefined} />,
    );
    const nameplate = container.querySelector<HTMLElement>('#speaker-nameplate');
    expect(nameplate).not.toBeNull();
    expect(nameplate!.style.color).toBe('');
  });

  it('TC-46: still applies a custom speaker color inline', () => {
    const { container } = render(
      <SpeakerNameplate speakerName="Alice" speakerColorHex="#38bdf8" />,
    );
    const nameplate = container.querySelector<HTMLElement>('#speaker-nameplate');
    expect(nameplate).not.toBeNull();
    expect(nameplate!.style.color).toBe('rgb(56, 189, 248)');
    expect(nameplate!.style.borderColor).toBe('rgb(56, 189, 248)');
  });
});
