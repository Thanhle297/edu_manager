import { groupBy } from "./collections";
import { nameLookup } from "./names";
import type { Named, StaffKind } from "./types";

/** Quá số nhiệm vụ này thì cảnh báo, nhưng vẫn trừ đủ tiết. */
export const MAX_RECOMMENDED_DUTIES = 2;

/** `under` thiếu, `met` đủ, `over` vượt hoặc thừa. */
export type BalanceStatus = "under" | "met" | "over";

export interface WorkloadInput {
  /** Phân công của một người trong một học kỳ. */
  assignments: readonly { periodsPerWeek: number }[];
  /** Mỗi kiêm nhiệm một phần tử, `reduction` là số tiết được giảm mỗi tuần. */
  duties: readonly { reduction: number }[];
  semester: { standardPeriods: number; weeks: number };
  /** Định mức riêng của người đó; bỏ trống hoặc null thì dùng định mức của học kỳ. */
  overrideStandardPeriods?: number | null;
}

export interface WorkloadWarning {
  code: "too_many_duties";
  message: string;
}

export interface Workload {
  /** Tổng tiết dạy mỗi tuần. */
  totalPeriods: number;
  /** Định mức trước khi giảm trừ. */
  standardPeriods: number;
  /** Tổng giảm trừ kiêm nhiệm. */
  reductionPeriods: number;
  /** Định mức sau giảm trừ, không âm. */
  effectiveStandard: number;
  /** Chênh lệch mỗi tuần: dương là vượt, âm là thiếu. */
  weeklyDifference: number;
  /** Chênh lệch cả học kỳ, bằng chênh lệch tuần nhân số tuần. */
  semesterDifference: number;
  status: BalanceStatus;
  /** Ví dụ "vượt 4 tiết", "thiếu 1,5 tiết", "đủ tiết". */
  statusLabel: string;
  warnings: WorkloadWarning[];
}

export interface StaffWorkload extends Workload {
  staffId: number;
  fullName: string;
}

export interface SchoolWorkloadInput {
  semester: { id: number; standardPeriods: number; weeks: number };
  staff: readonly { id: number; fullName: string; kind: StaffKind; active: boolean }[];
  assignments: readonly { semesterId: number; staffId: number; periodsPerWeek: number }[];
  /** `staff_duties` đã nối với `duty_types` để lấy `reduction`. */
  duties: readonly { semesterId: number; staffId: number; reduction: number }[];
  overrides: readonly { semesterId: number; staffId: number; standardPeriods: number }[];
}

export interface CoverageInput {
  semester: { id: number; schoolYearId: number; number: number };
  classes: readonly (Named & { schoolYearId: number; grade: number })[];
  subjects: readonly Named[];
  curriculum: readonly {
    schoolYearId: number;
    grade: number;
    subjectId: number;
    semesterNumber: number;
    periodsPerWeek: number;
  }[];
  assignments: readonly {
    semesterId: number;
    classId: number;
    subjectId: number;
    periodsPerWeek: number;
  }[];
}

export interface CoverageItem {
  classId: number;
  className: string;
  subjectId: number;
  subjectName: string;
  requiredPeriods: number;
  assignedPeriods: number;
  /** Dương là thừa, âm là thiếu. */
  difference: number;
  status: BalanceStatus;
  /** false khi môn không có trong chương trình của khối ở học kỳ này. */
  inCurriculum: boolean;
  message: string;
}

// Cộng trên số nguyên (phần trăm của tiết) để không dồn sai số dấu phẩy động.
const SCALE = 100;
const toUnits = (periods: number) => Math.round(periods * SCALE);

/** Cộng số tiết mà không dồn sai số dấu phẩy động. */
export function sumPeriods(periods: readonly number[]): number {
  return periods.reduce((total, value) => total + toUnits(value), 0) / SCALE;
}

/** Số ô cần xếp trong tuần của một phân công; tiết lẻ (1,5) làm tròn lên. */
export function slotsNeeded(periodsPerWeek: number): number {
  return Math.ceil(toUnits(periodsPerWeek) / SCALE);
}

/** Viết số tiết theo kiểu Việt Nam: `4`, `1,5`. */
export function formatPeriods(periods: number): string {
  return String(toUnits(periods) / SCALE).replace(".", ",");
}

function balanceStatus(difference: number): BalanceStatus {
  if (difference === 0) return "met";
  return difference > 0 ? "over" : "under";
}

/**
 * Tính số tiết thừa/thiếu của một người trong một học kỳ. Dạy vượt định mức là
 * trạng thái hợp lệ (`status: "over"`), không phải cảnh báo hay lỗi.
 */
export function computeWorkload(input: WorkloadInput): Workload {
  const { assignments, duties, semester } = input;
  const totalPeriods = sumPeriods(assignments.map((item) => item.periodsPerWeek));
  const reductionPeriods = sumPeriods(duties.map((duty) => duty.reduction));
  const standardPeriods = input.overrideStandardPeriods ?? semester.standardPeriods;
  const effectiveStandard = Math.max(0, sumPeriods([standardPeriods, -reductionPeriods]));
  const weeklyDifference = sumPeriods([totalPeriods, -effectiveStandard]);
  const status = balanceStatus(weeklyDifference);
  const amount = formatPeriods(Math.abs(weeklyDifference));

  return {
    totalPeriods,
    standardPeriods,
    reductionPeriods,
    effectiveStandard,
    weeklyDifference,
    semesterDifference: (toUnits(weeklyDifference) * semester.weeks) / SCALE,
    status,
    statusLabel:
      status === "met" ? "đủ tiết" : `${status === "over" ? "vượt" : "thiếu"} ${amount} tiết`,
    warnings:
      duties.length > MAX_RECOMMENDED_DUTIES
        ? [
            {
              code: "too_many_duties",
              message: `Đang giữ ${duties.length} nhiệm vụ kiêm nhiệm, quá ${MAX_RECOMMENDED_DUTIES} nhiệm vụ`,
            },
          ]
        : [],
  };
}

/**
 * Tính số tiết thừa/thiếu cho cả trường, giữ thứ tự của `staff`. Bỏ qua bảo mẫu
 * (không có định mức dạy) và người ngừng hoạt động không còn phân công.
 */
export function computeSchoolWorkloads(input: SchoolWorkloadInput): StaffWorkload[] {
  const { semester } = input;
  const inSemester = (row: { semesterId: number }) => row.semesterId === semester.id;
  const byStaff = (row: { staffId: number }) => row.staffId;
  const assignments = groupBy(input.assignments.filter(inSemester), byStaff);
  const duties = groupBy(input.duties.filter(inSemester), byStaff);
  const overrides = new Map(
    input.overrides.filter(inSemester).map((row) => [row.staffId, row.standardPeriods]),
  );

  return input.staff
    .filter((person) => person.kind === "teacher" && (person.active || assignments.has(person.id)))
    .map((person) => ({
      staffId: person.id,
      fullName: person.fullName,
      ...computeWorkload({
        assignments: assignments.get(person.id) ?? [],
        duties: duties.get(person.id) ?? [],
        semester,
        overrideStandardPeriods: overrides.get(person.id),
      }),
    }));
}

/**
 * So tổng tiết đã phân công (cộng mọi GV cùng dạy) với chương trình, theo từng lớp x môn.
 * Môn được phân công mà không có trong chương trình trả về với `inCurriculum: false`.
 * Thứ tự kết quả theo `classes` rồi `subjects`.
 */
export function checkCurriculumCoverage(input: CoverageInput): CoverageItem[] {
  const { semester, classes, subjects } = input;
  const subjectName = nameLookup(subjects, "Môn");
  const subjectOrder = new Map(subjects.map((subject, index) => [subject.id, index]));
  const orderOf = (subjectId: number) => subjectOrder.get(subjectId) ?? subjects.length;

  const requiredByGrade = new Map<number, Map<number, number>>();
  for (const row of input.curriculum) {
    if (row.schoolYearId !== semester.schoolYearId || row.semesterNumber !== semester.number) {
      continue;
    }
    const required = requiredByGrade.get(row.grade) ?? new Map<number, number>();
    required.set(row.subjectId, row.periodsPerWeek);
    requiredByGrade.set(row.grade, required);
  }

  const assignmentsByClass = groupBy(
    input.assignments.filter((row) => row.semesterId === semester.id),
    (row) => row.classId,
  );

  return classes
    .filter((item) => item.schoolYearId === semester.schoolYearId)
    .flatMap((item) => {
      const required = requiredByGrade.get(item.grade) ?? new Map<number, number>();
      const assigned = groupBy(assignmentsByClass.get(item.id) ?? [], (row) => row.subjectId);
      const subjectIds = [...new Set([...required.keys(), ...assigned.keys()])].sort(
        (a, b) => orderOf(a) - orderOf(b) || a - b,
      );

      return subjectIds.map((subjectId): CoverageItem => {
        const inCurriculum = required.has(subjectId);
        const requiredPeriods = required.get(subjectId) ?? 0;
        const assignedPeriods = sumPeriods(
          (assigned.get(subjectId) ?? []).map((row) => row.periodsPerWeek),
        );
        const difference = sumPeriods([assignedPeriods, -requiredPeriods]);
        const status = balanceStatus(difference);
        const name = subjectName(subjectId);
        const ratio = `${formatPeriods(assignedPeriods)}/${formatPeriods(requiredPeriods)}`;
        const amount = formatPeriods(Math.abs(difference));

        let message = `Lớp ${item.name} môn ${name}: đủ ${ratio} tiết/tuần`;
        if (!inCurriculum) {
          message = `Lớp ${item.name} môn ${name}: không có trong chương trình khối ${item.grade} nhưng đang phân công ${formatPeriods(assignedPeriods)} tiết/tuần`;
        } else if (status !== "met") {
          message = `Lớp ${item.name} môn ${name}: ${status === "under" ? "thiếu" : "thừa"} ${amount} tiết/tuần (đã phân công ${ratio})`;
        }

        return {
          classId: item.id,
          className: item.name,
          subjectId,
          subjectName: name,
          requiredPeriods,
          assignedPeriods,
          difference,
          status,
          inCurriculum,
          message,
        };
      });
    });
}
