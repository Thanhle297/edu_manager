/**
 * Phần lõi của kiểm tra quyền: nhận phiên và kết nối làm tham số nên test được mà không cần request
 * thật. Code của trang, Server Action và route dùng các hàm ở `authz.ts`.
 */
import "server-only";
import { and, eq, gte, inArray, isNull, lte, ne, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  boardingDuties,
  boardingEnrollments,
  dutyTypes,
  semesters,
  staff,
  staffDuties,
  students,
  user,
  type UserRole,
} from "@/db/schema";
import { effectiveEnrollments, isValidDate, semesterOn } from "@/domain";

/** Chưa đăng nhập hoặc phiên không còn hiệu lực. */
export class UnauthenticatedError extends Error {
  readonly status = 401;
  constructor(message = "Bạn cần đăng nhập để tiếp tục.") {
    super(message);
    this.name = "UnauthenticatedError";
  }
}

/** Đã đăng nhập nhưng không được phép. */
export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "Bạn không có quyền thực hiện thao tác này.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface Actor {
  user: CurrentUser;
  /** `null` khi tài khoản không gắn hồ sơ nhân sự. */
  staffId: number | null;
}

export interface StaffActor extends Actor {
  staffId: number;
}

/** Phần của phiên Better Auth mà việc kiểm tra quyền cần tới. */
export type SessionLike = { user: { id: string } } | null | undefined;

/**
 * Đổi phiên thành người dùng, đọc lại vai trò và trạng thái từ cơ sở dữ liệu thay vì tin nội dung
 * phiên: khóa tài khoản, hạ quyền hay cho nhân sự nghỉ việc có tác dụng ngay ở request kế tiếp.
 */
export function resolveActor(db: Db, session: SessionLike): Actor {
  if (!session) throw new UnauthenticatedError();
  const row = db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      banned: user.banned,
      banExpires: user.banExpires,
      staffId: user.staffId,
      staffActive: staff.active,
    })
    .from(user)
    .leftJoin(staff, eq(staff.id, user.staffId))
    .where(eq(user.id, session.user.id))
    .get();
  if (!row) throw new UnauthenticatedError();
  if (row.banned && !(row.banExpires && row.banExpires.getTime() <= Date.now())) {
    throw new ForbiddenError("Tài khoản đã bị khóa. Vui lòng liên hệ Ban giám hiệu.");
  }
  // Áp dụng cho cả admin: người đã ngừng làm việc thì không giữ quyền truy cập.
  if (row.staffId !== null && !row.staffActive) {
    throw new ForbiddenError("Hồ sơ nhân sự của bạn đã ngừng hoạt động.");
  }
  const { id, name, email, role, staffId } = row;
  return { user: { id, name, email, role }, staffId };
}

export function resolveAdmin(db: Db, session: SessionLike): Actor {
  const actor = resolveActor(db, session);
  if (actor.user.role !== "admin") {
    throw new ForbiddenError("Chức năng này chỉ dành cho Ban giám hiệu.");
  }
  return actor;
}

/**
 * Dùng cho trang và thao tác cá nhân (lịch của tôi, điểm danh), nơi mọi truy vấn lọc theo
 * `staffId`. Nhận cả GV lẫn admin có gắn hồ sơ nhân sự. Admin không gắn nhân sự bị từ chối: họ
 * không có lịch riêng, và trang quản trị của họ dùng `requireAdmin()`.
 */
export function resolveStaff(db: Db, session: SessionLike): StaffActor {
  const { user: currentUser, staffId } = resolveActor(db, session);
  if (staffId === null) {
    throw new ForbiddenError("Tài khoản của bạn chưa được gắn với hồ sơ nhân sự.");
  }
  return { user: currentUser, staffId };
}

/** Học sinh đăng ký ăn hoặc ngủ trong ngày ở phòng mà nhân sự có ca trực (trừ ca đã ghi vắng). */
function studentIdsOnDuty(db: Db, staffId: number, date: string, studentId?: number): number[] {
  const locationIds = new Set<number | null>(
    db
      .select({ locationId: boardingDuties.locationId })
      .from(boardingDuties)
      .where(
        and(
          eq(boardingDuties.staffId, staffId),
          eq(boardingDuties.date, date),
          ne(boardingDuties.status, "absent"),
        ),
      )
      .all()
      .map((row) => row.locationId),
  );
  if (locationIds.size === 0) return [];

  // Lấy mọi đăng ký phủ ngày này, không lọc trước theo phòng hay thứ: bản mới có thể đã thay bản cũ
  // còn hạn, và chỉ `effectiveEnrollments` quyết định bản nào có hiệu lực.
  const enrollments = db
    .select()
    .from(boardingEnrollments)
    .where(
      and(
        studentId === undefined ? undefined : eq(boardingEnrollments.studentId, studentId),
        lte(boardingEnrollments.fromDate, date),
        or(isNull(boardingEnrollments.toDate), gte(boardingEnrollments.toDate, date)),
      ),
    )
    .all();
  return [...effectiveEnrollments(date, enrollments).values()]
    .filter((row) => locationIds.has(row.mealLocationId) || locationIds.has(row.sleepLocationId))
    .map((row) => row.studentId);
}

/** Các lớp mà nhân sự chủ nhiệm trong học kỳ chứa ngày `date`. */
function homeroomClassIds(db: Db, staffId: number, date: string): number[] {
  const semester = semesterOn(db.select().from(semesters).all(), date);
  if (!semester) return [];
  return db
    .select({ classId: staffDuties.classId })
    .from(staffDuties)
    .innerJoin(dutyTypes, eq(dutyTypes.id, staffDuties.dutyTypeId))
    .where(
      and(
        eq(staffDuties.staffId, staffId),
        eq(staffDuties.semesterId, semester.id),
        eq(dutyTypes.isHomeroom, true),
      ),
    )
    .all()
    .flatMap((row) => row.classId ?? []);
}

/**
 * Học sinh mà nhân sự được xem và điểm danh trong ngày: em ở phòng mình trực, và em thuộc lớp mình
 * chủ nhiệm. Truyền `studentId` để chỉ hỏi về một em. Danh sách và câu hỏi đơn lẻ dùng chung hàm này
 * nên không thể lệch nhau.
 */
function attendableStudentIds(
  db: Db,
  staffId: number,
  date: string,
  studentId?: number,
): number[] {
  if (!isValidDate(date)) return [];
  return db
    .select({ id: students.id })
    .from(students)
    .where(
      and(
        eq(students.active, true),
        studentId === undefined ? undefined : eq(students.id, studentId),
        or(
          inArray(students.id, studentIdsOnDuty(db, staffId, date, studentId)),
          inArray(students.classId, homeroomClassIds(db, staffId, date)),
        ),
      ),
    )
    .orderBy(students.id)
    .all()
    .map((row) => row.id);
}

export function findVisibleStudentIds(db: Db, staffId: number, date: string): number[] {
  return attendableStudentIds(db, staffId, date);
}

export function checkCanMarkAttendance(
  db: Db,
  staffId: number,
  studentId: number,
  date: string,
): boolean {
  return attendableStudentIds(db, staffId, date, studentId).length > 0;
}
