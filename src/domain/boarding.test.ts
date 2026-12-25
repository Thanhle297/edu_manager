import { describe, expect, it } from "vitest";
import {
  affectedDuties,
  copyWeek,
  createDutyChecker,
  findDutyConflicts,
  summarizeDutyPay,
  type DutyContext,
  type DutyPayInput,
} from "./boarding";
import type { BoardingDuty, Leave, Session, VersionedSlot } from "./types";

const MONDAY = "2027-01-11";
const NEXT_MONDAY = "2027-01-18";
const AN = 1;
const BINH = 2;
const MEAL = 1;
const NAP = 2;
const EARLY = 3;

const shifts = [
  { id: MEAL, name: "Trực ăn", startTime: "11:15", endTime: "12:00" },
  { id: NAP, name: "Trực ngủ", startTime: "12:00", endTime: "13:30" },
  { id: EARLY, name: "Chuẩn bị", startTime: "10:30", endTime: "11:30" },
];

let nextId = 0;
function duty(
  date: string,
  shiftId: number,
  staffId: number,
  more: Partial<BoardingDuty> = {},
): BoardingDuty {
  nextId += 1;
  return { id: nextId, date, shiftId, staffId, locationId: 1, status: "planned", ...more };
}

function slot(
  id: number,
  staffId: number,
  weekday: number,
  period: number,
  session: Session = "S",
  versionId = 20,
): VersionedSlot {
  return { id, versionId, staffId, weekday, period, session, classId: 72, assignmentId: 1 };
}

const leave = (
  staffId: number,
  fromDate: string,
  toDate = fromDate,
  session: Session | null = null,
): Leave => ({ staffId, fromDate, toDate, session });

function context(overrides: Partial<DutyContext> = {}): DutyContext {
  return {
    semesters: [{ id: 2, startDate: "2027-01-11", endDate: "2027-05-25" }],
    versions: [
      { id: 20, semesterId: 2, effectiveFrom: "2027-01-11", status: "published" },
      { id: 21, semesterId: 2, effectiveFrom: NEXT_MONDAY, status: "published" },
    ],
    slots: [],
    shifts,
    duties: [],
    staff: [
      { id: AN, fullName: "Nguyễn Thị An", active: true },
      { id: BINH, fullName: "Trần Văn Bình", active: true },
    ],
    classes: [{ id: 72, name: "7B" }],
    periodTimes: [
      { session: "S", period: 4, startTime: "09:45", endTime: "10:30" },
      { session: "S", period: 5, startTime: "10:35", endTime: "11:20" },
      { session: "C", period: 1, startTime: "13:30", endTime: "14:15" },
    ],
    substitutions: [],
    leaves: [],
    holidays: [],
    ...overrides,
  };
}

const candidate = { date: MONDAY, shiftId: MEAL, staffId: AN };
const conflictsOf = (overrides: Partial<DutyContext>, target = candidate) =>
  findDutyConflicts(target, context(overrides));
const codes = (items: { code: string }[]) => items.map((item) => item.code);

describe("findDutyConflicts", () => {
  it("không vướng gì thì xếp được", () => {
    expect(conflictsOf({ duties: [duty(MONDAY, MEAL, BINH), duty("2027-01-12", MEAL, AN)] })).toEqual(
      [],
    );
  });

  it("đã có trong chính ca đó, kể cả lượt đã báo vắng", () => {
    expect(conflictsOf({ duties: [duty(MONDAY, MEAL, AN)] })).toEqual([
      {
        code: "already_assigned",
        message: 'Nguyễn Thị An đã có trong ca "Trực ăn" ngày 11/01/2027',
      },
    ]);
    expect(codes(conflictsOf({ duties: [duty(MONDAY, MEAL, AN, { status: "absent" })] }))).toEqual([
      "already_assigned",
    ]);
  });

  it("sửa một lượt thì không tự vướng chính nó", () => {
    const current = duty(MONDAY, MEAL, AN);
    expect(
      findDutyConflicts({ ...candidate, id: current.id }, context({ duties: [current] })),
    ).toEqual([]);
  });

  it("chồng giờ với ca khác; chạm mép hoặc ca đã báo vắng thì không vướng", () => {
    expect(conflictsOf({ duties: [duty(MONDAY, EARLY, AN)] })).toEqual([
      {
        code: "duty_overlap",
        message: 'Nguyễn Thị An đã trực ca "Chuẩn bị" (10:30-11:30) trùng giờ ngày 11/01/2027',
      },
    ]);
    expect(conflictsOf({ duties: [duty(MONDAY, NAP, AN)] })).toEqual([]);
    expect(conflictsOf({ duties: [duty(MONDAY, EARLY, AN, { status: "absent" })] })).toEqual([]);
  });

  it("chồng giờ dạy theo bản TKB áp dụng ngày đó", () => {
    const slots = [slot(1, AN, 2, 5), slot(2, AN, 2, 4), slot(3, BINH, 2, 5)];
    expect(conflictsOf({ slots })).toEqual([
      {
        code: "teaching",
        message:
          'Nguyễn Thị An đang dạy lớp 7B tiết 5 buổi sáng (10:35-11:20) trùng giờ ca "Trực ăn"',
      },
    ]);
    // Tuần sau đã chuyển sang bản 21, không còn tiết này.
    expect(conflictsOf({ slots }, { ...candidate, date: NEXT_MONDAY })).toEqual([]);
    // Tiết chiều bắt đầu 13:30, đúng lúc ca ngủ kết thúc.
    expect(
      conflictsOf({ slots: [slot(1, AN, 2, 1, "C")] }, { ...candidate, shiftId: NAP }),
    ).toEqual([]);
  });

  it("chồng giờ tiết dạy thay", () => {
    const substitution = {
      date: MONDAY,
      slotId: 9,
      session: "S" as const,
      period: 5,
      substituteStaffId: AN,
    };
    expect(conflictsOf({ slots: [slot(9, BINH, 2, 5)], substitutions: [substitution] })).toEqual([
      {
        code: "substituting",
        message:
          'Nguyễn Thị An đang dạy thay lớp 7B tiết 5 buổi sáng (10:35-11:20) trùng giờ ca "Trực ăn"',
      },
    ]);
    expect(conflictsOf({ substitutions: [substitution] })[0].message).toContain(
      "đang dạy thay tiết 5 buổi sáng",
    );
    expect(conflictsOf({ substitutions: [{ ...substitution, period: 4 }] })).toEqual([]);
  });

  it("nghỉ phép theo buổi: sáng đến 12:00, chiều từ 12:00", () => {
    const onLeave = (session: Session | null, shiftId: number) =>
      codes(conflictsOf({ leaves: [leave(AN, MONDAY, MONDAY, session)] }, { ...candidate, shiftId }));
    expect(onLeave(null, MEAL)).toEqual(["on_leave"]);
    expect(onLeave("S", MEAL)).toEqual(["on_leave"]);
    expect(onLeave("C", MEAL)).toEqual([]);
    expect(onLeave("S", NAP)).toEqual([]);
    expect(onLeave("C", NAP)).toEqual(["on_leave"]);
    expect(codes(conflictsOf({ leaves: [leave(AN, "2027-01-12", "2027-01-15")] }))).toEqual([]);
  });

  it("buổi đã nghỉ thì tiết của buổi đó không gây thêm xung đột", () => {
    const overrides = { slots: [slot(1, AN, 2, 5)], leaves: [leave(AN, MONDAY)] };
    expect(codes(conflictsOf(overrides))).toEqual(["on_leave"]);
  });

  it("tiết chưa khai báo giờ thì báo, không bỏ qua", () => {
    expect(conflictsOf({ slots: [slot(1, AN, 2, 6)] })).toEqual([
      {
        code: "missing_period_time",
        message:
          "Nguyễn Thị An có tiết 6 buổi sáng nhưng chưa khai báo giờ của tiết này nên không đối chiếu được",
      },
    ]);
  });

  it("ca, nhân sự không tồn tại hoặc đã ngừng hoạt động", () => {
    expect(codes(conflictsOf({}, { ...candidate, shiftId: 99 }))).toEqual(["shift_not_found"]);
    expect(codes(conflictsOf({}, { ...candidate, staffId: 99 }))).toEqual(["staff_not_found"]);
    const staff = [{ id: AN, fullName: "Nguyễn Thị An", active: false }];
    expect(codes(conflictsOf({ staff }))).toEqual(["inactive"]);
  });

  it("ngày nghỉ của trường: nêu tên ngày nghỉ, không kèm lý do khác", () => {
    const holidays = [{ name: "Tết Dương lịch", fromDate: "2027-01-10", toDate: MONDAY }];
    const overrides = { holidays, slots: [slot(1, AN, 2, 5)], leaves: [leave(AN, MONDAY)] };
    expect(conflictsOf(overrides)).toEqual([
      { code: "holiday", message: "Ngày 11/01/2027 trường nghỉ (Tết Dương lịch)" },
    ]);
    expect(conflictsOf(overrides, { ...candidate, date: "2027-01-12" })).toEqual([]);
  });

  it("createDutyChecker cho cùng kết quả", () => {
    const data = context({ duties: [duty(MONDAY, EARLY, AN)] });
    const check = createDutyChecker(data);
    for (const staffId of [AN, BINH]) {
      expect(check({ ...candidate, staffId })).toEqual(
        findDutyConflicts({ ...candidate, staffId }, data),
      );
    }
  });
});

describe("copyWeek", () => {
  it("dời đúng 7 ngày, trạng thái planned, không mang theo đơn giá", () => {
    const source = [
      { ...duty("2027-01-12", MEAL, AN, { status: "done" }), rateVndSnapshot: 50_000 },
      duty(MONDAY, NAP, AN, { status: "absent" }),
      duty(MONDAY, MEAL, BINH, { locationId: 5 }),
      // Lượt ngoài tuần nguồn không được chép.
      duty("2027-01-10", MEAL, AN),
      duty(NEXT_MONDAY, MEAL, 3),
    ];
    // Ngày bất kỳ trong tuần đều được.
    const { created, skipped } = copyWeek(
      context({ duties: source }),
      "2027-01-14",
      "2027-01-24",
    );
    const copied = { status: "planned", rateVndSnapshot: null };
    expect(created).toEqual([
      { date: NEXT_MONDAY, shiftId: MEAL, locationId: 5, staffId: BINH, ...copied },
      { date: NEXT_MONDAY, shiftId: NAP, locationId: 1, staffId: AN, ...copied },
      { date: "2027-01-19", shiftId: MEAL, locationId: 1, staffId: AN, ...copied },
    ]);
    expect(skipped).toEqual([]);
  });

  it("bỏ qua lượt đã có và lượt xung đột, báo từng lượt kèm lý do", () => {
    const source = [
      duty(MONDAY, MEAL, AN),
      duty(MONDAY, MEAL, BINH),
      duty("2027-01-13", MEAL, AN),
      duty("2027-01-14", MEAL, AN),
    ];
    const result = copyWeek(
      context({
        duties: [...source, duty(NEXT_MONDAY, MEAL, AN)],
        leaves: [leave(AN, "2027-01-20")],
        slots: [slot(1, AN, 5, 5, "S", 21)],
      }),
      MONDAY,
      NEXT_MONDAY,
    );
    expect(result.created.map((item) => [item.date, item.staffId])).toEqual([[NEXT_MONDAY, BINH]]);
    expect(
      result.skipped.map((item) => [item.source.id, item.date, codes(item.conflicts)]),
    ).toEqual([
      [source[0].id, NEXT_MONDAY, ["already_assigned"]],
      [source[2].id, "2027-01-20", ["on_leave"]],
      [source[3].id, "2027-01-21", ["teaching"]],
    ]);
  });

  it("bỏ qua ngày nghỉ ở tuần đích; ngày nghỉ ở tuần nguồn không ảnh hưởng", () => {
    const source = [duty(MONDAY, MEAL, AN), duty("2027-01-12", MEAL, AN)];
    const holidays = [
      { name: "Nghỉ bão", fromDate: MONDAY, toDate: MONDAY },
      { name: "Lễ trường", fromDate: "2027-01-19", toDate: "2027-01-19" },
    ];
    const result = copyWeek(context({ duties: source, holidays }), MONDAY, NEXT_MONDAY);
    expect(result.created.map((item) => item.date)).toEqual([NEXT_MONDAY]);
    expect(result.skipped).toEqual([
      {
        source: source[1],
        date: "2027-01-19",
        conflicts: [{ code: "holiday", message: "Ngày 19/01/2027 trường nghỉ (Lễ trường)" }],
      },
    ]);
  });

  it("chép hai lần liên tiếp thì lần sau không tạo thêm", () => {
    const source = [duty(MONDAY, MEAL, AN), duty("2027-01-12", NAP, BINH)];
    const first = copyWeek(context({ duties: source }), MONDAY, NEXT_MONDAY);
    expect(first.created).toHaveLength(2);
    const created = first.created.map((item, index) => ({ ...item, id: 9000 + index }));
    const second = copyWeek(context({ duties: [...source, ...created] }), MONDAY, NEXT_MONDAY);
    expect(second.created).toEqual([]);
    expect(second.skipped).toHaveLength(2);
  });

  it("hai lượt nguồn chồng giờ nhau thì chỉ chép lượt đầu", () => {
    const source = [duty(MONDAY, MEAL, AN), duty(MONDAY, EARLY, AN)];
    const result = copyWeek(context({ duties: source }), MONDAY, NEXT_MONDAY);
    expect(result.created.map((item) => item.shiftId)).toEqual([EARLY]);
    expect(result.skipped.map((item) => item.source.shiftId)).toEqual([MEAL]);
  });

  it("chép qua năm mới", () => {
    const data = context({ duties: [duty("2026-12-31", MEAL, AN)] });
    const { created } = copyWeek(data, "2026-12-28", "2027-01-04");
    expect(created.map((item) => item.date)).toEqual(["2027-01-07"]);
  });
});

describe("affectedDuties", () => {
  it("lấy ca chưa trực trong khoảng nghỉ, đúng buổi, xếp theo ngày và giờ", () => {
    const duties = [
      duty("2027-01-12", MEAL, AN),
      duty(MONDAY, NAP, AN),
      duty(MONDAY, MEAL, AN),
      duty(MONDAY, MEAL, BINH),
      duty("2027-01-13", MEAL, AN, { status: "done" }),
      duty("2027-01-14", MEAL, AN),
      duty("2027-01-12", 99, AN),
    ];
    const ids = (value: Leave) => affectedDuties(value, duties, shifts).map((item) => item.id);
    expect(ids(leave(AN, MONDAY, "2027-01-13"))).toEqual([
      duties[2].id,
      duties[1].id,
      duties[0].id,
    ]);
    expect(ids(leave(AN, MONDAY, MONDAY, "C"))).toEqual([duties[1].id]);
  });
});

describe("summarizeDutyPay", () => {
  const paid = (
    id: number,
    date: string,
    shiftId: number,
    staffId: number,
    rateVndSnapshot: number | null,
    status: BoardingDuty["status"] = "done",
  ) => ({ id, date, shiftId, staffId, rateVndSnapshot, status });
  const input = (duties: DutyPayInput["duties"]): DutyPayInput => ({
    duties,
    shifts,
    staff: context().staff,
  });

  it("gộp theo người và loại ca theo đơn giá đã chốt, chỉ tính lượt đã trực trong tháng", () => {
    const summary = summarizeDutyPay(
      "2027-01",
      input([
        paid(1, "2027-01-12", NAP, BINH, 40_000),
        paid(2, "2027-01-01", MEAL, AN, 50_000),
        // Đơn giá đổi giữa tháng: mỗi lượt giữ giá của mình.
        paid(3, "2027-01-31", MEAL, AN, 60_000),
        paid(4, "2027-01-20", NAP, AN, 0),
        paid(5, "2027-01-21", MEAL, AN, 50_000, "planned"),
        paid(6, "2027-01-22", MEAL, AN, 50_000, "absent"),
        paid(7, "2027-02-01", MEAL, AN, 50_000),
        paid(8, "2026-12-31", MEAL, AN, 50_000),
      ]),
    );
    expect(summary).toEqual({
      month: "2027-01",
      staff: [
        {
          staffId: AN,
          fullName: "Nguyễn Thị An",
          count: 3,
          amountVnd: 110_000,
          missingRateCount: 0,
          shifts: [
            { shiftId: MEAL, shiftName: "Trực ăn", count: 2, amountVnd: 110_000, missingRateCount: 0 },
            // Đơn giá 0 đồng là giá hợp lệ, khác với thiếu đơn giá.
            { shiftId: NAP, shiftName: "Trực ngủ", count: 1, amountVnd: 0, missingRateCount: 0 },
          ],
        },
        {
          staffId: BINH,
          fullName: "Trần Văn Bình",
          count: 1,
          amountVnd: 40_000,
          missingRateCount: 0,
          shifts: [
            { shiftId: NAP, shiftName: "Trực ngủ", count: 1, amountVnd: 40_000, missingRateCount: 0 },
          ],
        },
      ],
      total: { count: 4, amountVnd: 150_000, missingRateCount: 0 },
      warnings: [],
    });
  });

  it("lượt thiếu đơn giá chốt được báo riêng, không âm thầm tính 0 đồng", () => {
    const summary = summarizeDutyPay(
      "2027-01",
      input([
        paid(1, "2027-01-12", MEAL, AN, 50_000),
        paid(2, "2027-01-13", MEAL, AN, null),
        paid(3, "2027-01-14", 99, AN, 10_000),
      ]),
    );
    expect(summary.total).toEqual({ count: 3, amountVnd: 60_000, missingRateCount: 1 });
    expect(summary.staff[0].shifts.map((item) => [item.shiftName, item.missingRateCount])).toEqual([
      ["Trực ăn", 1],
      ["Ca #99", 0],
    ]);
    expect(summary.warnings).toEqual([
      {
        code: "missing_rate",
        dutyId: 2,
        staffId: AN,
        message:
          'Lượt trực ca "Trực ăn" ngày 13/01/2027 của Nguyễn Thị An chưa có đơn giá chốt, chưa tính tiền',
      },
    ]);
  });

  it("tháng không có lượt nào", () => {
    expect(summarizeDutyPay("2027-02", input([]))).toEqual({
      month: "2027-02",
      staff: [],
      total: { count: 0, amountVnd: 0, missingRateCount: 0 },
      warnings: [],
    });
  });
});
