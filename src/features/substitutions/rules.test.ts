import { describe, expect, it } from "vitest";
import type { Leave, Session, VersionedSlot } from "@/domain";
import {
  buildRows,
  clashingSubstitutions,
  dutiesOnLeave,
  hasEnded,
  leavesOverlap,
  rankSubstitutes,
  releasedSubstitutions,
  requestProblem,
  substituteBlocks,
  summarizeByStaff,
  type BoardContext,
  type SubstitutionRecord,
} from "./rules";

// 11/01/2027 là thứ Hai.
const MONDAY = "2027-01-11";
const TUESDAY = "2027-01-12";
const NEXT_MONDAY = "2027-01-18";
const [ABSENT, HELPER, OTHER] = [1, 2, 3];
const ALL_TERM = { fromDate: null, toDate: null };

const slot = (
  id: number,
  staffId: number,
  weekday: number,
  period: number,
  { session = "S" as Session, versionId = 10 } = {},
): VersionedSlot => ({
  id,
  versionId,
  staffId,
  weekday,
  period,
  session,
  classId: 70 + staffId,
  assignmentId: staffId * 100,
});

const leave = (
  staffId: number,
  fromDate: string,
  toDate = fromDate,
  session: Session | null = null,
): Leave => ({ staffId, fromDate, toDate, session });

const record = (
  id: number,
  date: string,
  of: VersionedSlot,
  substituteStaffId = HELPER,
): SubstitutionRecord => ({
  id,
  date,
  slotId: of.id,
  session: of.session,
  period: of.period,
  absentStaffId: of.staffId,
  substituteStaffId,
  note: null,
});

const mondayFirst = slot(1, ABSENT, 2, 1);
const mondayAfternoon = slot(2, ABSENT, 2, 1, { session: "C" });
const tuesdaySecond = slot(3, ABSENT, 3, 2);
const helperTuesday = slot(4, HELPER, 3, 2);

function context(more: Partial<BoardContext> = {}): BoardContext {
  const person = (id: number, fullName: string) => ({
    id,
    code: `GV0${id}`,
    fullName,
    kind: "teacher" as const,
    departmentId: null,
    active: true,
  });
  return {
    semesters: [{ id: 1, startDate: "2027-01-11", endDate: "2027-05-22" }],
    versions: [{ id: 10, semesterId: 1, effectiveFrom: MONDAY, status: "published" }],
    slots: [mondayFirst, mondayAfternoon, tuesdaySecond, helperTuesday],
    assignments: [
      { id: 100, semesterId: 1, classId: 71, subjectId: 5, staffId: ABSENT, ...ALL_TERM },
      { id: 200, semesterId: 1, classId: 72, subjectId: 5, staffId: HELPER, ...ALL_TERM },
    ],
    staff: [person(ABSENT, "Lê An"), person(HELPER, "Trần Bình"), person(OTHER, "Vũ Cường")],
    staffSubjects: [],
    subjects: [{ id: 5, name: "Toán" }],
    classes: [
      { id: 71, name: "7A" },
      { id: 72, name: "7B" },
    ],
    periodTimes: [
      { session: "S", period: 1, startTime: "07:15", endTime: "08:00" },
      { session: "S", period: 2, startTime: "08:05", endTime: "08:50" },
    ],
    leaves: [],
    substitutions: [],
    shifts: [{ id: 1, name: "Trực ăn", startTime: "11:15", endTime: "12:15" }],
    duties: [],
    holidays: [],
    ...more,
  };
}

describe("leavesOverlap", () => {
  it("chồng khi chung ngày và chung buổi", () => {
    const base = leave(1, "2027-01-12", "2027-01-14");
    expect(leavesOverlap(base, leave(1, "2027-01-14", "2027-01-20", "C"))).toBe(true);
    expect(leavesOverlap(base, leave(1, "2027-01-15"))).toBe(false);
    expect(leavesOverlap(base, leave(1, "2027-01-11"))).toBe(false);
  });

  it("nghỉ sáng và nghỉ chiều cùng ngày không chồng nhau", () => {
    expect(leavesOverlap(leave(1, MONDAY, MONDAY, "S"), leave(1, MONDAY, MONDAY, "C"))).toBe(false);
    expect(leavesOverlap(leave(1, MONDAY, MONDAY, "S"), leave(1, MONDAY, MONDAY, "S"))).toBe(true);
  });
});

describe("releasedSubstitutions", () => {
  const records = [
    record(1, MONDAY, mondayFirst),
    record(2, MONDAY, mondayAfternoon),
    record(3, TUESDAY, tuesdaySecond),
  ];
  const before = [leave(ABSENT, MONDAY, TUESDAY)];
  const ids = (after: Leave[]) =>
    releasedSubstitutions(records, ABSENT, before, after).map((item) => item.id);

  it("nêu đúng các lượt không còn thuộc đơn khi rút ngắn, đổi buổi hoặc xóa", () => {
    expect(ids([leave(ABSENT, MONDAY)])).toEqual([3]);
    expect(ids([leave(ABSENT, MONDAY, TUESDAY, "S")])).toEqual([2]);
    expect(ids([])).toEqual([1, 2, 3]);
  });

  it("lượt còn được đơn khác phủ thì không tính", () => {
    expect(ids([leave(ABSENT, MONDAY), leave(ABSENT, TUESDAY, TUESDAY, "S")])).toEqual([]);
    expect(ids([leave(ABSENT, MONDAY), leave(OTHER, TUESDAY)])).toEqual([3]);
  });

  it("không đụng tới lượt vốn không thuộc đơn nào", () => {
    const stray = record(9, NEXT_MONDAY, mondayFirst);
    expect(releasedSubstitutions([stray], ABSENT, before, [])).toEqual([]);
  });
});

it("clashingSubstitutions chỉ lấy lượt người nghỉ đang nhận đúng buổi", () => {
  const records = [record(1, MONDAY, mondayFirst), record(2, MONDAY, mondayAfternoon, OTHER)];
  expect(clashingSubstitutions(records, leave(HELPER, MONDAY, MONDAY, "S"))).toHaveLength(1);
  expect(clashingSubstitutions(records, leave(HELPER, MONDAY, MONDAY, "C"))).toHaveLength(0);
  expect(clashingSubstitutions(records, leave(ABSENT, MONDAY))).toHaveLength(0);
});

describe("requestProblem", () => {
  const data = context({ leaves: [leave(ABSENT, MONDAY, MONDAY, "S")] });
  it("chấp nhận tiết có đơn nghỉ phủ", () => {
    expect(requestProblem(data, { date: MONDAY, slotId: 1 })).toBeNull();
  });
  it("từ chối ngày không khớp thứ, buổi không nghỉ, tiết không tồn tại", () => {
    expect(requestProblem(data, { date: TUESDAY, slotId: 1 })).toContain("Thứ Ba, còn tiết này học vào Thứ Hai");
    expect(requestProblem(data, { date: MONDAY, slotId: 2 })).toContain("không có đơn nghỉ");
    expect(requestProblem(data, { date: MONDAY, slotId: 99 })).toContain("Không tìm thấy");
  });
  it("từ chối ngày trường nghỉ và nêu tên ngày nghỉ", () => {
    const holidays = [{ name: "Hội thao", fromDate: MONDAY, toDate: MONDAY }];
    expect(requestProblem({ ...data, holidays }, { date: MONDAY, slotId: 1 })).toBe(
      "Ngày 11/01/2027 trường nghỉ (Hội thao) nên không cần dạy thay.",
    );
    expect(requestProblem({ ...data, holidays }, { date: NEXT_MONDAY, slotId: 1 })).toContain(
      "không có đơn nghỉ",
    );
  });
});

describe("buildRows", () => {
  const rowsOf = (more: Partial<BoardContext>, date = MONDAY, time = "07:00") =>
    buildRows(context(more), MONDAY, "2027-01-16", { date, time });

  it("liệt kê tiết theo ngày, buổi, tiết trong khoảng, bỏ ngày ngoài khoảng", () => {
    const rows = rowsOf({ leaves: [leave(ABSENT, "2027-01-04", NEXT_MONDAY)] });
    expect(rows.map((row) => [row.date, row.session, row.period, row.status])).toEqual([
      [MONDAY, "S", 1, "uncovered"],
      [MONDAY, "C", 1, "uncovered"],
      [TUESDAY, "S", 2, "uncovered"],
    ]);
    expect(rows[0]).toMatchObject({
      className: "7A",
      subjectName: "Toán",
      time: "07:15-08:00",
      absent: { code: "GV01", fullName: "Lê An" },
      assignable: true,
    });
    expect(rows[1].time).toBeNull();
  });

  it("đã có người thì là covered; người dạy thay xin nghỉ thì cần xem lại", () => {
    const leaves = [leave(ABSENT, MONDAY, MONDAY, "S")];
    const substitutions = [record(7, MONDAY, mondayFirst)];
    expect(rowsOf({ leaves, substitutions })).toMatchObject([
      { status: "covered", substitutionId: 7, substitute: { fullName: "Trần Bình" }, warnings: [] },
    ]);
    const clash = rowsOf({ leaves: [...leaves, leave(HELPER, MONDAY)], substitutions });
    expect(clash).toMatchObject([
      { status: "review", warnings: ["Đang nghỉ phép buổi này"], assignable: true },
    ]);
  });

  it("lượt không còn đơn nghỉ hoặc không còn trong TKB vẫn hiện và được nêu lý do", () => {
    const substitutions = [record(7, MONDAY, mondayFirst)];
    expect(rowsOf({ substitutions })).toMatchObject([
      { status: "review", assignable: false, warnings: ["Giáo viên vắng không còn đơn nghỉ buổi này"] },
    ]);
    const old = slot(50, ABSENT, 2, 1, { versionId: 9 });
    const rows = rowsOf({
      slots: [mondayFirst, old],
      leaves: [leave(ABSENT, MONDAY)],
      substitutions: [record(8, MONDAY, old)],
    });
    expect(rows.map((row) => [row.slotId, row.status, row.assignable])).toEqual([
      [1, "uncovered", true],
      [50, "review", false],
    ]);
    expect(rows[1].warnings[0]).toContain("không có trong thời khóa biểu áp dụng");
    expect(rows[1].onLeave).toBe(true);
  });

  it("mỗi lượt vào đúng một cột tính công", () => {
    const leaves = [leave(ABSENT, MONDAY, TUESDAY)];
    const tally = (more: Partial<BoardContext>, date: string, time?: string) =>
      rowsOf(more, date, time)
        .filter((row) => row.substitute)
        .map((row) => row.tally);
    const substitutions = [
      record(1, MONDAY, mondayFirst),
      record(2, TUESDAY, tuesdaySecond, OTHER),
    ];
    expect(tally({ leaves, substitutions }, "2027-01-10")).toEqual(["upcoming", "upcoming"]);
    // Lượt của hôm nay tính là đã dạy.
    expect(tally({ leaves, substitutions }, MONDAY)).toEqual(["taught", "upcoming"]);
    // Người dạy thay cũng nghỉ: cần xem lại, kể cả khi đã qua ngày hoặc chưa tới.
    const clash = [...leaves, leave(HELPER, MONDAY), leave(OTHER, TUESDAY)];
    expect(tally({ leaves: clash, substitutions }, MONDAY)).toEqual(["review", "review"]);
    expect(tally({ leaves: clash, substitutions }, NEXT_MONDAY)).toEqual(["review", "review"]);
    // Đơn nghỉ đã bị xóa: chỉ tính lượt đã diễn ra.
    expect(tally({ substitutions }, MONDAY, "07:59")).toEqual(["review", "review"]);
    expect(tally({ substitutions }, MONDAY, "08:00")).toEqual(["taught", "review"]);
    expect(tally({ substitutions }, NEXT_MONDAY)).toEqual(["taught", "taught"]);
    // Không còn đơn nghỉ và người dạy thay lại vắng hôm đó thì không thể đã dạy.
    expect(tally({ leaves: [leave(HELPER, MONDAY)], substitutions }, NEXT_MONDAY)).toEqual([
      "review",
      "taught",
    ]);
  });

  it("người dạy thay ngừng hoạt động chỉ cảnh báo cho lượt chưa qua", () => {
    const base = context();
    const more = {
      staff: base.staff.map((person) => ({ ...person, active: person.id !== HELPER })),
      leaves: [leave(ABSENT, MONDAY, MONDAY, "S")],
      substitutions: [record(7, MONDAY, mondayFirst)],
    };
    expect(rowsOf(more)[0].status).toBe("review");
    expect(rowsOf(more, TUESDAY)[0].status).toBe("covered");
  });
});

it("dutiesOnLeave chỉ lấy ca chưa diễn ra trong khoảng, mỗi lượt một lần", () => {
  const duty = (id: number, date: string, status: "planned" | "done" = "planned") => ({
    id,
    date,
    status,
    shiftId: 1,
    locationId: 1,
    staffId: ABSENT,
  });
  const data = context({
    // Ca 11:15-12:15 vắt qua 12:00 nên cả hai đơn đều phủ.
    leaves: [leave(ABSENT, MONDAY, NEXT_MONDAY, "S"), leave(ABSENT, MONDAY, NEXT_MONDAY, "C")],
    duties: [duty(3, TUESDAY), duty(1, MONDAY), duty(2, MONDAY, "done"), duty(4, NEXT_MONDAY)],
  });
  expect(dutiesOnLeave(data, MONDAY, "2027-01-16").map((item) => item.id)).toEqual([1, 3]);
});

it("hasEnded: qua ngày, hoặc hôm nay mà đã hết giờ theo khung giờ", () => {
  const { periodTimes } = context();
  const lesson = { date: MONDAY, session: "S" as const, period: 1 };
  const at = (date: string, time: string) => hasEnded(periodTimes, lesson, { date, time });
  expect(at(TUESDAY, "00:00")).toBe(true);
  expect(at("2027-01-10", "23:59")).toBe(false);
  expect(at(MONDAY, "07:59")).toBe(false);
  expect(at(MONDAY, "08:00")).toBe(true);
  // Chưa khai báo giờ thì chưa coi là xong trong ngày.
  const unknown = { ...lesson, session: "C" as const };
  expect(hasEnded(periodTimes, unknown, { date: MONDAY, time: "23:59" })).toBe(false);
  expect(hasEnded(periodTimes, unknown, { date: TUESDAY, time: "00:00" })).toBe(true);
});

describe("ghi bù người nay đã ngừng hoạt động", () => {
  const base = context();
  const data = context({
    staff: base.staff.map((person) => ({ ...person, active: person.id !== HELPER })),
    leaves: [leave(ABSENT, MONDAY, TUESDAY)],
  });
  const monday = { date: MONDAY, slotId: mondayFirst.id };

  it("chỉ cho phép khi ngày đã qua", () => {
    expect(substituteBlocks(data, monday, HELPER, MONDAY)).toEqual(["Đã ngừng hoạt động"]);
    expect(substituteBlocks(data, monday, HELPER, TUESDAY)).toEqual([]);
    const names = (today: string) => rankSubstitutes(data, monday, today).map((item) => item.fullName);
    expect(names(MONDAY)).toEqual(["Vũ Cường"]);
    expect(names(TUESDAY)).toEqual(["Trần Bình", "Vũ Cường"]);
    expect(rankSubstitutes(data, monday, TUESDAY)[0].reasons.at(-1)).toBe("Nay đã ngừng hoạt động");
  });

  it("vẫn bị chặn vì lý do khác", () => {
    // Thứ Ba tiết 2 người này đang dạy lớp của mình.
    const tuesday = { date: TUESDAY, slotId: tuesdaySecond.id };
    expect(substituteBlocks(data, tuesday, HELPER, NEXT_MONDAY)).toEqual(["Đang dạy lớp 7B tiết này"]);
    expect(rankSubstitutes(data, tuesday, NEXT_MONDAY).map((item) => item.staffId)).toEqual([OTHER]);
  });
});

describe("summarizeByStaff", () => {
  const summary = (more: Partial<BoardContext>, date = MONDAY) =>
    summarizeByStaff(buildRows(context(more), MONDAY, "2027-01-31", { date, time: "07:00" }));
  const table = ({ staff }: ReturnType<typeof summary>) =>
    staff.map((item) => [
      item.fullName,
      item.taught,
      item.upcoming,
      item.review,
      item.assigned,
      item.missed,
      item.uncovered,
    ]);

  it("tách lượt đã dạy, chưa tới ngày, cần xem lại; các cột cộng đúng tổng số lượt", () => {
    const substitutions = [
      record(1, MONDAY, mondayFirst),
      record(2, TUESDAY, tuesdaySecond, OTHER),
      record(3, MONDAY, mondayAfternoon, OTHER),
    ];
    const leaves = [leave(ABSENT, MONDAY, TUESDAY), leave(OTHER, MONDAY, MONDAY, "C")];
    const result = summary({ leaves, substitutions });
    expect(table(result)).toEqual([
      ["Lê An", 0, 0, 0, 0, 3, 0],
      ["Trần Bình", 1, 0, 0, 1, 0, 0],
      ["Vũ Cường", 0, 1, 1, 2, 0, 0],
    ]);
    expect(result.total).toEqual({
      taught: 1,
      upcoming: 1,
      review: 1,
      assigned: 3,
      missed: 3,
      uncovered: 0,
    });
  });

  it("đơn nghỉ bị xóa: vẫn tính cho người đã dạy, không tính vắng", () => {
    const result = summary({ substitutions: [record(1, MONDAY, mondayFirst)] }, TUESDAY);
    expect(table(result)).toEqual([["Trần Bình", 1, 0, 0, 1, 0, 0]]);
  });

  it("lượt trên bản TKB cũ không làm đếm đôi tiết vắng", () => {
    const old = slot(50, ABSENT, 2, 1, { versionId: 9 });
    const result = summary({
      slots: [mondayFirst, old],
      leaves: [leave(ABSENT, MONDAY)],
      substitutions: [record(8, MONDAY, old)],
    });
    expect(table(result)).toEqual([
      ["Lê An", 0, 0, 0, 0, 1, 1],
      ["Trần Bình", 0, 0, 1, 1, 0, 0],
    ]);
  });
});
