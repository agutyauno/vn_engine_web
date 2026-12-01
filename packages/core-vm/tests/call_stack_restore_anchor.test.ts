import { describe, it, expect, vi } from 'vitest';
import { VisualNovelVM } from '../src/vm';
import type {
  Instruction,
  SaveFileData,
  DialogueInstruction,
  StepResult,
} from '@vn-engine/shared-types';

interface CallStackAnchor {
  callSiteType: 'CALL' | 'CHOICE';
  callSiteIndex: number;
  offset: number;
}

type SaveFileDataWithAnchors = SaveFileData & {
  callStackAnchors?: CallStackAnchor[];
};

function suspendedDialogue(result: StepResult): DialogueInstruction {
  if (result.type !== 'SUSPEND_DIALOGUE' || result.instruction.type !== 'DIALOGUE') {
    throw new Error(`Expected SUSPEND_DIALOGUE with a DIALOGUE instruction, got ${result.type}`);
  }
  return result.instruction;
}

function createBasicCallProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'main' },
    { type: 'DIALOGUE', character: 'a', text: 'M1' },
    { type: 'CALL', targetScene: 'sub' },
    { type: 'DIALOGUE', character: 'a', text: 'after call' },
    { type: 'SCENE', name: 'sub' },
    { type: 'DIALOGUE', character: 'b', text: 'S1' },
    { type: 'RETURN' },
  ];
}

describe('CallStack Restore Anchoring', () => {
  it('CS-01: tái neo frame.ip khi chèn thêm thoại vào đầu scene gọi trước CALL', () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const programA = createBasicCallProgram();
      const vmA = new VisualNovelVM(programA);

      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('M1');
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('S1');
      expect(vmA.getState().callStack).toHaveLength(1);

      const saveJson = vmA.serialize();

      const programB: Instruction[] = [
        { type: 'SCENE', name: 'main' },
        { type: 'DIALOGUE', character: 'a', text: 'M0a' },
        { type: 'DIALOGUE', character: 'a', text: 'M0b' },
        { type: 'DIALOGUE', character: 'a', text: 'M1' },
        { type: 'CALL', targetScene: 'sub' },
        { type: 'DIALOGUE', character: 'a', text: 'after call' },
        { type: 'SCENE', name: 'sub' },
        { type: 'DIALOGUE', character: 'b', text: 'S1' },
        { type: 'RETURN' },
      ];

      const vmB = new VisualNovelVM(programB);
      vmB.restore(saveJson);

      const next = vmB.runUntilInteractive();
      expect(suspendedDialogue(next.stepResult).text).toBe('after call');
    } finally {
      consoleWarnSpy.mockRestore();
    }
  });

  it('CS-02: tái neo frame.ip khi chèn thêm lệnh vào scene intro đứng trước scene gọi', () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const programA: Instruction[] = [
        { type: 'SCENE', name: 'intro' },
        { type: 'DIALOGUE', character: 'narrator', text: 'Intro 1' },
        ...createBasicCallProgram(),
      ];

      const vmA = new VisualNovelVM(programA);
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('Intro 1');
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('M1');
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('S1');

      const saveJson = vmA.serialize();

      const programB: Instruction[] = [
        { type: 'SCENE', name: 'intro' },
        { type: 'DIALOGUE', character: 'narrator', text: 'Intro 1' },
        { type: 'DIALOGUE', character: 'narrator', text: 'Intro 2' },
        { type: 'DIALOGUE', character: 'narrator', text: 'Intro 3' },
        ...createBasicCallProgram(),
      ];

      const vmB = new VisualNovelVM(programB);
      vmB.restore(saveJson);

      const next = vmB.runUntilInteractive();
      expect(suspendedDialogue(next.stepResult).text).toBe('after call');
    } finally {
      consoleWarnSpy.mockRestore();
    }
  });

  it('CS-03: serialize() ghi callStackAnchors đúng callSiteType, callSiteIndex và offset tương đối theo SCENE', () => {
    const programA: Instruction[] = [
      { type: 'SCENE', name: 'intro' }, // idx 0
      { type: 'DIALOGUE', character: 'narrator', text: 'Intro' }, // idx 1
      { type: 'SCENE', name: 'main' }, // idx 2
      { type: 'DIALOGUE', character: 'a', text: 'M1' }, // idx 3
      { type: 'CALL', targetScene: 'sub' }, // idx 4 -> frame.ip = 5, offset = 5 - 2 = 3
      { type: 'DIALOGUE', character: 'a', text: 'after call' }, // idx 5
      { type: 'SCENE', name: 'sub' }, // idx 6
      { type: 'DIALOGUE', character: 'b', text: 'S1' }, // idx 7
      { type: 'RETURN' }, // idx 8
    ];

    const vmA = new VisualNovelVM(programA);
    expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('Intro');
    expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('M1');
    expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('S1');

    const parsed = JSON.parse(vmA.serialize()) as SaveFileDataWithAnchors;
    expect(parsed.callStackAnchors).toHaveLength(1);
    expect(parsed.callStackAnchors).toEqual([
      {
        callSiteType: 'CALL',
        callSiteIndex: 0,
        offset: 3,
      },
    ]);
  });

  it('CS-04: tái neo đúng lệnh gọi thứ hai khi cùng scene có hai lệnh CALL tới cùng scene con', () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const programA: Instruction[] = [
        { type: 'SCENE', name: 'main' },
        { type: 'CALL', targetScene: 'sub' },
        { type: 'DIALOGUE', character: 'a', text: 'between' },
        { type: 'CALL', targetScene: 'sub' },
        { type: 'DIALOGUE', character: 'a', text: 'after second call' },
        { type: 'SCENE', name: 'sub' },
        { type: 'DIALOGUE', character: 'b', text: 'S1' },
        { type: 'RETURN' },
      ];

      const vmA = new VisualNovelVM(programA);
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('S1');
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('between');
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('S1');
      expect(vmA.getState().callStack).toHaveLength(1);

      const saveJson = vmA.serialize();

      const programB: Instruction[] = [
        { type: 'SCENE', name: 'main' },
        { type: 'DIALOGUE', character: 'a', text: 'M0a' },
        { type: 'DIALOGUE', character: 'a', text: 'M0b' },
        { type: 'CALL', targetScene: 'sub' },
        { type: 'DIALOGUE', character: 'a', text: 'between' },
        { type: 'CALL', targetScene: 'sub' },
        { type: 'DIALOGUE', character: 'a', text: 'after second call' },
        { type: 'SCENE', name: 'sub' },
        { type: 'DIALOGUE', character: 'b', text: 'S1' },
        { type: 'RETURN' },
      ];

      const vmB = new VisualNovelVM(programB);
      vmB.restore(saveJson);

      const next = vmB.runUntilInteractive();
      expect(suspendedDialogue(next.stepResult).text).toBe('after second call');
    } finally {
      consoleWarnSpy.mockRestore();
    }
  });

  it('CS-05: tái neo frame tạo từ CHOICE action: call và ghi callSiteType: CHOICE', () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const programA: Instruction[] = [
        { type: 'SCENE', name: 'main' },
        { type: 'DIALOGUE', character: 'a', text: 'M1' },
        {
          type: 'CHOICE',
          choices: [{ text: 'Vào sub', targetScene: 'sub', action: 'call' }],
        },
        { type: 'DIALOGUE', character: 'a', text: 'after choice' },
        { type: 'SCENE', name: 'sub' },
        { type: 'DIALOGUE', character: 'b', text: 'S1' },
        { type: 'RETURN' },
      ];

      const vmA = new VisualNovelVM(programA);
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('M1');
      expect(vmA.runUntilInteractive().stepResult.type).toBe('SUSPEND_CHOICE');

      vmA.choose(0);
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('S1');
      expect(vmA.getState().callStack).toHaveLength(1);

      const saveJson = vmA.serialize();
      const parsed = JSON.parse(saveJson) as SaveFileDataWithAnchors;
      expect(parsed.callStackAnchors).toEqual([
        {
          callSiteType: 'CHOICE',
          callSiteIndex: 0,
          offset: 3,
        },
      ]);

      const programB: Instruction[] = [
        { type: 'SCENE', name: 'main' },
        { type: 'DIALOGUE', character: 'a', text: 'M0a' },
        { type: 'DIALOGUE', character: 'a', text: 'M0b' },
        { type: 'DIALOGUE', character: 'a', text: 'M1' },
        {
          type: 'CHOICE',
          choices: [{ text: 'Vào sub', targetScene: 'sub', action: 'call' }],
        },
        { type: 'DIALOGUE', character: 'a', text: 'after choice' },
        { type: 'SCENE', name: 'sub' },
        { type: 'DIALOGUE', character: 'b', text: 'S1' },
        { type: 'RETURN' },
      ];

      const vmB = new VisualNovelVM(programB);
      vmB.restore(saveJson);

      const next = vmB.runUntilInteractive();
      expect(suspendedDialogue(next.stepResult).text).toBe('after choice');
    } finally {
      consoleWarnSpy.mockRestore();
    }
  });

  it('CS-06: khi lệnh CALL bị xoá khỏi scene gọi nhưng scene vẫn còn thì fallback offset và kẹp trong phạm vi scene', () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const programA: Instruction[] = [
        { type: 'SCENE', name: 'main' }, // idx 0
        { type: 'DIALOGUE', character: 'a', text: 'M1' }, // idx 1
        { type: 'DIALOGUE', character: 'a', text: 'M2' }, // idx 2
        { type: 'CALL', targetScene: 'sub' }, // idx 3 -> frame.ip = 4
        { type: 'DIALOGUE', character: 'a', text: 'after call' }, // idx 4
        { type: 'SCENE', name: 'sub' }, // idx 5
        { type: 'DIALOGUE', character: 'b', text: 'S1' }, // idx 6
        { type: 'RETURN' }, // idx 7
      ];

      const vmA = new VisualNovelVM(programA);
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('M1');
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('M2');
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('S1');
      expect(vmA.getState().callStack[0]?.ip).toBe(4);

      const saveJson = vmA.serialize();

      // Rút ngắn main sao cho không còn CALL và SCENE sub nằm ở idx 2 (< ip cũ = 4)
      const programB: Instruction[] = [
        { type: 'SCENE', name: 'main' }, // idx 0
        { type: 'DIALOGUE', character: 'a', text: 'M1' }, // idx 1
        { type: 'SCENE', name: 'sub' }, // idx 2
        { type: 'DIALOGUE', character: 'b', text: 'S1' }, // idx 3
        { type: 'RETURN' }, // idx 4
      ];

      const mainIdx = programB.findIndex(i => i.type === 'SCENE' && i.name === 'main');
      const nextSceneIdx = programB.findIndex(
        (instr, idx) => idx > mainIdx && instr.type === 'SCENE',
      );

      const vmB = new VisualNovelVM(programB);
      expect(() => vmB.restore(saveJson)).not.toThrow();

      const restoredIp = vmB.getState().callStack[0]?.ip;
      expect(restoredIp).toBeGreaterThanOrEqual(mainIdx);
      expect(restoredIp).toBeLessThanOrEqual(nextSceneIdx);
    } finally {
      consoleWarnSpy.mockRestore();
    }
  });

  it('CS-07: save cũ không có callStackAnchors vẫn restore và quay về after call như hiện nay', () => {
    const programA = createBasicCallProgram();
    const vmA = new VisualNovelVM(programA);

    expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('M1');
    expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('S1');

    const parsed = JSON.parse(vmA.serialize()) as SaveFileDataWithAnchors;
    delete parsed.callStackAnchors;
    const legacyJson = JSON.stringify(parsed);

    const vmRestored = new VisualNovelVM(programA);
    vmRestored.restore(legacyJson);

    const next = vmRestored.runUntilInteractive();
    expect(suspendedDialogue(next.stepResult).text).toBe('after call');
  });

  it('CS-08: khi scene gọi bị xoá khỏi kịch bản mới thì restore không ném lỗi và giữ nguyên ip cũ', () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const programA = createBasicCallProgram();
      const vmA = new VisualNovelVM(programA);

      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('M1');
      expect(suspendedDialogue(vmA.runUntilInteractive().stepResult).text).toBe('S1');

      const savedCallerIp = vmA.getState().callStack[0]?.ip;
      expect(savedCallerIp).toBe(3);

      const saveJson = vmA.serialize();

      const programB: Instruction[] = [
        { type: 'SCENE', name: 'sub' },
        { type: 'DIALOGUE', character: 'b', text: 'S1' },
        { type: 'RETURN' },
      ];

      const vmB = new VisualNovelVM(programB);
      expect(() => vmB.restore(saveJson)).not.toThrow();
      expect(vmB.getState().callStack[0]?.ip).toBe(savedCallerIp);
    } finally {
      consoleWarnSpy.mockRestore();
    }
  });
});
