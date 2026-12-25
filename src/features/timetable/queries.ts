import "server-only";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { getDb, type DbExecutor } from "@/db/client";
import {
  classes,
  periodTimes,
  semesters,
  staff,
  subjects,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import {
  activeVersion,
  appliedDates,
  compareVietnameseNames,
  remainingPeriods,
  type DateRange,
  type TimetableAssignment,
  type VersionStatus,
} from "@/domain";
import { today } from "@/lib/today";
import { requireAdmin } from "@/server/authz";
import type { SheetData } from "./grid-model";

type Version = typeof timetableVersions.$inferSelect;

export interface TimetableSheet extends SheetData {
  version: Version;
  /** Khoảng ngày bản này áp dụng, để các hàm của `@/domain` xét hiệu lực của phân công. */
  applied: DateRange;
}

const byName = new Intl.Collator("vi", { numeric: true });

/**
 * Phân công dùng để xếp một bản TKB. Mọi chỗ của trang thời khóa biểu đều đọc qua hàm này. Trả về cả
 * phân công chưa hoặc không còn hiệu lực; các hàm của `@/domain` tự xét theo `applied` của bản.
 */
function loadAssignments(
  db: DbExecutor,
  version: Pick<Version, "semesterId" | "effectiveFrom">,
): TimetableAssignment[] {
  return db
    .select({
      id: teachingAssignments.id,
      classId: teachingAssignments.classId,
      subjectId: teachingAssignments.subjectId,
      staffId: teachingAssignments.staffId,
      periodsPerWeek: teachingAssignments.periodsPerWeek,
      fromDate: teachingAssignments.fromDate,
      toDate: teachingAssignments.toDate,
    })
    .from(teachingAssignments)
    .where(eq(teachingAssignments.semesterId, version.semesterId))
    .orderBy(asc(teachingAssignments.subjectId), asc(teachingAssignments.id))
    .all();
}

function loadSheet(db: DbExecutor, version: Version): TimetableSheet {
  const assignments = loadAssignments(db, version);
  const semester = db.select().from(semesters).where(eq(semesters.id, version.semesterId)).get()!;
  const staffIds = [...new Set(assignments.map((item) => item.staffId))];
  const versions = db
    .select()
    .from(timetableVersions)
    .where(eq(timetableVersions.semesterId, version.semesterId))
    .all();
  return {
    version,
    applied: appliedDates(version, versions, semester),
    assignments,
    slots: db
      .select({
        id: timetableSlots.id,
        weekday: timetableSlots.weekday,
        session: timetableSlots.session,
        period: timetableSlots.period,
        assignmentId: timetableSlots.assignmentId,
        classId: timetableSlots.classId,
        staffId: timetableSlots.staffId,
      })
      .from(timetableSlots)
      .where(eq(timetableSlots.versionId, version.id))
      .all(),
    classes: db
      .select({ id: classes.id, name: classes.name, grade: classes.grade })
      .from(classes)
      .where(eq(classes.schoolYearId, semester.schoolYearId))
      .all()
      .sort((a, b) => a.grade - b.grade || byName.compare(a.name, b.name)),
    staff: db
      .select({ id: staff.id, fullName: staff.fullName })
      .from(staff)
      .where(inArray(staff.id, staffIds))
      .all()
      .sort((a, b) => compareVietnameseNames(a.fullName, b.fullName) || a.id - b.id),
    subjects: db
      .select({
        id: subjects.id,
        name: subjects.name,
        shortName: subjects.shortName,
        color: subjects.color,
      })
      .from(subjects)
      .all(),
    periods: db
      .select({
        session: periodTimes.session,
        period: periodTimes.period,
        startTime: periodTimes.startTime,
        endTime: periodTimes.endTime,
      })
      .from(periodTimes)
      // "S" đứng sau "C" theo chữ cái nên xếp giảm dần để buổi sáng lên trước.
      .orderBy(desc(periodTimes.session), asc(periodTimes.period))
      .all(),
  };
}

/**
 * Trả về hàm đọc đồng bộ để `actions.ts` gọi được bên trong transaction. Quyền được kiểm tra ở đây,
 * trước khi trao hàm ra.
 */
export async function getSheetLoader() {
  await requireAdmin();
  return loadSheet;
}

/** Toàn bộ dữ liệu của một bản TKB, kể cả bản nháp; `null` khi không có bản này. */
export async function getTimetable(versionId: number): Promise<TimetableSheet | null> {
  await requireAdmin();
  const db = getDb();
  const version = db
    .select()
    .from(timetableVersions)
    .where(eq(timetableVersions.id, versionId))
    .get();
  return version ? loadSheet(db, version) : null;
}

export interface VersionRow {
  id: number;
  name: string;
  effectiveFrom: string;
  status: VersionStatus;
  /** Đang áp dụng hôm nay. */
  active: boolean;
  /** Đã công bố nhưng có bản công bố khác cùng ngày hiệu lực thay thế. */
  replaced: boolean;
  placed: number;
  missing: number;
}

/** Các bản TKB của học kỳ, ngày hiệu lực muộn nhất trước. */
export async function listVersions(semesterId: number): Promise<VersionRow[]> {
  await requireAdmin();
  const db = getDb();
  const versions = db
    .select()
    .from(timetableVersions)
    .where(eq(timetableVersions.semesterId, semesterId))
    .orderBy(desc(timetableVersions.effectiveFrom), desc(timetableVersions.id))
    .all();
  const slots = db
    .select({ versionId: timetableSlots.versionId, assignmentId: timetableSlots.assignmentId })
    .from(timetableSlots)
    .innerJoin(timetableVersions, eq(timetableVersions.id, timetableSlots.versionId))
    .where(eq(timetableVersions.semesterId, semesterId))
    .all();
  const active = activeVersion(versions, today(), db.select().from(semesters).all());
  const published = versions.filter((version) => version.status === "published");

  return versions.map((version) => {
    const own = slots.filter((slot) => slot.versionId === version.id);
    const remaining = remainingPeriods(loadAssignments(db, version), own);
    return {
      id: version.id,
      name: version.name,
      effectiveFrom: version.effectiveFrom,
      status: version.status,
      active: version.id === active?.id,
      replaced:
        version.status === "published" &&
        published.some(
          (other) => other.effectiveFrom === version.effectiveFrom && other.id > version.id,
        ),
      placed: own.length,
      missing: remaining.reduce((total, row) => total + row.remainingPeriods, 0),
    };
  });
}
