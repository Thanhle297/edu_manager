import { isDateInRange, weekdayOf } from "./dates";
import { holidayOn } from "./holidays";
import { compareVietnameseNames, nameLookup } from "./names";
import type { AttendanceStatus, Holiday, Named } from "./types";

export interface MealStudent {
  id: number;
  fullName: string;
  classId: number | null;
  active: boolean;
}

export interface BoardingEnrollment {
  id: number;
  studentId: number;
  fromDate: string;
  /** null là chưa có ngày kết thúc. */
  toDate: string | null;
  /** Các thứ đăng ký ăn: 2-7, Chủ nhật là 8. */
  weekdays: readonly number[];
  mealLocationId: number | null;
  dietNote: string | null;
}

export interface MealInput {
  students: readonly MealStudent[];
  enrollments: readonly BoardingEnrollment[];
  attendance: readonly { studentId: number; date: string; status: AttendanceStatus }[];
  classes: readonly Named[];
  /** Phòng ăn; truyền cả phòng ngủ cũng không sao. */
  locations: readonly Named[];
  holidays: readonly Holiday[];
}

export interface MealTotals {
  /** Số học sinh đăng ký ăn ngày đó. */
  registered: number;
  /** Số học sinh đăng ký nhưng đã báo vắng (có phép hoặc không phép). */
  absent: number;
  /** Số suất cần nấu: `registered - absent`. */
  meals: number;
}

export interface MealGroup extends MealTotals {
  /** Id lớp hoặc phòng; null là chưa xếp. */
  id: number | null;
  name: string;
}

export interface DietNote {
  studentId: number;
  fullName: string;
  classId: number | null;
  className: string;
  mealLocationId: number | null;
  locationName: string;
  note: string;
}

export interface MealCounts {
  date: string;
  /** Tên ngày nghỉ của trường; null là ngày thường. Ngày nghỉ thì mọi số trong kết quả đều là 0. */
  holiday: string | null;
  total: MealTotals;
  /** Chỉ gồm lớp có học sinh đăng ký, theo thứ tự `classes`; nhóm chưa xếp lớp đứng cuối. */
  byClass: MealGroup[];
  /** Chỉ gồm phòng có học sinh đăng ký, theo thứ tự `locations`; nhóm chưa xếp phòng đứng cuối. */
  byLocation: MealGroup[];
  /** Ghi chú ăn kiêng của các em ăn ngày đó, theo lớp rồi theo tên. */
  dietNotes: DietNote[];
}

/**
 * Đăng ký bán trú áp dụng cho từng học sinh trong một ngày, mỗi em tối đa một đăng ký.
 * Trong các đăng ký phủ ngày đó, bản mới nhất (bắt đầu muộn hơn, rồi đến id lớn hơn) thay
 * hẳn các bản cũ; sau đó mới xét thứ. Bản mới nhất không có thứ đó thì em không ăn hôm đó.
 */
export function effectiveEnrollments<E extends BoardingEnrollment>(
  date: string,
  enrollments: readonly E[],
): Map<number, E> {
  const weekday = weekdayOf(date);
  const result = new Map<number, E>();
  for (const enrollment of enrollments) {
    if (!isDateInRange(date, enrollment.fromDate, enrollment.toDate)) continue;
    const current = result.get(enrollment.studentId);
    const isNewer =
      !current ||
      enrollment.fromDate > current.fromDate ||
      (enrollment.fromDate === current.fromDate && enrollment.id > current.id);
    if (isNewer) result.set(enrollment.studentId, enrollment);
  }
  for (const [studentId, enrollment] of result) {
    if (!enrollment.weekdays.includes(weekday)) result.delete(studentId);
  }
  return result;
}

const NO_MEALS: MealTotals = { registered: 0, absent: 0, meals: 0 };

function createTally(items: readonly Named[], label: string, unassignedName: string) {
  const nameOf = nameLookup(items, label);
  const order = new Map(items.map((item, index) => [item.id, index]));
  const rank = (id: number | null) =>
    id === null ? items.length + 1 : (order.get(id) ?? items.length);
  const groups = new Map<number | null, MealGroup>();
  const groupName = (id: number | null) => (id === null ? unassignedName : nameOf(id));

  return {
    rank,
    groupName,
    add(id: number | null, isAbsent: boolean) {
      let group = groups.get(id);
      if (!group) {
        group = { id, name: groupName(id), ...NO_MEALS };
        groups.set(id, group);
      }
      count(group, isAbsent);
    },
    list: () =>
      [...groups.values()].sort((a, b) => rank(a.id) - rank(b.id) || (a.id ?? 0) - (b.id ?? 0)),
  };
}

function count(totals: MealTotals, isAbsent: boolean) {
  totals.registered += 1;
  if (isAbsent) totals.absent += 1;
  else totals.meals += 1;
}

/**
 * Số suất ăn của một ngày: học sinh đang học có đăng ký đúng ngày, đúng thứ, trừ em đã báo
 * vắng. Em chưa được điểm danh vẫn tính một suất. Ngày nghỉ vẫn nêu đủ các lớp và phòng như ngày
 * thường nhưng với số 0.
 */
export function mealCounts(date: string, input: MealInput): MealCounts {
  const enrollments = effectiveEnrollments(date, input.enrollments);
  const absentIds = new Set(
    input.attendance
      .filter((row) => row.date === date && row.status !== "present")
      .map((row) => row.studentId),
  );
  const classTally = createTally(input.classes, "Lớp", "Chưa xếp lớp");
  const locationTally = createTally(input.locations, "Phòng", "Chưa xếp phòng ăn");
  const total = { ...NO_MEALS };
  const dietNotes: DietNote[] = [];

  for (const student of input.students) {
    const enrollment = enrollments.get(student.id);
    if (!student.active || !enrollment) continue;
    const { mealLocationId } = enrollment;
    const isAbsent = absentIds.has(student.id);
    count(total, isAbsent);
    classTally.add(student.classId, isAbsent);
    locationTally.add(mealLocationId, isAbsent);

    const note = enrollment.dietNote?.trim();
    if (note && !isAbsent) {
      dietNotes.push({
        studentId: student.id,
        fullName: student.fullName,
        classId: student.classId,
        className: classTally.groupName(student.classId),
        mealLocationId,
        locationName: locationTally.groupName(mealLocationId),
        note,
      });
    }
  }

  dietNotes.sort(
    (a, b) =>
      classTally.rank(a.classId) - classTally.rank(b.classId) ||
      compareVietnameseNames(a.fullName, b.fullName) ||
      a.studentId - b.studentId,
  );
  const holiday = holidayOn(date, input.holidays);
  if (holiday) {
    const closed = (group: MealGroup): MealGroup => ({ ...group, ...NO_MEALS });
    return {
      date,
      holiday: holiday.name,
      total: { ...NO_MEALS },
      byClass: classTally.list().map(closed),
      byLocation: locationTally.list().map(closed),
      dietNotes: [],
    };
  }
  return {
    date,
    holiday: null,
    total,
    byClass: classTally.list(),
    byLocation: locationTally.list(),
    dietNotes,
  };
}
