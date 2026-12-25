/**
 * Dữ liệu mẫu cho một trường THCS 8 lớp. Tên người, số điện thoại, email đều là giả.
 * Ngày học kỳ chỉ để minh họa, BGH sửa được trên web.
 */

export const SCHOOL_YEAR = {
  name: "2026-2027",
  startDate: "2026-09-05",
  endDate: "2027-05-31",
} as const;

export const SEMESTERS = [
  { number: 1, startDate: "2026-09-07", endDate: "2027-01-08", weeks: 18, isCurrent: false },
  // 19 tuần lịch trừ 2 tuần nghỉ Tết. Là học kỳ hiện tại vì phân công và TKB mẫu nằm ở đây.
  { number: 2, startDate: "2027-01-11", endDate: "2027-05-22", weeks: 17, isCurrent: true },
] as const;

/** Tránh tuần có lịch trực mẫu và các ngày mà spec E2E dùng. */
export const HOLIDAYS = [
  { name: "Tết Dương lịch", fromDate: "2027-01-01", toDate: "2027-01-01" },
  // Đúng 2 tuần học; mùng 1 Tết là 06/02/2027.
  { name: "Tết Nguyên đán", fromDate: "2027-02-03", toDate: "2027-02-16" },
  { name: "Nghỉ lễ 30/4 và 1/5", fromDate: "2027-04-30", toDate: "2027-05-01" },
] as const;

/** Thứ Hai của tuần có lịch trực mẫu, cũng là ngày áp dụng TKB mẫu. */
export const SEED_WEEK_START = "2027-01-11";
/** Năm ngày học trong tuần trên, ứng với thứ 2-6. */
export const SEED_WEEK_DATES = [
  "2027-01-11",
  "2027-01-12",
  "2027-01-13",
  "2027-01-14",
  "2027-01-15",
] as const;

export const DEPARTMENTS = [
  "Tổ Ngữ văn - Khoa học xã hội",
  "Tổ Toán - Tin",
  "Tổ Khoa học tự nhiên - Công nghệ",
  "Tổ Ngoại ngữ",
  "Tổ Nghệ thuật - Thể chất",
] as const;

/** `periods` là số tiết/tuần; Công nghệ 8, 9 tăng lên 2 tiết ở học kỳ 2. */
export const SUBJECTS = [
  { code: "VAN", name: "Ngữ văn", shortName: "Văn", color: "#dc2626", periods: 4 },
  { code: "TOAN", name: "Toán", shortName: "Toán", color: "#2563eb", periods: 4 },
  { code: "NN1", name: "Ngoại ngữ 1", shortName: "Anh", color: "#7c3aed", periods: 3 },
  { code: "GDCD", name: "Giáo dục công dân", shortName: "GDCD", color: "#b45309", periods: 1 },
  { code: "LSDL", name: "Lịch sử và Địa lí", shortName: "Sử-Địa", color: "#92400e", periods: 3 },
  { code: "KHTN", name: "Khoa học tự nhiên", shortName: "KHTN", color: "#059669", periods: 4 },
  { code: "CN", name: "Công nghệ", shortName: "CN", color: "#475569", periods: 1 },
  { code: "TIN", name: "Tin học", shortName: "Tin", color: "#0891b2", periods: 1 },
  { code: "GDTC", name: "Giáo dục thể chất", shortName: "GDTC", color: "#ea580c", periods: 2 },
  { code: "NT", name: "Nghệ thuật", shortName: "NT", color: "#db2777", periods: 2 },
  {
    code: "HDTN",
    name: "Hoạt động trải nghiệm, hướng nghiệp",
    shortName: "HĐTN",
    color: "#65a30d",
    periods: 3,
  },
  {
    code: "GDDP",
    name: "Nội dung giáo dục địa phương",
    shortName: "GDĐP",
    color: "#0f766e",
    periods: 1,
  },
] as const;

export type SubjectCode = (typeof SUBJECTS)[number]["code"];

export const GRADES = [6, 7, 8, 9] as const;

export function curriculumPeriods(code: SubjectCode, grade: number, semester: number): number {
  if (code === "CN" && grade >= 8 && semester === 2) return 2;
  return SUBJECTS.find((subject) => subject.code === code)!.periods;
}

export const CLASSES = [
  { name: "6A", grade: 6, room: "P101" },
  { name: "6B", grade: 6, room: "P102" },
  { name: "7A", grade: 7, room: "P103" },
  { name: "7B", grade: 7, room: "P104" },
  { name: "8A", grade: 8, room: "P201" },
  { name: "8B", grade: 8, room: "P202" },
  { name: "9A", grade: 9, room: "P203" },
  { name: "9B", grade: 9, room: "P204" },
] as const;

export type ClassName = (typeof CLASSES)[number]["name"];

export const PERIOD_TIMES = [
  { session: "S", period: 1, startTime: "07:15", endTime: "08:00" },
  { session: "S", period: 2, startTime: "08:05", endTime: "08:50" },
  { session: "S", period: 3, startTime: "09:10", endTime: "09:55" },
  { session: "S", period: 4, startTime: "10:00", endTime: "10:45" },
  { session: "S", period: 5, startTime: "10:50", endTime: "11:35" },
  { session: "C", period: 1, startTime: "14:00", endTime: "14:45" },
  { session: "C", period: 2, startTime: "14:50", endTime: "15:35" },
  { session: "C", period: 3, startTime: "15:50", endTime: "16:35" },
  { session: "C", period: 4, startTime: "16:40", endTime: "17:25" },
] as const;

export const DUTY_TYPES = [
  { name: "Chủ nhiệm lớp", reduction: 4, isHomeroom: true },
  { name: "Tổ trưởng chuyên môn", reduction: 3, isHomeroom: false },
  { name: "Tổ phó chuyên môn", reduction: 1, isHomeroom: false },
  { name: "Phụ trách phòng bộ môn", reduction: 3, isHomeroom: false },
  { name: "Phụ trách thiết bị", reduction: 3, isHomeroom: false },
] as const;

type DutyName = (typeof DUTY_TYPES)[number]["name"];

interface SeedTeacher {
  code: string;
  name: string;
  department?: (typeof DEPARTMENTS)[number];
  subjects: SubjectCode[];
  homeroom?: ClassName;
  duties?: DutyName[];
  /** Định mức riêng (hiệu trưởng 2, phó hiệu trưởng 4). */
  quota?: number;
}

const [VAN_KHXH, TOAN_TIN, KHTN_CN, NGOAI_NGU, NT_TC] = DEPARTMENTS;

export const TEACHERS: SeedTeacher[] = [
  { code: "GV01", name: "Nguyễn Thị Hồng Nhung", department: VAN_KHXH, subjects: ["VAN", "HDTN"], homeroom: "6A" },
  { code: "GV02", name: "Trần Văn Khải", department: VAN_KHXH, subjects: ["VAN", "HDTN"], homeroom: "9A", duties: ["Tổ trưởng chuyên môn"] },
  // 24 tiết/tuần, vượt định mức 20 mà vẫn hợp lệ.
  { code: "GV03", name: "Lê Minh Đức", department: TOAN_TIN, subjects: ["TOAN"] },
  { code: "GV04", name: "Phạm Thu Hà", department: TOAN_TIN, subjects: ["TOAN", "TIN", "HDTN"], homeroom: "9B", duties: ["Tổ trưởng chuyên môn"] },
  { code: "GV05", name: "Hoàng Lan Anh", department: NGOAI_NGU, subjects: ["NN1", "HDTN"], homeroom: "7A", duties: ["Tổ trưởng chuyên môn"] },
  { code: "GV06", name: "Vũ Quốc Bảo", department: NGOAI_NGU, subjects: ["NN1", "HDTN"], homeroom: "8A" },
  { code: "GV07", name: "Đặng Thị Mai", department: VAN_KHXH, subjects: ["GDCD", "GDDP"] },
  { code: "GV08", name: "Bùi Văn Thắng", department: VAN_KHXH, subjects: ["LSDL", "HDTN"], homeroom: "7B", duties: ["Tổ phó chuyên môn"] },
  { code: "GV09", name: "Đỗ Thị Kim Oanh", department: VAN_KHXH, subjects: ["LSDL", "HDTN"], homeroom: "8B" },
  { code: "GV10", name: "Ngô Đình Phúc", department: KHTN_CN, subjects: ["KHTN", "CN"] },
  { code: "GV11", name: "Dương Thị Thảo", department: KHTN_CN, subjects: ["KHTN"], duties: ["Phụ trách phòng bộ môn"] },
  { code: "GV12", name: "Lý Hoàng Nam", department: KHTN_CN, subjects: ["KHTN"], duties: ["Tổ trưởng chuyên môn"] },
  { code: "GV13", name: "Phan Văn Lợi", department: KHTN_CN, subjects: ["CN"] },
  { code: "GV14", name: "Võ Thị Bích Ngọc", department: TOAN_TIN, subjects: ["TIN"], duties: ["Phụ trách thiết bị"] },
  { code: "GV15", name: "Trịnh Đình Hải", department: NT_TC, subjects: ["GDTC"], duties: ["Tổ trưởng chuyên môn"] },
  { code: "GV16", name: "Hồ Thanh Trúc", department: NT_TC, subjects: ["NT", "HDTN"], homeroom: "6B" },
  { code: "GV17", name: "Mai Xuân Tùng", department: NT_TC, subjects: ["NT"] },
  { code: "GV18", name: "Nguyễn Hữu Thành", subjects: ["GDDP"], quota: 2 },
  { code: "GV19", name: "Trần Thị Minh Tâm", subjects: ["GDDP"], quota: 4 },
  { code: "GV20", name: "Lâm Quang Vinh", department: NT_TC, subjects: ["GDTC"] },
];

export const BOARDING_STAFF = [
  { code: "BM01", name: "Nguyễn Thị Lụa" },
  { code: "BM02", name: "Trần Thị Hiền" },
  { code: "BM03", name: "Lê Thị Sáu" },
  { code: "BM04", name: "Phạm Thị Cúc" },
] as const;

/** GVCN có tài khoản thử; không có ca trực trong tuần mẫu để hai quyền điểm danh tách bạch. */
export const SEED_HOMEROOM_TEACHER = { staffCode: "GV01", className: "6A" } as const;
/** GV có tài khoản thử, không chủ nhiệm; trực ngủ thứ 2, 4, 6 trong tuần mẫu. */
export const SEED_DUTY_TEACHER = {
  staffCode: "GV12",
  locationName: "Phòng ngủ 3 (nam khối 8-9)",
  dates: [SEED_WEEK_DATES[0], SEED_WEEK_DATES[2], SEED_WEEK_DATES[4]],
} as const;

const LOWER: ClassName[] = ["6A", "6B", "7A", "7B"];
const UPPER: ClassName[] = ["8A", "8B", "9A", "9B"];
const ALL: ClassName[] = [...LOWER, ...UPPER];

/**
 * Phân công học kỳ 2. HĐTN (3 tiết) do chính GVCN dạy nên lấy từ `TEACHERS[].homeroom`.
 * KHTN chia Lý 1, Hóa 1, Sinh 2; Lịch sử và Địa lí, Nghệ thuật mỗi môn chia hai GV.
 */
export const SEMESTER_2_ASSIGNMENTS: {
  subject: SubjectCode;
  staff: string;
  classes: ClassName[];
  periods: number;
}[] = [
  { subject: "VAN", staff: "GV01", classes: LOWER, periods: 4 },
  { subject: "VAN", staff: "GV02", classes: UPPER, periods: 4 },
  { subject: "TOAN", staff: "GV03", classes: [...LOWER, "8A", "8B"], periods: 4 },
  { subject: "TOAN", staff: "GV04", classes: ["9A", "9B"], periods: 4 },
  { subject: "NN1", staff: "GV05", classes: LOWER, periods: 3 },
  { subject: "NN1", staff: "GV06", classes: UPPER, periods: 3 },
  { subject: "GDCD", staff: "GV07", classes: ALL, periods: 1 },
  { subject: "LSDL", staff: "GV08", classes: LOWER, periods: 2 },
  { subject: "LSDL", staff: "GV09", classes: LOWER, periods: 1 },
  { subject: "LSDL", staff: "GV08", classes: UPPER, periods: 1 },
  { subject: "LSDL", staff: "GV09", classes: UPPER, periods: 2 },
  { subject: "KHTN", staff: "GV10", classes: ALL, periods: 1 },
  { subject: "KHTN", staff: "GV11", classes: ALL, periods: 1 },
  { subject: "KHTN", staff: "GV12", classes: ALL, periods: 2 },
  { subject: "CN", staff: "GV13", classes: LOWER, periods: 1 },
  { subject: "CN", staff: "GV13", classes: UPPER, periods: 2 },
  { subject: "TIN", staff: "GV14", classes: ALL, periods: 1 },
  { subject: "GDTC", staff: "GV15", classes: LOWER, periods: 2 },
  { subject: "GDTC", staff: "GV20", classes: UPPER, periods: 2 },
  { subject: "NT", staff: "GV16", classes: ALL, periods: 1 },
  { subject: "NT", staff: "GV17", classes: ALL, periods: 1 },
  { subject: "GDDP", staff: "GV18", classes: ["6A", "6B"], periods: 1 },
  { subject: "GDDP", staff: "GV19", classes: ["7A", "7B", "8A", "8B"], periods: 1 },
  { subject: "GDDP", staff: "GV07", classes: ["9A", "9B"], periods: 1 },
];

/** Buổi chiều của từng khối: `[thứ, số tiết]`. Buổi sáng thứ 2-6 mọi lớp đều học đủ 5 tiết. */
export const AFTERNOONS: Record<number, [weekday: number, periods: number][]> = {
  6: [[3, 2], [5, 2]],
  7: [[2, 2], [4, 2]],
  8: [[3, 3], [5, 2]],
  9: [[2, 3], [4, 2]],
};

export const BOARDING_LOCATIONS = [
  { name: "Phòng ăn 1", kind: "an", capacity: 40 },
  { name: "Phòng ăn 2", kind: "an", capacity: 40 },
  { name: "Phòng ngủ 1 (nam khối 6-7)", kind: "ngu", capacity: 20 },
  { name: "Phòng ngủ 2 (nữ khối 6-7)", kind: "ngu", capacity: 20 },
  { name: "Phòng ngủ 3 (nam khối 8-9)", kind: "ngu", capacity: 20 },
  { name: "Phòng ngủ 4 (nữ khối 8-9)", kind: "ngu", capacity: 20 },
] as const;

/** Ca ăn bắt đầu trước khi hết tiết 5 sáng, nên GV có tiết 5 không trực ăn được hôm đó. */
export const BOARDING_SHIFTS = [
  { name: "Trực ăn trưa", kind: "an", startTime: "11:15", endTime: "12:15", rateVnd: 50_000 },
  { name: "Trực ngủ trưa", kind: "ngu", startTime: "12:15", endTime: "13:45", rateVnd: 80_000 },
] as const;

export const STUDENTS_PER_CLASS = 10;

const FAMILY_NAMES = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Vũ", "Đặng", "Bùi", "Đỗ", "Ngô", "Phan"];
const BOY_NAMES = ["Minh Quân", "Gia Huy", "Đức Anh", "Tuấn Kiệt", "Hoàng Long", "Bảo Khang", "Nhật Minh"];
const GIRL_NAMES = ["Ngọc Hân", "Khánh Linh", "Bảo Châu", "Thảo Vy", "Phương Anh", "Minh Thư", "Hà My"];

export interface SeedStudent {
  code: string;
  fullName: string;
  gender: "male" | "female";
  birthDate: string;
  parentPhone: string;
  /** `null` là học sinh không ở bán trú. */
  boarding: { weekdays: number[]; sleeps: boolean; dietNote: string | null } | null;
}

const pad = (value: number, length: number) => String(value).padStart(length, "0");

/**
 * Học sinh của lớp thứ `classIndex`. Trong 10 em có 8 em bán trú, trong đó 2 em chỉ ăn không ngủ và
 * 1 em chỉ đăng ký thứ 2, 4, 6.
 */
export function studentsOfClass(classIndex: number, grade: number): SeedStudent[] {
  return Array.from({ length: STUDENTS_PER_CLASS }, (_, i) => {
    const serial = classIndex * STUDENTS_PER_CLASS + i;
    const isBoy = i % 2 === 0;
    const givenNames = isBoy ? BOY_NAMES : GIRL_NAMES;
    return {
      code: `HS${pad(serial + 1, 3)}`,
      fullName: `${FAMILY_NAMES[serial % FAMILY_NAMES.length]} ${givenNames[(classIndex + Math.floor(i / 2)) % givenNames.length]}`,
      gender: isBoy ? "male" : "female",
      birthDate: `${2021 - grade}-${pad((serial % 12) + 1, 2)}-${pad(((serial * 7) % 28) + 1, 2)}`,
      parentPhone: `0900000${pad(serial + 101, 3)}`,
      boarding:
        i >= 8
          ? null
          : {
              weekdays: i === 5 ? [2, 4, 6] : [2, 3, 4, 5, 6],
              sleeps: i !== 3 && i !== 6,
              dietNote: i === 1 ? "Dị ứng hải sản" : null,
            },
    };
  });
}
