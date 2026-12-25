/** Câu hỏi xác nhận khi công bố, nêu mọi hệ quả. Hàm thuần để cùng hệ quả luôn ra cùng câu chữ. */
import { formatDate } from "@/domain";

export interface PublishEffects {
  name: string;
  effectiveFrom: string;
  today: string;
  /** Mỗi phân công còn tiết chưa xếp là một dòng. */
  unplaced: string[];
  /** Mỗi phân công kết thúc giữa thời gian áp dụng là một dòng. */
  ending: string[];
  /** Tên các bản đã công bố cùng ngày hiệu lực. */
  replaced: string[];
  movedSubstitutions: number;
  /** Lượt dạy thay không còn tiết tương ứng, sẽ bị xóa. */
  droppedSubstitutions: string[];
  /** Lượt dạy thay được giữ nhưng người dạy thay nay có tiết của mình cùng giờ. */
  clashingSubstitutions: string[];
  dutyConflicts: string[];
}

const MAX_UNPLACED_LINES = 10;

const list = (items: readonly string[]) => items.map((item) => `- ${item}`);

export function publishQuestion(effects: PublishEffects): string {
  const { effectiveFrom, unplaced, replaced } = effects;
  const from = formatDate(effectiveFrom);
  const paragraphs: string[][] = [
    [`Công bố "${effects.name}", áp dụng từ ${from}? Giáo viên sẽ thấy bản này.`],
  ];
  if (effectiveFrom < effects.today) {
    paragraphs.push([`Ngày hiệu lực đã qua, nên lịch dạy từ ${from} đến nay cũng đổi theo bản mới.`]);
  }
  if (replaced.length > 0) {
    const names = replaced.map((name) => `"${name}"`).join(", ");
    paragraphs.push([`Đã có ${names} áp dụng cùng ngày. Bản mới sẽ thay thế.`]);
  }
  if (unplaced.length > 0) {
    const hidden = unplaced.length - MAX_UNPLACED_LINES;
    paragraphs.push([
      "Còn tiết chưa xếp:",
      ...list(unplaced.slice(0, MAX_UNPLACED_LINES)),
      ...(hidden > 0 ? [`và ${hidden} phân công khác.`] : []),
    ]);
  }
  if (effects.ending.length > 0) {
    paragraphs.push([
      `${effects.ending.length} phân công kết thúc giữa thời gian áp dụng, cần công bố bản mới khi đó:`,
      ...list(effects.ending),
    ]);
  }
  if (effects.droppedSubstitutions.length > 0) {
    paragraphs.push([
      `${effects.droppedSubstitutions.length} lượt dạy thay không còn tiết tương ứng trong bản mới nên SẼ BỊ XÓA:`,
      ...list(effects.droppedSubstitutions),
    ]);
  }
  if (effects.movedSubstitutions > 0) {
    paragraphs.push([`${effects.movedSubstitutions} lượt dạy thay được giữ và chuyển sang bản mới.`]);
  }
  if (effects.clashingSubstitutions.length > 0) {
    paragraphs.push([
      "Người dạy thay bị trùng tiết của chính mình trong bản mới, cần xếp lại ở trang Dạy thay:",
      ...list(effects.clashingSubstitutions),
    ]);
  }
  if (effects.dutyConflicts.length > 0) {
    paragraphs.push([
      `${effects.dutyConflicts.length} ca trực bán trú bị trùng giờ dạy trong bản mới, cần xếp lại ở trang Lịch trực:`,
      ...list(effects.dutyConflicts),
    ]);
  }
  return paragraphs.map((lines) => lines.join("\n")).join("\n\n");
}
