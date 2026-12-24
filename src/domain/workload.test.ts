import { describe, expect, it } from "vitest";
import {
  checkCurriculumCoverage,
  computeSchoolWorkloads,
  computeWorkload,
  formatPeriods,
  slotsNeeded,
  sumPeriods,
} from "./workload";

const semester = { standardPeriods: 20, weeks: 17 };
const homeroom = { name: "Chủ nhiệm", reduction: 4 };
const headOfDepartment = { name: "Tổ trưởng", reduction: 3 };
const labKeeper = { name: "Phụ trách phòng bộ môn", reduction: 3 };
const teach = (...periods: number[]) => periods.map((periodsPerWeek) => ({ periodsPerWeek }));

describe("computeWorkload", () => {
  it("không kiêm nhiệm dạy 24 tiết: vượt 4", () => {
    expect(computeWorkload({ assignments: teach(8, 8, 8), duties: [], semester })).toEqual({
      totalPeriods: 24,
      standardPeriods: 20,
      reductionPeriods: 0,
      effectiveStandard: 20,
      weeklyDifference: 4,
      semesterDifference: 68,
      status: "over",
      statusLabel: "vượt 4 tiết",
      warnings: [],
    });
  });

  it("chủ nhiệm dạy 16 tiết: đủ", () => {
    const result = computeWorkload({ assignments: teach(8, 8), duties: [homeroom], semester });
    expect(result).toMatchObject({
      effectiveStandard: 16,
      weeklyDifference: 0,
      semesterDifference: 0,
      status: "met",
      statusLabel: "đủ tiết",
    });
  });

  it("chủ nhiệm dạy 20 tiết: vượt 4", () => {
    const result = computeWorkload({ assignments: teach(20), duties: [homeroom], semester });
    expect(result).toMatchObject({ weeklyDifference: 4, status: "over", warnings: [] });
  });

  it("dạy thiếu thì chênh lệch âm, nhân theo số tuần của học kỳ", () => {
    const result = computeWorkload({
      assignments: teach(12, 4.5),
      duties: [],
      semester: { standardPeriods: 20, weeks: 18 },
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
    expect(computeWorkload({ ...base, overrideStandardPeriods: 4 }).status).toBe("met");
    expect(computeWorkload({ ...base, overrideStandardPeriods: 0 }).weeklyDifference).toBe(4);
    expect(computeWorkload({ ...base, overrideStandardPeriods: null }).weeklyDifference).toBe(-16);
  });

  it("định mức sau giảm trừ không âm", () => {
    const result = computeWorkload({
      assignments: teach(2),
      duties: [headOfDepartment],
      semester,
      overrideStandardPeriods: 2,
    });
    expect(result).toMatchObject({ effectiveStandard: 0, weeklyDifference: 2, status: "over" });
  });

  it("quá 2 kiêm nhiệm chỉ cảnh báo, vẫn trừ đủ", () => {
    const two = computeWorkload({
      assignments: teach(13),
      duties: [homeroom, headOfDepartment],
      semester,
    });
    expect(two.warnings).toEqual([]);

    const three = computeWorkload({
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
    const result = computeWorkload({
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
      staff: [
        person(1, "Nguyễn Thị An"),
        person(2, "Trần Văn Bình"),
        person(3, "Lê Thị Cúc", false),
        person(4, "Phạm Văn Dũng", false),
        { ...person(5, "Hoàng Thị Em"), kind: "boarding" },
      ],
      assignments: [
        { semesterId: 2, staffId: 1, periodsPerWeek: 12 },
        { semesterId: 2, staffId: 1, periodsPerWeek: 8 },
        { semesterId: 1, staffId: 1, periodsPerWeek: 20 },
        { semesterId: 2, staffId: 4, periodsPerWeek: 3 },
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
  });

  const result = checkCurriculumCoverage({
    semester: { id: 2, schoolYearId: 1, number: 2 },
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
