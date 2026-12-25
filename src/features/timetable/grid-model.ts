/** Dựng nội dung các lưới TKB. Hàm thuần, dùng lại được cho bản in và file Excel. */
import {
  cellKey,
  cellLabel,
  isAssignmentActive,
  sessionLabel,
  weekdayLabel,
  type DateRange,
  type PeriodTime,
  type StaffName,
  type TimetableAssignment,
  type TimetableCell,
  type TimetableSlot,
} from "@/domain";
import type { TimetableViewState } from "./view";

export interface SheetClass {
  id: number;
  name: string;
  grade: number;
}

export interface SheetSubject {
  id: number;
  name: string;
  shortName: string;
  color: string;
}

/** Dữ liệu một bản TKB; truyền thẳng được vào các hàm TKB của `@/domain`. */
export interface SheetData {
  slots: readonly TimetableSlot[];
  assignments: readonly TimetableAssignment[];
  classes: readonly SheetClass[];
  staff: readonly StaffName[];
  subjects: readonly SheetSubject[];
  /** Khung giờ, buổi sáng trước. */
  periods: readonly PeriodTime[];
  /** Khoảng ngày bản này áp dụng. */
  applied: DateRange;
}

export interface GridItem {
  /** Duy nhất trong lưới: `<lớp hoặc GV>|<ô>`. */
  id: string;
  cell: TimetableCell;
  slot: TimetableSlot | undefined;
  title: string;
  subtitle: string;
  color: string | null;
  /** Phân công của tiết chưa hoặc không còn hiệu lực vào ngày áp dụng: "Hết hiệu lực"; `null` là bình thường. */
  flag: string | null;
  /** Vị trí và nội dung ô, cho trình đọc màn hình. */
  label: string;
}

export interface GridRow {
  key: string;
  header: string;
  note?: string;
  items: GridItem[];
}

export interface GridModel {
  columns: { key: string; header: string }[];
  groups: { key: string; header: string; rows: GridRow[] }[];
}

/** Thay tên môn khi tiết đã xếp không còn phân công tương ứng; phải gỡ ra trước khi công bố. */
const NO_ASSIGNMENT = "Không có phân công";

function flagOf(assignment: TimetableAssignment | undefined, date: string): string | null {
  if (!assignment || isAssignmentActive(assignment, date)) return null;
  return assignment.toDate !== null && assignment.toDate < date ? "Hết hiệu lực" : "Chưa hiệu lực";
}

const initials = (words: readonly string[]) => words.map((word) => `${word[0]}.`).join("");

/**
 * Tên ngắn để vừa ô nhỏ: "Nhung"; trùng tên thì "H.Nhung", rồi "N.T.H.Nhung", cuối cùng là họ tên đủ.
 */
export function shortStaffNames(staff: readonly StaffName[]): Map<number, string> {
  const forms = staff.map(({ fullName }) => {
    const words = fullName.trim().split(/\s+/);
    const given = words[words.length - 1];
    const rest = words.slice(0, -1);
    return [given, initials(rest.slice(-1)) + given, initials(rest) + given, fullName];
  });
  const counts = [0, 1, 2, 3].map((level) => {
    const seen = new Map<string, number>();
    for (const form of forms) seen.set(form[level], (seen.get(form[level]) ?? 0) + 1);
    return seen;
  });
  return new Map(
    staff.map((person, index) => {
      const form = forms[index];
      return [person.id, form.find((text, level) => counts[level].get(text) === 1) ?? form[3]];
    }),
  );
}

export function scopedId(scopeId: number, cell: TimetableCell): string {
  return `${scopeId}|${cellKey(cell)}`;
}

/** Thứ Bảy chỉ hiện khi còn sửa được hoặc đã có tiết. */
export function weekdaysOf(slots: readonly TimetableSlot[], editable: boolean): number[] {
  const saturday = editable || slots.some((slot) => slot.weekday === 7);
  return saturday ? [2, 3, 4, 5, 6, 7] : [2, 3, 4, 5, 6];
}

export function buildGrid(data: SheetData, view: TimetableViewState, editable: boolean): GridModel {
  const { slots, periods } = data;
  const byStaff = view.mode === "gv";
  const whole = view.mode === "truong";
  const weekdays = weekdaysOf(slots, editable);

  const slotAt = new Map(
    slots.map((slot) => [scopedId(byStaff ? slot.staffId : slot.classId, slot), slot]),
  );
  const assignments = new Map(data.assignments.map((item) => [item.id, item]));
  const subjects = new Map(data.subjects.map((item) => [item.id, item]));
  const classNames = new Map(data.classes.map((item) => [item.id, item.name]));
  const fullNames = new Map(data.staff.map((item) => [item.id, item.fullName]));
  const shortNames = whole ? shortStaffNames(data.staff) : fullNames;

  const item = (scopeId: number, cell: TimetableCell): GridItem => {
    const id = scopedId(scopeId, cell);
    const slot = slotAt.get(id);
    const place = `${whole ? `Lớp ${classNames.get(scopeId)}, ` : ""}${cellLabel(cell)}`;
    if (!slot) {
      return {
        id,
        cell,
        slot,
        title: "",
        subtitle: "",
        color: null,
        flag: null,
        label: `${place}: trống`,
      };
    }
    const assignment = assignments.get(slot.assignmentId);
    const subject = subjects.get(assignment?.subjectId ?? 0);
    const flag = flagOf(assignment, data.applied.from);
    const className = classNames.get(slot.classId) ?? "";
    const teacher = fullNames.get(slot.staffId) ?? "";
    return {
      id,
      cell,
      slot,
      title: subject?.shortName ?? NO_ASSIGNMENT,
      subtitle: byStaff ? className : (shortNames.get(slot.staffId) ?? ""),
      color: subject?.color ?? null,
      flag,
      label: `${place}: ${subject?.name ?? NO_ASSIGNMENT}, ${byStaff ? `lớp ${className}` : teacher}${flag ? `, phân công ${flag.toLowerCase()}` : ""}`,
    };
  };

  if (whole) {
    return {
      columns: data.classes.map(({ id, name }) => ({ key: String(id), header: name })),
      groups: weekdays.map((weekday) => ({
        key: String(weekday),
        header: weekdayLabel(weekday),
        rows: periods.map(({ session, period }) => ({
          key: `${session}${period}`,
          header: `${session === "S" ? "Sáng" : "Chiều"} ${period}`,
          items: data.classes.map(({ id }) => item(id, { weekday, session, period })),
        })),
      })),
    };
  }

  const scopeId = (byStaff ? view.staffId : view.classId) ?? 0;
  return {
    columns: weekdays.map((weekday) => ({ key: String(weekday), header: weekdayLabel(weekday) })),
    groups: (["S", "C"] as const)
      .map((session) => ({
        key: session,
        header: `Buổi ${sessionLabel(session)}`,
        rows: periods
          .filter((time) => time.session === session)
          .map(({ period, startTime, endTime }) => ({
            key: `${session}${period}`,
            header: `Tiết ${period}`,
            note: `${startTime} - ${endTime}`,
            items: weekdays.map((weekday) => item(scopeId, { weekday, session, period })),
          })),
      }))
      .filter((group) => group.rows.length > 0),
  };
}
