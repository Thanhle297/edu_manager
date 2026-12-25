import { describe, expect, it } from "vitest";
import { effectiveEnrollments, mealCounts, type BoardingEnrollment, type MealInput } from "./meals";

const MONDAY = "2027-01-11";
const SUNDAY = "2027-01-17";
const ROOM_1 = 1;
const ROOM_2 = 2;

const student = (id: number, fullName: string, classId: number | null, active = true) => ({
  id,
  fullName,
  classId,
  active,
});

const enroll = (
  id: number,
  studentId: number,
  more: Partial<BoardingEnrollment> = {},
): BoardingEnrollment => ({
  id,
  studentId,
  fromDate: "2027-01-01",
  toDate: null,
  weekdays: [2, 3, 4, 5, 6],
  mealLocationId: ROOM_1,
  dietNote: null,
  ...more,
});

function input(overrides: Partial<MealInput> = {}): MealInput {
  return {
    students: [
      student(1, "Nguyễn Văn Bảo", 61),
      student(2, "Trần Thị An", 61),
      student(3, "Lê Văn Cường", 62),
    ],
    enrollments: [enroll(1, 1), enroll(2, 2), enroll(3, 3, { mealLocationId: ROOM_2 })],
    attendance: [],
    classes: [
      { id: 62, name: "6B" },
      { id: 61, name: "6A" },
      { id: 63, name: "6C" },
    ],
    locations: [
      { id: ROOM_1, name: "Phòng ăn 1" },
      { id: ROOM_2, name: "Phòng ăn 2" },
    ],
    holidays: [],
    ...overrides,
  };
}

describe("mealCounts", () => {
  it("đếm theo lớp, theo phòng và tổng; chưa điểm danh vẫn tính suất", () => {
    expect(mealCounts(MONDAY, input())).toEqual({
      date: MONDAY,
      holiday: null,
      total: { registered: 3, absent: 0, meals: 3 },
      byClass: [
        { id: 62, name: "6B", registered: 1, absent: 0, meals: 1 },
        { id: 61, name: "6A", registered: 2, absent: 0, meals: 2 },
      ],
      byLocation: [
        { id: ROOM_1, name: "Phòng ăn 1", registered: 2, absent: 0, meals: 2 },
        { id: ROOM_2, name: "Phòng ăn 2", registered: 1, absent: 0, meals: 1 },
      ],
      dietNotes: [],
    });
  });

  it("trừ em báo vắng có phép và không phép, đúng ngày", () => {
    const result = mealCounts(
      MONDAY,
      input({
        attendance: [
          { studentId: 1, date: MONDAY, status: "excused" },
          { studentId: 3, date: MONDAY, status: "unexcused" },
          { studentId: 2, date: MONDAY, status: "present" },
          { studentId: 2, date: "2027-01-12", status: "excused" },
          { studentId: 99, date: MONDAY, status: "excused" },
        ],
      }),
    );
    expect(result.total).toEqual({ registered: 3, absent: 2, meals: 1 });
    expect(result.byClass.map((group) => [group.name, group.meals])).toEqual([
      ["6B", 0],
      ["6A", 1],
    ]);
  });

  it("chỉ tính đúng thứ đăng ký, đúng khoảng ngày và học sinh đang học", () => {
    const meals = (date: string, more: Partial<BoardingEnrollment>) =>
      mealCounts(date, input({ enrollments: [enroll(1, 1, more)] })).total.meals;
    expect(meals(MONDAY, { weekdays: [3, 5] })).toBe(0);
    expect(meals(MONDAY, { weekdays: [2] })).toBe(1);
    expect(meals(SUNDAY, {})).toBe(0);
    expect(meals(SUNDAY, { weekdays: [8] })).toBe(1);
    expect(meals(MONDAY, { fromDate: MONDAY, toDate: MONDAY })).toBe(1);
    expect(meals(MONDAY, { toDate: "2027-01-10" })).toBe(0);
    expect(meals(MONDAY, { fromDate: "2027-01-12" })).toBe(0);

    const inactive = input({ students: [student(1, "Nguyễn Văn Bảo", 61, false)] });
    expect(mealCounts(MONDAY, inactive).total.registered).toBe(0);
  });

  it("hai đăng ký chồng ngày chỉ tính một suất, theo đăng ký mới hơn", () => {
    const enrollments = [
      enroll(5, 1, { fromDate: "2027-01-08", mealLocationId: ROOM_2 }),
      enroll(4, 1, { fromDate: "2027-01-04" }),
      enroll(6, 1, { fromDate: "2027-01-08", mealLocationId: null }),
    ];
    const result = mealCounts(MONDAY, input({ enrollments }));
    expect(result.total.meals).toBe(1);
    expect(effectiveEnrollments(MONDAY, enrollments).get(1)?.id).toBe(6);
    const two = enrollments.slice(0, 2);
    expect(effectiveEnrollments(MONDAY, two).get(1)?.id).toBe(5);
    expect(effectiveEnrollments(MONDAY, two.reverse()).get(1)?.id).toBe(5);
  });

  it("đăng ký mới thay hẳn đăng ký cũ, kể cả thứ mà bản mới không còn đăng ký", () => {
    const older = enroll(1, 1, { fromDate: MONDAY, weekdays: [2, 3, 4] });
    const newer = enroll(2, 1, { fromDate: "2027-03-01", weekdays: [2, 3] });
    const meals = (date: string, enrollments: BoardingEnrollment[]) =>
      mealCounts(date, input({ enrollments })).total.meals;
    for (const enrollments of [
      [older, newer],
      [newer, older],
    ]) {
      // Thứ Tư 03/03/2027: bản cũ có thứ Tư nhưng bản mới đang áp dụng thì không.
      expect(meals("2027-03-03", enrollments)).toBe(0);
      expect(meals("2027-03-02", enrollments)).toBe(1);
      // Thứ Tư 24/02/2027: bản mới chưa bắt đầu nên vẫn theo bản cũ.
      expect(meals("2027-02-24", enrollments)).toBe(1);
    }
  });

  it("đăng ký mới hết hạn thì quay về đăng ký cũ còn hiệu lực", () => {
    const enrollments = [
      enroll(1, 1, { fromDate: MONDAY, weekdays: [2, 3, 4] }),
      enroll(2, 1, { fromDate: "2027-03-01", toDate: "2027-03-05", weekdays: [2, 3] }),
    ];
    expect(effectiveEnrollments("2027-03-03", enrollments).has(1)).toBe(false);
    // Thứ Tư 10/03/2027.
    expect(effectiveEnrollments("2027-03-10", enrollments).get(1)?.id).toBe(1);
  });

  it("ngày nghỉ: 0 suất ở mọi nhóm kèm tên ngày nghỉ; ngày kề bên không đổi", () => {
    const holiday = { name: "Nghỉ bão", fromDate: MONDAY, toDate: "2027-01-12" };
    const more: Partial<MealInput> = {
      enrollments: [enroll(1, 1, { dietNote: "Ăn chay" }), enroll(2, 2), enroll(3, 3)],
      attendance: [{ studentId: 2, date: MONDAY, status: "excused" }],
    };
    const normal = mealCounts(MONDAY, input(more));
    const closed = mealCounts(MONDAY, input({ ...more, holidays: [holiday] }));
    const none = { registered: 0, absent: 0, meals: 0 };
    expect(normal.total.meals).toBe(2);
    expect(closed).toMatchObject({ holiday: "Nghỉ bão", total: none, dietNotes: [] });
    expect(closed.byClass).toEqual(normal.byClass.map((group) => ({ ...group, ...none })));
    expect(closed.byLocation).toEqual(normal.byLocation.map((group) => ({ ...group, ...none })));
    // Dữ liệu còn nguyên: bỏ ngày nghỉ thì trở lại số cũ, ngày khác không bị ảnh hưởng.
    expect(mealCounts(MONDAY, input({ ...more, holidays: [] }))).toEqual(normal);
    const next = mealCounts("2027-01-13", input({ ...more, holidays: [holiday] }));
    expect(next).toMatchObject({ holiday: null, total: { registered: 3, absent: 0, meals: 3 } });
  });

  it("nhóm chưa xếp lớp, chưa xếp phòng đứng cuối và vẫn được đếm", () => {
    const result = mealCounts(
      MONDAY,
      input({
        students: [
          student(1, "Nguyễn Văn Bảo", null),
          student(2, "Trần Thị An", 99),
          student(3, "Lê Văn Cường", 61),
        ],
        enrollments: [enroll(1, 1, { mealLocationId: null }), enroll(2, 2), enroll(3, 3)],
      }),
    );
    expect(result.byClass.map((group) => [group.id, group.name])).toEqual([
      [61, "6A"],
      [99, "Lớp #99"],
      [null, "Chưa xếp lớp"],
    ]);
    expect(result.byLocation.map((group) => [group.name, group.meals])).toEqual([
      ["Phòng ăn 1", 2],
      ["Chưa xếp phòng ăn", 1],
    ]);
  });

  it("ghi chú ăn kiêng chỉ gồm em ăn ngày đó, theo lớp rồi theo tên", () => {
    const result = mealCounts(
      MONDAY,
      input({
        students: [
          student(1, "Nguyễn Văn Bảo", 61),
          student(2, "Trần Thị An", 61),
          student(3, "Lê Văn Cường", 62),
          student(4, "Phạm Văn Dũng", 62),
          student(5, "Vũ Thị Em", 62),
        ],
        enrollments: [
          enroll(1, 1, { dietNote: " Dị ứng tôm " }),
          enroll(2, 2, { dietNote: "Ăn chay" }),
          enroll(3, 3, { dietNote: "Không ăn thịt bò", mealLocationId: ROOM_2 }),
          enroll(4, 4, { dietNote: "Dị ứng sữa" }),
          enroll(5, 5, { dietNote: "   " }),
        ],
        attendance: [{ studentId: 4, date: MONDAY, status: "excused" }],
      }),
    );
    expect(result.dietNotes).toEqual([
      {
        studentId: 3,
        fullName: "Lê Văn Cường",
        classId: 62,
        className: "6B",
        mealLocationId: ROOM_2,
        locationName: "Phòng ăn 2",
        note: "Không ăn thịt bò",
      },
      expect.objectContaining({ fullName: "Trần Thị An", className: "6A", note: "Ăn chay" }),
      expect.objectContaining({ fullName: "Nguyễn Văn Bảo", note: "Dị ứng tôm" }),
    ]);
  });
});
