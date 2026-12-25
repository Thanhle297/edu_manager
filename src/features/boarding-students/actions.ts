"use server";

import { and, eq, gte, isNull, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { getDb, type DbExecutor } from "@/db/client";
import {
  boardingAttendance,
  boardingEnrollments,
  boardingLocations,
  classes,
  students,
  user,
} from "@/db/schema";
import { addDays, effectiveEnrollments, formatDate, holidayOn } from "@/domain";
import { ActionError, runAction, type ActionResult } from "@/lib/action";
import { isSupportedDate } from "@/lib/dates-input";
import { getSelectedSemester } from "@/lib/semester";
import { today } from "@/lib/today";
import { canMarkAttendance, ForbiddenError, requireAdmin, requireStaff } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";

import { allowedStatuses, canEditDate } from "./attendance-rules";
import { overflowMessage, planEnrollment, roomOverflows } from "./enrollment-rules";
import { codeKey, planImport, type ImportError, type ImportPlan, type SheetData } from "./import-rows";
import {
  activeSchema,
  attendanceSchema,
  enrollmentSchema,
  idSchema,
  MAX_IMPORT_BYTES,
  studentSchema,
  type AttendanceValues,
} from "./schemas";
import { readSheet, SpreadsheetError } from "./xlsx";

function refresh() {
  revalidatePath("/ban-tru/hoc-sinh", "layout");
  revalidatePath("/ban-tru/diem-danh");
  revalidatePath("/diem-danh");
}

/** Kiểm tra rồi ghi trong một transaction `immediate`. */
function write<T>(run: (tx: DbExecutor) => T): T {
  const result = getDb().transaction(run, { behavior: "immediate" });
  refresh();
  return result;
}

function findStudent(db: DbExecutor, id: number) {
  const student = db.select().from(students).where(eq(students.id, id)).get();
  if (!student) throw new ActionError("Học sinh này không còn tồn tại.");
  return student;
}

function overflowWarnings(db: DbExecutor, from: string): string[] {
  const active = db.select({ id: students.id }).from(students).where(eq(students.active, true)).all();
  return roomOverflows(
    from,
    db.select().from(boardingEnrollments).all(),
    new Set(active.map((row) => row.id)),
    db.select().from(boardingLocations).all(),
  ).map(overflowMessage);
}

// ---------------------------------------------------------------------------
// Học sinh
// ---------------------------------------------------------------------------

export async function saveStudent(input: unknown): Promise<ActionResult<{ id: number }>> {
  return runAction(
    async () => {
      await requireAdmin();
      const { id, birthDate, gender, parentPhone, ...rest } = studentSchema.parse(input);
      if (birthDate && birthDate > today()) {
        const message = "Ngày sinh không được sau hôm nay.";
        throw new ActionError(message, { birthDate: message });
      }
      const values = {
        ...rest,
        birthDate: birthDate || null,
        gender: gender || null,
        parentPhone: parentPhone || null,
      };
      return write((tx) => {
        if (!tx.select().from(classes).where(eq(classes.id, values.classId)).get()) {
          throw new ActionError("Lớp này không còn tồn tại.");
        }
        if (id !== null) findStudent(tx, id);
        const taken = tx
          .select({ id: students.id, code: students.code })
          .from(students)
          .all()
          .some((other) => other.id !== id && codeKey(other.code) === codeKey(values.code));
        if (taken) {
          const message = "Mã học sinh này đã có.";
          throw new ActionError(message, { code: message });
        }
        if (id === null) {
          return { id: tx.insert(students).values(values).returning().get().id };
        }
        tx.update(students).set(values).where(eq(students.id, id)).run();
        return { id };
      });
    },
    { unique: "Mã học sinh này đã có." },
  );
}

/**
 * Cho nghỉ học: đăng ký đang hiệu lực kết thúc hôm qua, đăng ký chưa bắt đầu trước hôm nay bị xóa,
 * nên suất ăn và điểm danh các ngày đã qua không đổi.
 */
function endEnrollments(tx: DbExecutor, studentId: number) {
  const now = today();
  const own = eq(boardingEnrollments.studentId, studentId);
  tx.delete(boardingEnrollments)
    .where(and(own, gte(boardingEnrollments.fromDate, now)))
    .run();
  tx.update(boardingEnrollments)
    .set({ toDate: addDays(now, -1) })
    .where(and(own, or(isNull(boardingEnrollments.toDate), gte(boardingEnrollments.toDate, now))))
    .run();
}

export async function setStudentActive(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, active } = activeSchema.parse(input);
    write((tx) => {
      findStudent(tx, id);
      tx.update(students).set({ active }).where(eq(students.id, id)).run();
      if (!active) endEnrollments(tx, id);
    });
    return undefined;
  });
}

export async function deleteStudent(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write((tx) => {
      findStudent(tx, id);
      const marked = tx
        .select({ id: boardingAttendance.id })
        .from(boardingAttendance)
        .where(eq(boardingAttendance.studentId, id))
        .get();
      if (marked) {
        throw new ActionError(
          "Không xóa được: em này đã có điểm danh. Hãy dùng “Cho nghỉ học” thay vì xóa.",
        );
      }
      tx.delete(boardingEnrollments).where(eq(boardingEnrollments.studentId, id)).run();
      tx.delete(students).where(eq(students.id, id)).run();
    });
    return undefined;
  });
}

export async function saveEnrollment(
  input: unknown,
): Promise<ActionResult<{ closedAt: string | null; warnings: string[] }>> {
  return runAction(async () => {
    await requireAdmin();
    const { id, studentId, toDate, dietNote, ...rest } = enrollmentSchema.parse(input);
    const values = {
      ...rest,
      studentId,
      toDate: toDate || null,
      dietNote: dietNote || null,
      weekdays: [...rest.weekdays].sort((a, b) => a - b),
    };
    return write((tx) => {
      findStudent(tx, studentId);
      for (const [roomId, kind, field] of [
        [values.mealLocationId, "an", "mealLocationId"],
        [values.sleepLocationId, "ngu", "sleepLocationId"],
      ] as const) {
        if (roomId === null) continue;
        const room = tx.select().from(boardingLocations).where(eq(boardingLocations.id, roomId)).get();
        if (room?.kind !== kind) {
          const message = `Phòng ${kind === "an" ? "ăn" : "ngủ"} không hợp lệ.`;
          throw new ActionError(message, { [field]: message });
        }
      }
      const history = tx
        .select()
        .from(boardingEnrollments)
        .where(eq(boardingEnrollments.studentId, studentId))
        .all();
      if (id !== null && !history.some((item) => item.id === id)) {
        throw new ActionError("Đăng ký này không còn tồn tại.");
      }
      const plan = planEnrollment(history, values, id);
      if (!plan.ok) throw new ActionError(plan.reason);
      for (const item of plan.close) {
        tx.update(boardingEnrollments)
          .set({ toDate: item.toDate })
          .where(eq(boardingEnrollments.id, item.id))
          .run();
      }
      const target = id ?? plan.replace;
      if (target === null) tx.insert(boardingEnrollments).values(values).run();
      else {
        tx.update(boardingEnrollments).set(values).where(eq(boardingEnrollments.id, target)).run();
      }

      const now = today();
      return {
        closedAt: plan.close[0]?.toDate ?? null,
        warnings: overflowWarnings(tx, values.fromDate > now ? values.fromDate : now),
      };
    });
  });
}

// ---------------------------------------------------------------------------
// Nhập từ Excel
// ---------------------------------------------------------------------------

export interface ImportSummary {
  committed: boolean;
  errors: ImportError[];
  warnings: string[];
  created: number;
  updated: number;
  enrollments: number;
  closed: number;
  rows: { row: number; code: string; fullName: string; className: string; isNew: boolean; boarding: boolean }[];
}

async function readUpload(form: FormData): Promise<{ sheet: SheetData; fromDate: string }> {
  const file = form.get("file");
  const fromDate = String(form.get("fromDate") ?? "");
  if (!isSupportedDate(fromDate)) throw new ActionError("Chọn ngày bắt đầu bán trú.");
  if (!(file instanceof File) || file.size === 0) throw new ActionError("Chưa chọn file.");
  if (file.size > MAX_IMPORT_BYTES) throw new ActionError("File lớn hơn 2 MB.");
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    throw new ActionError("Chỉ nhận file Excel đuôi .xlsx.");
  }
  try {
    return { sheet: await readSheet(Buffer.from(await file.arrayBuffer())), fromDate };
  } catch (error) {
    if (error instanceof SpreadsheetError) throw new ActionError(error.message);
    throw error;
  }
}

function buildPlan(db: DbExecutor, sheet: SheetData, schoolYearId: number, fromDate: string): ImportPlan {
  return planImport(sheet, {
    fromDate,
    today: today(),
    classes: db.select().from(classes).where(eq(classes.schoolYearId, schoolYearId)).all(),
    locations: db.select().from(boardingLocations).all(),
    students: db
      .select({ id: students.id, code: students.code, active: students.active })
      .from(students)
      .all(),
    enrollments: db.select().from(boardingEnrollments).all(),
  });
}

function summarize(plan: ImportPlan, committed: boolean, fromDate: string): ImportSummary {
  const withBoarding = plan.rows.filter((row) => row.enrollment);
  const closed = withBoarding.reduce((total, row) => total + row.enrollment!.close.length, 0);
  const warnings = [...plan.warnings];
  if (closed > 0) {
    warnings.unshift(
      `${closed} đăng ký hiện tại sẽ kết thúc trước ngày ${formatDate(fromDate)} để thay bằng đăng ký mới.`,
    );
  }
  return {
    committed,
    errors: plan.errors.slice(0, 200),
    warnings: warnings.slice(0, 100),
    created: plan.rows.filter((row) => row.studentId === null).length,
    updated: plan.rows.filter((row) => row.studentId !== null).length,
    enrollments: withBoarding.length,
    closed,
    rows: plan.rows.slice(0, 50).map((row) => ({
      row: row.row,
      code: row.code,
      fullName: row.fullName,
      className: row.className,
      isNew: row.studentId === null,
      boarding: row.enrollment !== null,
    })),
  };
}

async function importContext(form: FormData) {
  const semester = await getSelectedSemester();
  if (!semester) throw new ActionError("Chưa có năm học. Vào Danh mục để tạo trước.");
  return { schoolYearId: semester.schoolYearId, ...(await readUpload(form)) };
}

/** Đọc và kiểm tra file, không ghi gì. */
export async function previewImport(form: FormData): Promise<ActionResult<ImportSummary>> {
  return runAction(async () => {
    await requireAdmin();
    const { sheet, schoolYearId, fromDate } = await importContext(form);
    return summarize(buildPlan(getDb(), sheet, schoolYearId, fromDate), false, fromDate);
  });
}

/** Đọc và kiểm tra lại từ file rồi mới ghi, tất cả trong một transaction; có lỗi thì không ghi gì. */
export async function commitImport(form: FormData): Promise<ActionResult<ImportSummary>> {
  return runAction(async () => {
    await requireAdmin();
    const { sheet, schoolYearId, fromDate } = await importContext(form);
    return write((tx) => {
      const plan = buildPlan(tx, sheet, schoolYearId, fromDate);
      if (plan.errors.length > 0) return summarize(plan, false, fromDate);
      for (const { row, studentId, enrollment, className, birthDate, gender, parentPhone, ...core } of plan.rows) {
        void row;
        void className;
        // Ô trống không xóa thông tin cũ.
        const optional = {
          ...(birthDate ? { birthDate } : {}),
          ...(gender ? { gender } : {}),
          ...(parentPhone ? { parentPhone } : {}),
        };
        let id = studentId;
        if (id === null) {
          id = tx.insert(students).values({ ...core, ...optional }).returning().get().id;
        } else {
          tx.update(students).set({ ...core, ...optional }).where(eq(students.id, id)).run();
        }
        if (!enrollment) continue;
        const { close, replace, ...values } = enrollment;
        for (const item of close) {
          tx.update(boardingEnrollments)
            .set({ toDate: item.toDate })
            .where(eq(boardingEnrollments.id, item.id))
            .run();
        }
        const record = { ...values, studentId: id, fromDate };
        if (replace === null) tx.insert(boardingEnrollments).values(record).run();
        else {
          tx.update(boardingEnrollments)
            .set(record)
            .where(eq(boardingEnrollments.id, replace))
            .run();
        }
      }
      const summary = summarize(plan, true, fromDate);
      summary.warnings.unshift(...overflowWarnings(tx, fromDate));
      return summary;
    });
  });
}

// ---------------------------------------------------------------------------
// Điểm danh
// ---------------------------------------------------------------------------

export interface AttendanceOutcome {
  saved: number;
  /** Em không được ghi vì người khác đã sửa sau lúc tải trang. */
  conflicts: string[];
}

function writeAttendance(
  { date, items }: AttendanceValues,
  markedBy: string,
  assertAllowed: (studentId: number) => void,
): AttendanceOutcome {
  const now = today();
  const allowed = allowedStatuses(date, now);
  if (items.some((item) => !allowed.includes(item.status))) {
    throw new ActionError("Ngày chưa đến chỉ báo vắng có phép được, không điểm danh trước.");
  }
  return write((tx) => {
    const holiday = holidayOn(date, loadHolidays(tx));
    if (holiday) {
      throw new ActionError(
        `Ngày ${formatDate(date)} trường nghỉ (${holiday.name}) nên không điểm danh.`,
      );
    }
    const enrollments = effectiveEnrollments(date, tx.select().from(boardingEnrollments).all());
    const outcome: AttendanceOutcome = { saved: 0, conflicts: [] };
    // Kiểm tra mọi em trước: một em không hợp lệ thì không ghi em nào.
    for (const item of items) assertAllowed(item.studentId);
    for (const item of items) {
      const student = findStudent(tx, item.studentId);
      // Ngày đã qua vẫn tính em đã nghỉ học sau đó.
      if ((!student.active && date >= now) || !enrollments.has(student.id)) {
        throw new ActionError(
          `${student.fullName} không đăng ký bán trú ngày ${formatDate(date)}. Hãy tải lại trang.`,
        );
      }
      const where = and(
        eq(boardingAttendance.studentId, item.studentId),
        eq(boardingAttendance.date, date),
      );
      const current = tx
        .select({ id: boardingAttendance.id, status: boardingAttendance.status, by: user.name })
        .from(boardingAttendance)
        .innerJoin(user, eq(user.id, boardingAttendance.markedBy))
        .where(where)
        .get();
      if ((current?.id ?? null) !== item.expected) {
        const value = current?.status ?? (date > now ? "present" : null);
        if (value === item.status) continue;
        outcome.conflicts.push(
          current ? `${student.fullName} (${current.by} đã lưu)` : `${student.fullName} (đã bị hủy báo vắng)`,
        );
        continue;
      }
      // Xóa rồi thêm để mỗi lần lưu có id mới: vừa là phiên bản, vừa cho biết ai lưu sau cùng.
      if (current) tx.delete(boardingAttendance).where(where).run();
      // Ngày chưa đến không lưu "có mặt": hủy báo vắng là xóa bản ghi.
      if (!(date > now && item.status === "present")) {
        tx.insert(boardingAttendance)
          .values({
            studentId: item.studentId,
            date,
            status: item.status,
            markedBy,
            updatedAt: new Date(),
          })
          .run();
      }
      outcome.saved += 1;
    }
    return outcome;
  });
}

export async function saveAdminAttendance(input: unknown): Promise<ActionResult<AttendanceOutcome>> {
  return runAction(async () => {
    const { user: actor } = await requireAdmin();
    return writeAttendance(attendanceSchema.parse(input), actor.id, () => {});
  });
}

export async function saveStaffAttendance(input: unknown): Promise<ActionResult<AttendanceOutcome>> {
  return runAction(async () => {
    const { user: actor, staffId } = await requireStaff();
    const values = attendanceSchema.parse(input);
    if (!canEditDate("staff", values.date, today())) {
      throw new ForbiddenError("Thầy/cô chỉ sửa được điểm danh từ hôm nay trở đi.");
    }
    return writeAttendance(values, actor.id, (studentId) => {
      if (!canMarkAttendance(staffId, studentId, values.date)) {
        throw new ForbiddenError("Danh sách có học sinh ngoài quyền điểm danh của thầy/cô.");
      }
    });
  });
}
