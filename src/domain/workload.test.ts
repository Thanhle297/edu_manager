import { describe, expect, it } from "vitest";
import { addDays, eachDate } from "./dates";
import {
  checkCurriculumCoverage,
  computeSchoolWorkloads,
  computeWorkload,
  coverageChanges,
  formatPeriods,
  slotsNeeded,
  sumPeriods,
  type CoverageInput,
  type WorkloadInput,
} from "./workload";

const term = { startDate: "2027-01-11", endDate: "2027-05-22" };
const semester = { standardPeriods: 20, weeks: 17, ...term };
const allTerm = { fromDate: null, toDate: null };
const TET = { name: "Tết", fromDate: "2027-02-03", toDate: "2027-02-16" };
/** Tính vào ngày đầu học kỳ, không có ngày nghỉ nếu không nói khác. */
const compute = (input: Omit<WorkloadInput, "date" | "holidays"> & Partial<WorkloadInput>) =>
  computeWorkload({ date: term.startDate, holidays: [], ...input });
const homeroom = { name: "Chủ nhiệm", reduction: 4 };
const headOfDepartment = { name: "Tổ trưởng", reduction: 3 };
const labKeeper = { name: "Phụ trách phòng bộ môn", reduction: 3 };
const teach = (...periods: number[]) =>
  periods.map((periodsPerWeek) => ({ periodsPerWeek, ...allTerm }));

describe("computeWorkload", () => {
  it("không kiêm nhiệm dạy 24 tiết: vượt 4", () => {
    expect(compute({ assignments: teach(8, 8, 8), duties: [], semester })).toEqual({
      totalPeriods: 24,
      standardPeriods: 20,
      reductionPeriods: 0,
      effectiveStandard: 20,
      weeklyDifference: 4,
      semesterPeriods: 408,
      semesterDifference: 68,
      status: "over",
      statusLabel: "vượt 4 tiết",
      warnings: [],
    });
  });

  it("chủ nhiệm dạy 16 tiết: đủ", () => {
    const result = compute({ assignments: teach(8, 8), duties: [homeroom], semester });
    expect(result).toMatchObject({
      effectiveStandard: 16,
      weeklyDifference: 0,
      semesterDifference: 0,
      status: "met",
      statusLabel: "đủ tiết",
    });
  });

  it("chủ nhiệm dạy 20 tiết: vượt 4", () => {
    const result = compute({ assignments: teach(20), duties: [homeroom], semester });
    expect(result).toMatchObject({ weeklyDifference: 4, status: "over", warnings: [] });
  });

  it("dạy thiếu thì chênh lệch âm, nhân theo số tuần của học kỳ", () => {
    const result = compute({
      assignments: teach(12, 4.5),
      duties: [],
      semester: { ...semester, weeks: 18 },
    });
    expect(result).toMatchObject({
      weeklyDifference: -3.5,
      semesterDifference: -63,
      status: "under",
      statusLabel: "thiếu 3,5 tiết",
    });
  });

  it("định mức riêng thay cho định mức học kỳ, kể cả khi bằng 0", () => {
    const base = { assignments: teach(4), duties: [], semester };
    expect(compute({ ...base, overrideStandardPeriods: 4 }).status).toBe("met");
    expect(compute({ ...base, overrideStandardPeriods: 0 }).weeklyDifference).toBe(4);
    expect(compute({ ...base, overrideStandardPeriods: null }).weeklyDifference).toBe(-16);
  });

  it("định mức sau giảm trừ không âm", () => {
    const result = compute({
      assignments: teach(2),
      duties: [headOfDepartment],
      semester,
      overrideStandardPeriods: 2,
    });
    expect(result).toMatchObject({ effectiveStandard: 0, weeklyDifference: 2, status: "over" });
  });

  it("quá 2 kiêm nhiệm chỉ cảnh báo, vẫn trừ đủ", () => {
    const two = compute({
      assignments: teach(13),
      duties: [homeroom, headOfDepartment],
      semester,
    });
    expect(two.warnings).toEqual([]);

    const three = compute({
      assignments: teach(10),
      duties: [homeroom, headOfDepartment, labKeeper],
      semester,
    });
    expect(three).toMatchObject({ reductionPeriods: 10, effectiveStandard: 10, status: "met" });
    expect(three.warnings).toEqual([
      { code: "too_many_duties", message: "Đang giữ 3 nhiệm vụ kiêm nhiệm, quá 2 nhiệm vụ" },
    ]);
  });

  it("không dồn sai số khi cộng nhiều phân công lẻ", () => {
    const result = compute({
      assignments: teach(...Array<number>(40).fill(0.5)),
      duties: [],
      semester,
    });
    expect(result.status).toBe("met");
    // 0,1 cộng 10 lần bằng số thực cho 0,9999999999999999.
    expect(sumPeriods(Array<number>(10).fill(0.1))).toBe(1);
  });
});

describe("số tiết", () => {
  it("làm tròn lên khi xếp và viết theo kiểu Việt Nam", () => {
    expect([0, 0.5, 1, 1.5, 2].map(slotsNeeded)).toEqual([0, 1, 1, 2, 2]);
    expect(formatPeriods(1.5)).toBe("1,5");
    expect(formatPeriods(20)).toBe("20");
  });
});

describe("computeSchoolWorkloads", () => {
  it("ghép theo người, chỉ lấy dữ liệu của học kỳ đang xét", () => {
    const person = (id: number, fullName: string, active = true) => ({
      id,
      fullName,
      active,
      kind: "teacher" as const,
    });
    const result = computeSchoolWorkloads({
      semester: { id: 2, ...semester },
      date: term.startDate,
      holidays: [],
      staff: [
        person(1, "Nguyễn Thị An"),
        person(2, "Trần Văn Bình"),
        person(3, "Lê Thị Cúc", false),
        person(4, "Phạm Văn Dũng", false),
        { ...person(5, "Hoàng Thị Em"), kind: "boarding" },
      ],
      assignments: [
        { semesterId: 2, staffId: 1, periodsPerWeek: 12, ...allTerm },
        { semesterId: 2, staffId: 1, periodsPerWeek: 8, ...allTerm },
        { semesterId: 1, staffId: 1, periodsPerWeek: 20, ...allTerm },
        { semesterId: 2, staffId: 4, periodsPerWeek: 3, ...allTerm },
      ],
      duties: [
        { semesterId: 2, staffId: 1, reduction: 4 },
        { semesterId: 1, staffId: 1, reduction: 3 },
      ],
      overrides: [
        { semesterId: 2, staffId: 2, standardPeriods: 2 },
        { semesterId: 1, staffId: 1, standardPeriods: 4 },
      ],
    });
    // Bảo mẫu và người ngừng hoạt động không còn phân công thì không có trong kết quả.
    expect(result.map((row) => [row.staffId, row.weeklyDifference])).toEqual([
      [1, 4],
      [2, -2],
      [4, -17],
    ]);
  });
});

describe("checkCurriculumCoverage", () => {
  const math = { id: 1, name: "Toán" };
  const science = { id: 2, name: "KHTN" };
  const technology = { id: 3, name: "Công nghệ" };
  const music = { id: 4, name: "Nhạc" };
  const curriculumRow = (grade: number, subjectId: number, periods: number, number = 2) => ({
    schoolYearId: 1,
    grade,
    subjectId,
    semesterNumber: number,
    periodsPerWeek: periods,
  });
  const assign = (classId: number, subjectId: number, periods: number, semesterId = 2) => ({
    semesterId,
    classId,
    subjectId,
    periodsPerWeek: periods,
    ...allTerm,
  });

  const result = checkCurriculumCoverage({
    semester: { id: 2, schoolYearId: 1, number: 2, ...term },
    date: term.startDate,
    classes: [
      { id: 10, name: "7B", grade: 7, schoolYearId: 1 },
      { id: 11, name: "8A", grade: 8, schoolYearId: 1 },
      { id: 12, name: "8A cũ", grade: 8, schoolYearId: 9 },
    ],
    subjects: [math, science, technology, music],
    curriculum: [
      curriculumRow(7, science.id, 4),
      curriculumRow(7, math.id, 4),
      curriculumRow(8, technology.id, 2),
      curriculumRow(8, technology.id, 1, 1),
      curriculumRow(8, math.id, 4),
      { ...curriculumRow(7, math.id, 9), schoolYearId: 9 },
    ],
    assignments: [
      // KHTN lớp 7B do ba GV cùng dạy.
      assign(10, science.id, 1.5),
      assign(10, science.id, 1.5),
      assign(10, science.id, 1),
      assign(10, math.id, 3),
      assign(10, math.id, 4, 1),
      assign(10, music.id, 2),
      assign(10, 99, 1),
      assign(11, technology.id, 2.5),
    ],
  });

  it("cộng tiết của nhiều GV, báo thiếu, đủ, thừa theo đúng học kỳ và năm học", () => {
    expect(result.map((row) => [row.className, row.subjectName, row.status, row.difference])).toEqual(
      [
        ["7B", "Toán", "under", -1],
        ["7B", "KHTN", "met", 0],
        ["7B", "Nhạc", "over", 2],
        ["7B", "Môn #99", "over", 1],
        ["8A", "Toán", "under", -4],
        ["8A", "Công nghệ", "over", 0.5],
      ],
    );
  });

  it("đánh dấu môn không có trong chương trình và ghi thông điệp cụ thể", () => {
    expect(result.map((row) => row.inCurriculum)).toEqual([true, true, false, false, true, true]);
    expect(result.map((row) => row.message)).toEqual([
      "Lớp 7B môn Toán: thiếu 1 tiết/tuần (đã phân công 3/4)",
      "Lớp 7B môn KHTN: đủ 4/4 tiết/tuần",
      "Lớp 7B môn Nhạc: không có trong chương trình khối 7 nhưng đang phân công 2 tiết/tuần",
      "Lớp 7B môn Môn #99: không có trong chương trình khối 7 nhưng đang phân công 1 tiết/tuần",
      "Lớp 8A môn Toán: thiếu 4 tiết/tuần (đã phân công 0/4)",
      "Lớp 8A môn Công nghệ: thừa 0,5 tiết/tuần (đã phân công 2,5/2)",
    ]);
  });
});

describe("phân công có ngày bắt đầu, kết thúc", () => {
  const CHANGE = "2027-03-15";
  const before = { fromDate: null, toDate: addDays(CHANGE, -1) };
  const after = { fromDate: CHANGE, toDate: null };
  const math = (dates: typeof before | typeof after | typeof allTerm, periodsPerWeek = 4) => ({
    periodsPerWeek,
    ...dates,
  });
  const semesterTotal = (
    assignments: WorkloadInput["assignments"],
    more: Partial<WorkloadInput> = {},
  ) => compute({ assignments, duties: [], semester, ...more }).semesterPeriods;

  it("số theo tuần chỉ tính phân công còn hiệu lực ngày đó", () => {
    const assignments = [math(allTerm, 10), math(before), math(after, 6)];
    const at = (date: string) => compute({ assignments, duties: [homeroom], semester, date });
    expect(at(addDays(CHANGE, -1))).toMatchObject({ totalPeriods: 14, weeklyDifference: -2 });
    expect(at(CHANGE)).toMatchObject({ totalPeriods: 16, weeklyDifference: 0, status: "met" });
    // Tổng học kỳ, định mức và giảm trừ không phụ thuộc ngày tính.
    expect(at(CHANGE).semesterPeriods).toBe(at(term.startDate).semesterPeriods);
    expect(at(CHANGE).effectiveStandard).toBe(16);
  });

  it("ngày tính nằm ngoài học kỳ thì lấy ngày đầu hoặc ngày cuối", () => {
    const assignments = [
      { periodsPerWeek: 3, fromDate: term.startDate, toDate: addDays(CHANGE, -1) },
      { periodsPerWeek: 5, fromDate: CHANGE, toDate: term.endDate },
    ];
    const total = (date: string) =>
      compute({ assignments, duties: [], semester, date }).totalPeriods;
    expect(total("2026-12-25")).toBe(3);
    expect(total("2027-08-01")).toBe(5);
  });

  it("đổi GV giữa kỳ: tổng học kỳ hai người đúng bằng một người dạy trọn, dù đổi ngày nào", () => {
    const storm = { name: "Nghỉ bão", fromDate: "2027-01-20", toDate: "2027-01-21" };
    // Học kỳ ngắn để thử được mọi ngày đổi; số ngày dạy khác nhau thì phần lẻ khác nhau.
    for (const endDate of ["2027-01-30", "2027-02-06", "2027-02-27"]) {
      for (const holidays of [[], [storm], [storm, TET]]) {
        const total = (periodsPerWeek: number, fromDate: string | null, toDate: string | null) =>
          semesterTotal([{ periodsPerWeek, fromDate, toDate }], {
            semester: { ...semester, endDate },
            holidays,
          });
        for (const periods of [0.5, 1.5, 4]) {
          expect(total(periods, null, null)).toBe(periods * 17);
          for (const from of eachDate(term.startDate, endDate).slice(1)) {
            const parts = [total(periods, null, addDays(from, -1)), total(periods, from, null)];
            expect(sumPeriods(parts), `${periods} tiết, đổi ngày ${from}`).toBe(periods * 17);
          }
        }
      }
    }
  });

  it("phần lẻ đúng một nửa vẫn cộng lại khớp", () => {
    // Cả kỳ 1 tiết, 8 ngày dạy chia thành 1 và 7: hai phần là 0,125 và 0,875 tiết.
    const short = { standardPeriods: 0, weeks: 2, startDate: "2027-03-01", endDate: "2027-03-09" };
    const total = (fromDate: string | null, toDate: string | null) =>
      semesterTotal([{ periodsPerWeek: 0.5, fromDate, toDate }], { semester: short });
    expect([total(null, "2027-03-01"), total("2027-03-02", null)]).toEqual([0.12, 0.88]);
    expect(total(null, null)).toBe(1);
  });

  it("chia theo số ngày dạy, không tính Chủ nhật và ngày nghỉ", () => {
    // Học kỳ 2 tuần, 12 ngày dạy.
    const two = { standardPeriods: 20, weeks: 2, startDate: "2027-03-01", endDate: "2027-03-14" };
    const firstWeek = [{ periodsPerWeek: 6, fromDate: null, toDate: "2027-03-07" }];
    expect(semesterTotal(firstWeek, { semester: two })).toBe(6);
    // Nghỉ 3 ngày của tuần đầu: còn 3/9 ngày dạy.
    const holidays = [{ name: "Nghỉ bão", fromDate: "2027-03-04", toDate: "2027-03-07" }];
    expect(semesterTotal(firstWeek, { semester: two, holidays })).toBe(4);
  });

  it("phân công trọn kỳ không đổi số khi thêm ngày nghỉ", () => {
    const whole = [
      math(allTerm, 4.5),
      { periodsPerWeek: 3, fromDate: term.startDate, toDate: term.endDate },
      // Ngày rộng hơn học kỳ, do học kỳ bị sửa ngày sau khi phân công.
      { periodsPerWeek: 2, fromDate: "2027-01-01", toDate: "2027-06-30" },
    ];
    const base = compute({ assignments: whole, duties: [homeroom], semester });
    expect(base).toMatchObject({ semesterPeriods: 9.5 * 17, semesterDifference: -6.5 * 17 });
    for (const holidays of [[TET], [TET, { ...TET, fromDate: "2027-04-30", toDate: "2027-05-01" }]]) {
      expect(compute({ assignments: whole, duties: [homeroom], semester, holidays })).toEqual(base);
    }
  });

  it("học kỳ không có ngày dạy nào thì vẫn ra số hữu hạn và cộng lại khớp", () => {
    const holidays = [{ name: "Nghỉ dịch", fromDate: "2027-01-01", toDate: "2027-12-31" }];
    expect(semesterTotal([math(allTerm)], { holidays })).toBe(68);
    const parts = [before, after].map((dates) => semesterTotal([math(dates)], { holidays }));
    expect(parts.every((part) => part > 0)).toBe(true);
    expect(sumPeriods(parts)).toBe(68);
  });

  it("phân công nằm ngoài học kỳ không được tính", () => {
    const outside = { periodsPerWeek: 4, fromDate: "2027-06-01", toDate: null };
    expect(semesterTotal([outside])).toBe(0);
    expect(compute({ assignments: [outside], duties: [], semester }).totalPeriods).toBe(0);
  });

  it("chênh lệch học kỳ là tổng trừ định mức cả học kỳ sau giảm trừ", () => {
    const result = compute({
      assignments: [math(allTerm, 16), math(after, 4)],
      duties: [homeroom],
      semester,
      date: term.endDate,
    });
    expect(result.weeklyDifference).toBe(4);
    expect(result.semesterDifference).toBe(sumPeriods([result.semesterPeriods, -16 * 17]));
    expect(result.semesterDifference).toBeGreaterThan(0);
    expect(result.semesterDifference).toBeLessThan(4 * 17);
  });

  it("cả trường: người ngừng hoạt động đã dạy một phần học kỳ vẫn có trong kết quả", () => {
    const teacher = (id: number, active: boolean) => ({
      id,
      fullName: `Nguyễn Văn ${id}`,
      kind: "teacher" as const,
      active,
    });
    const rows = computeSchoolWorkloads({
      semester: { id: 2, ...semester },
      date: CHANGE,
      holidays: [TET],
      staff: [teacher(1, false), teacher(2, true)],
      assignments: [
        { semesterId: 2, staffId: 1, ...math(before) },
        { semesterId: 2, staffId: 2, ...math(after) },
      ],
      duties: [],
      overrides: [],
    });
    expect(rows.map((row) => [row.staffId, row.totalPeriods])).toEqual([
      [1, 0],
      [2, 4],
    ]);
    expect(sumPeriods(rows.map((row) => row.semesterPeriods))).toBe(68);
  });
});

describe("coverageChanges", () => {
  const math = { id: 1, name: "Toán" };
  const music = { id: 4, name: "Nhạc" };
  const assign = (
    periodsPerWeek: number,
    fromDate: string | null = null,
    toDate: string | null = null,
    more: Partial<CoverageInput["assignments"][number]> = {},
  ) => ({ semesterId: 2, classId: 10, subjectId: math.id, periodsPerWeek, fromDate, toDate, ...more });

  const input = (assignments: CoverageInput["assignments"]) => ({
    semester: { id: 2, schoolYearId: 1, number: 2, ...term },
    classes: [{ id: 10, name: "7B", grade: 7, schoolYearId: 1 }],
    subjects: [math, music],
    curriculum: [
      { schoolYearId: 1, grade: 7, subjectId: math.id, semesterNumber: 2, periodsPerWeek: 4 },
    ],
    holidays: [TET],
    assignments,
  });
  const ranges = (...assignments: CoverageInput["assignments"]) =>
    coverageChanges(input(assignments)).map((row) => [
      row.subjectName,
      row.difference,
      row.fromDate,
      row.toDate,
    ]);

  it("đủ tiết suốt học kỳ, kể cả khi đổi GV, thì không có gì để nêu", () => {
    expect(ranges(assign(4))).toEqual([]);
    expect(ranges(assign(4, null, "2027-03-14"), assign(4, "2027-03-15"))).toEqual([]);
  });

  it("thiếu cả học kỳ thì gộp một khoảng dù có đổi GV ở giữa", () => {
    expect(ranges(assign(3, null, "2027-03-14"), assign(3, "2027-03-15"))).toEqual([
      ["Toán", -1, term.startDate, term.endDate],
    ]);
  });

  it("nêu đúng khoảng bị hở, chồng và đổi số tiết", () => {
    expect(
      ranges(assign(4, null, "2027-03-14"), assign(4, "2027-03-22", "2027-04-10"), assign(2, "2027-04-05")),
    ).toEqual([
      ["Toán", -4, "2027-03-15", "2027-03-21"],
      ["Toán", 2, "2027-04-05", "2027-04-10"],
      ["Toán", -2, "2027-04-11", term.endDate],
    ]);
  });

  it("hai khoảng cùng thiếu nhưng cách nhau thì không gộp", () => {
    expect(ranges(assign(3), assign(1, "2027-03-01", "2027-03-31"))).toEqual([
      ["Toán", -1, term.startDate, "2027-02-28"],
      ["Toán", -1, "2027-04-01", term.endDate],
    ]);
  });

  it("khoảng hở chỉ gồm Chủ nhật hoặc ngày nghỉ thì bỏ qua", () => {
    // Thứ Bảy 13/03 và thứ Hai 15/03.
    expect(ranges(assign(4, null, "2027-03-13"), assign(4, "2027-03-15"))).toEqual([]);
    expect(ranges(assign(4, null, "2027-02-02"), assign(4, "2027-02-17"))).toEqual([]);
    expect(ranges(assign(3, null, "2027-03-13"), assign(3, "2027-03-15"))).toHaveLength(1);
  });

  it("môn ngoài chương trình, phân công học kỳ khác, ngày ngoài học kỳ", () => {
    const changes = coverageChanges(
      input([
        assign(4, "2026-12-01", "2027-07-01"),
        assign(9, "2027-03-01", null, { semesterId: 1 }),
        assign(1, "2027-04-01", null, { subjectId: music.id }),
      ]),
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      inCurriculum: false,
      message:
        "Lớp 7B môn Nhạc: không có trong chương trình khối 7 nhưng đang phân công 1 tiết/tuần, từ 01/04/2027 đến 22/05/2027",
    });
  });

  it("khớp với checkCurriculumCoverage ở mọi ngày dạy trong học kỳ", () => {
    const data = input([
      assign(4, null, "2027-03-10"),
      assign(2, "2027-03-05", "2027-04-20"),
      assign(3, "2027-04-01"),
      assign(1, "2027-04-15", "2027-05-05", { subjectId: music.id }),
    ]);
    const changes = coverageChanges(data);
    for (const date of eachDate(term.startDate, term.endDate)) {
      const expected = checkCurriculumCoverage({ ...data, date })
        .filter((row) => row.status !== "met")
        .map((row) => [row.subjectId, row.difference]);
      const actual = changes
        .filter((row) => row.fromDate <= date && date <= row.toDate)
        .map((row) => [row.subjectId, row.difference]);
      expect(actual.sort(), date).toEqual(expected.sort());
    }
  });
});
