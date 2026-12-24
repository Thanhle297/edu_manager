import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { SEED_ACCOUNTS } from "@/db/seed-accounts";
import { SEED_DUTY_TEACHER, SEED_WEEK_DATES } from "@/db/seed-data";
import { createTestDb, type TestDb } from "@/db/test-db";
import { effectiveEnrollments, semesterOn } from "@/domain";
import {
  checkCanMarkAttendance,
  findVisibleStudentIds,
  ForbiddenError,
  resolveAdmin,
  resolveStaff,
  UnauthenticatedError,
} from "./authz-core";
import { insertTestAccounts } from "./test-accounts";

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({ set: () => undefined }),
}));

let test: TestDb;
let db: Db;

beforeAll(async () => {
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("BETTER_AUTH_SECRET", "khoa-chi-dung-trong-unit-test-0123456789-abcdef");
  test = createTestDb({ seed: true });
  db = test.db;
  await insertTestAccounts(db);
});
afterAll(() => {
  vi.unstubAllEnvs();
  test.cleanup();
});
// Mỗi test chạy trong một savepoint rồi hoàn tác.
beforeEach(() => {
  db.$client.exec("SAVEPOINT one_test");
  return () => {
    db.$client.exec("ROLLBACK TO one_test; RELEASE one_test");
  };
});

type AccountKey = keyof typeof SEED_ACCOUNTS;
const userOf = (key: AccountKey) =>
  db.select().from(schema.user).where(eq(schema.user.email, SEED_ACCOUNTS[key].email)).get()!;
const sessionOf = (key: AccountKey) => ({ user: { id: userOf(key).id } });
const updateUser = (key: AccountKey, values: Partial<typeof schema.user.$inferInsert>) =>
  db.update(schema.user).set(values).where(eq(schema.user.id, userOf(key).id)).run();
const staffIdOf = (code: string) =>
  db.select().from(schema.staff).where(eq(schema.staff.code, code)).get()!.id;

describe("quyền BGH", () => {
  it("cho admin qua", () => {
    expect(resolveAdmin(db, sessionOf("admin"))).toMatchObject({
      user: { email: SEED_ACCOUNTS.admin.email, role: "admin" },
      staffId: null,
    });
  });

  it("từ chối GV", () => {
    expect(() => resolveAdmin(db, sessionOf("homeroomTeacher"))).toThrow(ForbiddenError);
  });

  it.each([null, undefined, { user: { id: "khong-co" } }])(
    "từ chối người chưa đăng nhập hoặc tài khoản không còn: %j",
    (session) => {
      expect(() => resolveAdmin(db, session)).toThrow(UnauthenticatedError);
      expect(() => resolveStaff(db, session)).toThrow(UnauthenticatedError);
    },
  );

  it("từ chối tài khoản bị khóa, chấp nhận khi hết hạn khóa", () => {
    updateUser("admin", { banned: true });
    expect(() => resolveAdmin(db, sessionOf("admin"))).toThrow("bị khóa");
    updateUser("admin", { banExpires: new Date(Date.now() + 60_000) });
    expect(() => resolveAdmin(db, sessionOf("admin"))).toThrow(ForbiddenError);
    updateUser("admin", { banExpires: new Date(Date.now() - 1000) });
    expect(resolveAdmin(db, sessionOf("admin")).user.role).toBe("admin");
  });

  it("đọc vai trò từ cơ sở dữ liệu, không tin nội dung phiên", () => {
    const forged = { user: { id: userOf("homeroomTeacher").id, role: "admin" } };
    expect(() => resolveAdmin(db, forged)).toThrow(ForbiddenError);
    updateUser("admin", { role: "teacher" });
    expect(() => resolveAdmin(db, sessionOf("admin"))).toThrow(ForbiddenError);
  });

  it("từ chối admin có hồ sơ nhân sự đã ngừng hoạt động", () => {
    updateUser("admin", { staffId: staffIdOf("GV18") });
    expect(resolveAdmin(db, sessionOf("admin")).staffId).toBe(staffIdOf("GV18"));
    db.update(schema.staff).set({ active: false }).where(eq(schema.staff.code, "GV18")).run();
    expect(() => resolveAdmin(db, sessionOf("admin"))).toThrow("ngừng hoạt động");
  });
});

describe("quyền nhân sự", () => {
  it("trả về staffId của GV", () => {
    expect(resolveStaff(db, sessionOf("homeroomTeacher"))).toMatchObject({
      user: { role: "teacher" },
      staffId: staffIdOf("GV01"),
    });
  });

  it("nhận admin có gắn nhân sự, từ chối tài khoản không gắn nhân sự", () => {
    expect(() => resolveStaff(db, sessionOf("admin"))).toThrow("chưa được gắn");
    updateUser("admin", { staffId: staffIdOf("GV19") });
    expect(resolveStaff(db, sessionOf("admin")).staffId).toBe(staffIdOf("GV19"));
  });

  it("từ chối GV bị khóa hoặc đã ngừng hoạt động", () => {
    db.update(schema.staff).set({ active: false }).where(eq(schema.staff.code, "GV01")).run();
    expect(() => resolveStaff(db, sessionOf("homeroomTeacher"))).toThrow("ngừng hoạt động");
    updateUser("dutyTeacher", { banned: true });
    expect(() => resolveStaff(db, sessionOf("dutyTeacher"))).toThrow("bị khóa");
  });

  it("lỗi mang mã HTTP để route trả đúng 401/403", () => {
    expect(new UnauthenticatedError().status).toBe(401);
    expect(new ForbiddenError().status).toBe(403);
  });
});

describe("điểm danh bán trú", () => {
  const [monday, tuesday, wednesday] = SEED_WEEK_DATES;
  const dutyStaff = () => staffIdOf(SEED_DUTY_TEACHER.staffCode);
  const homeroomStaff = () => staffIdOf("GV01");

  const roomId = () =>
    db
      .select()
      .from(schema.boardingLocations)
      .where(eq(schema.boardingLocations.name, SEED_DUTY_TEACHER.locationName))
      .get()!.id;
  const enrollmentsInRoom = () =>
    db
      .select()
      .from(schema.boardingEnrollments)
      .where(eq(schema.boardingEnrollments.sleepLocationId, roomId()))
      .all();
  const studentsOf = (className: string) =>
    db
      .select({ id: schema.students.id })
      .from(schema.students)
      .innerJoin(schema.classes, eq(schema.classes.id, schema.students.classId))
      .where(eq(schema.classes.name, className))
      .all()
      .map((row) => row.id);

  it("GV trực thấy đúng học sinh ở phòng mình, chỉ trong ngày có ca", () => {
    const expected = enrollmentsInRoom().map((row) => row.studentId);
    expect(expected.length).toBeGreaterThan(0);
    expect(findVisibleStudentIds(db, dutyStaff(), monday)).toEqual(expected.toSorted((a, b) => a - b));
    expect(checkCanMarkAttendance(db, dutyStaff(), expected[0], monday)).toBe(true);
    expect(checkCanMarkAttendance(db, dutyStaff(), expected[0], tuesday)).toBe(false);
    expect(findVisibleStudentIds(db, dutyStaff(), tuesday)).toEqual([]);
    // Học sinh ngủ phòng khác.
    expect(checkCanMarkAttendance(db, dutyStaff(), studentsOf("6A")[0], monday)).toBe(false);
  });

  it("ca trực đã ghi vắng thì mất quyền", () => {
    db.update(schema.boardingDuties)
      .set({ status: "absent" })
      .where(eq(schema.boardingDuties.staffId, dutyStaff()))
      .run();
    expect(findVisibleStudentIds(db, dutyStaff(), monday)).toEqual([]);
  });

  it("chỉ tính đăng ký có hiệu lực vào đúng ngày và đúng thứ", () => {
    const [first, second, third] = enrollmentsInRoom();
    const change = (id: number, values: Partial<typeof schema.boardingEnrollments.$inferInsert>) =>
      db.update(schema.boardingEnrollments).set(values).where(eq(schema.boardingEnrollments.id, id)).run();
    change(first.id, { weekdays: [3, 5] });
    change(second.id, { toDate: "2027-01-10" });
    change(third.id, { fromDate: monday, toDate: monday });
    const onMonday = findVisibleStudentIds(db, dutyStaff(), monday);
    expect(onMonday).not.toContain(first.studentId);
    expect(onMonday).not.toContain(second.studentId);
    expect(onMonday).toContain(third.studentId);
    expect(findVisibleStudentIds(db, dutyStaff(), wednesday)).not.toContain(third.studentId);
  });

  describe("hai đăng ký chồng ngày: chỉ xét bản bắt đầu muộn nhất, rồi mới xét thứ", () => {
    const otherRoomId = () =>
      db
        .select()
        .from(schema.boardingLocations)
        .where(eq(schema.boardingLocations.name, "Phòng ngủ 4 (nữ khối 8-9)"))
        .get()!.id;
    const visible = (studentId: number, date: string) => {
      const inList = findVisibleStudentIds(db, dutyStaff(), date).includes(studentId);
      expect(checkCanMarkAttendance(db, dutyStaff(), studentId, date)).toBe(inList);
      return inList;
    };
    /** Thêm đăng ký thứ hai cho một em đang ngủ ở phòng của GV trực. */
    const addNewer = (values: Partial<typeof schema.boardingEnrollments.$inferInsert>) => {
      const [current] = enrollmentsInRoom();
      expect(visible(current.studentId, monday)).toBe(true);
      db.insert(schema.boardingEnrollments)
        .values({ ...current, id: undefined, fromDate: monday, ...values })
        .run();
      return current.studentId;
    };

    it("bản mới không có thứ đó thì không quay về bản cũ", () => {
      const studentId = addNewer({ weekdays: [3, 5] });
      expect(visible(studentId, monday)).toBe(false);
      expect(visible(studentId, wednesday)).toBe(false);
    });

    it("bản mới chuyển phòng thì GV phòng cũ mất quyền", () => {
      const studentId = addNewer({ sleepLocationId: otherRoomId() });
      expect(visible(studentId, monday)).toBe(false);
    });

    it("bản mới hết hạn thì bản cũ có hiệu lực trở lại", () => {
      const studentId = addNewer({ weekdays: [3], toDate: tuesday });
      expect(visible(studentId, monday)).toBe(false);
      expect(visible(studentId, wednesday)).toBe(true);
    });

    it("cùng ngày bắt đầu thì lấy id lớn hơn", () => {
      const [current] = enrollmentsInRoom();
      const studentId = addNewer({ fromDate: current.fromDate, sleepLocationId: otherRoomId() });
      expect(visible(studentId, monday)).toBe(false);
    });

    it("đăng ký chưa có ngày kết thúc vẫn có hiệu lực", () => {
      const studentId = addNewer({ toDate: null });
      expect(visible(studentId, monday)).toBe(true);
    });
  });

  it("khớp với cách tính của tầng nghiệp vụ, kể cả khi có đăng ký chồng ngày", () => {
    const rows = db.select().from(schema.boardingEnrollments).all();
    // Cứ 3 em thì một em có thêm đăng ký chồng ngày, đổi thứ và đổi phòng.
    rows
      .filter((_, index) => index % 3 === 0)
      .forEach((row, index) => {
        db.insert(schema.boardingEnrollments)
          .values({
            ...row,
            id: undefined,
            fromDate: index % 2 === 0 ? monday : row.fromDate,
            weekdays: index % 4 === 0 ? [3, 5] : [2, 4],
            mealLocationId: rows[(index * 7) % rows.length].mealLocationId,
            sleepLocationId: rows[(index * 5) % rows.length].sleepLocationId,
          })
          .run();
      });

    const enrollments = db.select().from(schema.boardingEnrollments).all();
    const semesterRows = db.select().from(schema.semesters).all();
    const homerooms = db
      .select({ duty: schema.staffDuties, type: schema.dutyTypes })
      .from(schema.staffDuties)
      .innerJoin(schema.dutyTypes, eq(schema.dutyTypes.id, schema.staffDuties.dutyTypeId))
      .all()
      .filter((row) => row.type.isHomeroom)
      .map((row) => row.duty);
    const duties = db.select().from(schema.boardingDuties).all();
    const studentRows = db.select().from(schema.students).all();

    for (const date of SEED_WEEK_DATES) {
      const effective = effectiveEnrollments(date, enrollments);
      const semesterId = semesterOn(semesterRows, date)!.id;
      for (const { id: staffId } of db.select().from(schema.staff).all()) {
        const rooms = duties
          .filter((duty) => duty.date === date && duty.staffId === staffId)
          .map((duty) => duty.locationId);
        const expected = studentRows
          .filter((student) => {
            const enrollment = effective.get(student.id);
            return (
              rooms.some(
                (room) =>
                  room === enrollment?.mealLocationId || room === enrollment?.sleepLocationId,
              ) ||
              homerooms.some(
                (duty) =>
                  duty.staffId === staffId &&
                  duty.semesterId === semesterId &&
                  duty.classId === student.classId,
              )
            );
          })
          .map((student) => student.id);
        expect(findVisibleStudentIds(db, staffId, date)).toEqual(expected);
      }
    }
  });

  it("GVCN thấy cả lớp mình trong học kỳ chủ nhiệm, không thấy lớp khác", () => {
    const own = studentsOf("6A");
    expect(own).toHaveLength(10);
    for (const date of ["2026-09-07", tuesday, "2027-05-22"]) {
      expect(findVisibleStudentIds(db, homeroomStaff(), date)).toEqual(own);
    }
    expect(checkCanMarkAttendance(db, homeroomStaff(), own[0], tuesday)).toBe(true);
    expect(checkCanMarkAttendance(db, homeroomStaff(), studentsOf("6B")[0], tuesday)).toBe(false);
    // Ngoài học kỳ.
    expect(findVisibleStudentIds(db, homeroomStaff(), "2027-01-09")).toEqual([]);
    expect(findVisibleStudentIds(db, homeroomStaff(), "2027-06-15")).toEqual([]);
  });

  it("thôi chủ nhiệm ở học kỳ sau thì chỉ còn quyền ở học kỳ trước", () => {
    const semester2 = db
      .select()
      .from(schema.semesters)
      .where(eq(schema.semesters.number, 2))
      .get()!;
    db.delete(schema.staffDuties).where(eq(schema.staffDuties.semesterId, semester2.id)).run();
    expect(findVisibleStudentIds(db, homeroomStaff(), "2026-12-25")).toHaveLength(10);
    expect(findVisibleStudentIds(db, homeroomStaff(), monday)).toEqual([]);
  });

  it("bảo mẫu trực phòng ăn thấy học sinh ăn ở phòng đó; GV không liên quan không thấy ai", () => {
    const meal = db
      .select()
      .from(schema.boardingEnrollments)
      .innerJoin(
        schema.boardingLocations,
        eq(schema.boardingLocations.id, schema.boardingEnrollments.mealLocationId),
      )
      .where(eq(schema.boardingLocations.name, "Phòng ăn 1"))
      .all()
      .filter((row) => row.boarding_enrollments.weekdays.includes(3));
    expect(findVisibleStudentIds(db, staffIdOf("BM01"), tuesday)).toHaveLength(meal.length);
    expect(findVisibleStudentIds(db, staffIdOf("GV03"), monday)).toEqual([]);
    expect(checkCanMarkAttendance(db, staffIdOf("GV03"), 1, monday)).toBe(false);
  });

  it("học sinh đã nghỉ học không còn trong danh sách", () => {
    const [first] = studentsOf("6A");
    db.update(schema.students).set({ active: false }).where(eq(schema.students.id, first)).run();
    expect(checkCanMarkAttendance(db, homeroomStaff(), first, monday)).toBe(false);
  });

  it.each(["2027-02-30", "11/01/2027", "", "2027-1-11", "2027-01-11 "])(
    "ngày sai %j không cho quyền gì",
    (date) => {
      expect(findVisibleStudentIds(db, homeroomStaff(), date)).toEqual([]);
      expect(checkCanMarkAttendance(db, homeroomStaff(), 1, date)).toBe(false);
    },
  );

  // Duyệt hơn 7.000 tổ hợp, chậm hơn 5 giây khi máy đang chạy lint và typecheck cùng lúc.
  it("hai hàm nhất quán với nhau cho mọi nhân sự và học sinh", { timeout: 30_000 }, () => {
    const staffIds = db.select({ id: schema.staff.id }).from(schema.staff).all();
    const studentIds = db.select({ id: schema.students.id }).from(schema.students).all();
    let allowed = 0;
    for (const date of [monday, tuesday, "2027-01-16", "2027-01-17"]) {
      for (const { id: staffId } of staffIds) {
        const visible = new Set(findVisibleStudentIds(db, staffId, date));
        for (const { id: studentId } of studentIds) {
          const can = checkCanMarkAttendance(db, staffId, studentId, date);
          if (can !== visible.has(studentId)) {
            throw new Error(`Lệch: nhân sự ${staffId}, học sinh ${studentId}, ngày ${date}`);
          }
          if (can) allowed++;
        }
      }
    }
    expect(allowed).toBeGreaterThan(0);
  });
});

describe("requireAdmin và requireStaff với phiên thật", () => {
  it("đọc cookie, từ chối ngay khi tài khoản bị khóa sau lúc đăng nhập", async () => {
    vi.stubEnv("DATABASE_PATH", test.file);
    const [{ requireAdmin, requireStaff }, { getAuth }, { getDb }] = await Promise.all([
      import("./authz"),
      import("./auth"),
      import("@/db/client"),
    ]);
    // Kết nối này ghi ngoài savepoint của `db`, nên kết thúc savepoint trước để không khóa nhau.
    db.$client.exec("ROLLBACK TO one_test");
    const signIn = async (key: AccountKey) => {
      const { email, password } = SEED_ACCOUNTS[key];
      const { headers } = await getAuth().api.signInEmail({
        body: { email, password },
        returnHeaders: true,
      });
      const cookie = headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
      request.headers = new Headers({ cookie });
    };

    try {
      await expect(requireAdmin()).rejects.toThrow(UnauthenticatedError);
      await expect(requireStaff()).rejects.toThrow(UnauthenticatedError);

      await signIn("homeroomTeacher");
      await expect(requireStaff()).resolves.toMatchObject({ staffId: staffIdOf("GV01") });
      await expect(requireAdmin()).rejects.toThrow(ForbiddenError);

      await signIn("admin");
      await expect(requireAdmin()).resolves.toMatchObject({ user: { role: "admin" } });
      await expect(requireStaff()).rejects.toThrow(ForbiddenError);
      getDb().update(schema.user).set({ banned: true }).run();
      await expect(requireAdmin()).rejects.toThrow("bị khóa");
    } finally {
      getDb().update(schema.user).set({ banned: false }).run();
      getDb().$client.close();
      request.headers = new Headers();
    }
  });
});
