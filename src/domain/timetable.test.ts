import { describe, expect, it } from "vitest";
import {
  activeVersion,
  appliedDates,
  cellKey,
  findConflictsByCell,
  findMoveConflicts,
  findPlacementConflicts,
  findSwapConflicts,
  listTimetableIssues,
  remainingPeriods,
  semesterOn,
  type TimetableData,
} from "./timetable";
import type { Session, TimetableSlot, TimetableVersion } from "./types";

const AN = 1;
const BINH = 2;
const CLASS_7A = 71;
const CLASS_7B = 72;
const allTerm = { fromDate: null, toDate: null };
const assignments = [
  { id: 101, classId: CLASS_7A, subjectId: 1, staffId: AN, periodsPerWeek: 2, ...allTerm },
  { id: 102, classId: CLASS_7B, subjectId: 1, staffId: AN, periodsPerWeek: 2, ...allTerm },
  { id: 103, classId: CLASS_7A, subjectId: 2, staffId: BINH, periodsPerWeek: 1.5, ...allTerm },
  { id: 104, classId: CLASS_7B, subjectId: 2, staffId: BINH, periodsPerWeek: 1, ...allTerm },
];

/** Khoảng ngày bản TKB áp dụng. */
const applied = { from: "2027-01-18", to: "2027-05-22" };

let nextId = 0;
function slot(
  assignmentId: number,
  weekday: number,
  period: number,
  session: Session = "S",
): TimetableSlot {
  const assignment = assignments.find((item) => item.id === assignmentId)!;
  nextId += 1;
  return {
    id: nextId,
    weekday,
    session,
    period,
    assignmentId,
    classId: assignment.classId,
    staffId: assignment.staffId,
  };
}

function timetable(...slots: TimetableSlot[]): TimetableData {
  return {
    slots,
    assignments,
    classes: [
      { id: CLASS_7A, name: "7A" },
      { id: CLASS_7B, name: "7B" },
    ],
    staff: [
      { id: AN, fullName: "Nguyễn Thị An" },
      { id: BINH, fullName: "Trần Văn Bình" },
    ],
    subjects: [
      { id: 1, name: "Toán" },
      { id: 2, name: "Ngữ văn" },
    ],
    applied,
  };
}

const at = (weekday: number, period: number, session: Session = "S") => ({
  weekday,
  period,
  session,
});
const codes = (items: { code: string }[]) => items.map((item) => item.code);

describe("findPlacementConflicts", () => {
  it("ô trống thì đặt được", () => {
    const data = timetable(slot(101, 2, 1));
    expect(findPlacementConflicts(data, { assignmentId: 101, ...at(2, 2) })).toEqual([]);
    // Cùng tiết 1 nhưng buổi chiều hoặc thứ khác thì không vướng.
    expect(findPlacementConflicts(data, { assignmentId: 101, ...at(2, 1, "C") })).toEqual([]);
    expect(findPlacementConflicts(data, { assignmentId: 101, ...at(3, 1) })).toEqual([]);
  });

  it("GV đang dạy lớp khác", () => {
    const busy = slot(102, 2, 1);
    expect(findPlacementConflicts(timetable(busy), { assignmentId: 101, ...at(2, 1) })).toEqual([
      {
        code: "staff_busy",
        message: "Nguyễn Thị An đang dạy lớp 7B tiết này",
        slotId: busy.id,
      },
    ]);
  });

  it("lớp đã có tiết", () => {
    const busy = slot(103, 2, 1);
    expect(findPlacementConflicts(timetable(busy), { assignmentId: 101, ...at(2, 1) })).toEqual([
      {
        code: "class_busy",
        message: "Lớp 7A đã có tiết Ngữ văn của Trần Văn Bình ở tiết này",
        slotId: busy.id,
      },
    ]);
  });

  it("đã xếp đủ số tiết phân công; tiết lẻ làm tròn lên", () => {
    const full = timetable(slot(101, 2, 1), slot(101, 3, 1));
    expect(findPlacementConflicts(full, { assignmentId: 101, ...at(4, 1) })).toEqual([
      {
        code: "assignment_full",
        message: "Đã xếp đủ 2/2 tiết Toán lớp 7A của Nguyễn Thị An",
        slotId: null,
      },
    ]);
    const one = timetable(slot(103, 2, 1));
    expect(findPlacementConflicts(one, { assignmentId: 103, ...at(4, 1) })).toEqual([]);
    const two = timetable(slot(103, 2, 1), slot(103, 3, 1));
    expect(codes(findPlacementConflicts(two, { assignmentId: 103, ...at(4, 1) }))).toEqual([
      "assignment_full",
    ]);
  });

  it("phân công bị giảm sau khi xếp: nói rõ đang dư mấy tiết", () => {
    const excess = timetable(slot(104, 2, 1), slot(104, 3, 1), slot(104, 4, 1));
    expect(findPlacementConflicts(excess, { assignmentId: 104, ...at(5, 1) })).toEqual([
      {
        code: "assignment_full",
        message: "Đang xếp dư 2 tiết Ngữ văn lớp 7B của Trần Văn Bình (đã xếp 3, phân công 1)",
        slotId: null,
      },
    ]);
  });

  it("trả đủ mọi lý do cùng lúc", () => {
    const data = timetable(slot(103, 2, 1), slot(102, 2, 1), slot(101, 3, 1), slot(101, 4, 1));
    expect(codes(findPlacementConflicts(data, { assignmentId: 101, ...at(2, 1) }))).toEqual([
      "class_busy",
      "staff_busy",
      "assignment_full",
    ]);
  });

  it("bỏ qua ô sắp bị thay thế", () => {
    const replaced = slot(103, 2, 1);
    const placement = { assignmentId: 101, ...at(2, 1) };
    expect(
      findPlacementConflicts(timetable(replaced), placement, { ignoreSlotIds: [replaced.id] }),
    ).toEqual([]);
  });

  it("phân công không tồn tại, hoặc ô cũ trỏ tới phân công đã mất", () => {
    expect(
      codes(findPlacementConflicts(timetable(), { assignmentId: 999, ...at(2, 1) })),
    ).toEqual(["assignment_not_found"]);
    const orphan = { ...slot(103, 2, 1), assignmentId: 999, staffId: 50 };
    expect(
      findPlacementConflicts(timetable(orphan), { assignmentId: 101, ...at(2, 1) })[0].message,
    ).toBe("Lớp 7A đã có tiết của Nhân sự #50 ở tiết này");
  });

  it("findConflictsByCell cho cùng kết quả với kiểm tra từng ô", () => {
    const data = timetable(slot(103, 2, 1), slot(102, 3, 2), slot(101, 4, 1));
    const cells = [2, 3, 4, 5].flatMap((weekday) => [1, 2].map((period) => at(weekday, period)));
    const byCell = findConflictsByCell(data, 101, cells);
    for (const cell of cells) {
      expect(byCell.get(cellKey(cell))).toEqual(
        findPlacementConflicts(data, { assignmentId: 101, ...cell }),
      );
    }
    expect([...byCell.values()].filter((list) => list.length > 0)).toHaveLength(3);
  });
});

describe("findMoveConflicts", () => {
  it("không tự vướng chính ô đang chuyển, kể cả khi đã xếp đủ tiết", () => {
    const moving = slot(101, 2, 1);
    const data = timetable(moving, slot(101, 3, 1));
    expect(findMoveConflicts(data, moving.id, at(4, 1))).toEqual([]);
    expect(findMoveConflicts(data, moving.id, at(2, 1))).toEqual([]);
  });

  it("vẫn chuyển được khi phân công đã bị giảm nên đang xếp dư", () => {
    const moving = slot(104, 2, 1);
    const data = timetable(moving, slot(104, 3, 1), slot(104, 4, 1));
    expect(findMoveConflicts(data, moving.id, at(5, 1))).toEqual([]);
  });

  it("vẫn vướng tiết khác của lớp và của GV", () => {
    const moving = slot(101, 2, 1);
    const data = timetable(moving, slot(103, 3, 1), slot(102, 4, 1));
    expect(codes(findMoveConflicts(data, moving.id, at(3, 1)))).toEqual(["class_busy"]);
    expect(codes(findMoveConflicts(data, moving.id, at(4, 1)))).toEqual(["staff_busy"]);
    expect(codes(findMoveConflicts(data, 999_999, at(4, 1)))).toEqual(["slot_not_found"]);
  });
});

describe("findSwapConflicts", () => {
  it("đổi hai tiết trong cùng một lớp", () => {
    const first = slot(101, 2, 1);
    const second = slot(103, 3, 2);
    expect(findSwapConflicts(timetable(first, second), first.id, second.id)).toEqual([]);
  });

  it("nêu rõ ô bị vướng khi GV bận ở ô mới", () => {
    const first = slot(101, 2, 1);
    const second = slot(103, 3, 2);
    const blocker = slot(102, 3, 2);
    expect(findSwapConflicts(timetable(first, second, blocker), first.id, second.id)).toEqual([
      {
        code: "staff_busy",
        message: "Thứ Ba, tiết 2 buổi sáng: Nguyễn Thị An đang dạy lớp 7B tiết này",
        slotId: blocker.id,
      },
    ]);
    // Kiểm tra cả chiều ngược lại.
    expect(
      codes(findSwapConflicts(timetable(first, second, blocker), second.id, first.id)),
    ).toEqual(["staff_busy"]);
  });

  it("cùng một ô thì không có gì để đổi; thiếu ô thì báo", () => {
    const first = slot(101, 2, 1);
    const sameCell = slot(104, 2, 1);
    const data = timetable(first, sameCell);
    expect(findSwapConflicts(data, first.id, sameCell.id)).toEqual([]);
    expect(codes(findSwapConflicts(data, first.id, 999_999))).toEqual(["slot_not_found"]);
  });
});

describe("remainingPeriods", () => {
  it("đếm tiết còn lại và tiết xếp dư", () => {
    const slots = [slot(101, 2, 1), slot(104, 2, 2), slot(104, 3, 2)];
    expect(remainingPeriods(assignments, slots)).toEqual([
      { assignmentId: 101, requiredPeriods: 2, placedPeriods: 1, remainingPeriods: 1, excessPeriods: 0 },
      { assignmentId: 102, requiredPeriods: 2, placedPeriods: 0, remainingPeriods: 2, excessPeriods: 0 },
      { assignmentId: 103, requiredPeriods: 2, placedPeriods: 0, remainingPeriods: 2, excessPeriods: 0 },
      { assignmentId: 104, requiredPeriods: 1, placedPeriods: 2, remainingPeriods: 0, excessPeriods: 1 },
    ]);
  });
});

describe("listTimetableIssues", () => {
  it("bản xếp đủ và đúng thì không có vấn đề", () => {
    const data = timetable(
      slot(101, 2, 1),
      slot(101, 3, 1),
      slot(102, 2, 2),
      slot(102, 3, 2),
      slot(103, 2, 2),
      slot(103, 3, 2),
      slot(104, 2, 1),
    );
    expect(listTimetableIssues(data)).toEqual([]);
  });

  it("liệt kê trùng lớp, trùng GV, lệch phân công, xếp dư; lỗi đứng trước cảnh báo", () => {
    const classTwice = [slot(101, 3, 1, "C"), slot(103, 3, 1, "C")];
    const staffTwice = [slot(101, 2, 1), slot(102, 2, 1)];
    const mismatch = { ...slot(103, 5, 1), staffId: AN };
    const excess = [slot(104, 4, 1), slot(104, 4, 2)];
    const issues = listTimetableIssues(
      timetable(...classTwice, ...staffTwice, mismatch, ...excess),
    );
    expect(issues.map((issue) => [issue.code, issue.severity, issue.message])).toEqual([
      ["class_busy", "error", "Thứ Ba, tiết 1 buổi chiều: lớp 7A bị xếp 2 tiết cùng lúc"],
      [
        "staff_busy",
        "error",
        "Thứ Hai, tiết 1 buổi sáng: Nguyễn Thị An bị xếp dạy cùng lúc các lớp 7A, 7B",
      ],
      [
        "assignment_mismatch",
        "error",
        "Thứ Năm, tiết 1 buổi sáng: tiết của Nguyễn Thị An ở lớp 7A không khớp phân công",
      ],
      [
        "over_assigned",
        "error",
        "Ngữ văn lớp 7B (Trần Văn Bình) xếp dư 1 tiết so với phân công (2/1)",
      ],
      [
        "under_assigned",
        "warning",
        "Toán lớp 7B (Nguyễn Thị An) còn 1 tiết chưa xếp (1/2)",
      ],
    ]);
    expect(issues[0].slotIds).toEqual(classTwice.map((item) => item.id));
    expect(issues[4]).toMatchObject({ assignmentId: 102, slotIds: [staffTwice[1].id] });
  });
});

describe("hiệu lực của phân công", () => {
  /** Bản TKB như `timetable`, với ngày hiệu lực riêng của vài phân công. */
  const dated = (
    dates: Record<number, Partial<{ fromDate: string; toDate: string }>>,
    ...slots: TimetableSlot[]
  ): TimetableData => ({
    ...timetable(...slots),
    assignments: assignments.map((item) => ({ ...item, ...dates[item.id] })),
  });
  const issuesOf = (data: TimetableData, id: number) =>
    listTimetableIssues(data)
      .filter((issue) => issue.assignmentId === id)
      .map((issue) => [issue.code, issue.severity, issue.message]);

  it("không xếp thêm được tiết của phân công đã hết hạn hoặc chưa bắt đầu", () => {
    const place = (assignmentId: number, data: TimetableData) =>
      findPlacementConflicts(data, { assignmentId, ...at(2, 1) });
    const data = dated({ 101: { toDate: "2027-01-17" }, 103: { fromDate: "2027-01-19" } });
    expect(place(101, data)).toEqual([
      {
        code: "assignment_inactive",
        message:
          "Toán lớp 7A của Nguyễn Thị An: phân công đã kết thúc ngày 17/01/2027, trước ngày áp dụng 18/01/2027",
        slotId: null,
      },
    ]);
    expect(place(103, data)[0].message).toContain(
      "phân công bắt đầu từ ngày 19/01/2027, sau ngày áp dụng 18/01/2027",
    );
    expect(codes(findConflictsByCell(data, 101, [at(3, 1)]).get(cellKey(at(3, 1)))!)).toEqual([
      "assignment_inactive",
    ]);
    // Còn hiệu lực đúng ngày áp dụng thì xếp được.
    const edges = dated({ 101: { toDate: applied.from }, 103: { fromDate: applied.from } });
    expect([place(101, edges), place(103, edges)]).toEqual([[], []]);
  });

  it("tiết đã xếp của phân công hết hạn vẫn chuyển chỗ được để gỡ rối", () => {
    const moving = slot(101, 2, 1);
    const data = dated({ 101: { toDate: "2027-01-17" } }, moving);
    expect(findMoveConflicts(data, moving.id, at(4, 1))).toEqual([]);
  });

  it("còn tiết của phân công không hiệu lực là lỗi, không báo thêm thiếu hay dư tiết", () => {
    const old = [slot(104, 2, 1), slot(104, 3, 1)];
    const early = slot(103, 5, 1);
    const data = dated({ 104: { toDate: "2027-01-17" }, 103: { fromDate: "2027-02-01" } }, ...old, early);
    expect(issuesOf(data, 104)).toEqual([
      [
        "assignment_inactive",
        "error",
        "Ngữ văn lớp 7B (Trần Văn Bình) đang có 2 tiết nhưng phân công đã kết thúc ngày 17/01/2027, trước ngày áp dụng 18/01/2027",
      ],
    ]);
    expect(issuesOf(data, 103)).toEqual([
      [
        "assignment_inactive",
        "error",
        "Ngữ văn lớp 7A (Trần Văn Bình) đang có 1 tiết nhưng phân công bắt đầu từ ngày 01/02/2027, sau ngày áp dụng 18/01/2027",
      ],
    ]);
    const [issue] = listTimetableIssues(data).filter((item) => item.assignmentId === 104);
    expect(issue.slotIds).toEqual(old.map((item) => item.id));
  });

  it("phân công hết hạn hoặc chưa bắt đầu mà không có tiết thì không tính là chưa xếp", () => {
    const data = dated({ 101: { toDate: "2027-01-17" }, 102: { fromDate: "2027-02-01" } });
    expect(issuesOf(data, 101)).toEqual([]);
    expect(issuesOf(data, 102)).toEqual([]);
    expect(issuesOf(data, 103).map(([code]) => code)).toEqual(["under_assigned"]);
  });

  it("phân công kết thúc trong lúc bản còn áp dụng thì cảnh báo", () => {
    const slots = [slot(104, 2, 1)];
    expect(issuesOf(dated({ 104: { toDate: "2027-03-14" } }, ...slots), 104)).toEqual([
      [
        "assignment_ending",
        "warning",
        "Ngữ văn lớp 7B (Trần Văn Bình) có phân công kết thúc ngày 14/03/2027, trong khi bản này áp dụng đến 22/05/2027",
      ],
    ]);
    // Kết thúc đúng ngày cuối bản áp dụng thì không sao.
    expect(issuesOf(dated({ 104: { toDate: applied.to } }, ...slots), 104)).toEqual([]);
  });

  it("phân công trọn học kỳ thì kết quả không phụ thuộc ngày áp dụng", () => {
    const data = timetable(slot(101, 2, 1), slot(104, 2, 2), slot(104, 3, 2), slot(102, 2, 1));
    const issues = listTimetableIssues(data);
    expect(codes(issues)).toEqual([
      "staff_busy",
      "over_assigned",
      "under_assigned",
      "under_assigned",
      "under_assigned",
    ]);
    for (const range of [
      { from: "2027-01-11", to: "2027-01-11" },
      { from: "2027-05-22", to: "2027-05-22" },
    ]) {
      expect(listTimetableIssues({ ...data, applied: range })).toEqual(issues);
    }
  });
});

describe("appliedDates", () => {
  const version = (
    id: number,
    effectiveFrom: string,
    more: { semesterId?: number; status?: TimetableVersion["status"] } = {},
  ) => ({ id, semesterId: 2, effectiveFrom, status: "published" as const, ...more });
  const semester = { endDate: "2027-05-22" };

  it("đến hôm trước bản công bố kế tiếp, không có thì đến hết học kỳ", () => {
    const versions = [
      version(4, "2027-04-05"),
      version(1, "2027-01-11"),
      version(3, "2027-03-01"),
      version(2, "2027-02-01", { status: "draft" }),
      version(9, "2027-01-20", { semesterId: 1 }),
    ];
    expect(appliedDates(versions[1], versions, semester)).toEqual({
      from: "2027-01-11",
      to: "2027-02-28",
    });
    // Bản nháp: tính như thể đã công bố.
    expect(appliedDates(versions[3], versions, semester)).toEqual({
      from: "2027-02-01",
      to: "2027-02-28",
    });
    expect(appliedDates(versions[0], versions, semester).to).toBe("2027-05-22");
  });

  it("bản cùng ngày hiệu lực không cắt ngắn nhau; bản kế tiếp nằm ngoài học kỳ thì bỏ qua", () => {
    const versions = [version(1, "2027-01-11"), version(2, "2027-01-11"), version(3, "2027-08-01")];
    expect(appliedDates(versions[0], versions, semester).to).toBe("2027-05-22");
  });
});

describe("activeVersion", () => {
  const semesters = [
    { id: 1, startDate: "2026-09-05", endDate: "2027-01-10" },
    { id: 2, startDate: "2027-01-11", endDate: "2027-05-25" },
  ];
  const version = (
    id: number,
    semesterId: number,
    effectiveFrom: string | null,
    status: TimetableVersion["status"] = "published",
  ) => ({ id, semesterId, effectiveFrom, status });
  const versions = [
    version(3, 1, "2026-11-02"),
    version(1, 1, "2026-09-07"),
    version(2, 1, "2026-10-01", "draft"),
    version(4, 2, "2027-01-11"),
    version(5, 2, null),
  ];
  const activeId = (date: string) => activeVersion(versions, date, semesters)?.id ?? null;

  it("lấy bản công bố mới nhất không vượt quá ngày, trong học kỳ chứa ngày", () => {
    expect(activeId("2026-09-06")).toBeNull();
    expect(activeId("2026-09-07")).toBe(1);
    expect(activeId("2026-10-15")).toBe(1);
    expect(activeId("2026-11-01")).toBe(1);
    expect(activeId("2026-11-02")).toBe(3);
    expect(activeId("2027-01-10")).toBe(3);
    expect(activeId("2027-01-11")).toBe(4);
    expect(activeId("2027-06-01")).toBeNull();
  });

  it("bản của học kỳ trước không tràn sang học kỳ sau", () => {
    expect(activeVersion([version(1, 1, "2026-09-07")], "2027-01-12", semesters)).toBeNull();
  });

  it("cùng ngày hiệu lực thì lấy bản tạo sau", () => {
    const same = [version(8, 1, "2026-09-07"), version(9, 1, "2026-09-07"), version(7, 1, "2026-09-07")];
    expect(activeVersion(same, "2026-09-10", semesters)?.id).toBe(9);
  });

  it("học kỳ khai báo chồng nhau thì lấy học kỳ bắt đầu muộn hơn", () => {
    const overlapping = [
      { id: 2, startDate: "2027-01-04", endDate: "2027-05-25" },
      { id: 1, startDate: "2026-09-05", endDate: "2027-01-10" },
    ];
    expect(semesterOn(overlapping, "2027-01-05")?.id).toBe(2);
    expect(semesterOn(overlapping, "2027-01-03")?.id).toBe(1);
    expect(semesterOn(overlapping, "2028-01-03")).toBeNull();
  });
});
