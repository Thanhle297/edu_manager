/**
 * Schema SQLite của toàn hệ thống. Tên bảng và cột là hợp đồng chung trong PLAN.md.
 *
 * Quy ước xóa: mặc định RESTRICT để không xóa nhầm dữ liệu đang được dùng. Chỉ dùng CASCADE cho
 * dòng phụ thuộc hẳn vào dòng cha (phiên đăng nhập của tài khoản, môn dạy của một nhân sự, tiết của
 * một bản TKB...), tức là xóa cha thì dòng con không còn ý nghĩa.
 *
 * Ràng buộc liên quan nhiều bảng nằm trong các trigger, xem `triggers.ts` TRƯỚC KHI sửa cột của
 * `staff_duties`, `duty_types`, `teaching_assignments`, `timetable_versions`, `timetable_slots`,
 * `substitutions`: SQLite xóa trigger khi drizzle-kit dựng lại bảng.
 *
 * Không import `server-only` ở đây vì drizzle-kit nạp trực tiếp file này.
 */
import { sql, type SQL } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const USER_ROLES = ["admin", "teacher"] as const;
export const STAFF_KINDS = ["teacher", "boarding"] as const;
/** `S` buổi sáng, `C` buổi chiều. */
export const SESSIONS = ["S", "C"] as const;
export const TIMETABLE_STATUSES = ["draft", "published"] as const;
/** `an` phòng/ca ăn, `ngu` phòng/ca ngủ. */
export const BOARDING_KINDS = ["an", "ngu"] as const;
export const DUTY_STATUSES = ["planned", "done", "absent"] as const;
export const GENDERS = ["male", "female"] as const;
/** `present` có mặt, `excused` vắng có phép, `unexcused` vắng không phép. */
export const ATTENDANCE_STATUSES = ["present", "excused", "unexcused"] as const;

export type UserRole = (typeof USER_ROLES)[number];
export type StaffKind = (typeof STAFF_KINDS)[number];
export type SchoolSession = (typeof SESSIONS)[number];
export type TimetableStatus = (typeof TIMETABLE_STATUSES)[number];
export type BoardingKind = (typeof BOARDING_KINDS)[number];
export type DutyStatus = (typeof DUTY_STATUSES)[number];
export type Gender = (typeof GENDERS)[number];
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

// Biểu thức CHECK. Cột NULL cho kết quả NULL nên được SQLite chấp nhận, đúng ý với cột tùy chọn.
// Dùng tên cột trần (không kèm tên bảng) để migration dựng lại bảng vẫn chạy được.

const oneOf = (column: string, values: readonly string[]): SQL =>
  sql.raw(`${column} IN (${values.map((value) => `'${value}'`).join(", ")})`);

/** `date()` đổi ngày không có thật (30/02) sang ngày khác nên so sánh lại sẽ lộ ra. */
const isDate = (column: string): SQL =>
  sql.raw(
    `${column} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(${column}) IS ${column}`,
  );

const isTime = (column: string): SQL =>
  sql.raw(`${column} GLOB '[0-2][0-9]:[0-5][0-9]' AND ${column} < '24:00'`);

// SQLite không ép kiểu cột: cột REAL vẫn nhận chữ 'abc' (và coi chữ lớn hơn mọi số), cột INTEGER vẫn
// nhận số lẻ. Vì vậy các CHECK trên cột số phải kiểm tra cả kiểu.

/** Số tiết: bội số của 0,5. */
const isHalfStep = (column: string, comparison: "> 0" | ">= 0"): SQL =>
  sql.raw(
    `typeof(${column}) IN ('integer', 'real') AND ${column} ${comparison}` +
      ` AND ${column} * 2 = CAST(${column} * 2 AS INTEGER)`,
  );

const isInteger = (column: string, comparison: string): SQL =>
  sql.raw(`typeof(${column}) IN ('integer', 'null') AND ${column} ${comparison}`);

const id = () => integer("id").primaryKey({ autoIncrement: true });
const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

// ---------------------------------------------------------------------------
// Năm học
// ---------------------------------------------------------------------------

export const schoolYears = sqliteTable(
  "school_years",
  {
    id: id(),
    name: text("name").notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
  },
  (t) => [
    uniqueIndex("school_years_name_unique").on(t.name),
    check("school_years_start_date_check", isDate("start_date")),
    check("school_years_end_date_check", isDate("end_date")),
    check("school_years_range_check", sql.raw("start_date <= end_date")),
  ],
);

export const semesters = sqliteTable(
  "semesters",
  {
    id: id(),
    schoolYearId: integer("school_year_id")
      .notNull()
      .references(() => schoolYears.id, { onDelete: "restrict" }),
    number: integer("number").notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    weeks: integer("weeks").notNull(),
    /** Định mức tiết/tuần. Chỉ là mốc tính thừa/thiếu, không phải giới hạn phân công. */
    standardPeriods: real("standard_periods").notNull().default(20),
    isCurrent: integer("is_current", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [
    uniqueIndex("semesters_year_number_unique").on(t.schoolYearId, t.number),
    // Chỉ một học kỳ hiện tại trên toàn hệ thống.
    uniqueIndex("semesters_current_unique").on(t.isCurrent).where(sql.raw("is_current = 1")),
    check("semesters_number_check", sql.raw("number IN (1, 2)")),
    check("semesters_start_date_check", isDate("start_date")),
    check("semesters_end_date_check", isDate("end_date")),
    check("semesters_range_check", sql.raw("start_date <= end_date")),
    check("semesters_weeks_check", isInteger("weeks", ">= 1")),
    check("semesters_standard_periods_check", isHalfStep("standard_periods", ">= 0")),
  ],
);

/** Ngày nghỉ của trường (lễ, Tết), tính cả ngày và cả hai đầu. */
export const schoolHolidays = sqliteTable(
  "school_holidays",
  {
    id: id(),
    schoolYearId: integer("school_year_id")
      .notNull()
      .references(() => schoolYears.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    fromDate: text("from_date").notNull(),
    toDate: text("to_date").notNull(),
  },
  (t) => [
    index("school_holidays_year_idx").on(t.schoolYearId, t.fromDate),
    check("school_holidays_from_date_check", isDate("from_date")),
    check("school_holidays_to_date_check", isDate("to_date")),
    check("school_holidays_range_check", sql.raw("from_date <= to_date")),
  ],
);

// ---------------------------------------------------------------------------
// Danh mục
// ---------------------------------------------------------------------------

export const departments = sqliteTable(
  "departments",
  {
    id: id(),
    name: text("name").notNull(),
  },
  (t) => [uniqueIndex("departments_name_unique").on(t.name)],
);

export const subjects = sqliteTable(
  "subjects",
  {
    id: id(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    shortName: text("short_name").notNull(),
    /** Màu dạng `#rrggbb`. */
    color: text("color").notNull(),
  },
  (t) => [
    uniqueIndex("subjects_code_unique").on(t.code),
    uniqueIndex("subjects_name_unique").on(t.name),
    check(
      "subjects_color_check",
      sql.raw(`color GLOB '#${"[0-9a-fA-F]".repeat(6)}'`),
    ),
  ],
);

export const curriculum = sqliteTable(
  "curriculum",
  {
    id: id(),
    schoolYearId: integer("school_year_id")
      .notNull()
      .references(() => schoolYears.id, { onDelete: "restrict" }),
    grade: integer("grade").notNull(),
    subjectId: integer("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "restrict" }),
    semesterNumber: integer("semester_number").notNull(),
    periodsPerWeek: real("periods_per_week").notNull(),
  },
  (t) => [
    uniqueIndex("curriculum_unique").on(t.schoolYearId, t.semesterNumber, t.grade, t.subjectId),
    index("curriculum_subject_idx").on(t.subjectId),
    check("curriculum_grade_check", sql.raw("grade IN (6, 7, 8, 9)")),
    check("curriculum_semester_number_check", sql.raw("semester_number IN (1, 2)")),
    check("curriculum_periods_check", isHalfStep("periods_per_week", "> 0")),
  ],
);

export const classes = sqliteTable(
  "classes",
  {
    id: id(),
    schoolYearId: integer("school_year_id")
      .notNull()
      .references(() => schoolYears.id, { onDelete: "restrict" }),
    grade: integer("grade").notNull(),
    name: text("name").notNull(),
    room: text("room"),
  },
  (t) => [
    uniqueIndex("classes_year_name_unique").on(t.schoolYearId, t.name),
    check("classes_grade_check", sql.raw("grade IN (6, 7, 8, 9)")),
  ],
);

export const periodTimes = sqliteTable(
  "period_times",
  {
    id: id(),
    session: text("session", { enum: SESSIONS }).notNull(),
    period: integer("period").notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
  },
  (t) => [
    uniqueIndex("period_times_unique").on(t.session, t.period),
    check("period_times_session_check", oneOf("session", SESSIONS)),
    check("period_times_period_check", isInteger("period", ">= 1")),
    check("period_times_start_time_check", isTime("start_time")),
    check("period_times_end_time_check", isTime("end_time")),
    check("period_times_range_check", sql.raw("start_time < end_time")),
  ],
);

// ---------------------------------------------------------------------------
// Nhân sự
// ---------------------------------------------------------------------------

export const staff = sqliteTable(
  "staff",
  {
    id: id(),
    code: text("code").notNull(),
    fullName: text("full_name").notNull(),
    /** `teacher` giáo viên, `boarding` bảo mẫu. */
    kind: text("kind", { enum: STAFF_KINDS }).notNull(),
    departmentId: integer("department_id").references(() => departments.id, {
      onDelete: "restrict",
    }),
    email: text("email"),
    phone: text("phone"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [
    uniqueIndex("staff_code_unique").on(t.code),
    index("staff_department_idx").on(t.departmentId),
    check("staff_kind_check", oneOf("kind", STAFF_KINDS)),
  ],
);

// Bốn bảng dưới mô tả một nhân sự nên xóa theo nhân sự đó. Phía danh mục (môn, học kỳ, loại nhiệm
// vụ, lớp) vẫn RESTRICT: xóa một môn không được âm thầm làm mất chuyên môn của giáo viên.

export const staffSubjects = sqliteTable(
  "staff_subjects",
  {
    id: id(),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    subjectId: integer("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "restrict" }),
  },
  (t) => [
    uniqueIndex("staff_subjects_unique").on(t.staffId, t.subjectId),
    index("staff_subjects_subject_idx").on(t.subjectId),
  ],
);

export const staffQuotaOverrides = sqliteTable(
  "staff_quota_overrides",
  {
    id: id(),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    semesterId: integer("semester_id")
      .notNull()
      .references(() => semesters.id, { onDelete: "restrict" }),
    standardPeriods: real("standard_periods").notNull(),
  },
  (t) => [
    uniqueIndex("staff_quota_overrides_unique").on(t.staffId, t.semesterId),
    index("staff_quota_overrides_semester_idx").on(t.semesterId),
    check("staff_quota_overrides_periods_check", isHalfStep("standard_periods", ">= 0")),
  ],
);

export const dutyTypes = sqliteTable(
  "duty_types",
  {
    id: id(),
    name: text("name").notNull(),
    /** Số tiết/tuần được giảm. */
    reduction: real("reduction").notNull(),
    isHomeroom: integer("is_homeroom", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [
    uniqueIndex("duty_types_name_unique").on(t.name),
    check("duty_types_reduction_check", isHalfStep("reduction", ">= 0")),
  ],
);

export const staffDuties = sqliteTable(
  "staff_duties",
  {
    id: id(),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    dutyTypeId: integer("duty_type_id")
      .notNull()
      .references(() => dutyTypes.id, { onDelete: "restrict" }),
    semesterId: integer("semester_id")
      .notNull()
      .references(() => semesters.id, { onDelete: "restrict" }),
    /** Bắt buộc với nhiệm vụ chủ nhiệm, để trống với nhiệm vụ khác (trigger kiểm tra). */
    classId: integer("class_id").references(() => classes.id, { onDelete: "restrict" }),
  },
  (t) => [
    // Mỗi lớp mỗi học kỳ chỉ một GVCN.
    uniqueIndex("staff_duties_homeroom_unique")
      .on(t.semesterId, t.classId)
      .where(sql.raw("class_id IS NOT NULL")),
    // Một người không nhận hai lần cùng một nhiệm vụ không gắn lớp trong học kỳ.
    uniqueIndex("staff_duties_staff_type_unique")
      .on(t.staffId, t.semesterId, t.dutyTypeId)
      .where(sql.raw("class_id IS NULL")),
    index("staff_duties_staff_idx").on(t.staffId, t.semesterId),
    index("staff_duties_semester_idx").on(t.semesterId),
    index("staff_duties_duty_type_idx").on(t.dutyTypeId),
    index("staff_duties_class_idx").on(t.classId),
  ],
);

// ---------------------------------------------------------------------------
// Phân công giảng dạy và thời khóa biểu
// ---------------------------------------------------------------------------

export const teachingAssignments = sqliteTable(
  "teaching_assignments",
  {
    id: id(),
    semesterId: integer("semester_id")
      .notNull()
      .references(() => semesters.id, { onDelete: "restrict" }),
    classId: integer("class_id")
      .notNull()
      .references(() => classes.id, { onDelete: "restrict" }),
    subjectId: integer("subject_id")
      .notNull()
      .references(() => subjects.id, { onDelete: "restrict" }),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "restrict" }),
    /** Tổng của một GV được phép vượt định mức, nên không có CHECK giới hạn trên. */
    periodsPerWeek: real("periods_per_week").notNull(),
    /** `null` là từ đầu học kỳ, để đổi ngày học kỳ thì không phải sửa phân công. */
    fromDate: text("from_date"),
    /** Ngày cuối còn hiệu lực; `null` là đến hết học kỳ. */
    toDate: text("to_date"),
  },
  (t) => [
    // SQLite coi các NULL là khác nhau nên phải đổi thành chuỗi rỗng. Chỉ mục này chưa chặn được hai
    // dòng cùng 4 khóa chồng ngày nhau: nơi ghi phải kiểm tra bằng `assignmentsOverlap`.
    uniqueIndex("teaching_assignments_unique").on(
      t.semesterId,
      t.classId,
      t.subjectId,
      t.staffId,
      sql.raw("coalesce(from_date, '')"),
    ),
    // Khóa cha cho FK kép của `timetable_slots`; SQLite đòi đúng một chỉ mục duy nhất trên 3 cột.
    uniqueIndex("teaching_assignments_slot_key").on(t.id, t.classId, t.staffId),
    index("teaching_assignments_class_idx").on(t.classId),
    index("teaching_assignments_subject_idx").on(t.subjectId),
    index("teaching_assignments_staff_idx").on(t.staffId, t.semesterId),
    check("teaching_assignments_periods_check", isHalfStep("periods_per_week", "> 0")),
    check("teaching_assignments_from_date_check", isDate("from_date")),
    check("teaching_assignments_to_date_check", isDate("to_date")),
    check("teaching_assignments_range_check", sql.raw("from_date <= to_date")),
  ],
);

export const timetableVersions = sqliteTable(
  "timetable_versions",
  {
    id: id(),
    semesterId: integer("semester_id")
      .notNull()
      .references(() => semesters.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    effectiveFrom: text("effective_from").notNull(),
    status: text("status", { enum: TIMETABLE_STATUSES }).notNull().default("draft"),
  },
  (t) => [
    index("timetable_versions_active_idx").on(t.semesterId, t.status, t.effectiveFrom),
    check("timetable_versions_effective_from_check", isDate("effective_from")),
    check("timetable_versions_status_check", oneOf("status", TIMETABLE_STATUSES)),
  ],
);

export const timetableSlots = sqliteTable(
  "timetable_slots",
  {
    id: id(),
    versionId: integer("version_id")
      .notNull()
      .references(() => timetableVersions.id, { onDelete: "cascade" }),
    /** 2-7 là thứ Hai đến thứ Bảy. */
    weekday: integer("weekday").notNull(),
    session: text("session", { enum: SESSIONS }).notNull(),
    period: integer("period").notNull(),
    assignmentId: integer("assignment_id").notNull(),
    // Chép từ phân công để đặt được ràng buộc duy nhất; FK kép giữ hai cột này luôn khớp.
    classId: integer("class_id").notNull(),
    staffId: integer("staff_id").notNull(),
  },
  (t) => [
    /**
     * Đổi GV của một phân công thì các tiết đã xếp đổi theo. Nếu GV mới đã có tiết trùng giờ, ràng
     * buộc `timetable_slots_staff_unique` làm hỏng cả câu UPDATE, nên không bao giờ lưu lịch trùng.
     */
    foreignKey({
      name: "timetable_slots_assignment_fk",
      columns: [t.assignmentId, t.classId, t.staffId],
      foreignColumns: [
        teachingAssignments.id,
        teachingAssignments.classId,
        teachingAssignments.staffId,
      ],
    })
      .onUpdate("cascade")
      .onDelete("restrict"),
    uniqueIndex("timetable_slots_class_unique").on(
      t.versionId,
      t.weekday,
      t.session,
      t.period,
      t.classId,
    ),
    uniqueIndex("timetable_slots_staff_unique").on(
      t.versionId,
      t.weekday,
      t.session,
      t.period,
      t.staffId,
    ),
    index("timetable_slots_assignment_idx").on(t.assignmentId, t.classId, t.staffId),
    index("timetable_slots_staff_idx").on(t.staffId, t.versionId),
    check("timetable_slots_weekday_check", sql.raw("weekday IN (2, 3, 4, 5, 6, 7)")),
    check("timetable_slots_session_check", oneOf("session", SESSIONS)),
    check("timetable_slots_period_check", isInteger("period", ">= 1")),
  ],
);

// ---------------------------------------------------------------------------
// Nghỉ phép và dạy thay
// ---------------------------------------------------------------------------

export const leaves = sqliteTable(
  "leaves",
  {
    id: id(),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "restrict" }),
    fromDate: text("from_date").notNull(),
    toDate: text("to_date").notNull(),
    /** `null` là nghỉ cả ngày. */
    session: text("session", { enum: SESSIONS }),
    reason: text("reason"),
  },
  (t) => [
    index("leaves_staff_idx").on(t.staffId, t.fromDate),
    index("leaves_range_idx").on(t.fromDate, t.toDate),
    check("leaves_from_date_check", isDate("from_date")),
    check("leaves_to_date_check", isDate("to_date")),
    check("leaves_range_check", sql.raw("from_date <= to_date")),
    check("leaves_session_check", oneOf("session", SESSIONS)),
  ],
);

export const substitutions = sqliteTable(
  "substitutions",
  {
    id: id(),
    date: text("date").notNull(),
    /** RESTRICT: bản TKB đã có tiết dạy thay thì không xóa được, để giữ lịch sử tính công. */
    slotId: integer("slot_id")
      .notNull()
      .references(() => timetableSlots.id, { onDelete: "restrict" }),
    session: text("session", { enum: SESSIONS }).notNull(),
    period: integer("period").notNull(),
    absentStaffId: integer("absent_staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "restrict" }),
    substituteStaffId: integer("substitute_staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "restrict" }),
    note: text("note"),
  },
  (t) => [
    uniqueIndex("substitutions_slot_unique").on(t.date, t.slotId),
    uniqueIndex("substitutions_substitute_unique").on(
      t.date,
      t.session,
      t.period,
      t.substituteStaffId,
    ),
    index("substitutions_slot_idx").on(t.slotId),
    index("substitutions_absent_idx").on(t.absentStaffId, t.date),
    index("substitutions_substitute_idx").on(t.substituteStaffId, t.date),
    check("substitutions_date_check", isDate("date")),
    check("substitutions_session_check", oneOf("session", SESSIONS)),
    check("substitutions_period_check", isInteger("period", ">= 1")),
    check("substitutions_staff_check", sql.raw("absent_staff_id <> substitute_staff_id")),
  ],
);

// ---------------------------------------------------------------------------
// Trực bán trú
// ---------------------------------------------------------------------------

export const boardingLocations = sqliteTable(
  "boarding_locations",
  {
    id: id(),
    name: text("name").notNull(),
    kind: text("kind", { enum: BOARDING_KINDS }).notNull(),
    capacity: integer("capacity").notNull(),
  },
  (t) => [
    uniqueIndex("boarding_locations_name_unique").on(t.name),
    check("boarding_locations_kind_check", oneOf("kind", BOARDING_KINDS)),
    check("boarding_locations_capacity_check", isInteger("capacity", ">= 1")),
  ],
);

export const boardingShifts = sqliteTable(
  "boarding_shifts",
  {
    id: id(),
    name: text("name").notNull(),
    kind: text("kind", { enum: BOARDING_KINDS }).notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    /** Đơn giá hiện hành, VND. */
    rateVnd: integer("rate_vnd").notNull(),
  },
  (t) => [
    uniqueIndex("boarding_shifts_name_unique").on(t.name),
    check("boarding_shifts_kind_check", oneOf("kind", BOARDING_KINDS)),
    check("boarding_shifts_start_time_check", isTime("start_time")),
    check("boarding_shifts_end_time_check", isTime("end_time")),
    check("boarding_shifts_range_check", sql.raw("start_time < end_time")),
    check("boarding_shifts_rate_check", isInteger("rate_vnd", ">= 0")),
  ],
);

export const boardingDuties = sqliteTable(
  "boarding_duties",
  {
    id: id(),
    date: text("date").notNull(),
    shiftId: integer("shift_id")
      .notNull()
      .references(() => boardingShifts.id, { onDelete: "restrict" }),
    locationId: integer("location_id")
      .notNull()
      .references(() => boardingLocations.id, { onDelete: "restrict" }),
    staffId: integer("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "restrict" }),
    status: text("status", { enum: DUTY_STATUSES }).notNull().default("planned"),
    /** Đơn giá chép lại lúc xác nhận, để đổi giá về sau không làm sai tháng cũ. */
    rateVndSnapshot: integer("rate_vnd_snapshot"),
  },
  (t) => [
    uniqueIndex("boarding_duties_unique").on(t.date, t.shiftId, t.staffId),
    index("boarding_duties_staff_idx").on(t.staffId, t.date),
    index("boarding_duties_shift_idx").on(t.shiftId),
    index("boarding_duties_location_idx").on(t.locationId, t.date),
    check("boarding_duties_date_check", isDate("date")),
    check("boarding_duties_status_check", oneOf("status", DUTY_STATUSES)),
    check("boarding_duties_rate_check", isInteger("rate_vnd_snapshot", ">= 0")),
    // Lượt đã trực mà thiếu đơn giá thì bảng công sẽ tính sai tiền.
    check(
      "boarding_duties_done_rate_check",
      sql.raw("status <> 'done' OR rate_vnd_snapshot IS NOT NULL"),
    ),
  ],
);

// ---------------------------------------------------------------------------
// Học sinh bán trú
// ---------------------------------------------------------------------------

export const students = sqliteTable(
  "students",
  {
    id: id(),
    code: text("code").notNull(),
    fullName: text("full_name").notNull(),
    birthDate: text("birth_date"),
    gender: text("gender", { enum: GENDERS }),
    classId: integer("class_id")
      .notNull()
      .references(() => classes.id, { onDelete: "restrict" }),
    parentPhone: text("parent_phone"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [
    uniqueIndex("students_code_unique").on(t.code),
    index("students_class_idx").on(t.classId),
    check("students_birth_date_check", isDate("birth_date")),
    check("students_gender_check", oneOf("gender", GENDERS)),
  ],
);

export const boardingEnrollments = sqliteTable(
  "boarding_enrollments",
  {
    id: id(),
    studentId: integer("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    fromDate: text("from_date").notNull(),
    /** `null` là chưa có ngày kết thúc. */
    toDate: text("to_date"),
    /** Mảng JSON các thứ đăng ký, ví dụ `[2,3,4,5,6]`; 8 là Chủ nhật. */
    weekdays: text("weekdays", { mode: "json" }).$type<number[]>().notNull(),
    /** `null` là chưa xếp phòng ăn; em đó vẫn tính một suất ăn. */
    mealLocationId: integer("meal_location_id").references(() => boardingLocations.id, {
      onDelete: "restrict",
    }),
    /** `null` là không ngủ lại hoặc chưa xếp phòng. */
    sleepLocationId: integer("sleep_location_id").references(() => boardingLocations.id, {
      onDelete: "restrict",
    }),
    dietNote: text("diet_note"),
  },
  (t) => [
    index("boarding_enrollments_student_idx").on(t.studentId, t.fromDate),
    index("boarding_enrollments_meal_idx").on(t.mealLocationId),
    index("boarding_enrollments_sleep_idx").on(t.sleepLocationId),
    check("boarding_enrollments_from_date_check", isDate("from_date")),
    check("boarding_enrollments_to_date_check", isDate("to_date")),
    check("boarding_enrollments_range_check", sql.raw("from_date <= to_date")),
    // CHECK không duyệt được phần tử mảng, nên chặn bằng ký tự: chỉ có `[`, `]`, `,` và số 2-8,
    // không có hai chữ số liền nhau.
    check(
      "boarding_enrollments_weekdays_check",
      sql.raw(
        "json_valid(weekdays) AND json_type(weekdays) = 'array'" +
          " AND json_array_length(weekdays) BETWEEN 1 AND 7" +
          " AND weekdays NOT GLOB '*[^][2-8,]*' AND weekdays NOT GLOB '*[0-9][0-9]*'",
      ),
    ),
  ],
);

// ---------------------------------------------------------------------------
// Tài khoản (bảng của Better Auth, khóa chính dạng chuỗi)
// Tên thuộc tính phải đúng tên trường của Better Auth; test đối chiếu ở src/server/auth.test.ts.
// ---------------------------------------------------------------------------

export const user = sqliteTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
    image: text("image"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    role: text("role", { enum: USER_ROLES }).notNull().default("teacher"),
    banned: integer("banned", { mode: "boolean" }).notNull().default(false),
    banReason: text("ban_reason"),
    banExpires: timestamp("ban_expires"),
    /** RESTRICT: muốn xóa nhân sự đã có tài khoản thì phải gỡ tài khoản trước. */
    staffId: integer("staff_id").references(() => staff.id, { onDelete: "restrict" }),
  },
  (t) => [
    uniqueIndex("user_email_unique").on(t.email),
    // SQLite coi các NULL là khác nhau, nên nhiều tài khoản không gắn nhân sự vẫn hợp lệ.
    uniqueIndex("user_staff_unique").on(t.staffId),
    check("user_role_check", oneOf("role", USER_ROLES)),
  ],
);

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull(),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
  },
  (t) => [
    uniqueIndex("session_token_unique").on(t.token),
    index("session_user_idx").on(t.userId),
  ],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    /** Chuỗi băm, không bao giờ là mật khẩu gốc. */
    password: text("password"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("account_provider_unique").on(t.providerId, t.accountId),
    index("account_user_idx").on(t.userId),
  ],
);

export const verification = sqliteTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

export const boardingAttendance = sqliteTable(
  "boarding_attendance",
  {
    id: id(),
    studentId: integer("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    date: text("date").notNull(),
    status: text("status", { enum: ATTENDANCE_STATUSES }).notNull(),
    /** Tài khoản đã điểm danh; trỏ tới `user` vì BGH có thể không có hồ sơ nhân sự. */
    markedBy: text("marked_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    /** Lúc lưu gần nhất; null với bản ghi có từ trước khi thêm cột. */
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    uniqueIndex("boarding_attendance_unique").on(t.studentId, t.date),
    index("boarding_attendance_date_idx").on(t.date),
    index("boarding_attendance_marked_by_idx").on(t.markedBy),
    check("boarding_attendance_date_check", isDate("date")),
    check("boarding_attendance_status_check", oneOf("status", ATTENDANCE_STATUSES)),
  ],
);
