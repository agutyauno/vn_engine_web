// ============================================================================
// TASK-preview-reload-and-save-backlog, Pha 3: hai hàm hỗ trợ hot reload của VM (TC-15b; AC-09, AC-10).
// Kịch bản: VM cũ chạy tới một vị trí, serialize(); VM mới (kịch bản đã sửa) restore() trạng thái đó,
// rồi gọi hàm hỗ trợ. Hai hàm chưa có trên VisualNovelVM: gọi qua kiểu mở rộng cục bộ `VmWithHelpers`
// để test typecheck được trước khi source có chúng.
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VisualNovelVM } from '../src/vm';

type VmWithHelpers = VisualNovelVM & {
  mergeMissingPreambleVariables?: () => void;
  refreshCurrentDialogueFromProgram?: () => void;
};

function dlg(text: string, speaker: string | null = null): Instruction {
  return { type: 'DIALOGUE', character: speaker, speaker, text };
}

function assignGlobal(variable: string, value: string | number | boolean): Instruction {
  return { type: 'ASSIGN', variable, value: { type: 'Literal', value }, scope: 'global' };
}

/** Chạy tới điểm dừng tương tác thứ `count` và trả về chuỗi trạng thái serialize. */
function playAndSerialize(program: Instruction[], count: number, gold?: number): string {
  const vm = new VisualNovelVM(program);
  for (let i = 0; i < count; i++) {
    vm.runUntilInteractive();
  }
  if (gold !== undefined) {
    vm.setVariable('gold', gold, 'global');
  }
  return vm.serialize();
}

function restoreInto(program: Instruction[], json: string): VmWithHelpers {
  const vm: VmWithHelpers = new VisualNovelVM(program);
  vm.restore(json);
  return vm;
}

describe('VisualNovelVM hot-reload helpers (TASK-preview-reload-and-save-backlog, Pha 3)', () => {
  beforeEach(() => {
    // restore() ghi console.warn khi hash kịch bản đổi; tắt để log test gọn.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('TC-15b: mergeMissingPreambleVariables (AC-10)', () => {
    const oldProgram: Instruction[] = [
      assignGlobal('gold', 10),
      { type: 'SCENE', name: 's1' },
      dlg('A'),
      dlg('B'),
      { type: 'HALT' },
    ];

    const newProgram: Instruction[] = [
      assignGlobal('gold', 20),
      assignGlobal('newVar', 7),
      assignGlobal('title', 'hero'),
      { type: 'SCENE', name: 's1' },
      dlg('A'),
      assignGlobal('inScene', 1),
      dlg('B'),
      { type: 'HALT' },
    ];

    it('TC-15b: adds preamble globals missing from the restored state with their initial value', () => {
      const vm = restoreInto(newProgram, playAndSerialize(oldProgram, 2, 99));
      // restore() lấy biến từ trạng thái đã lưu: biến preamble mới chưa có.
      expect(vm.getState().variables.newVar).toBeUndefined();

      expect(typeof vm.mergeMissingPreambleVariables).toBe('function');
      vm.mergeMissingPreambleVariables?.();

      const vars = vm.getState().variables;
      expect(vars.newVar).toBe(7);
      expect(vars.title).toBe('hero');
    });

    it('TC-15b: does not overwrite variables that already exist in the restored state', () => {
      const vm = restoreInto(newProgram, playAndSerialize(oldProgram, 2, 99));

      expect(typeof vm.mergeMissingPreambleVariables).toBe('function');
      vm.mergeMissingPreambleVariables?.();

      // Preamble mới khởi tạo gold = 20, nhưng lượt đang chơi có gold = 99.
      expect(vm.getState().variables.gold).toBe(99);
    });

    it('TC-15b: only considers the preamble (assignments inside a scene are not added), and keeps the position', () => {
      const vm = restoreInto(newProgram, playAndSerialize(oldProgram, 2, 99));
      const before = vm.getState();

      expect(typeof vm.mergeMissingPreambleVariables).toBe('function');
      vm.mergeMissingPreambleVariables?.();

      const after = vm.getState();
      expect(after.variables.inScene).toBeUndefined();
      expect(after.instructionPointer).toBe(before.instructionPointer);
      expect(after.activeExecutingPc).toBe(before.activeExecutingPc);
      expect(after.currentScene).toBe('s1');
    });
  });

  describe('TC-15b: refreshCurrentDialogueFromProgram (AC-09)', () => {
    it('TC-15b: replaces currentDialogue with the DIALOGUE at getActiveExecutingPc() in the new program', () => {
      const oldProgram: Instruction[] = [
        assignGlobal('gold', 10),
        { type: 'SCENE', name: 's1' },
        dlg('A'),
        dlg('B', 'Alice'),
        dlg('C'),
        { type: 'HALT' },
      ];
      const newProgram: Instruction[] = [
        assignGlobal('gold', 10),
        { type: 'SCENE', name: 's1' },
        dlg('A'),
        dlg('B edited {gold}', 'Alicia'),
        dlg('C'),
        { type: 'HALT' },
      ];

      const vm = restoreInto(newProgram, playAndSerialize(oldProgram, 2, 99));
      // Trạng thái giữ lại còn câu thoại của kịch bản cũ.
      expect(vm.getStateCatchUp().currentDialogue?.text).toBe('B');
      expect(newProgram[vm.getActiveExecutingPc()]?.type).toBe('DIALOGUE');

      expect(typeof vm.refreshCurrentDialogueFromProgram).toBe('function');
      vm.refreshCurrentDialogueFromProgram?.();

      expect(vm.getState().currentDialogue?.text).toBe('B edited {gold}');
      expect(vm.getState().currentDialogue?.speaker).toBe('Alicia');
      // getStateCatchUp nội suy theo biến của lượt đang chơi.
      expect(vm.getStateCatchUp().currentDialogue?.text).toBe('B edited 99');
    });

    it('TC-15b: leaves currentDialogue unchanged when the active instruction is not a DIALOGUE (CHOICE)', () => {
      const oldProgram: Instruction[] = [
        { type: 'SCENE', name: 's1' },
        dlg('Before choice'),
        {
          type: 'CHOICE',
          choices: [
            { text: 'Left', targetScene: 'left' },
            { text: 'Right', targetScene: 'right' },
          ],
        },
        { type: 'SCENE', name: 'left' },
        dlg('Left'),
        { type: 'HALT' },
        { type: 'SCENE', name: 'right' },
        dlg('Right'),
        { type: 'HALT' },
      ];
      const newProgram: Instruction[] = oldProgram.map(instr =>
        instr.type === 'DIALOGUE' && instr.text === 'Before choice'
          ? dlg('Before choice edited')
          : instr.type === 'CHOICE'
            ? {
                ...instr,
                choices: instr.choices.map(c => ({ ...c, text: `${c.text} edited` })),
              }
            : instr,
      );

      const vm = restoreInto(newProgram, playAndSerialize(oldProgram, 2));
      expect(newProgram[vm.getActiveExecutingPc()]?.type).toBe('CHOICE');
      const before = vm.getState().currentDialogue;
      expect(before?.text).toBe('Before choice');

      expect(typeof vm.refreshCurrentDialogueFromProgram).toBe('function');
      vm.refreshCurrentDialogueFromProgram?.();

      expect(vm.getState().currentDialogue).toEqual(before);
      expect(vm.getState().instructionPointer).toBe(2);
    });
  });
});
