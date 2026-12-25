import { existsSync } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "./client";
import {
  isCheckViolation,
  isForeignKeyViolation,
  isUniqueViolation,
  triggerViolation,
} from "./errors";
import * as schema from "./schema";
import { createTestDb, type TestDb } from "./test-db";

let test: TestDb;
let db: Db;

beforeAll(() => {
  test = createTestDb({ seed: true });
  db = test.db;
});
afterAll(() => test.cleanup());

/** Chạy rồi hoàn tác, để các test không ảnh hưởng nhau. Trả về lỗi nếu có. */
function attempt(run: () => void): unknown {
  let failure: unknown;
  db.$client.exec("SAVEPOINT attempt");
  try {
    run();
  } catch (error) {
    failure = error;
  } finally {
    db.$client.exec("ROLLBACK TO attempt; RELEASE attempt");
  }
  return failure;
}

const staffByCode = (code: string) =>
  db.select().from(schema.staff).where(eq(schema.staff.code, code)).get()!;
const classByName = (name: string) =>
  db.select().from(schema.classes).where(eq(schema.classes.name, name)).get()!;
const firstSlot = () => db.select().from(schema.timetableSlots).limit(1).get()!;
const semester2 = () =>
  db.select().from(schema.semesters).where(eq(schema.semesters.number, 2)).get()!;

/** Lượt dạy thay hợp lệ cho một tiết, do bảo mẫu BM01 (chưa dạy tiết nào) đứng tên. */
const substitutionOf = (slot: ReturnType<typeof firstSlot>) => ({
  date: "2027-01-11",
  slotId: slot.id,
  session: slot.session,
  period: slot.period,
  absentStaffId: slot.staffId,
  substituteStaffId: staffByCode("BM01").id,
});

describe("kết nối", () => {
  it("bật khóa ngoại, WAL, busy_timeout và tự tạo thư mục cha", () => {
    const file = path.join(test.directory, "moi", "sau", "thu.db");
    const other = createDb(file);
    try {
      expect(existsSync(file)).toBe(true);
      expect(other.$client.pragma("foreign_keys", { simple: true })).toBe(1);
      expect(other.$client.pragma("journal_mode", { simple: true })).toBe("wal");
      expect(other.$client.pragma("busy_timeout", { simple: true })).toBe(5000);
    } finally {
      other.$client.close();
    }
  });

  it("mọi khóa ngoại đều có chỉ mục bắt đầu bằng các cột của nó", () => {
    const client = db.$client;
    const tables = client
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_\\_%' ESCAPE '\\'")
      .pluck()
      .all() as string[];
    const missing: string[] = [];
    for (const table of tables) {
      const indexes = (client.pragma(`index_list("${table}")`) as { name: string; partial: number }[])
        .filter((item) => !item.partial)
        .map((item) =>
          (client.pragma(`index_info("${item.name}")`) as { name: string }[]).map((col) => col.name),
        );
      const keys = new Map<number, string[]>();
      for (const row of client.pragma(`foreign_key_list("${table}")`) as { id: number; from: string }[]) {
        keys.set(row.id, [...(keys.get(row.id) ?? []), row.from]);
      }
      for (const columns of keys.values()) {
        const covered = indexes.some((index) =>
          columns.every((column) => index.slice(0, columns.length).includes(column)),
        );
        if (!covered) missing.push(`${table}(${columns.join(", ")})`);
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("thời khóa biểu", () => {
  it("chặn một GV dạy hai lớp cùng tiết", () => {
    const slot = firstSlot();
    const other = db
      .select()
      .from(schema.teachingAssignments)
      .where(eq(schema.teachingAssignments.staffId, slot.staffId))
      .all()
      .find((assignment) => assignment.classId !== slot.classId)!;
    const error = attempt(() => {
      // Dọn ô của lớp kia trước, để lỗi còn lại chỉ có thể do trùng GV.
      db.delete(schema.timetableSlots).where(eq(schema.timetableSlots.classId, other.classId)).run();
      db.insert(schema.timetableSlots)
        .values({ ...slot, id: undefined, assignmentId: other.id, classId: other.classId })
        .run();
    });
    expect(isUniqueViolation(error)).toBe(true);
    expect(String(error)).toContain("timetable_slots.staff_id");
  });

  it("chặn một lớp có hai tiết cùng lúc", () => {
    const slot = firstSlot();
    const other = db
      .select()
      .from(schema.teachingAssignments)
      .where(eq(schema.teachingAssignments.classId, slot.classId))
      .all()
      .find((assignment) => assignment.staffId !== slot.staffId)!;
    const error = attempt(() => {
      db.delete(schema.timetableSlots).where(eq(schema.timetableSlots.staffId, other.staffId)).run();
      db.insert(schema.timetableSlots)
        .values({ ...slot, id: undefined, assignmentId: other.id, staffId: other.staffId })
        .run();
    });
    expect(isUniqueViolation(error)).toBe(true);
    expect(String(error)).toContain("timetable_slots.class_id");
  });

  it("cho phép cùng ô ở bản TKB khác", () => {
    const slot = firstSlot();
    expect(
      attempt(() => {
        const draft = db
          .insert(schema.timetableVersions)
          .values({ semesterId: semester2().id, name: "Nháp", effectiveFrom: "2027-02-01" })
          .returning()
          .get();
        expect(draft.status).toBe("draft");
        db.insert(schema.timetableSlots).values({ ...slot, id: undefined, versionId: draft.id }).run();
      }),
    ).toBeUndefined();
  });

  it("từ chối tiết có GV hoặc lớp khác với phân công", () => {
    const slot = firstSlot();
    const wrongStaff = staffByCode("GV18").id;
    const wrongClass = db
      .select()
      .from(schema.classes)
      .all()
      .find((item) => item.id !== slot.classId)!.id;
    for (const change of [{ staffId: wrongStaff }, { classId: wrongClass }]) {
      const error = attempt(() =>
        db
          .insert(schema.timetableSlots)
          .values({ ...slot, ...change, id: undefined, weekday: 7 })
          .run(),
      );
      expect(isForeignKeyViolation(error)).toBe(true);
    }
  });

  it("đổi GV của phân công thì các tiết đã xếp đổi theo", () => {
    // GV20 dạy khối 8-9 nên có thể bận; dùng nhân sự chưa dạy tiết nào để không trùng.
    const free = staffByCode("BM01").id;
    const { assignmentId } = firstSlot();
    expect(
      attempt(() => {
        db.update(schema.teachingAssignments)
          .set({ staffId: free })
          .where(eq(schema.teachingAssignments.id, assignmentId))
          .run();
        const slots = db
          .select()
          .from(schema.timetableSlots)
          .where(eq(schema.timetableSlots.assignmentId, assignmentId))
          .all();
        expect(slots.length).toBeGreaterThan(0);
        expect(slots.every((slot) => slot.staffId === free)).toBe(true);
      }),
    ).toBeUndefined();
  });

  it("từ chối đổi GV của phân công khi GV mới đã có tiết trùng giờ, và giữ nguyên dữ liệu", () => {
    const slots = db.select().from(schema.timetableSlots).all();
    const slot = slots[0];
    const clash = slots.find(
      (other) =>
        other.weekday === slot.weekday &&
        other.session === slot.session &&
        other.period === slot.period &&
        other.staffId !== slot.staffId,
    )!;
    let failure: unknown;
    try {
      db.update(schema.teachingAssignments)
        .set({ staffId: clash.staffId })
        .where(eq(schema.teachingAssignments.id, slot.assignmentId))
        .run();
    } catch (error) {
      failure = error;
    }
    expect(isUniqueViolation(failure)).toBe(true);
    expect(
      db
        .select({ staffId: schema.teachingAssignments.staffId })
        .from(schema.teachingAssignments)
        .where(eq(schema.teachingAssignments.id, slot.assignmentId))
        .get(),
    ).toEqual({ staffId: slot.staffId });
    expect(db.select().from(schema.timetableSlots).all()).toEqual(slots);
  });

  it("xóa bản TKB thì xóa các tiết của nó, trừ khi đã có tiết dạy thay", () => {
    const slot = firstSlot();
    const removeVersion = () =>
      db
        .delete(schema.timetableVersions)
        .where(eq(schema.timetableVersions.id, slot.versionId))
        .run();
    expect(
      attempt(() => {
        removeVersion();
        expect(db.select().from(schema.timetableSlots).all()).toEqual([]);
      }),
    ).toBeUndefined();
    const error = attempt(() => {
      db.insert(schema.substitutions).values(substitutionOf(slot)).run();
      removeVersion();
    });
    expect(isForeignKeyViolation(error)).toBe(true);
  });

  it("một người không dạy thay hai tiết cùng lúc", () => {
    const slot = firstSlot();
    const other = db
      .select()
      .from(schema.timetableSlots)
      .where(
        and(
          eq(schema.timetableSlots.weekday, slot.weekday),
          eq(schema.timetableSlots.session, slot.session),
          eq(schema.timetableSlots.period, slot.period),
        ),
      )
      .all()
      .find((item) => item.id !== slot.id)!;
    const error = attempt(() => {
      for (const item of [slot, other]) {
        db.insert(schema.substitutions).values(substitutionOf(item)).run();
      }
    });
    expect(isUniqueViolation(error)).toBe(true);
  });
});

describe("phân công có ngày bắt đầu, kết thúc", () => {
  /** Ghi thêm một dòng cùng học kỳ, lớp, môn, GV với phân công có sẵn đã đổi ngày thành `first`. */
  const addSame = (
    first: { fromDate?: string; toDate?: string },
    second: { fromDate?: string; toDate?: string },
  ) =>
    attempt(() => {
      const { id, ...row } = db.select().from(schema.teachingAssignments).limit(1).get()!;
      db.update(schema.teachingAssignments)
        .set({ fromDate: null, toDate: null, ...first })
        .where(eq(schema.teachingAssignments.id, id))
        .run();
      db.insert(schema.teachingAssignments)
        .values({ ...row, ...second })
        .run();
    });

  it("cùng 4 khóa mà cùng để trống ngày bắt đầu thì bị chặn, dù ngày kết thúc khác nhau", () => {
    expect(isUniqueViolation(addSame({}, {}))).toBe(true);
    expect(isUniqueViolation(addSame({ toDate: "2027-02-28" }, { toDate: "2027-04-30" }))).toBe(true);
  });

  it("cùng 4 khóa mà cùng ngày bắt đầu thì bị chặn, khác ngày thì được", () => {
    const from = { fromDate: "2027-03-01" };
    expect(isUniqueViolation(addSame(from, from))).toBe(true);
    // GV dạy đến hết tháng 2, nghỉ một thời gian rồi dạy lại.
    expect(addSame({ toDate: "2027-02-28" }, { fromDate: "2027-04-05" })).toBeUndefined();
    expect(addSame({}, { fromDate: "2027-04-05" })).toBeUndefined();
  });

  it("đổi ngày của phân công đã có tiết không đụng tới tiết", () => {
    const { assignmentId } = firstSlot();
    const slots = db.select().from(schema.timetableSlots).all();
    expect(
      attempt(() => {
        db.update(schema.teachingAssignments)
          .set({ toDate: "2027-02-28" })
          .where(eq(schema.teachingAssignments.id, assignmentId))
          .run();
        expect(db.select().from(schema.timetableSlots).all()).toEqual(slots);
      }),
    ).toBeUndefined();
  });
});

describe("xóa mục đang được dùng", () => {
  const inUse: [string, () => void][] = [
    ["năm học", () => db.delete(schema.schoolYears).run()],
    ["học kỳ", () => db.delete(schema.semesters).run()],
    ["tổ", () => db.delete(schema.departments).run()],
    ["môn", () => db.delete(schema.subjects).run()],
    ["lớp", () => db.delete(schema.classes).run()],
    ["loại kiêm nhiệm", () => db.delete(schema.dutyTypes).run()],
    ["nhân sự đang dạy", () => db.delete(schema.staff).where(eq(schema.staff.code, "GV03")).run()],
    ["nhân sự đang trực", () => db.delete(schema.staff).where(eq(schema.staff.code, "BM01")).run()],
    ["phân công đã xếp TKB", () => db.delete(schema.teachingAssignments).run()],
    ["phòng bán trú", () => db.delete(schema.boardingLocations).run()],
    ["ca trực", () => db.delete(schema.boardingShifts).run()],
    ["học sinh đã đăng ký bán trú", () => db.delete(schema.students).run()],
  ];

  it.each(inUse)("từ chối xóa %s", (_name, remove) => {
    expect(isForeignKeyViolation(attempt(remove))).toBe(true);
  });

  it("từ chối xóa môn chỉ còn là chuyên môn của một GV", () => {
    const error = attempt(() => {
      const subject = db
        .insert(schema.subjects)
        .values({ code: "MOI", name: "Môn mới", shortName: "Mới", color: "#000000" })
        .returning()
        .get();
      db.insert(schema.staffSubjects)
        .values({ staffId: staffByCode("GV03").id, subjectId: subject.id })
        .run();
      db.delete(schema.subjects).where(eq(schema.subjects.id, subject.id)).run();
    });
    expect(isForeignKeyViolation(error)).toBe(true);
  });

  it("xóa nhân sự chưa dạy, chưa trực thì xóa luôn chuyên môn, kiêm nhiệm, định mức riêng", () => {
    expect(
      attempt(() => {
        const { id } = db
          .insert(schema.staff)
          .values({ code: "GV99", fullName: "Người Mới", kind: "teacher" })
          .returning()
          .get();
        const subject = db.select().from(schema.subjects).limit(1).get()!;
        const duty = db
          .select()
          .from(schema.dutyTypes)
          .where(eq(schema.dutyTypes.isHomeroom, false))
          .limit(1)
          .get()!;
        const semesterId = semester2().id;
        db.insert(schema.staffSubjects).values({ staffId: id, subjectId: subject.id }).run();
        db.insert(schema.staffDuties).values({ staffId: id, dutyTypeId: duty.id, semesterId }).run();
        db.insert(schema.staffQuotaOverrides)
          .values({ staffId: id, semesterId, standardPeriods: 10 })
          .run();
        db.delete(schema.staff).where(eq(schema.staff.id, id)).run();
        for (const table of [
          schema.staffSubjects,
          schema.staffDuties,
          schema.staffQuotaOverrides,
        ]) {
          expect(db.select().from(table).where(eq(table.staffId, id)).all()).toEqual([]);
        }
      }),
    ).toBeUndefined();
  });
});

describe("ràng buộc duy nhất khác", () => {
  it("chỉ một học kỳ hiện tại", () => {
    expect(
      isUniqueViolation(attempt(() => db.update(schema.semesters).set({ isCurrent: true }).run())),
    ).toBe(true);
  });

  it("mỗi lớp mỗi học kỳ một GVCN; nhiệm vụ khác không bị ràng buộc theo lớp", () => {
    const semesterId = semester2().id;
    const types = db.select().from(schema.dutyTypes).all();
    const homeroom = types.find((type) => type.isHomeroom)!;
    const other = types.find((type) => !type.isHomeroom)!;
    const staffId = staffByCode("GV03").id;
    const add = (values: Partial<typeof schema.staffDuties.$inferInsert>) =>
      db
        .insert(schema.staffDuties)
        .values({ staffId, semesterId, dutyTypeId: other.id, ...values })
        .run();
    const second = attempt(() => add({ dutyTypeId: homeroom.id, classId: classByName("6A").id }));
    expect(isUniqueViolation(second)).toBe(true);
    expect(
      attempt(() => {
        add({});
        add({ staffId: staffByCode("GV17").id });
      }),
    ).toBeUndefined();
    const duplicated = attempt(() => {
      add({});
      add({});
    });
    expect(isUniqueViolation(duplicated)).toBe(true);
  });

  it("một người không trực hai chỗ trong cùng ca", () => {
    const duty = db.select().from(schema.boardingDuties).limit(1).get()!;
    const error = attempt(() =>
      db.insert(schema.boardingDuties).values({ ...duty, id: undefined }).run(),
    );
    expect(isUniqueViolation(error)).toBe(true);
  });
});

describe("trigger", () => {
  const homeroomType = (isHomeroom: boolean) =>
    db.select().from(schema.dutyTypes).where(eq(schema.dutyTypes.isHomeroom, isHomeroom)).limit(1).get()!;
  const semester1 = () =>
    db.select().from(schema.semesters).where(eq(schema.semesters.number, 1)).get()!;

  it("chủ nhiệm phải có lớp, nhiệm vụ khác không được gắn lớp, cả khi thêm lẫn khi sửa", () => {
    const base = { staffId: staffByCode("GV03").id, semesterId: semester2().id };
    const classId = classByName("6A").id;
    const homeroom = homeroomType(true).id;
    const other = homeroomType(false).id;
    const duties = schema.staffDuties;
    const cases: [string, () => void][] = [
      ["homeroom_requires_class", () => db.insert(duties).values({ ...base, dutyTypeId: homeroom }).run()],
      ["class_only_for_homeroom", () => db.insert(duties).values({ ...base, dutyTypeId: other, classId }).run()],
      ["homeroom_requires_class", () => db.update(duties).set({ classId: null }).where(eq(duties.dutyTypeId, homeroom)).run()],
      ["class_only_for_homeroom", () => db.update(duties).set({ dutyTypeId: other }).where(eq(duties.dutyTypeId, homeroom)).run()],
      ["homeroom_requires_class", () => db.update(duties).set({ dutyTypeId: homeroom }).where(eq(duties.dutyTypeId, other)).run()],
      ["duty_type_in_use", () => db.update(schema.dutyTypes).set({ isHomeroom: false }).run()],
    ];
    for (const [code, run] of cases) expect(triggerViolation(attempt(run))).toBe(code);
    // Đổi tên, đổi số tiết giảm của loại đang dùng vẫn được.
    expect(attempt(() => db.update(schema.dutyTypes).set({ reduction: 2 }).run())).toBeUndefined();
  });

  it("phân công của tiết phải cùng học kỳ với bản TKB", () => {
    const slot = firstSlot();
    const code = "slot_semester_mismatch";
    const addVersion = (semesterId: number) =>
      db
        .insert(schema.timetableVersions)
        .values({ semesterId, name: "Nháp", effectiveFrom: "2026-09-07" })
        .returning()
        .get();
    const inserted = attempt(() => {
      const versionId = addVersion(semester1().id).id;
      db.insert(schema.timetableSlots).values({ ...slot, id: undefined, versionId }).run();
    });
    expect(triggerViolation(inserted)).toBe(code);
    const moved = attempt(() => {
      const versionId = addVersion(semester1().id).id;
      db.update(schema.timetableSlots).set({ versionId }).where(eq(schema.timetableSlots.id, slot.id)).run();
    });
    expect(triggerViolation(moved)).toBe(code);
    for (const table of [schema.teachingAssignments, schema.timetableVersions]) {
      const error = attempt(() => db.update(table).set({ semesterId: semester1().id }).run());
      expect(triggerViolation(error)).toBe(code);
    }
    // Trỏ tới bản không tồn tại vẫn là lỗi khóa ngoại.
    const orphan = attempt(() =>
      db.insert(schema.timetableSlots).values({ ...slot, id: undefined, versionId: 999 }).run(),
    );
    expect(isForeignKeyViolation(orphan)).toBe(true);
    expect(triggerViolation(orphan)).toBeNull();
  });

  it("lượt dạy thay phải khớp buổi, tiết và người vắng của tiết", () => {
    const slot = firstSlot();
    const valid = substitutionOf(slot);
    expect(attempt(() => db.insert(schema.substitutions).values(valid).run())).toBeUndefined();
    const changes = [
      { session: slot.session === "S" ? ("C" as const) : ("S" as const) },
      { period: slot.period + 1 },
      { absentStaffId: staffByCode("BM02").id },
    ];
    for (const change of changes) {
      const inserted = attempt(() =>
        db.insert(schema.substitutions).values({ ...valid, ...change }).run(),
      );
      const updated = attempt(() => {
        db.insert(schema.substitutions).values(valid).run();
        db.update(schema.substitutions).set(change).run();
      });
      expect(triggerViolation(inserted)).toBe("substitution_slot_mismatch");
      expect(triggerViolation(updated)).toBe("substitution_slot_mismatch");
    }
  });

  it("tiết đã có dạy thay thì không đổi giờ, đổi GV được, kể cả qua phân công", () => {
    const slot = firstSlot();
    const free = staffByCode("BM02").id;
    const moves: (() => void)[] = [
      () => db.update(schema.timetableSlots).set({ period: 9 }).where(eq(schema.timetableSlots.id, slot.id)).run(),
      () => db.update(schema.teachingAssignments).set({ staffId: free }).where(eq(schema.teachingAssignments.id, slot.assignmentId)).run(),
    ];
    for (const move of moves) {
      expect(attempt(move)).toBeUndefined();
      const error = attempt(() => {
        db.insert(schema.substitutions).values(substitutionOf(slot)).run();
        move();
      });
      expect(triggerViolation(error)).toBe("slot_has_substitution");
      expect(isForeignKeyViolation(error) || isUniqueViolation(error)).toBe(false);
    }
  });
});

describe("CHECK", () => {
  const year = { name: "Khác", startDate: "2027-09-05", endDate: "2028-05-31" };
  const student = { code: "X", fullName: "X", classId: 1 };
  const enrollment = {
    studentId: 1,
    fromDate: "2027-01-11",
    toDate: "2027-05-22",
    weekdays: [2],
    mealLocationId: 1,
  };
  const duty = { date: "2027-03-01", shiftId: 1, locationId: 1, staffId: 1 };
  const shift = { name: "X", kind: "an", startTime: "11:00", endTime: "12:00", rateVnd: 0 } as const;
  const assignment = { semesterId: 1, classId: 1, subjectId: 1, staffId: 1, periodsPerWeek: 1 };
  const holiday = { schoolYearId: 1, name: "X", fromDate: "2027-02-03", toDate: "2027-02-03" };
  const period = { session: "S", period: 9, startTime: "18:00", endTime: "18:45" } as const;
  // Ép kiểu để thử giá trị mà TypeScript đã chặn; dữ liệu có thể vào bằng đường khác.
  const bad = <T>(value: unknown) => value as T;

  const invalid: [string, () => void][] = [
    ["ngày không có thật", () => db.insert(schema.schoolYears).values({ ...year, endDate: "2028-02-30" }).run()],
    ["ngày sai định dạng", () => db.insert(schema.schoolYears).values({ ...year, startDate: "5/9/2027" }).run()],
    ["ngày bắt đầu sau ngày kết thúc", () => db.insert(schema.schoolYears).values({ ...year, startDate: "2028-06-01" }).run()],
    ["khối ngoài 6-9", () => db.insert(schema.classes).values({ schoolYearId: 1, grade: 10, name: "10A" }).run()],
    ["số tiết bằng 0", () => db.insert(schema.teachingAssignments).values({ ...assignment, periodsPerWeek: 0 }).run()],
    ["phân công có ngày không có thật", () => db.insert(schema.teachingAssignments).values({ ...assignment, fromDate: "2027-02-30" }).run()],
    ["phân công có ngày sai định dạng", () => db.insert(schema.teachingAssignments).values({ ...assignment, toDate: "1/3/2027" }).run()],
    ["phân công kết thúc trước khi bắt đầu", () => db.insert(schema.teachingAssignments).values({ ...assignment, fromDate: "2027-03-02", toDate: "2027-03-01" }).run()],
    ["sửa phân công thành ngược ngày", () => db.update(schema.teachingAssignments).set({ fromDate: "2027-03-02", toDate: "2027-03-01" }).run()],
    ["ngày nghỉ ngược ngày", () => db.insert(schema.schoolHolidays).values({ ...holiday, toDate: "2027-02-02" }).run()],
    ["ngày nghỉ không có thật", () => db.insert(schema.schoolHolidays).values({ ...holiday, toDate: "2027-02-30" }).run()],
    ["số tiết lẻ 0,3", () => db.insert(schema.teachingAssignments).values({ ...assignment, periodsPerWeek: 1.3 }).run()],
    ["thứ Chủ nhật trong TKB", () => db.update(schema.timetableSlots).set({ weekday: 8 }).run()],
    ["tiết số 0", () => db.insert(schema.periodTimes).values({ ...period, period: 0 }).run()],
    ["buổi lạ", () => db.insert(schema.periodTimes).values({ ...period, session: bad("T") }).run()],
    ["giờ 24:30", () => db.insert(schema.periodTimes).values({ ...period, endTime: "24:30" }).run()],
    ["giờ kết thúc trước giờ bắt đầu", () => db.insert(schema.periodTimes).values({ ...period, endTime: "17:00" }).run()],
    ["loại nhân sự lạ", () => db.insert(schema.staff).values({ code: "X", fullName: "X", kind: bad("khac") }).run()],
    ["trạng thái TKB lạ", () => db.update(schema.timetableVersions).set({ status: bad("xong") }).run()],
    ["màu sai định dạng", () => db.update(schema.subjects).set({ color: "red" }).run()],
    ["nghỉ phép ngược ngày", () => db.insert(schema.leaves).values({ staffId: 1, fromDate: "2027-01-12", toDate: "2027-01-11" }).run()],
    ["tự dạy thay cho mình", () => db.insert(schema.substitutions).values({ ...substitutionOf(firstSlot()), substituteStaffId: firstSlot().staffId }).run()],
    ["số tiết là chữ", () => db.insert(schema.teachingAssignments).values({ ...assignment, periodsPerWeek: bad("abc") }).run()],
    ["định mức là chữ", () => db.update(schema.semesters).set({ standardPeriods: bad("abc") }).run()],
    ["định mức riêng là chữ", () => db.update(schema.staffQuotaOverrides).set({ standardPeriods: bad("abc") }).run()],
    ["số tiết chương trình là chữ", () => db.update(schema.curriculum).set({ periodsPerWeek: bad("abc") }).run()],
    ["số tiết giảm là chữ", () => db.update(schema.dutyTypes).set({ reduction: bad("abc") }).run()],
    ["số tuần là chữ", () => db.update(schema.semesters).set({ weeks: bad("abc") }).run()],
    ["tiết là chữ", () => db.update(schema.timetableSlots).set({ period: bad("abc") }).run()],
    ["khối là chữ", () => db.update(schema.classes).set({ grade: bad("abc") }).run()],
    ["thứ là chữ", () => db.update(schema.timetableSlots).set({ weekday: bad("abc") }).run()],
    ["sức chứa là chữ", () => db.update(schema.boardingLocations).set({ capacity: bad("abc") }).run()],
    ["đơn giá là chữ", () => db.update(schema.boardingShifts).set({ rateVnd: bad("abc") }).run()],
    ["đơn giá chép lại là chữ", () => db.update(schema.boardingDuties).set({ rateVndSnapshot: bad("abc") }).run()],
    ["đơn giá âm", () => db.insert(schema.boardingShifts).values({ ...shift, rateVnd: -1 }).run()],
    ["đơn giá lẻ", () => db.insert(schema.boardingShifts).values({ ...shift, rateVnd: 1000.5 }).run()],
    ["trạng thái trực lạ", () => db.insert(schema.boardingDuties).values({ ...duty, status: bad("xong") }).run()],
    ["đã trực mà thiếu đơn giá", () => db.insert(schema.boardingDuties).values({ ...duty, status: "done" }).run()],
    ["giới tính lạ", () => db.insert(schema.students).values({ ...student, gender: bad("x") }).run()],
    ["đăng ký không có thứ nào", () => db.insert(schema.boardingEnrollments).values({ ...enrollment, weekdays: [] }).run()],
    ["đăng ký thứ 9", () => db.insert(schema.boardingEnrollments).values({ ...enrollment, weekdays: [2, 9] }).run()],
    ["đăng ký thứ dạng chữ", () => db.insert(schema.boardingEnrollments).values({ ...enrollment, weekdays: bad(["2"]) }).run()],
  ];

  it.each(invalid)("từ chối %s", (_name, run) => {
    expect(isCheckViolation(attempt(run))).toBe(true);
  });

  it("chấp nhận giá trị hợp lệ ở biên", () => {
    expect(
      attempt(() => {
        db.insert(schema.schoolYears).values({ ...year, endDate: "2028-02-29" }).run();
        db.insert(schema.boardingEnrollments).values({ ...enrollment, weekdays: [2, 3, 4, 5, 6, 7, 8] }).run();
        db.insert(schema.boardingEnrollments).values({ ...enrollment, toDate: null, mealLocationId: null }).run();
        db.insert(schema.boardingDuties).values({ ...duty, status: "done", rateVndSnapshot: 0 }).run();
        db.insert(schema.students).values(student).run();
        db.insert(schema.leaves).values({ staffId: 1, fromDate: "2027-01-11", toDate: "2027-01-11" }).run();
        db.insert(schema.schoolHolidays).values(holiday).run();
      }),
    ).toBeUndefined();
  });

  it("không giới hạn số tiết phân công, kể cả vượt định mức", () => {
    expect(
      attempt(() =>
        db.insert(schema.teachingAssignments).values({ ...assignment, periodsPerWeek: 35.5 }).run(),
      ),
    ).toBeUndefined();
  });
});
