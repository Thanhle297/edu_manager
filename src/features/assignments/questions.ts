/** Câu hỏi xác nhận của trang Phân công. Hàm thuần để cùng hệ quả luôn ra cùng câu chữ. */
import { formatDate, formatPeriods, slotsNeeded, type TimetableVersion } from "@/domain";
import type { AffectedVersion, ReplacementDraft } from "@/features/timetable/replacement";
import type { CopyPlan } from "./rules";

export interface SlotCount {
  name: string;
  status: TimetableVersion["status"];
  effectiveFrom: string;
  periods: number;
}

export const versionLine = ({ name, status, effectiveFrom, periods }: SlotCount) =>
  `- ${status === "draft" ? "Bản nháp" : "Bản đã công bố"} "${name}" (từ ${formatDate(effectiveFrom)}): ${periods} tiết`;

const join = (paragraphs: (string[] | null)[]) =>
  paragraphs
    .filter((lines) => lines !== null)
    .map((lines) => lines.join("\n"))
    .join("\n\n");

interface EditableValues {
  /** Tên giáo viên. */
  teacher: string;
  periodsPerWeek: number;
  fromDate: string | null;
  toDate: string | null;
}

/** Giá trị cũ và mới của những gì đổi, để lời đồng ý chỉ dùng được cho đúng thay đổi đó. */
function changedLines(before: EditableValues, after: EditableValues): string[] {
  const from = (date: string | null) => (date ? formatDate(date) : "đầu học kỳ");
  const to = (date: string | null) => (date ? formatDate(date) : "hết học kỳ");
  return [
    ["Giáo viên", before.teacher, after.teacher],
    [
      "Số tiết mỗi tuần",
      formatPeriods(before.periodsPerWeek),
      formatPeriods(after.periodsPerWeek),
    ],
    ["Ngày bắt đầu", from(before.fromDate), from(after.fromDate)],
    ["Ngày kết thúc", to(before.toDate), to(after.toDate)],
  ]
    .filter(([, old, next]) => old !== next)
    .map(([name, old, next]) => `- ${name}: ${old} → ${next}`);
}

export function editQuestion(input: {
  label: string;
  before: EditableValues;
  after: EditableValues;
  counts: readonly SlotCount[];
  /** Tên các bản đã công bố còn tiết ngoài thời gian phân công mới. */
  uncovered: readonly string[];
  /** Lượt dạy thay nằm ngoài thời gian phân công mới. */
  substitutions: { total: number; first: string; last: string } | null;
}): string {
  const { before, after, counts, substitutions } = input;
  const needed = slotsNeeded(after.periodsPerWeek);
  const excess =
    after.periodsPerWeek < before.periodsPerWeek
      ? counts.filter((item) => item.periods > needed)
      : [];
  return join([
    [`Sửa ${input.label}:`, ...changedLines(before, after)],
    ["Đã có tiết trong thời khóa biểu:", ...counts.map(versionLine)],
    excess.length > 0
      ? [
          "Số tiết đã xếp không tự giảm theo:",
          ...excess.map(
            ({ name, status, periods }) =>
              `- ${status === "draft" ? "Bản nháp" : "Bản đã công bố"} "${name}": dư ${periods - needed} tiết`,
          ),
          ...(excess.some((item) => item.status === "published")
            ? ["Với bản đã công bố, cần công bố bản thời khóa biểu mới đã gỡ bớt."]
            : []),
        ]
      : null,
    input.uncovered.length > 0
      ? [
          `Bản đã công bố ${input.uncovered.map((name) => `"${name}"`).join(", ")} còn tiết ngoài thời gian phân công mới. Cần công bố bản thời khóa biểu mới.`,
        ]
      : null,
    substitutions
      ? [
          `${substitutions.total} lượt dạy thay (từ ${formatDate(substitutions.first)} đến ${formatDate(substitutions.last)}) nằm ngoài thời gian phân công mới. Các lượt này vẫn được giữ cho tới khi công bố bản thời khóa biểu mới.`,
        ]
      : null,
    [
      "Sửa thẳng là sửa nhầm cho cả thời gian phân công. Vẫn lưu?",
      ...(before.teacher !== after.teacher ? ["Các tiết trên chuyển sang giáo viên mới."] : []),
    ],
  ]);
}

export function deleteQuestion(input: {
  label: string;
  periodsPerWeek: number;
  drafts: readonly SlotCount[];
}): string {
  const total = input.drafts.reduce((sum, item) => sum + item.periods, 0);
  return join([
    [
      `Xóa phân công ${input.label} (${formatPeriods(input.periodsPerWeek)} tiết/tuần)? Không hoàn tác được.`,
    ],
    total > 0
      ? [`${total} tiết trong bản nháp cũng bị gỡ:`, ...input.drafts.map(versionLine)]
      : null,
  ]);
}

export interface ReplaceEffects {
  date: string;
  today: string;
  /** "Toán lớp 6A: Lê Minh Đức → Phạm Thu Hà" */
  changes: string[];
  /** "Toán lớp 6A: Phạm Thu Hà đang dạy 2 tiết, nhận thêm 2 tiết, thành 4 tiết/tuần" */
  merges: string[];
  /** Bản đang áp dụng vào ngày đổi. */
  current: AffectedVersion | null;
  draft: ReplacementDraft | null;
  later: readonly AffectedVersion[];
  /** Bản nháp khác (không phải bản vừa tạo hoặc sửa) còn tiết của phân công cũ. */
  otherDrafts: readonly AffectedVersion[];
}

const affectedLine = ({ name, effectiveFrom, periods }: AffectedVersion) =>
  `- "${name}" (từ ${formatDate(effectiveFrom)}): ${periods} tiết`;

export function replaceQuestion(effects: ReplaceEffects): string {
  const { date, current, draft, later, otherDrafts } = effects;
  const from = formatDate(date);
  // Khi gộp thì cả tiết của phân công cũ của người nhận cũng chuyển, nên không gọi là của giáo viên cũ.
  const merging = effects.merges.length > 0;
  const target = merging ? "phân công mới" : "giáo viên mới";
  const source = merging ? "phân công cũ" : "giáo viên cũ";
  let timetable: string;
  if (draft) {
    timetable = draft.reused
      ? `Sẽ sửa tiếp bản nháp "${draft.name}" đang có của ngày ${from}: chuyển ${draft.moved} tiết sang ${target}. Không tạo bản mới, chưa công bố.`
      : `Sẽ tạo bản nháp thời khóa biểu "${draft.name}" áp dụng từ ${from}: chuyển ${draft.moved} tiết sang ${target}. Chưa công bố.`;
  } else {
    timetable = current
      ? "Bản đang áp dụng không có tiết nào của các phân công này nên không tạo bản nháp."
      : "Chưa có thời khóa biểu công bố nên chỉ đổi phân công.";
  }
  return join([
    [`Đổi giáo viên từ ngày ${from}?`, ...effects.changes.map((line) => `- ${line}`)],
    merging
      ? [
          `Người nhận đang dạy cùng lớp-môn nên từ ngày ${from} gộp thành một phân công:`,
          ...effects.merges.map((line) => `- ${line}`),
        ]
      : null,
    current && current.periods > 0
      ? [`Bản đang áp dụng "${current.name}": ${current.periods} tiết bị ảnh hưởng.`]
      : null,
    [timetable],
    draft && draft.unplaced.length > 0
      ? [
          `${draft.unplaced.length} tiết phải để trống:`,
          ...draft.unplaced.map((line) => `- ${line}`),
        ]
      : null,
    draft && draft.inactive.length > 0
      ? [
          `Bản nháp này sẽ CHƯA công bố được vì còn tiết của phân công không dạy vào ngày ${from}:`,
          ...draft.inactive.map((line) => `- ${line}`),
          draft.handledBy
            ? `Bản nháp "${draft.handledBy}" đã xử lý các tiết này: nên bấm "Hủy", công bố bản đó trước rồi đổi tiếp.`
            : "Phải gỡ hoặc đổi các tiết đó trong bản nháp rồi mới công bố được.",
        ]
      : null,
    later.length > 0
      ? [
          `Các bản đã công bố áp dụng sau ${from} còn tiết của ${source}, phải sửa riêng:`,
          ...later.map(affectedLine),
        ]
      : null,
    otherDrafts.length > 0
      ? [`Bản nháp khác còn tiết của ${source}:`, ...otherDrafts.map(affectedLine)]
      : null,
    date < effects.today
      ? [`Ngày ${from} đã qua: khi công bố, lịch những ngày đã qua cũng đổi theo.`]
      : null,
  ]);
}

/** Các phần bị bỏ qua khi chép, rỗng là không bỏ qua gì. */
export function skippedLines({ filled, inactive, notInCurriculum }: CopyPlan["skipped"]) {
  return [
    [filled, "vì lớp-môn đã có phân công"],
    [inactive, "vì giáo viên đã ngừng hoạt động"],
    [notInCurriculum, "vì môn không có trong chương trình học kỳ 2"],
  ]
    .filter(([count]) => (count as number) > 0)
    .map(([count, reason]) => `- Bỏ qua ${count} phân công ${reason}.`);
}

/** `lines` liệt kê đúng những gì sẽ chép, để danh sách đổi thì phải hỏi lại. */
export function copyQuestion({ rows, skipped }: CopyPlan, lines: readonly string[]): string {
  return join([
    [`Chép ${rows.length} phân công từ học kỳ 1 sang học kỳ 2?`, ...skippedLines(skipped)],
    ["Ngày bắt đầu, kết thúc để trống. Môn chỉ có một giáo viên lấy số tiết theo chương trình học kỳ 2."],
    ["Sẽ chép:", ...lines],
  ]);
}
