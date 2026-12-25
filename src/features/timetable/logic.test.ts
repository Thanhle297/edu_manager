import { describe, expect, it } from "vitest";

import type { TimetableSlot } from "@/domain";
import {
  applyChange,
  describeChange,
  draftDigest,
  findLesson,
  invertChange,
  SAME_LESSON,
  targetReasons,
} from "./change";
import { buildGrid, shortStaffNames, weekdaysOf, type SheetData } from "./grid-model";
import { publishQuestion, type PublishEffects } from "./publish-question";
import type { SlotChange } from "./schemas";
import { isInView, parseView, viewHref } from "./view";

const allTerm = { fromDate: null, toDate: null };
const cell = (weekday: number, period = 1) => ({ weekday, session: "S" as const, period });

// GV 1 dạy Toán cả hai lớp, GV 2 dạy Văn lớp 1.
const data: SheetData = {
  assignments: [
    { id: 1, classId: 1, subjectId: 1, staffId: 1, periodsPerWeek: 2, ...allTerm },
    { id: 2, classId: 1, subjectId: 2, staffId: 2, periodsPerWeek: 2, ...allTerm },
    { id: 3, classId: 2, subjectId: 1, staffId: 1, periodsPerWeek: 1, ...allTerm },
  ],
  slots: [
    { id: 10, assignmentId: 1, classId: 1, staffId: 1, ...cell(2) },
    { id: 11, assignmentId: 1, classId: 1, staffId: 1, ...cell(3) },
    { id: 12, assignmentId: 2, classId: 1, staffId: 2, ...cell(4) },
    { id: 13, assignmentId: 3, classId: 2, staffId: 1, ...cell(5) },
  ],
  classes: [
    { id: 1, name: "6A", grade: 6 },
    { id: 2, name: "6B", grade: 6 },
  ],
  staff: [
    { id: 1, fullName: "Lê Minh Đức" },
    { id: 2, fullName: "Trần Thu Hà" },
  ],
  subjects: [
    { id: 1, name: "Toán", shortName: "Toán", color: "#111111" },
    { id: 2, name: "Ngữ văn", shortName: "Văn", color: "#222222" },
  ],
  periods: [
    { session: "S", period: 1, startTime: "07:15", endTime: "08:00" },
    { session: "S", period: 2, startTime: "08:05", endTime: "08:50" },
    { session: "C", period: 1, startTime: "14:00", endTime: "14:45" },
  ],
};

const content = (slots: readonly TimetableSlot[]) =>
  slots
    .map((slot) => `${slot.assignmentId}/${slot.classId}/${slot.staffId}@${slot.weekday}.${slot.period}`)
    .sort();

const changes: SlotChange[] = [
  { kind: "place", lesson: { assignmentId: 2, cell: cell(6) } },
  { kind: "remove", lesson: { assignmentId: 1, cell: cell(2) } },
  { kind: "move", lesson: { assignmentId: 1, cell: cell(2) }, to: cell(6, 2) },
  {
    kind: "swap",
    first: { assignmentId: 1, cell: cell(2) },
    second: { assignmentId: 2, cell: cell(4) },
  },
];

describe("applyChange", () => {
  it.each(changes)("bước $kind rồi bước ngược lại thì về như cũ", (change) => {
    const after = applyChange(data.slots, change, data.assignments);
    expect(content(after)).not.toEqual(content(data.slots));
    const back = applyChange(after, invertChange(change), data.assignments);
    expect(content(back)).toEqual(content(data.slots));
  });

  it.each(changes)("áp dụng $kind hai lần không đổi thêm gì", (change) => {
    const once = applyChange(data.slots, change, data.assignments);
    expect(applyChange(once, change, data.assignments)).toBe(once);
  });

  it("tiết xếp tạm có id riêng và đúng lớp, GV", () => {
    const place = (weekday: number): SlotChange => ({
      kind: "place",
      lesson: { assignmentId: 2, cell: cell(weekday) },
    });
    const after = applyChange(
      applyChange(data.slots, place(6), data.assignments),
      place(7),
      data.assignments,
    );
    expect(new Set(after.map((slot) => slot.id)).size).toBe(6);
    expect(findLesson(after, { assignmentId: 2, cell: cell(7) })).toMatchObject({
      classId: 1,
      staffId: 2,
    });
  });
});

describe("describeChange", () => {
  it("nêu môn, lớp và ô", () => {
    const name = (id: number) => (id === 1 ? "Toán lớp 6A" : "Ngữ văn lớp 6A");
    expect(changes.map((change) => describeChange(change, name))).toEqual([
      "xếp Ngữ văn lớp 6A vào Thứ Sáu, tiết 1 buổi sáng",
      "gỡ Toán lớp 6A khỏi Thứ Hai, tiết 1 buổi sáng",
      "chuyển Toán lớp 6A từ Thứ Hai, tiết 1 buổi sáng sang Thứ Sáu, tiết 2 buổi sáng",
      "đổi chỗ Toán lớp 6A (Thứ Hai, tiết 1 buổi sáng) với Ngữ văn lớp 6A (Thứ Tư, tiết 1 buổi sáng)",
    ]);
  });
});

describe("draftDigest", () => {
  const version = { name: "Nháp", effectiveFrom: "2027-01-18" };
  const digest = draftDigest(version, data.slots);

  it("không phụ thuộc thứ tự và id của tiết", () => {
    const same = [...data.slots].reverse().map((slot) => ({ ...slot, id: slot.id + 100 }));
    expect(draftDigest(version, same)).toBe(digest);
  });

  it("đổi khi nội dung, tên hoặc ngày đổi", () => {
    for (const change of changes) {
      expect(draftDigest(version, applyChange(data.slots, change, data.assignments))).not.toBe(digest);
    }
    expect(draftDigest({ ...version, name: "Khác" }, data.slots)).not.toBe(digest);
    expect(draftDigest({ ...version, effectiveFrom: "2027-01-25" }, data.slots)).not.toBe(digest);
  });
});

describe("targetReasons", () => {
  const cells = [2, 3, 4, 5, 6].map((weekday) => cell(weekday));
  const inClass = (classId: number) => (target: { weekday: number }) =>
    data.slots.find((slot) => slot.classId === classId && slot.weekday === target.weekday);

  it("phân công ở khay: nêu lý do ô có tiết và ô GV bận", () => {
    const reasons = targetReasons(data, { kind: "assignment", assignmentId: 3 }, cells, inClass(2));
    // Đã xếp đủ 1/1 tiết nên ô nào cũng có lý do.
    expect(reasons.get("6-S-1")).toContain("Đã xếp đủ 1/1 tiết");
    expect(reasons.get("2-S-1")).toContain("Lê Minh Đức đang dạy lớp 6A");
  });

  it("tiết đã xếp: ô trống, đổi chỗ, cùng phân công, và ô GV bận", () => {
    const reasons = targetReasons(
      data,
      { kind: "slot", lesson: { assignmentId: 1, cell: cell(2) } },
      cells,
      inClass(1),
    );
    expect(reasons.has("2-S-1")).toBe(false);
    expect(reasons.get("3-S-1")).toBe(SAME_LESSON);
    expect(reasons.get("4-S-1")).toBeNull();
    expect(reasons.get("5-S-1")).toContain("đang dạy lớp 6B");
    expect(reasons.get("6-S-1")).toBeNull();
  });

  it("tiết không còn thì không đánh dấu ô nào", () => {
    const gone = { kind: "slot", lesson: { assignmentId: 1, cell: cell(7) } } as const;
    expect(targetReasons(data, gone, cells, inClass(1)).size).toBe(0);
  });
});

describe("lưới", () => {
  it("tên ngắn không trùng nhau", () => {
    const names = shortStaffNames([
      { id: 1, fullName: "Lê Minh Đức" },
      { id: 2, fullName: "Trần Thu Hà" },
      { id: 3, fullName: "Phạm Ngọc Hà" },
      { id: 4, fullName: "Lý Thu Hà" },
    ]);
    expect([...names.values()]).toEqual(["Đức", "T.T.Hà", "N.Hà", "L.T.Hà"]);
  });

  it("thứ Bảy chỉ hiện khi đang sửa hoặc có tiết", () => {
    expect(weekdaysOf(data.slots, false)).toEqual([2, 3, 4, 5, 6]);
    expect(weekdaysOf(data.slots, true)).toHaveLength(6);
    expect(weekdaysOf([{ ...data.slots[0], weekday: 7 }], false)).toHaveLength(6);
  });

  const view = { mode: "lop", classId: 1, staffId: 1 } as const;
  const labels = (mode: "lop" | "gv" | "truong") =>
    buildGrid(data, { ...view, mode }, false).groups.flatMap((group) =>
      group.rows.flatMap((row) => row.items.filter((item) => item.slot).map((item) => item.label)),
    );

  it("mỗi chế độ hiện đúng tiết và đúng nhãn", () => {
    expect(labels("lop")).toEqual([
      "Thứ Hai, tiết 1 buổi sáng: Toán, Lê Minh Đức",
      "Thứ Ba, tiết 1 buổi sáng: Toán, Lê Minh Đức",
      "Thứ Tư, tiết 1 buổi sáng: Ngữ văn, Trần Thu Hà",
    ]);
    expect(labels("gv")).toEqual([
      "Thứ Hai, tiết 1 buổi sáng: Toán, lớp 6A",
      "Thứ Ba, tiết 1 buổi sáng: Toán, lớp 6A",
      "Thứ Năm, tiết 1 buổi sáng: Toán, lớp 6B",
    ]);
    expect(labels("truong")).toHaveLength(4);
    expect(labels("truong")[0]).toBe("Lớp 6A, Thứ Hai, tiết 1 buổi sáng: Toán, Lê Minh Đức");
  });

  it("tiết không còn phân công vẫn hiện để gỡ ra", () => {
    const orphan = { ...data, assignments: data.assignments.slice(1) };
    const [first] = buildGrid(orphan, view, true).groups[0].rows[0].items;
    expect(first).toMatchObject({ title: "Không có phân công", subtitle: "Lê Minh Đức" });
    const lesson = { assignmentId: 1, cell: cell(2) };
    const reasons = targetReasons(orphan, { kind: "slot", lesson }, [cell(6)], () => undefined);
    expect(reasons.get("6-S-1")).toBe("Không tìm thấy phân công này");
    expect(applyChange(orphan.slots, { kind: "remove", lesson }, orphan.assignments)).toHaveLength(3);
  });

  it("lưới toàn trường: mỗi lớp một cột, mỗi tiết trong tuần một dòng", () => {
    const { columns, groups } = buildGrid(data, { ...view, mode: "truong" }, false);
    expect(columns.map((column) => column.header)).toEqual(["6A", "6B"]);
    expect(groups).toHaveLength(5);
    expect(groups[0].rows.map((row) => row.header)).toEqual(["Sáng 1", "Sáng 2", "Chiều 1"]);
  });
});

describe("chế độ xem trên URL", () => {
  const classes = [{ id: 7 }, { id: 8 }];
  const staff = [{ id: 3 }];

  it("tham số sai thì về mặc định", () => {
    const fallback = { mode: "lop", classId: 7, staffId: 3 };
    expect(parseView({}, classes, staff)).toEqual(fallback);
    expect(parseView({ xem: "toString", lop: "99", gv: ["3"] }, classes, staff)).toEqual(fallback);
    expect(parseView({}, [], [])).toEqual({ mode: "lop", classId: null, staffId: null });
  });

  it("ghi ra URL rồi đọc lại được", () => {
    const view = { mode: "gv", classId: 8, staffId: 3 } as const;
    const url = new URL(viewHref(5, view), "http://localhost");
    expect(url.searchParams.get("ban")).toBe("5");
    expect(parseView(Object.fromEntries(url.searchParams), classes, staff)).toEqual(view);
  });

  it("biết tiết nào nằm trong lưới đang xem", () => {
    const item = { classId: 8, staffId: 4 };
    expect(isInView({ mode: "lop", classId: 8, staffId: 3 }, item)).toBe(true);
    expect(isInView({ mode: "gv", classId: 8, staffId: 3 }, item)).toBe(false);
    expect(isInView({ mode: "truong", classId: 7, staffId: 3 }, item)).toBe(true);
  });
});

describe("publishQuestion", () => {
  const quiet: PublishEffects = {
    name: "TKB số 2",
    effectiveFrom: "2027-01-18",
    today: "2027-01-13",
    unplaced: [],
    replaced: [],
    movedSubstitutions: 0,
    droppedSubstitutions: [],
    clashingSubstitutions: [],
    dutyConflicts: [],
  };

  it("không có hệ quả gì thì chỉ hỏi một câu", () => {
    expect(publishQuestion(quiet)).toBe(
      'Công bố "TKB số 2", áp dụng từ 18/01/2027? Giáo viên sẽ thấy bản này.',
    );
  });

  it("nêu đủ từng hệ quả, rút gọn danh sách tiết chưa xếp", () => {
    const text = publishQuestion({
      ...quiet,
      effectiveFrom: "2027-01-11",
      unplaced: Array.from({ length: 12 }, (_, index) => `Phân công ${index + 1}`),
      replaced: ["TKB số 1"],
      movedSubstitutions: 2,
      droppedSubstitutions: ["Lượt A"],
      clashingSubstitutions: ["Lượt B"],
      dutyConflicts: ["Ca C"],
    });
    for (const part of [
      "Ngày hiệu lực đã qua",
      'Đã có "TKB số 1" áp dụng cùng ngày. Bản mới sẽ thay thế.',
      "- Phân công 10",
      "và 2 phân công khác.",
      "1 lượt dạy thay không còn tiết tương ứng",
      "- Lượt A",
      "2 lượt dạy thay được giữ",
      "- Lượt B",
      "- Ca C",
    ]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain("Phân công 11");
  });
});
