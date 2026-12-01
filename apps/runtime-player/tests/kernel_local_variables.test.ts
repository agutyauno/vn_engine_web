import { describe, it, expect } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';

describe('VNRuntimeKernel.getLocalVariables', () => {
  it('WL-02: returns a defensive copy of VM localVariables after local ASSIGN before dialogue', async () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'intro' },
      {
        type: 'ASSIGN',
        variable: 'mood',
        value: { type: 'Literal', value: 1 },
        scope: 'local',
      },
      { type: 'DIALOGUE', character: 'alice', text: 'Hello!' },
    ];

    const kernel = new VNRuntimeKernel(program);
    await kernel.startNewGame();

    const locals = kernel.getLocalVariables();
    expect(locals).toEqual({ mood: 1 });

    locals.mood = 999;
    locals.extra = 'mutated';
    expect(kernel.getLocalVariables()).toEqual({ mood: 1 });
  });
});
