/**
 * Kiểu dữ liệu dùng chung của tầng nghiệp vụ. Tên trường khớp với cột trong
 * "Mô hình dữ liệu" (viết camelCase) và chỉ gồm những trường các hàm thực sự đọc,
 * nên có thể truyền thẳng kết quả truy vấn vào.
 */

/** Buổi học: `S` sáng, `C` chiều. */
export type Session = "S" | "C";

export type StaffKind = "teacher" | "boarding";
export type VersionStatus = "draft" | "published";
export type DutyStatus = "planned" | "done" | "absent";
export type AttendanceStatus = "present" | "excused" | "unexcused";

/** Lớp, môn, phòng, loại ca: chỉ cần tên để ghép thông điệp. */
export interface Named {
  id: number;
  name: string;
}

export interface StaffName {
  id: number;
  fullName: string;
}

export interface TimeRange {
  /** `HH:MM` */
  startTime: string;
  /** `HH:MM` */
  endTime: string;
}

export interface PeriodTime extends TimeRange {
  session: Session;
  period: number;
}

export interface SemesterRange {
  id: number;
  startDate: string;
  endDate: string;
}

/** Ngày nghỉ của trường: nghỉ cả ngày, tính cả hai đầu. */
export interface Holiday {
  name: string;
  fromDate: string;
  toDate: string;
}

/** Thời gian hiệu lực của một phân công, tính cả hai đầu; null là từ đầu, đến hết học kỳ. */
export interface AssignmentDates {
  fromDate: string | null;
  toDate: string | null;
}

export interface TimetableVersion {
  id: number;
  semesterId: number;
  effectiveFrom: string | null;
  status: VersionStatus;
}

/** Vị trí trong tuần: `weekday` 2-7 là thứ Hai đến thứ Bảy, `period` đếm từ 1 trong mỗi buổi. */
export interface TimetableCell {
  weekday: number;
  session: Session;
  period: number;
}

export interface TimetableSlot extends TimetableCell {
  id: number;
  assignmentId: number;
  classId: number;
  staffId: number;
}

export interface VersionedSlot extends TimetableSlot {
  versionId: number;
}

/** Đơn nghỉ, tính cả hai đầu ngày; `session` null là nghỉ cả ngày. */
export interface Leave {
  staffId: number;
  fromDate: string;
  toDate: string;
  session: Session | null;
}

export interface Substitution {
  date: string;
  slotId: number;
  session: Session;
  period: number;
  substituteStaffId: number;
}

export interface BoardingShift extends TimeRange {
  id: number;
  name: string;
}

export interface BoardingDuty {
  id: number;
  date: string;
  shiftId: number;
  locationId: number;
  staffId: number;
  status: DutyStatus;
}
