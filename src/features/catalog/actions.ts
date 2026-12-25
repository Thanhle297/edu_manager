"use server";

import { and, eq, gt, gte, inArray, lt, lte, ne, or, type AnyColumn } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db/client";
import {
  boardingAttendance,
  boardingDuties,
  classes,
  curriculum,
  departments,
  dutyTypes,
  periodTimes,
  schoolHolidays,
  schoolYears,
  semesters,
  staff,
  staffDuties,
  staffQuotaOverrides,
  staffSubjects,
  students,
  subjects,
  substitutions,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import { diffDays, eachDate, formatDate, timesOverlap } from "@/domain";
import { ActionError, runAction, type ActionMessages, type ActionResult } from "@/lib/action";
import { requireAdmin } from "@/server/authz";

import {
  classSchema,
  createYearSchema,
  curriculumSchema,
  deleteHolidaySchema,
  departmentSchema,
  dutyTypeSchema,
  holidaySchema,
  idSchema,
  periodTimeSchema,
  semesterSchema,
  SESSION_LABELS,
  subjectSchema,
  updateYearSchema,
} from "./schemas";
import { assertUnused, confirmation, countRows, describeUsage, write } from "@/lib/usage";

function found<T>(row: T | undefined): T {
  if (!row) throw new ActionError("Mục này không còn tồn tại. Hãy tải lại trang.");
  return row;
}

function duplicate(field: string, message: string): never {
  throw new ActionError(message, { [field]: message });
}

// ---------------------------------------------------------------------------
// Năm học và học kỳ
// ---------------------------------------------------------------------------

type Range = { startDate: string; endDate: string };

/** Học kỳ phải nằm trong năm học, học kỳ 1 kết thúc trước khi học kỳ 2 bắt đầu. */
function assertSemesterRanges(year: Range, terms: (Range & { number: number })[]): void {
  for (const term of terms) {
    if (term.startDate < year.startDate || term.endDate > year.endDate) {
      throw new ActionError(
        `Học kỳ ${term.number} phải nằm trong năm học (${formatDate(year.startDate)} - ${formatDate(year.endDate)}).`,
      );
    }
  }
  const [first, second] = [...terms].sort((a, b) => a.number - b.number);
  if (first && second && first.endDate >= second.startDate) {
    throw new ActionError("Hai học kỳ bị chồng ngày: học kỳ 1 phải kết thúc trước học kỳ 2.");
  }
}

/** Năm học chồng ngày thì không xác định được một ngày thuộc học kỳ nào. */
function assertYearFree(tx: DbExecutor, year: Range, id?: number): void {
  const clash = tx
    .select()
    .from(schoolYears)
    .all()
    .find(
      (other) =>
        other.id !== id && other.startDate <= year.endDate && other.endDate >= year.startDate,
    );
  if (clash) {
    duplicate(
      "startDate",
      `Chồng ngày với năm học ${clash.name} (${formatDate(clash.startDate)} - ${formatDate(clash.endDate)}).`,
    );
  }
}

/**
 * Đổi ngày học kỳ không được làm dữ liệu đã có rơi ra ngoài. Trả về câu hỏi lại khi thời khóa biểu
 * đã công bố bắt đầu trước ngày bắt đầu mới.
 */
function checkSemesterChange(
  tx: DbExecutor,
  term: Range & { id: number },
  next: Range,
): string | null {
  const published = tx
    .select()
    .from(timetableVersions)
    .where(
      and(eq(timetableVersions.semesterId, term.id), eq(timetableVersions.status, "published")),
    )
    .orderBy(timetableVersions.effectiveFrom)
    .all();
  const late =
    next.endDate < term.endDate
      ? published.find((version) => version.effectiveFrom > next.endDate)
      : undefined;
  if (late) {
    throw new ActionError(
      `Thời khóa biểu đã công bố "${late.name}" áp dụng từ ${formatDate(late.effectiveFrom)}, sau ngày kết thúc mới.`,
    );
  }

  const cut = (column: AnyColumn) =>
    or(
      and(gte(column, term.startDate), lt(column, next.startDate)),
      and(gt(column, next.endDate), lte(column, term.endDate)),
    );
  const lost = describeUsage([
    [countRows(tx, substitutions, cut(substitutions.date)), "tiết dạy thay"],
    [countRows(tx, boardingDuties, cut(boardingDuties.date)), "lượt trực"],
    [countRows(tx, boardingAttendance, cut(boardingAttendance.date)), "lượt điểm danh"],
  ]);
  if (lost) {
    throw new ActionError(`Không đổi được: những ngày bị cắt khỏi học kỳ đang có ${lost}.`);
  }

  const early = published[0];
  if (next.startDate > term.startDate && early && early.effectiveFrom < next.startDate) {
    const days = diffDays(early.effectiveFrom, next.startDate);
    return `Thời khóa biểu đã công bố "${early.name}" áp dụng từ ${formatDate(early.effectiveFrom)}, ${days} ngày trước ngày bắt đầu mới. Vẫn lưu?`;
  }
  return null;
}

const YEAR_MESSAGES: ActionMessages = { unique: "Đã có năm học tên này." };

export async function createSchoolYear(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { firstEndDate, secondStartDate, ...year } = createYearSchema.parse(input);
    const terms = [
      { number: 1, startDate: year.startDate, endDate: firstEndDate, weeks: 18 },
      { number: 2, startDate: secondStartDate, endDate: year.endDate, weeks: 17 },
    ];
    for (const term of terms) {
      if (term.startDate > term.endDate) {
        throw new ActionError(`Học kỳ ${term.number} có ngày kết thúc trước ngày bắt đầu.`);
      }
    }
    assertSemesterRanges(year, terms);
    write(getDb(), (tx) => {
      assertYearFree(tx, year);
      const { id } = tx.insert(schoolYears).values(year).returning().get();
      tx.insert(semesters)
        .values(terms.map((term) => ({ ...term, schoolYearId: id, standardPeriods: 20 })))
        .run();
    });
    return undefined;
  }, YEAR_MESSAGES);
}

export async function updateSchoolYear(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, ...values } = updateYearSchema.parse(input);
    write(getDb(), (tx) => {
      found(tx.select().from(schoolYears).where(eq(schoolYears.id, id)).get());
      const terms = tx.select().from(semesters).where(eq(semesters.schoolYearId, id)).all();
      assertSemesterRanges(values, terms);
      assertYearFree(tx, values, id);
      assertHolidaysInside(tx, id, values);
      tx.update(schoolYears).set(values).where(eq(schoolYears.id, id)).run();
    });
    return undefined;
  }, YEAR_MESSAGES);
}

export async function updateSemester(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, confirmed, ...values } = semesterSchema.parse(input);
    write(getDb(), (tx) => {
      const term = found(tx.select().from(semesters).where(eq(semesters.id, id)).get());
      const year = found(
        tx.select().from(schoolYears).where(eq(schoolYears.id, term.schoolYearId)).get(),
      );
      const others = tx
        .select()
        .from(semesters)
        .where(and(eq(semesters.schoolYearId, year.id), ne(semesters.id, id)))
        .all();
      assertSemesterRanges(year, [...others, { ...term, ...values }]);
      const question = checkSemesterChange(tx, term, values);
      if (question && !confirmed) throw confirmation(question);
      tx.update(semesters).set(values).where(eq(semesters.id, id)).run();
    });
    return undefined;
  });
}

export async function setCurrentSemester(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write(getDb(), (tx) => {
      found(tx.select().from(semesters).where(eq(semesters.id, id)).get());
      // Bỏ cờ cũ trước vì ràng buộc chỉ cho phép một học kỳ hiện tại.
      tx.update(semesters).set({ isCurrent: false }).where(eq(semesters.isCurrent, true)).run();
      tx.update(semesters).set({ isCurrent: true }).where(eq(semesters.id, id)).run();
    });
    return undefined;
  });
}

export async function deleteSchoolYear(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write(getDb(), (tx) => {
      const year = found(tx.select().from(schoolYears).where(eq(schoolYears.id, id)).get());
      const termIds = tx
        .select({ id: semesters.id })
        .from(semesters)
        .where(eq(semesters.schoolYearId, id))
        .all()
        .map((term) => term.id);
      assertUnused(`Năm học ${year.name}`, [
        [countRows(tx, classes, eq(classes.schoolYearId, id)), "lớp"],
        [countRows(tx, curriculum, eq(curriculum.schoolYearId, id)), "dòng chương trình"],
        [countRows(tx, teachingAssignments, inArray(teachingAssignments.semesterId, termIds)), "phân công"],
        [countRows(tx, staffDuties, inArray(staffDuties.semesterId, termIds)), "kiêm nhiệm"],
        [countRows(tx, staffQuotaOverrides, inArray(staffQuotaOverrides.semesterId, termIds)), "định mức riêng"],
        [countRows(tx, timetableVersions, inArray(timetableVersions.semesterId, termIds)), "thời khóa biểu"],
      ]);
      tx.delete(semesters).where(eq(semesters.schoolYearId, id)).run();
      tx.delete(schoolYears).where(eq(schoolYears.id, id)).run();
    });
    return undefined;
  });
}

export interface CopyResult {
  sourceName: string;
  classes: number;
  skippedClasses: number;
  curriculum: number;
  skippedCurriculum: number;
}

/** Chép lớp và chương trình từ năm học liền trước sang năm `id`, bỏ qua mục đã có. */
export async function copyFromPreviousYear(input: unknown): Promise<ActionResult<CopyResult>> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    return write(getDb(), (tx) => {
      const years = tx.select().from(schoolYears).orderBy(schoolYears.startDate).all();
      const index = years.findIndex((year) => year.id === id);
      found(years[index]);
      const source = years[index - 1];
      if (!source) throw new ActionError("Không có năm học nào trước năm này để chép.");

      const oldClasses = tx.select().from(classes).where(eq(classes.schoolYearId, source.id)).all();
      const names = new Set(
        tx
          .select({ name: classes.name })
          .from(classes)
          .where(eq(classes.schoolYearId, id))
          .all()
          .map((row) => row.name),
      );
      const newClasses = oldClasses
        .filter((row) => !names.has(row.name))
        .map(({ name, grade, room }) => ({ name, grade, room, schoolYearId: id }));
      if (newClasses.length) tx.insert(classes).values(newClasses).run();

      const key = (row: { semesterNumber: number; grade: number; subjectId: number }) =>
        `${row.semesterNumber}-${row.grade}-${row.subjectId}`;
      const oldRows = tx.select().from(curriculum).where(eq(curriculum.schoolYearId, source.id)).all();
      const existing = new Set(
        tx.select().from(curriculum).where(eq(curriculum.schoolYearId, id)).all().map(key),
      );
      const newRows = oldRows
        .filter((row) => !existing.has(key(row)))
        .map(({ grade, subjectId, semesterNumber, periodsPerWeek }) => ({
          grade,
          subjectId,
          semesterNumber,
          periodsPerWeek,
          schoolYearId: id,
        }));
      if (newRows.length) tx.insert(curriculum).values(newRows).run();

      return {
        sourceName: source.name,
        classes: newClasses.length,
        skippedClasses: oldClasses.length - newClasses.length,
        curriculum: newRows.length,
        skippedCurriculum: oldRows.length - newRows.length,
      };
    });
  });
}

// ---------------------------------------------------------------------------
// Ngày nghỉ
// ---------------------------------------------------------------------------

/** Đổi ngày năm học không được làm ngày nghỉ rơi ra ngoài. */
function assertHolidaysInside(tx: DbExecutor, schoolYearId: number, year: Range): void {
  const outside = tx
    .select()
    .from(schoolHolidays)
    .where(eq(schoolHolidays.schoolYearId, schoolYearId))
    .orderBy(schoolHolidays.fromDate)
    .all()
    .filter((row) => row.fromDate < year.startDate || row.toDate > year.endDate);
  if (outside.length > 0) {
    const names = outside.map(
      (row) => `${row.name} (${formatDate(row.fromDate)} - ${formatDate(row.toDate)})`,
    );
    throw new ActionError(`Không đổi được: ngày nghỉ ${names.join(", ")} nằm ngoài năm học mới.`);
  }
}

/** Dữ liệu trên các ngày này bị ảnh hưởng khi chúng thành hoặc thôi là ngày nghỉ. */
function holidayUsage(tx: DbExecutor, dates: string[]): string {
  const planned = and(inArray(boardingDuties.date, dates), eq(boardingDuties.status, "planned"));
  return describeUsage([
    [countRows(tx, boardingDuties, planned), "lượt trực dự kiến"],
    [countRows(tx, substitutions, inArray(substitutions.date, dates)), "lượt dạy thay"],
    [countRows(tx, boardingAttendance, inArray(boardingAttendance.date, dates)), "lượt điểm danh"],
  ]);
}

/** Câu nêu dữ liệu sắp được tính lại vì những ngày này không còn là ngày nghỉ. */
function reopenedQuestion(tx: DbExecutor, dates: string[]): string | null {
  const usage = holidayUsage(tx, dates);
  return usage
    ? `Những ngày không còn là ngày nghỉ đang có ${usage}. Dữ liệu này sẽ được tính trở lại.`
    : null;
}

export async function saveHoliday(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, confirmed, ...values } = holidaySchema.parse(input);
    write(getDb(), (tx) => {
      const year = found(
        tx.select().from(schoolYears).where(eq(schoolYears.id, values.schoolYearId)).get(),
      );
      const rows = tx.select().from(schoolHolidays).all();
      const current =
        id === null
          ? null
          : found(rows.find((row) => row.id === id && row.schoolYearId === year.id));
      if (values.fromDate < year.startDate || values.toDate > year.endDate) {
        duplicate(
          values.fromDate < year.startDate ? "fromDate" : "toDate",
          `Ngày nghỉ phải nằm trong năm học (${formatDate(year.startDate)} - ${formatDate(year.endDate)}).`,
        );
      }
      const clash = rows.find(
        (row) => row.id !== id && row.fromDate <= values.toDate && row.toDate >= values.fromDate,
      );
      if (clash) {
        duplicate(
          "fromDate",
          `Chồng với ngày nghỉ ${clash.name} (${formatDate(clash.fromDate)} - ${formatDate(clash.toDate)}).`,
        );
      }

      const before = current ? eachDate(current.fromDate, current.toDate) : [];
      const after = eachDate(values.fromDate, values.toDate);
      const added = after.filter((date) => !before.includes(date));
      const removed = before.filter((date) => !after.includes(date));

      const done = tx
        .selectDistinct({ date: boardingDuties.date })
        .from(boardingDuties)
        .where(and(inArray(boardingDuties.date, added), eq(boardingDuties.status, "done")))
        .orderBy(boardingDuties.date)
        .all();
      if (done.length > 0) {
        throw new ActionError(
          `Không lưu được: đã có lượt trực xác nhận vào ngày ${done.map((row) => formatDate(row.date)).join(", ")}.`,
        );
      }
      const usage = holidayUsage(tx, added);
      const questions = [
        usage
          ? `Những ngày nghỉ này đang có ${usage}. Dữ liệu được giữ nguyên nhưng không được tính.`
          : null,
        reopenedQuestion(tx, removed),
      ].filter(Boolean);
      if (questions.length > 0 && !confirmed) {
        throw confirmation(`${questions.join(" ")} Vẫn lưu?`);
      }

      if (id === null) tx.insert(schoolHolidays).values(values).run();
      else tx.update(schoolHolidays).set(values).where(eq(schoolHolidays.id, id)).run();
    });
    return undefined;
  });
}

export async function deleteHoliday(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, confirmed } = deleteHolidaySchema.parse(input);
    write(getDb(), (tx) => {
      const row = found(tx.select().from(schoolHolidays).where(eq(schoolHolidays.id, id)).get());
      const question = reopenedQuestion(tx, eachDate(row.fromDate, row.toDate));
      if (question && !confirmed) throw confirmation(`${question} Vẫn xóa?`);
      tx.delete(schoolHolidays).where(eq(schoolHolidays.id, id)).run();
    });
    return undefined;
  });
}

// ---------------------------------------------------------------------------
// Tổ, môn, lớp
// ---------------------------------------------------------------------------

export async function saveDepartment(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const { id, name } = departmentSchema.parse(input);
      write(getDb(), (tx) => {
        if (id === null) {
          tx.insert(departments).values({ name }).run();
          return;
        }
        found(tx.select().from(departments).where(eq(departments.id, id)).get());
        tx.update(departments).set({ name }).where(eq(departments.id, id)).run();
      });
      return undefined;
    },
    { unique: "Đã có tổ tên này." },
  );
}

export async function deleteDepartment(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write(getDb(), (tx) => {
      const row = found(tx.select().from(departments).where(eq(departments.id, id)).get());
      assertUnused(`Tổ "${row.name}"`, [[countRows(tx, staff, eq(staff.departmentId, id)), "nhân sự"]]);
      tx.delete(departments).where(eq(departments.id, id)).run();
    });
    return undefined;
  });
}

export async function saveSubject(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const { id, ...values } = subjectSchema.parse(input);
      write(getDb(), (tx) => {
        const others = tx
          .select({ id: subjects.id, code: subjects.code, name: subjects.name })
          .from(subjects)
          .all()
          .filter((row) => row.id !== id);
        if (others.some((row) => row.code === values.code)) duplicate("code", "Mã môn đã được dùng.");
        if (others.some((row) => row.name === values.name)) duplicate("name", "Đã có môn tên này.");
        if (id === null) {
          tx.insert(subjects).values(values).run();
          return;
        }
        found(tx.select().from(subjects).where(eq(subjects.id, id)).get());
        tx.update(subjects).set(values).where(eq(subjects.id, id)).run();
      });
      return undefined;
    },
    { unique: "Mã hoặc tên môn đã được dùng." },
  );
}

export async function deleteSubject(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write(getDb(), (tx) => {
      const row = found(tx.select().from(subjects).where(eq(subjects.id, id)).get());
      assertUnused(`Môn ${row.name}`, [
        [countRows(tx, teachingAssignments, eq(teachingAssignments.subjectId, id)), "phân công"],
        [countRows(tx, curriculum, eq(curriculum.subjectId, id)), "dòng chương trình"],
        [countRows(tx, staffSubjects, eq(staffSubjects.subjectId, id)), "giáo viên đăng ký dạy"],
      ]);
      tx.delete(subjects).where(eq(subjects.id, id)).run();
    });
    return undefined;
  });
}

export async function saveClass(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const { id, schoolYearId, ...values } = classSchema.parse(input);
      write(getDb(), (tx) => {
        const same = tx
          .select({ id: classes.id })
          .from(classes)
          .where(and(eq(classes.schoolYearId, schoolYearId), eq(classes.name, values.name)))
          .get();
        if (same && same.id !== id) duplicate("name", "Năm học này đã có lớp tên đó.");
        if (id === null) {
          tx.insert(classes).values({ ...values, schoolYearId }).run();
          return;
        }
        const current = found(tx.select().from(classes).where(eq(classes.id, id)).get());
        const moved = current.schoolYearId !== schoolYearId;
        if (moved || current.grade !== values.grade) {
          const uses = describeUsage([
            [countRows(tx, teachingAssignments, eq(teachingAssignments.classId, id)), "phân công"],
            [countRows(tx, students, eq(students.classId, id)), "học sinh"],
            // Chủ nhiệm gắn với học kỳ của năm cũ.
            [moved ? countRows(tx, staffDuties, eq(staffDuties.classId, id)) : 0, "lượt chủ nhiệm"],
          ]);
          if (uses) {
            duplicate(
              "grade",
              `Lớp ${current.name} đang có ${uses} nên không đổi được khối hoặc năm học.`,
            );
          }
        }
        tx.update(classes)
          .set({ ...values, schoolYearId })
          .where(eq(classes.id, id))
          .run();
      });
      return undefined;
    },
    { foreignKey: "Năm học không còn tồn tại." },
  );
}

export async function deleteClass(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write(getDb(), (tx) => {
      const row = found(tx.select().from(classes).where(eq(classes.id, id)).get());
      assertUnused(`Lớp ${row.name}`, [
        [countRows(tx, teachingAssignments, eq(teachingAssignments.classId, id)), "phân công"],
        [countRows(tx, students, eq(students.classId, id)), "học sinh"],
        [countRows(tx, staffDuties, eq(staffDuties.classId, id)), "lượt chủ nhiệm"],
      ]);
      tx.delete(classes).where(eq(classes.id, id)).run();
    });
    return undefined;
  });
}

// ---------------------------------------------------------------------------
// Chương trình
// ---------------------------------------------------------------------------

export async function saveCurriculum(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const { schoolYearId, semesterNumber, cells } = curriculumSchema.parse(input);
      write(getDb(), (tx) => {
        for (const { grade, subjectId, periods } of cells) {
          if (periods === null) {
            tx.delete(curriculum)
              .where(
                and(
                  eq(curriculum.schoolYearId, schoolYearId),
                  eq(curriculum.semesterNumber, semesterNumber),
                  eq(curriculum.grade, grade),
                  eq(curriculum.subjectId, subjectId),
                ),
              )
              .run();
            continue;
          }
          tx.insert(curriculum)
            .values({ schoolYearId, semesterNumber, grade, subjectId, periodsPerWeek: periods })
            .onConflictDoUpdate({
              target: [
                curriculum.schoolYearId,
                curriculum.semesterNumber,
                curriculum.grade,
                curriculum.subjectId,
              ],
              set: { periodsPerWeek: periods },
            })
            .run();
        }
      });
      return undefined;
    },
    { foreignKey: "Năm học hoặc môn học không còn tồn tại. Hãy tải lại trang." },
  );
}

// ---------------------------------------------------------------------------
// Khung giờ tiết
// ---------------------------------------------------------------------------

function slotCount(tx: DbExecutor, row: { session: "S" | "C"; period: number }): number {
  return countRows(tx,
    timetableSlots,
    and(eq(timetableSlots.session, row.session), eq(timetableSlots.period, row.period)),
  );
}

const periodLabel = (row: { session: "S" | "C"; period: number }) =>
  `Tiết ${row.period} buổi ${SESSION_LABELS[row.session].toLowerCase()}`;

export async function savePeriodTime(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, ...values } = periodTimeSchema.parse(input);
    write(getDb(), (tx) => {
      const all = tx.select().from(periodTimes).all();
      const current = id === null ? null : found(all.find((row) => row.id === id));
      const others = all.filter((row) => row.id !== id);
      if (others.some((row) => row.session === values.session && row.period === values.period)) {
        duplicate("period", `${periodLabel(values)} đã có khung giờ.`);
      }
      const clash = others.find((row) => timesOverlap(row, values));
      if (clash) {
        duplicate(
          "startTime",
          `Chồng giờ với ${periodLabel(clash).toLowerCase()} (${clash.startTime} - ${clash.endTime}).`,
        );
      }
      // Thời khóa biểu tham chiếu tiết theo buổi và số tiết.
      if (current && (current.session !== values.session || current.period !== values.period)) {
        const used = slotCount(tx, current);
        if (used > 0) {
          throw new ActionError(
            `${periodLabel(current)} đang có ${used} tiết trong thời khóa biểu nên chỉ đổi được giờ.`,
          );
        }
      }
      if (id === null) tx.insert(periodTimes).values(values).run();
      else tx.update(periodTimes).set(values).where(eq(periodTimes.id, id)).run();
    });
    return undefined;
  });
}

export async function deletePeriodTime(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write(getDb(), (tx) => {
      const row = found(tx.select().from(periodTimes).where(eq(periodTimes.id, id)).get());
      assertUnused(periodLabel(row), [[slotCount(tx, row), "tiết trong thời khóa biểu"]]);
      tx.delete(periodTimes).where(eq(periodTimes.id, id)).run();
    });
    return undefined;
  });
}

// ---------------------------------------------------------------------------
// Loại kiêm nhiệm
// ---------------------------------------------------------------------------

export async function saveDutyType(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const { id, ...values } = dutyTypeSchema.parse(input);
      write(getDb(), (tx) => {
        if (id === null) {
          tx.insert(dutyTypes).values(values).run();
          return;
        }
        const current = found(tx.select().from(dutyTypes).where(eq(dutyTypes.id, id)).get());
        const used = countRows(tx, staffDuties, eq(staffDuties.dutyTypeId, id));
        if (current.isHomeroom !== values.isHomeroom && used > 0) {
          duplicate(
            "isHomeroom",
            `"${current.name}" đang có ${used} lượt kiêm nhiệm nên không đổi được ô chủ nhiệm. Hãy gỡ các kiêm nhiệm đó ở trang Nhân sự, hoặc tạo loại mới.`,
          );
        }
        tx.update(dutyTypes).set(values).where(eq(dutyTypes.id, id)).run();
      });
      return undefined;
    },
    { unique: "Đã có loại kiêm nhiệm tên này." },
  );
}

export async function deleteDutyType(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = idSchema.parse(input);
    write(getDb(), (tx) => {
      const row = found(tx.select().from(dutyTypes).where(eq(dutyTypes.id, id)).get());
      assertUnused(`Loại kiêm nhiệm "${row.name}"`, [
        [countRows(tx, staffDuties, eq(staffDuties.dutyTypeId, id)), "lượt kiêm nhiệm"],
      ]);
      tx.delete(dutyTypes).where(eq(dutyTypes.id, id)).run();
    });
    return undefined;
  });
}
