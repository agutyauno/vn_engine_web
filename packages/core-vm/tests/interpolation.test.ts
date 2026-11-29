import { describe, it, expect } from 'vitest';
import { interpolate } from '../src/interpolation';
import * as interp from '../src/interpolation';
import { SandboxEvaluator } from '../src/evaluator';
import { VisualNovelVM } from '../src/vm';
import type { Instruction, DialogueInstruction, ChoiceInstruction } from '@vn-engine/shared-types';

describe('String Interpolation Module (interpolation.ts)', () => {
  const evaluator = new SandboxEvaluator();
  const context = {
    playerName: 'Alice',
    gold: 1500000,
    ratio: 87.654,
    level: 10,
    cost: 500,
  };

  it('thay thế biến đơn giản chính xác', () => {
    const text = 'Chào mừng {playerName} gia nhập!';
    expect(interpolate(text, context, evaluator)).toBe('Chào mừng Alice gia nhập!');
  });

  it('áp dụng bộ lọc :comma cho số tiền lớn', () => {
    const text = 'Bạn có {gold:comma} vàng.';
    expect(interpolate(text, context, evaluator)).toBe('Bạn có 1,500,000 vàng.');
  });

  it('áp dụng các bộ lọc chữ hoa/thường: :upper, :lower, :capitalize', () => {
    expect(interpolate('{playerName:upper}', context, evaluator)).toBe('ALICE');
    expect(interpolate('{playerName:lower}', context, evaluator)).toBe('alice');
    expect(interpolate('{"bob":capitalize}', context, evaluator)).toBe('Bob');
  });

  it('áp dụng bộ lọc :round làm tròn số', () => {
    expect(interpolate('Tỷ lệ: {ratio:round}%', context, evaluator)).toBe('Tỷ lệ: 88%');
  });

  it('sử dụng giá trị dự phòng fallback ?? khi biến không tồn tại hoặc rỗng', () => {
    expect(interpolate('Chào {unknownVar ?? "Khách lạ"}!', context, evaluator)).toBe(
      'Chào Khách lạ!',
    );
    expect(interpolate("Chào {unknownVar ?? 'Bạn mến'}!", context, evaluator)).toBe(
      'Chào Bạn mến!',
    );
  });

  it('giữ nguyên biến nếu không tìm thấy và không có fallback', () => {
    expect(interpolate('Mã: {notFoundCode}', context, evaluator)).toBe('Mã: {notFoundCode}');
  });

  // TC-15: contract mới - `\{` `\}` giữ dạng ký tự đánh dấu, decode ra `{` `}`.
  it('TC-15: bảo toàn ký hiệu ngoặc nhọn escape bằng \\{ và \\} dưới dạng ký tự đánh dấu', () => {
    const text = 'Công thức: \\{a, b, c\\} và biến {playerName}!';
    const result = interpolate(text, context, evaluator);
    expect(result).toBe('Công thức: a, b, c và biến Alice!');
    expect(interp.decodeLiteralBraces(result)).toBe('Công thức: {a, b, c} và biến Alice!');
  });

  it('bỏ qua và bảo toàn nguyên vẹn các thẻ điều khiển Typewriter ({pause:...}, {speed:...}, {color:...})', () => {
    const text =
      '{speed:slow}Khoan đã... {pause:0.5s}{color:#38bdf8}{playerName}{/color}!{speed:normal}';
    const result = interpolate(text, context, evaluator);
    expect(result).toBe(
      '{speed:slow}Khoan đã... {pause:0.5s}{color:#38bdf8}Alice{/color}!{speed:normal}',
    );

    const withSpaces = 'Hi {pause: 1s} {speed: fast}{playerName}{ /color }';
    expect(interpolate(withSpaces, context, evaluator)).toBe(
      'Hi {pause: 1s} {speed: fast}Alice{ /color }',
    );
  });

  it('hỗ trợ biểu thức tính toán an toàn qua Sandbox Evaluator', () => {
    expect(interpolate('Số vàng còn lại: {gold - cost} vàng', context, evaluator)).toBe(
      'Số vàng còn lại: 1499500 vàng',
    );
    expect(interpolate('Cấp độ mới: {level + 1}', context, evaluator)).toBe('Cấp độ mới: 11');
    expect(interpolate('Tổng chi: {cost * 2 : comma}', context, evaluator)).toBe('Tổng chi: 1,000');
  });
});

describe('Literal braces contract (Pha 3)', () => {
  const evaluator = new SandboxEvaluator();
  const L = '';
  const R = '';

  const hasRealBrace = (s: string): boolean => s.includes('{') || s.includes('}');
  const decode = (s: string): string => interp.decodeLiteralBraces(s);

  it('TC-12: export LITERAL_LBRACE/LITERAL_RBRACE và decodeLiteralBraces', () => {
    expect(interp.LITERAL_LBRACE).toBe(L);
    expect(interp.LITERAL_RBRACE).toBe(R);
    expect(typeof interp.decodeLiteralBraces).toBe('function');
    expect(decode(`${L}a${R} ${L}${L}`)).toBe('{a} {{');
    expect(decode('không có gì')).toBe('không có gì');
  });

  it('TC-12: giá trị biến chứa ngoặc nhọn được đánh dấu là chữ', () => {
    const result = interpolate('Chào {name}', { name: '{speed:0.05}Ren' }, evaluator);
    expect(hasRealBrace(result)).toBe(false);
    expect(result).toBe(`Chào ${L}speed:0.05${R}Ren`);
    expect(decode(result)).toBe('Chào {speed:0.05}Ren');
  });

  it('TC-13: fallback viết bằng escape được coi là chữ', () => {
    const result = interpolate('A{x ?? "\\{pause:9\\}"}B', { x: '' }, evaluator);
    expect(hasRealBrace(result)).toBe(false);
    expect(result).toBe(`A${L}pause:9${R}B`);
    expect(decode(result)).toBe('A{pause:9}B');
  });

  it('TC-13: kết quả filter chứa ngoặc nhọn được đánh dấu là chữ', () => {
    const result = interpolate('{n:upper}', { n: '{color:red}' }, evaluator);
    expect(hasRealBrace(result)).toBe(false);
    expect(result).toBe(`${L}COLOR:RED${R}`);
    expect(decode(result)).toBe('{COLOR:RED}');
  });

  it('TC-13: kết quả biểu thức chứa ngoặc nhọn được đánh dấu là chữ (SandboxEvaluator thật)', () => {
    const result = interpolate('Kq: {a + b}', { a: 'x}', b: '{pause:1}' }, evaluator);
    expect(hasRealBrace(result)).toBe(false);
    expect(result).toBe(`Kq: x${R}${L}pause:1${R}`);
    expect(decode(result)).toBe('Kq: x}{pause:1}');
  });

  it('TC-14: escape của tác giả giữ dạng đánh dấu, không thay biến bên trong', () => {
    const result = interpolate('Gõ \\{name\\} và \\{pause:1\\}', { name: 'Ren' }, evaluator);
    expect(hasRealBrace(result)).toBe(false);
    expect(result).toBe(`Gõ ${L}name${R} và ${L}pause:1${R}`);
    expect(decode(result)).toBe('Gõ {name} và {pause:1}');
  });

  it('TC-14: chuỗi chỉ có dấu đóng escape không bị trả sớm nguyên dấu \\', () => {
    const result = interpolate('Đóng bằng \\}', {}, evaluator);
    expect(result).not.toContain('\\');
    expect(result).toBe(`Đóng bằng ${R}`);
    expect(decode(result)).toBe('Đóng bằng }');
  });

  it('TC-15: thẻ typewriter tác giả viết giữ dạng {…} thật, biến được thay', () => {
    const result = interpolate('{pause:1}A{color:red}{name}{/color}', { name: 'Ren' }, evaluator);
    expect(result).toBe('{pause:1}A{color:red}Ren{/color}');
    expect(result).not.toContain(L);
    expect(result).not.toContain(R);
  });

  it('TC-15: filter, fallback và biến không tồn tại hoạt động như trước', () => {
    expect(interpolate('{x:comma}', { x: 1234567 }, evaluator)).toBe('1,234,567');
    expect(interpolate('{x ?? "d"}', {}, evaluator)).toBe('d');
    expect(interpolate('Mã: {missing}', {}, evaluator)).toBe('Mã: {missing}');
  });
});

describe('TC-21: getAvailableChoices nội suy chữ lựa chọn', () => {
  it('TC-21: VM dừng ở CHOICE, getAvailableChoices trả chữ đã nội suy và escape được đánh dấu', () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'main' },
      {
        type: 'ASSIGN',
        variable: 'name',
        value: { type: 'Literal', value: 'Ren' },
        scope: 'global',
      },
      {
        type: 'CHOICE',
        choices: [
          { text: 'Chọn {name}', targetScene: 'a' },
          { text: 'A \\{b\\}', targetScene: 'b' },
        ],
      },
    ];

    const vm = new VisualNovelVM(program);
    const res = vm.runUntilInteractive();
    expect(res.stepResult.type).toBe('SUSPEND_CHOICE');

    const choices = vm.getAvailableChoices();
    expect(choices).toHaveLength(2);
    expect(choices[0]?.text).toBe('Chọn Ren');
    const second = choices[1]?.text ?? '';
    expect(second.includes('{') || second.includes('}')).toBe(false);
    expect(second).toBe('A b');
    expect(interp.decodeLiteralBraces(second)).toBe('A {b}');
  });
});

describe('VNVirtualMachine Interpolation Integration', () => {
  it('nội suy lời thoại DIALOGUE khi chạy VM', () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'main' },
      {
        type: 'ASSIGN',
        variable: 'playerName',
        value: { type: 'Literal', value: 'Khang' },
        scope: 'global',
      },
      {
        type: 'ASSIGN',
        variable: 'gold',
        value: { type: 'Literal', value: 50000 },
        scope: 'global',
      },
      {
        type: 'DIALOGUE',
        character: 'alice',
        text: 'Chào {playerName}, túi đồ có {gold:comma} vàng!',
      },
    ];

    const vm = new VisualNovelVM(program);
    const res = vm.runUntilInteractive();

    expect(res.stepResult.type).toBe('SUSPEND_DIALOGUE');
    const diag = (res.stepResult as { instruction: DialogueInstruction }).instruction;
    expect(diag.text).toBe('Chào Khang, túi đồ có 50,000 vàng!');
  });

  it('nội suy các lựa chọn trong CHOICE', () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'main' },
      { type: 'ASSIGN', variable: 'cost', value: { type: 'Literal', value: 100 }, scope: 'global' },
      {
        type: 'CHOICE',
        choices: [
          { text: 'Mua vé ({cost} vàng)', targetScene: 'buy' },
          { text: 'Đi về', targetScene: 'leave' },
        ],
      },
    ];

    const vm = new VisualNovelVM(program);
    const res = vm.runUntilInteractive();

    expect(res.stepResult.type).toBe('SUSPEND_CHOICE');
    const choiceInstr = (res.stepResult as { instruction: ChoiceInstruction }).instruction;
    expect(choiceInstr.choices[0]?.text).toBe('Mua vé (100 vàng)');
    expect(choiceInstr.choices[1]?.text).toBe('Đi về');
  });

  it('nội suy câu thoại trong getStateCatchUp()', () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'main' },
      {
        type: 'ASSIGN',
        variable: 'hero',
        value: { type: 'Literal', value: 'Arthur' },
        scope: 'global',
      },
      { type: 'DIALOGUE', character: 'narrator', text: 'Hiệp sĩ {hero} xuất hiện.' },
    ];

    const vm = new VisualNovelVM(program);
    vm.runUntilInteractive();

    const catchUp = vm.getStateCatchUp();
    expect(catchUp.currentDialogue?.text).toBe('Hiệp sĩ Arthur xuất hiện.');
  });
});
