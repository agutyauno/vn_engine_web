/**
 * Bỏ dấu bằng cách tách NFD, bỏ U+0300–U+036F, đổi đ/Đ thành d/D rồi ghép lại NFC
 * để chữ Hàn, Nhật không bị tách thành nhiều ký tự.
 */
export function removeDiacritics(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFC');
}
