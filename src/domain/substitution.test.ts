import { describe, expect, it } from "vitest";
import {
  affectedSlots,
  canSubstitute,
  suggestSubstitutes,
  uncoveredSlots,
  type SubstituteStaff,
  type SubstitutionContext,
} from "./substitution";
import type { Leave, Session, VersionedSlot } from "./types";

// 11/01/2027 và 18/01/2027 là thứ Hai.
const MONDAY = "2027-01-11";
const CLASS_7A = 71;
const CLASS_7B = 72;
const MATH = 1;
const LITERATURE = 2;
const ABSENT = 1;
const allTerm = { fromDate: null, toDate: null };

const semesters = [
  { id: 1, startDate: "2026-09-05", endDate: "2027-01-10" },
  { id: 2, startDate: "2027-01-11", endDate: "2027-05-25" },
];
const versions = [
  { id: 10, semesterId: 1, effectiveFrom: "2026-09-07", status: "published" as const },
  { id: 20, semesterId: 2, effectiveFrom: "2027-01-11", status: "published" as const },
  { id: 21, semesterId: 2, effectiveFrom: "2027-01-20", status: "published" as const },
  { id: 22, semesterId: 2, effectiveFrom: "2027-01-12", status: "draft" as const },
];

function slot(
  id: number,
  versionId: number,
  staffId: number,
  weekday: number,
  period: number,
  session: Session = "S",
  classId = CLASS_7B,
): VersionedSlot {
  return { id, versionId, staffId, weekday, period, session, classId, assignmentId: staffId * 100 };
}

const leave = (
  staffId: number,
  fromDate: string,
  toDate = fromDate,
  session: Session | null = null,
): Leave => ({ staffId, fromDate, toDate, session });

function person(id: number, fullName: string, more: Partial<SubstituteStaff> = {}): SubstituteStaff {
  return { id, fullName, kind: "teacher", departmentId: null, active: true, ...more };
}

describe("affectedSlots", () => {
  const slots = [
    slot(1, 10, ABSENT, 5, 1),
    slot(2, 10, ABSENT, 7, 2),
    slot(3, 20, ABSENT, 2, 3, "C"),
    slot(4, 20, ABSENT, 2, 4),
    slot(5, 20, ABSENT, 2, 1),
    slot(6, 20, 2, 2, 2),
    slot(7, 20, ABSENT, 4, 1),
    slot(8, 21, ABSENT, 4, 5),
    slot(9, 22, ABSENT, 3, 1),
  ];
  const data = { semesters, versions, slots, holidays: [] };
  const ids = (value: Leave) => affectedSlots(value, data).map((item) => [item.date, item.slot.id]);

  it("mở từng ngày, xếp theo buổi và tiết, bỏ tiết của người khác", () => {
    expect(ids(leave(ABSENT, MONDAY))).toEqual([
      [MONDAY, 5],
      [MONDAY, 4],
      [MONDAY, 3],
    ]);
  });

  it("chỉ lấy buổi nghỉ", () => {
    expect(ids(leave(ABSENT, MONDAY, MONDAY, "S"))).toEqual([
      [MONDAY, 5],
      [MONDAY, 4],
    ]);
    expect(ids(leave(ABSENT, MONDAY, MONDAY, "C"))).toEqual([[MONDAY, 3]]);
  });

  it("khoảng nghỉ vắt qua học kỳ mới dùng đúng bản TKB của từng ngày", () => {
    // Thứ Năm 07/01 đến thứ Hai 11/01; Chủ nhật 10/01 không có tiết.
    expect(ids(leave(ABSENT, "2027-01-07", MONDAY))).toEqual([
      ["2027-01-07", 1],
      ["2027-01-09", 2],
      [MONDAY, 5],
      [MONDAY, 4],
      [MONDAY, 3],
    ]);
  });

  it("khoảng nghỉ vắt qua lúc đổi TKB, không dùng bản nháp", () => {
    // Bản 21 áp dụng từ thứ Tư 20/01; thứ Tư 13/01 vẫn theo bản 20.
    expect(ids(leave(ABSENT, "2027-01-12", "2027-01-20", "S"))).toEqual([
      ["2027-01-13", 7],
      ["2027-01-18", 5],
      ["2027-01-18", 4],
      ["2027-01-20", 8],
    ]);
  });

  it("ngoài học kỳ thì không có tiết nào", () => {
    expect(ids(leave(ABSENT, "2027-06-01", "2027-06-10"))).toEqual([]);
  });

  it("ngày nghỉ của trường thì không có tiết cần dạy thay", () => {
    const holidays = [{ name: "Nghỉ bão", fromDate: "2027-01-12", toDate: "2027-01-18" }];
    const value = leave(ABSENT, MONDAY, "2027-01-20", "S");
    expect(affectedSlots(value, { ...data, holidays }).map((item) => item.date)).toEqual([
      MONDAY,
      MONDAY,
      "2027-01-20",
    ]);
  });

  it("uncoveredSlots bỏ tiết đã có người dạy thay đúng ngày đó", () => {
    const affected = affectedSlots(leave(ABSENT, MONDAY, "2027-01-18"), data);
    const rest = uncoveredSlots(affected, [
      { date: MONDAY, slotId: 5 },
      { date: MONDAY, slotId: 3 },
    ]);
    expect(rest.map((item) => [item.date, item.slot.id])).toEqual([
      [MONDAY, 4],
      ["2027-01-13", 7],
      ["2027-01-18", 5],
      ["2027-01-18", 4],
      ["2027-01-18", 3],
    ]);
  });
});

/** Tiết cần dạy thay: Toán lớp 7B, thứ Hai, tiết 5 buổi sáng (10:45-11:30) của GV số 1. */
const TARGET = slot(500, 20, ABSENT, 2, 5);
const REQUEST = { date: MONDAY, slotId: TARGET.id };

function context(overrides: Partial<SubstitutionContext> = {}): SubstitutionContext {
  const { slots = [], ...rest } = overrides;
  return {
    semesters,
    versions,
    slots: [TARGET, ...slots],
    assignments: [
      { id: 100, semesterId: 2, classId: CLASS_7B, subjectId: MATH, staffId: ABSENT, ...allTerm },
    ],
    staff: [person(ABSENT, "Nguyễn Thị An"), person(2, "Trần Văn Bình")],
    staffSubjects: [],
    subjects: [
      { id: MATH, name: "Toán" },
      { id: LITERATURE, name: "Ngữ văn" },
    ],
    classes: [
      { id: CLASS_7A, name: "7A" },
      { id: CLASS_7B, name: "7B" },
    ],
    periodTimes: [
      { session: "S", period: 4, startTime: "09:55", endTime: "10:40" },
      { session: "S", period: 5, startTime: "10:45", endTime: "11:30" },
    ],
    leaves: [leave(ABSENT, MONDAY)],
    substitutions: [],
    shifts: [
      { id: 1, name: "Trực ăn", startTime: "11:15", endTime: "12:00" },
      { id: 2, name: "Trực ngủ", startTime: "11:30", endTime: "13:30" },
    ],
    duties: [],
    holidays: [],
    ...rest,
  };
}

/** Kiểm tra GV số 2 bằng cả hai hàm, bảo đảm giao diện và máy chủ không lệch nhau. */
function blocksOfBinh(overrides: Partial<SubstitutionContext>) {
  const data = context(overrides);
  const check = canSubstitute(data, REQUEST, 2);
  const suggested = suggestSubstitutes(data, REQUEST).some((item) => item.staffId === 2);
  expect(suggested).toBe(check.allowed);
  expect(check.allowed).toBe(check.blocks.length === 0);
  return check.blocks;
}

describe("điều kiện nhận dạy thay", () => {
  it("người rảnh thì nhận được", () => {
    expect(blocksOfBinh({})).toEqual([]);
  });

  it("chính người vắng bị loại, kể cả khi chưa ghi đơn nghỉ", () => {
    const check = canSubstitute(context({ leaves: [] }), REQUEST, ABSENT);
    expect(check).toEqual({
      allowed: false,
      blocks: [{ code: "absent_teacher", message: "Là giáo viên của chính tiết này" }],
    });
    const suggestions = suggestSubstitutes(context({ leaves: [] }), REQUEST);
    expect(suggestions.map((item) => item.staffId)).toEqual([2]);
  });

  it("đang dạy tiết đó", () => {
    expect(blocksOfBinh({ slots: [slot(501, 20, 2, 2, 5, "S", CLASS_7A)] })).toEqual([
      { code: "teaching", message: "Đang dạy lớp 7A tiết này" },
    ]);
    // Cùng ô nhưng ở bản TKB chưa áp dụng, hoặc tiết khác, buổi khác thì không vướng.
    expect(
      blocksOfBinh({
        slots: [slot(501, 21, 2, 2, 5), slot(502, 20, 2, 2, 4), slot(503, 20, 2, 2, 5, "C")],
      }),
    ).toEqual([]);
  });

  it("đang nghỉ thì bị loại dù tiết của họ trống", () => {
    const expected = [{ code: "on_leave", message: "Đang nghỉ phép buổi này" }];
    expect(blocksOfBinh({ leaves: [leave(2, "2027-01-10", "2027-01-12")] })).toEqual(expected);
    expect(blocksOfBinh({ leaves: [leave(2, MONDAY, MONDAY, "S")] })).toEqual(expected);
    // Có tiết trong buổi nghỉ: lý do đúng là nghỉ phép, không phải đang dạy.
    expect(
      blocksOfBinh({
        leaves: [leave(2, MONDAY)],
        slots: [slot(501, 20, 2, 2, 5, "S", CLASS_7A)],
      }),
    ).toEqual(expected);
    expect(blocksOfBinh({ leaves: [leave(2, MONDAY, MONDAY, "C")] })).toEqual([]);
    expect(blocksOfBinh({ leaves: [leave(2, "2027-01-12")] })).toEqual([]);
  });

  it("đã nhận dạy thay tiết đó", () => {
    const substitution = (slotId: number, more = {}) => ({
      date: MONDAY,
      slotId,
      session: "S" as const,
      period: 5,
      substituteStaffId: 2,
      ...more,
    });
    const other = slot(501, 20, 3, 2, 5, "S", CLASS_7A);
    expect(blocksOfBinh({ slots: [other], substitutions: [substitution(501)] })).toEqual([
      { code: "already_substituting", message: "Đã nhận dạy thay lớp 7A tiết này" },
    ]);
    expect(blocksOfBinh({ substitutions: [substitution(999)] })).toEqual([
      { code: "already_substituting", message: "Đã nhận dạy thay lớp khác tiết này" },
    ]);
    expect(blocksOfBinh({ substitutions: [substitution(TARGET.id)] })).toEqual([
      { code: "already_substituting", message: "Đã được phân công dạy thay chính tiết này" },
    ]);
    expect(
      blocksOfBinh({
        substitutions: [substitution(501, { period: 4 }), substitution(501, { date: "2027-01-18" })],
      }),
    ).toEqual([]);
  });

  it("có ca trực chồng giờ; chạm mép, ngày khác hoặc ca đã báo vắng thì không vướng", () => {
    const duty = { date: MONDAY, shiftId: 1, staffId: 2, status: "planned" as const };
    expect(blocksOfBinh({ duties: [duty] })).toEqual([
      {
        code: "on_duty",
        message: 'Có ca trực "Trực ăn" (11:15-12:00) trùng giờ tiết này',
      },
    ]);
    expect(blocksOfBinh({ duties: [{ ...duty, shiftId: 2 }] })).toEqual([]);
    expect(blocksOfBinh({ duties: [{ ...duty, date: "2027-01-12" }] })).toEqual([]);
    expect(blocksOfBinh({ duties: [{ ...duty, status: "absent" }] })).toEqual([]);
  });

  it("chưa khai báo giờ của tiết thì không đoán, chỉ chặn người có ca trực hôm đó", () => {
    const duty = { date: MONDAY, shiftId: 2, staffId: 2, status: "planned" as const };
    expect(blocksOfBinh({ periodTimes: [], duties: [duty] })).toEqual([
      {
        code: "missing_period_time",
        message:
          "Chưa khai báo giờ của tiết 5 buổi sáng nên không đối chiếu được với ca trực trong ngày",
      },
    ]);
    expect(blocksOfBinh({ periodTimes: [] })).toEqual([]);
  });

  it("bảo mẫu và người ngừng hoạt động bị loại", () => {
    const staff = [
      person(ABSENT, "Nguyễn Thị An"),
      person(2, "Trần Văn Bình", { kind: "boarding", active: false }),
    ];
    expect(blocksOfBinh({ staff })).toEqual([
      { code: "not_teacher", message: "Là bảo mẫu, không dạy thay được" },
      { code: "inactive", message: "Đã ngừng hoạt động" },
    ]);
  });

  it("tiết hoặc người không hợp lệ", () => {
    const data = context();
    const code = (date: string, slotId: number, staffId = 2) =>
      canSubstitute(data, { date, slotId }, staffId).blocks.map((block) => block.code);
    expect(code(MONDAY, 999)).toEqual(["slot_not_found"]);
    expect(code("2027-01-12", TARGET.id)).toEqual(["slot_not_active"]);
    // Thứ Hai 25/01 đã chuyển sang bản 21 nên ô của bản 20 không còn áp dụng.
    expect(code("2027-01-25", TARGET.id)).toEqual(["slot_not_active"]);
    expect(code("2027-06-07", TARGET.id)).toEqual(["slot_not_active"]);
    expect(code(MONDAY, TARGET.id, 999)).toEqual(["staff_not_found"]);
    expect(suggestSubstitutes(data, { date: "2027-01-12", slotId: TARGET.id })).toEqual([]);
  });

  it("ngày nghỉ của trường thì không phân dạy thay được", () => {
    const holidays = [{ name: "Nghỉ bão", fromDate: MONDAY, toDate: MONDAY }];
    expect(blocksOfBinh({ holidays }).map((block) => block.code)).toEqual(["slot_not_active"]);
  });
});

describe("xếp hạng gợi ý", () => {
  const MATH_DEPARTMENT = 1;
  const staff = [
    person(ABSENT, "Nguyễn Thị An", { departmentId: MATH_DEPARTMENT }),
    person(2, "Trần Văn Yên"),
    person(3, "Lê Thị Ánh"),
    person(4, "Phạm Thị Cúc"),
    person(5, "Vũ Văn Dũng"),
    person(6, "Hoàng Thị Lan"),
    person(7, "Đỗ Văn Khoa", { departmentId: MATH_DEPARTMENT }),
    person(8, "Bùi Thị Mai", { departmentId: 2 }),
    person(9, "Cao Văn Bình"),
  ];
  const data = context({
    staff,
    staffSubjects: [{ staffId: 8, subjectId: MATH }],
    assignments: [
      { id: 100, semesterId: 2, classId: CLASS_7B, subjectId: MATH, staffId: ABSENT, ...allTerm },
      { id: 600, semesterId: 2, classId: CLASS_7B, subjectId: LITERATURE, staffId: 6, ...allTerm },
      // Phân công của học kỳ trước không được tính là đang dạy lớp đó.
      { id: 900, semesterId: 1, classId: CLASS_7B, subjectId: MATH, staffId: 9, ...allTerm },
    ],
    slots: [
      slot(601, 20, 5, 2, 1, "S", CLASS_7A),
      slot(602, 20, 4, 3, 1, "S", CLASS_7A),
      slot(603, 20, 4, 3, 2, "S", CLASS_7A),
    ],
    leaves: [leave(ABSENT, MONDAY)],
  });
  const result = suggestSubstitutes(data, REQUEST);

  it("cùng môn, cùng tổ, đang dạy lớp, ít tiết trong ngày, trong tuần, rồi theo tên", () => {
    expect(result.map((item) => item.fullName)).toEqual([
      "Bùi Thị Mai", // cùng môn
      "Đỗ Văn Khoa", // cùng tổ
      "Hoàng Thị Lan", // đang dạy lớp 7B
      "Lê Thị Ánh", // không tiết nào, xếp theo tên
      "Cao Văn Bình",
      "Trần Văn Yên",
      "Phạm Thị Cúc", // 2 tiết trong tuần nhưng hôm đó không có tiết
      "Vũ Văn Dũng", // cả tuần chỉ 1 tiết, đúng vào hôm đó
    ]);
  });

  it("kèm lý do bằng tiếng Việt", () => {
    const reasons = (staffId: number) => result.find((item) => item.staffId === staffId)?.reasons;
    expect(reasons(8)).toEqual(["Cùng môn Toán", "Không có tiết trong ngày, 0 tiết trong tuần"]);
    expect(reasons(7)?.[0]).toBe("Cùng tổ chuyên môn");
    expect(reasons(6)?.[0]).toBe("Đang dạy lớp 7B");
    expect(reasons(5)).toEqual(["Có 1 tiết trong ngày, 1 tiết trong tuần"]);
  });

  it("thứ tự không phụ thuộc thứ tự dữ liệu vào", () => {
    const shuffled = { ...data, staff: [...staff].reverse(), slots: [...data.slots].reverse() };
    expect(suggestSubstitutes(shuffled, REQUEST)).toEqual(result);
  });

  it("đang dạy môn đó ở lớp khác cũng là cùng môn, dù chưa khai chuyên môn", () => {
    const [first] = suggestSubstitutes(
      context({
        staff,
        assignments: [
          { id: 100, semesterId: 2, classId: CLASS_7B, subjectId: MATH, staffId: ABSENT, ...allTerm },
          { id: 200, semesterId: 2, classId: CLASS_7A, subjectId: MATH, staffId: 2, ...allTerm },
        ],
      }),
      REQUEST,
    );
    expect(first).toMatchObject({ staffId: 2, sameSubject: true, teachesClass: false });
  });

  it("đếm tiết: cộng tiết dạy thay, trừ buổi nghỉ, theo bản TKB của từng ngày", () => {
    // Tuần 18/01-24/01: bản 20 đến thứ Ba, bản 21 từ thứ Tư 20/01.
    const date = "2027-01-18";
    const [binh] = suggestSubstitutes(
      context({
        slots: [
          slot(1, 20, 2, 2, 1),
          slot(2, 20, 2, 3, 1),
          slot(3, 20, 2, 4, 1),
          slot(4, 21, 2, 2, 1),
          slot(5, 21, 2, 5, 1),
          slot(6, 21, 2, 6, 1),
          slot(7, 21, 2, 6, 1, "C"),
        ],
        leaves: [leave(ABSENT, date), leave(2, "2027-01-22", "2027-01-22", "C")],
        substitutions: [
          { date, slotId: 90, session: "S", period: 2, substituteStaffId: 2 },
          { date: "2027-01-23", slotId: 91, session: "S", period: 2, substituteStaffId: 2 },
          { date: "2027-01-25", slotId: 92, session: "S", period: 2, substituteStaffId: 2 },
        ],
      }),
      { date, slotId: TARGET.id },
    );
    // Ngày 18: 1 tiết chính và 1 tiết thay. Tuần: thứ Hai 2, thứ Ba 1, thứ Năm 1, thứ Sáu 1, thứ Bảy 1.
    expect(binh).toMatchObject({ staffId: 2, periodsInDay: 2, periodsInWeek: 6 });
  });

  it("chỉ xét phân công còn hiệu lực vào ngày dạy thay; môn của tiết vẫn tra theo id", () => {
    const before = { fromDate: null, toDate: "2027-01-10" };
    const from = { fromDate: MONDAY, toDate: null };
    const later = { fromDate: "2027-01-12", toDate: null };
    const assign = (id: number, staffId: number, classId: number, subjectId: number, dates: object) => ({
      id,
      semesterId: 2,
      classId,
      subjectId,
      staffId,
      ...allTerm,
      ...dates,
    });
    const result = suggestSubstitutes(
      context({
        staff,
        assignments: [
          // Phân công của chính tiết đang xét đã hết hạn nhưng TKB cũ vẫn còn áp dụng.
          assign(100, ABSENT, CLASS_7B, MATH, before),
          assign(200, 2, CLASS_7A, MATH, before),
          assign(300, 3, CLASS_7A, MATH, from),
          assign(400, 4, CLASS_7B, LITERATURE, later),
          assign(500, 5, CLASS_7B, LITERATURE, from),
        ],
      }),
      REQUEST,
    );
    const flags = (staffId: number) => {
      const found = result.find((item) => item.staffId === staffId);
      return [found?.sameSubject, found?.teachesClass];
    };
    expect(flags(2)).toEqual([false, false]);
    expect(flags(3)).toEqual([true, false]);
    expect(flags(4)).toEqual([false, false]);
    expect(flags(5)).toEqual([false, true]);
    expect(result.find((item) => item.staffId === 3)?.reasons[0]).toBe("Cùng môn Toán");
  });

  it("số tiết trong tuần không tính ngày nghỉ, kể cả lượt dạy thay đã ghi từ trước", () => {
    const slots = [slot(1, 20, 2, 2, 1), slot(2, 20, 2, 3, 1)];
    const substitutions = [
      { date: "2027-01-12", slotId: 90, session: "S" as const, period: 2, substituteStaffId: 2 },
    ];
    const week = (holidays: SubstitutionContext["holidays"]) =>
      suggestSubstitutes(context({ slots, substitutions, holidays }), REQUEST)[0].periodsInWeek;
    expect(week([])).toBe(3);
    expect(week([{ name: "Nghỉ bão", fromDate: "2027-01-12", toDate: "2027-01-12" }])).toBe(1);
  });
});
