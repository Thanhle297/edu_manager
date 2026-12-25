import { describe, expect, it } from "vitest";
import {
  addDays,
  affectedSlots,
  canSubstitute,
  cellKey,
  checkCurriculumCoverage,
  computeSchoolWorkloads,
  copyWeek,
  coverageChanges,
  createDutyChecker,
  findConflictsByCell,
  isHoliday,
  listTimetableIssues,
  mealCounts,
  suggestSubstitutes,
  summarizeDutyPay,
  type BoardingDuty,
  type DutyContext,
  type Session,
  type SubstitutionContext,
  type VersionedSlot,
} from "./index";

// Cỡ một trường: 30 lớp, 80 GV, 900 ô TKB, 1.000 học sinh, một tuần trực.
const MONDAY = "2027-01-11";
const range = (length: number) => Array.from({ length }, (_, index) => index);

const semester = {
  id: 1,
  schoolYearId: 1,
  number: 2,
  standardPeriods: 20,
  weeks: 17,
  startDate: MONDAY,
  endDate: "2027-05-25",
};
const versions = [
  { id: 1, semesterId: 1, effectiveFrom: MONDAY, status: "published" as const },
];
const classes = range(30).map((index) => ({
  id: index + 1,
  name: `${6 + (index % 4)}${String.fromCharCode(65 + Math.floor(index / 4))}`,
  grade: 6 + (index % 4),
  schoolYearId: 1,
}));
const staff = range(80).map((index) => ({
  id: index + 1,
  fullName: `Nguyễn Văn ${String.fromCharCode(65 + (index % 26))}${index}`,
  kind: "teacher" as const,
  departmentId: index % 7,
  active: true,
}));
const subjects = range(10).map((index) => ({ id: index + 1, name: `Môn ${index + 1}` }));

// Lớp c, môn s do GV (c * 10 + s) % 75 dạy 3 tiết; ở mỗi ô các lớp học lệch môn nên GV không trùng.
const assignments = classes.flatMap((item, classIndex) =>
  subjects.map((subject, subjectIndex) => ({
    id: classIndex * 10 + subjectIndex + 1,
    semesterId: 1,
    classId: item.id,
    subjectId: subject.id,
    staffId: ((classIndex * 10 + subjectIndex) % 75) + 1,
    periodsPerWeek: 3,
    fromDate: null,
    toDate: null,
  })),
);
const holidays = [
  { name: "Tết", fromDate: "2027-02-03", toDate: "2027-02-16" },
  { name: "Nghỉ lễ", fromDate: "2027-04-30", toDate: "2027-05-01" },
];
const cells = [2, 3, 4, 5, 6, 7].flatMap((weekday) =>
  range(5).map((index) => ({ weekday, session: "S" as Session, period: index + 1 })),
);
const slots: VersionedSlot[] = classes.flatMap((item, classIndex) =>
  cells.map((cell, cellIndex) => {
    const subjectIndex = (cellIndex + Math.floor((classIndex * 10) / 75)) % 10;
    const assignment = assignments[classIndex * 10 + subjectIndex];
    return {
      ...cell,
      id: classIndex * cells.length + cellIndex + 1,
      versionId: 1,
      assignmentId: assignment.id,
      classId: item.id,
      staffId: assignment.staffId,
    };
  }),
);
const periodTimes = range(5).map((index) => ({
  session: "S" as Session,
  period: index + 1,
  startTime: `${String(7 + index).padStart(2, "0")}:00`,
  endTime: `${String(7 + index).padStart(2, "0")}:45`,
}));
const shifts = [
  { id: 1, name: "Trực ăn", startTime: "11:45", endTime: "12:30" },
  { id: 2, name: "Trực ngủ", startTime: "12:30", endTime: "13:30" },
];
const duties: BoardingDuty[] = range(5).flatMap((day) =>
  range(40).map((index) => ({
    id: day * 40 + index + 1,
    date: addDays(MONDAY, day),
    shiftId: (index % 2) + 1,
    locationId: (index % 10) + 1,
    staffId: index + 1,
    status: "done" as const,
  })),
);
const schedule = { semesters: [semester], versions, slots, holidays: [] };
const substitutionContext: SubstitutionContext = {
  ...schedule,
  assignments,
  staff,
  staffSubjects: assignments,
  subjects,
  classes,
  periodTimes,
  leaves: [{ staffId: 1, fromDate: MONDAY, toDate: "2027-05-25", session: null }],
  substitutions: [],
  shifts,
  duties,
};
const dutyContext: DutyContext = { ...substitutionContext, duties };

/** Chạy và bảo đảm xong nhanh; ngưỡng rộng để không chập chờn trên máy chậm. */
function timed<T>(run: () => T): T {
  const start = performance.now();
  const result = run();
  expect(performance.now() - start).toBeLessThan(500);
  return result;
}

describe("dữ liệu cỡ một trường", () => {
  it("định mức và chương trình", () => {
    const term = { semester, date: MONDAY, holidays };
    const workloads = timed(() =>
      computeSchoolWorkloads({ ...term, staff, assignments, duties: [], overrides: [] }),
    );
    expect(workloads).toHaveLength(80);
    expect(workloads.reduce((total, row) => total + row.totalPeriods, 0)).toBe(900);

    const curriculum = [6, 7, 8, 9].flatMap((grade) =>
      subjects.map((subject) => ({
        schoolYearId: 1,
        grade,
        subjectId: subject.id,
        semesterNumber: 2,
        periodsPerWeek: 3,
      })),
    );
    const coverage = timed(() =>
      checkCurriculumCoverage({ ...term, classes, subjects, curriculum, assignments }),
    );
    expect(coverage).toHaveLength(300);
    expect(coverage.every((row) => row.status === "met")).toBe(true);

    // Mỗi phân công của 10 lớp đổi GV vào một ngày khác nhau.
    const changed = assignments.slice(0, 100).flatMap((item, index) => {
      const from = addDays(MONDAY, 1 + index);
      return [
        { ...item, toDate: addDays(from, -1) },
        { ...item, staffId: (item.staffId % 80) + 1, fromDate: from },
      ];
    });
    const mixed = [...changed, ...assignments.slice(100)];
    const after = timed(() =>
      computeSchoolWorkloads({ ...term, staff, assignments: mixed, duties: [], overrides: [] }),
    );
    expect(after.reduce((total, row) => total + row.semesterPeriods, 0)).toBeCloseTo(900 * 17, 0);
    const input = { semester, holidays, classes, subjects, curriculum, assignments: mixed };
    expect(timed(() => coverageChanges(input))).toEqual([]);
  });

  it("thời khóa biểu 900 ô: kiểm tra toàn bản và tô lưới cho mọi phân công", () => {
    const applied = { from: MONDAY, to: semester.endDate };
    const data = { slots, assignments, classes, staff, subjects, applied };
    expect(slots).toHaveLength(900);
    expect(timed(() => listTimetableIssues(data))).toEqual([]);
    const byCell = timed(() =>
      assignments.slice(0, 30).map((item) => findConflictsByCell(data, item.id, cells)),
    );
    expect(byCell[0].get(cellKey(cells[0]))?.map((item) => item.code)).toContain("class_busy");
  });

  it("nghỉ cả học kỳ và gợi ý người dạy thay; gợi ý luôn khớp canSubstitute", () => {
    const [leave] = substitutionContext.leaves;
    const affected = timed(() => affectedSlots(leave, schedule));
    // 4 phân công x 3 tiết mỗi tuần.
    expect(affected.length).toBeGreaterThan(12 * 18);
    const withHolidays = timed(() => affectedSlots(leave, { ...schedule, holidays }));
    // Hai tuần Tết và hai ngày cuối tuần lễ 30/4.
    expect(affected.length - withHolidays.length).toBeGreaterThan(12 * 2);
    expect(withHolidays.some((item) => isHoliday(item.date, holidays))).toBe(false);

    const request = { date: affected[0].date, slotId: affected[0].slot.id };
    const suggested = timed(() => suggestSubstitutes(substitutionContext, request));
    const allowed = timed(() =>
      staff.filter((person) => canSubstitute(substitutionContext, request, person.id).allowed),
    );
    expect(suggested.length).toBeGreaterThan(0);
    expect(new Set(suggested.map((item) => item.staffId))).toEqual(
      new Set(allowed.map((person) => person.id)),
    );
  });

  it("trực bán trú: xét mọi người cho một ca, chép tuần, tính công", () => {
    const check = timed(() => createDutyChecker(dutyContext));
    const conflicts = timed(() =>
      staff.map((person) => check({ date: MONDAY, shiftId: 1, staffId: person.id })),
    );
    expect(conflicts.filter((list) => list.length === 0).length).toBeGreaterThan(0);

    const copied = timed(() => copyWeek(dutyContext, MONDAY, addDays(MONDAY, 7)));
    expect(copied.created.length + copied.skipped.length).toBe(200);
    // Chỉ GV số 1 nghỉ dài ngày bị bỏ, mỗi ngày một ca.
    expect(copied.skipped).toHaveLength(5);

    const pay = timed(() =>
      summarizeDutyPay("2027-01", {
        duties: duties.map((duty) => ({ ...duty, rateVndSnapshot: 45_000 })),
        shifts,
        staff,
      }),
    );
    expect(pay.total).toEqual({ count: 200, amountVnd: 9_000_000, missingRateCount: 0 });
  });

  it("suất ăn của 1.000 học sinh", () => {
    const students = range(1000).map((index) => ({
      id: index + 1,
      fullName: `Trần Thị ${index}`,
      classId: (index % 30) + 1,
      active: true,
    }));
    const result = timed(() =>
      mealCounts(MONDAY, {
        students,
        enrollments: students.map((student) => ({
          id: student.id,
          studentId: student.id,
          fromDate: MONDAY,
          toDate: null,
          weekdays: [2, 3, 4, 5, 6],
          mealLocationId: (student.id % 5) + 1,
          dietNote: student.id % 50 === 0 ? "Ăn chay" : null,
        })),
        attendance: students
          .filter((student) => student.id % 10 === 0)
          .map((student) => ({ studentId: student.id, date: MONDAY, status: "excused" as const })),
        classes,
        locations: range(5).map((index) => ({ id: index + 1, name: `Phòng ${index + 1}` })),
        holidays,
      }),
    );
    expect(result.total).toEqual({ registered: 1000, absent: 100, meals: 900 });
    expect(result.byClass).toHaveLength(30);
    expect(result.byLocation.reduce((total, group) => total + group.meals, 0)).toBe(900);
  });
});
