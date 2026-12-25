/** Hàm thuần: đổi dữ liệu của các truy vấn sẵn có thành mô tả báo cáo. Không tính lại nghiệp vụ. */
import {
  compareVietnameseNames,
  formatDate,
  formatPeriods,
  isAssignmentActive,
  sessionLabel,
  sumPeriods,
  weekdayLabel,
  weekdayOf,
  type MealCounts,
  type MealGroup,
} from "@/domain";
import { classSubjectKey, stateAt, STATE_LABELS } from "@/features/assignments/board";
import type { AssignmentBoard } from "@/features/assignments/queries";
import type { getPayReport } from "@/features/boarding-duty/queries";
import type { SubstitutionBoard } from "@/features/substitutions/queries";
import { summarizeByStaff, type SubstitutionRow } from "@/features/substitutions/rules";
import { buildGrid } from "@/features/timetable/grid-model";
import type { TimetableSheet } from "@/features/timetable/queries";
import type { SelectedSemester } from "@/lib/semester-shared";

import { excelDate, slugify, type CellInput, type ReportSpec, type SheetSpec } from "./workbook";

/** `hk2-2026-2027` */
const semesterSlug = (semester: SelectedSemester) =>
  `hk${semester.number}-${slugify(semester.name.split("năm học").at(-1)!)}`;

const teacherNames = (board: AssignmentBoard) => {
  const names = new Map(board.teachers.map((teacher) => [teacher.id, teacher.fullName]));
  return (id: number) => names.get(id) ?? `Nhân sự #${id}`;
};

export function assignmentReport(semester: SelectedSemester, board: AssignmentBoard): ReportSpec {
  const { date, classes, subjects, assignments } = board;
  const nameOf = teacherNames(board);
  const used = new Set([
    ...board.curriculum.map((row) => row.subjectId),
    ...assignments.map((row) => row.subjectId),
  ]);
  const shown = subjects.filter((subject) => used.has(subject.id));
  const active = assignments.filter((row) => isAssignmentActive(row, date));
  const cells = Map.groupBy(active, (row) => classSubjectKey(row.classId, row.subjectId));
  const totalOf = (rows: typeof active) => sumPeriods(rows.map((row) => row.periodsPerWeek));

  const matrix: SheetSpec = {
    name: "Lớp x môn",
    frozenColumns: 1,
    columns: [
      { header: "Lớp", width: 7 },
      ...shown.map((subject) => ({ header: subject.shortName, width: 13 })),
      { header: "Tổng tiết", width: 8 },
    ],
    rows: classes.map((item) => [
      item.name,
      ...shown.map((subject) =>
        (cells.get(classSubjectKey(item.id, subject.id)) ?? [])
          .map((row) => `${nameOf(row.staffId)} (${formatPeriods(row.periodsPerWeek)})`)
          .join("\n"),
      ),
      totalOf(active.filter((row) => row.classId === item.id)),
    ]),
    totals: [
      "Tổng",
      ...shown.map((subject) => totalOf(active.filter((row) => row.subjectId === subject.id))),
      totalOf(active),
    ],
    notes: ["Số trong ngoặc là số tiết mỗi tuần."],
  };

  const order = <T extends { id: number }>(items: T[]) =>
    new Map(items.map((item, index) => [item.id, index]));
  const classOrder = order(classes);
  const subjectOrder = order(subjects);
  const classNames = new Map(classes.map((item) => [item.id, item.name]));
  const subjectNames = new Map(subjects.map((item) => [item.id, item.name]));
  const detail: SheetSpec = {
    name: "Chi tiết",
    columns: [
      { header: "STT", width: 6 },
      { header: "Lớp", width: 8 },
      { header: "Môn", width: 32 },
      { header: "Giáo viên", width: 28 },
      { header: "Tiết/tuần", width: 10 },
      { header: "Từ ngày", width: 16 },
      { header: "Đến ngày", width: 16 },
      { header: "Trạng thái", width: 16 },
    ],
    rows: [...assignments]
      .sort(
        (a, b) =>
          classOrder.get(a.classId)! - classOrder.get(b.classId)! ||
          subjectOrder.get(a.subjectId)! - subjectOrder.get(b.subjectId)! ||
          (a.fromDate ?? "").localeCompare(b.fromDate ?? "") ||
          a.id - b.id,
      )
      .map((row, index) => [
        index + 1,
        classNames.get(row.classId) ?? "",
        subjectNames.get(row.subjectId) ?? "",
        nameOf(row.staffId),
        row.periodsPerWeek,
        row.fromDate ? excelDate(row.fromDate) : "Đầu học kỳ",
        row.toDate ? excelDate(row.toDate) : "Hết học kỳ",
        STATE_LABELS[stateAt(row, date)],
      ]),
  };

  return {
    fileName: `phan-cong-${semesterSlug(semester)}`,
    title: "PHÂN CÔNG GIẢNG DẠY",
    period: [semester.name, `Số liệu tại ngày ${formatDate(date)}`],
    sheets: [matrix, detail],
  };
}

export function workloadReport(semester: SelectedSemester, board: AssignmentBoard): ReportSpec {
  const { date, classes, subjects, assignments, teachers } = board;
  const active = assignments.filter((row) => isAssignmentActive(row, date));

  /** Ví dụ "Toán: 6A (4), 6B (4)", mỗi môn một dòng. */
  const lessonsOf = (staffId: number) =>
    subjects
      .flatMap((subject) => {
        const list = classes.flatMap((item) => {
          const rows = active.filter(
            (row) =>
              row.staffId === staffId && row.subjectId === subject.id && row.classId === item.id,
          );
          if (rows.length === 0) return [];
          const periods = sumPeriods(rows.map((row) => row.periodsPerWeek));
          return [`${item.name} (${formatPeriods(periods)})`];
        });
        return list.length > 0 ? [`${subject.shortName}: ${list.join(", ")}`] : [];
      })
      .join("\n");

  const keys = [
    "totalPeriods",
    "standardPeriods",
    "reductionPeriods",
    "effectiveStandard",
    "weeklyDifference",
    "semesterPeriods",
    "semesterDifference",
  ] as const;

  return {
    fileName: `tong-hop-tiet-${semesterSlug(semester)}`,
    title: "TỔNG HỢP SỐ TIẾT GIÁO VIÊN",
    period: [semester.name, `Số liệu theo tuần tại ngày ${formatDate(date)}`],
    sheets: [
      {
        name: "Tổng hợp tiết",
        frozenColumns: 2,
        columns: [
          { header: "STT", width: 6 },
          { header: "Giáo viên", width: 26 },
          { header: "Tổ", width: 22 },
          { header: "Lớp - môn", width: 40 },
          { header: "Tổng tiết/tuần", width: 10 },
          { header: "Định mức", width: 9 },
          { header: "Giảm trừ", width: 9 },
          { header: "Định mức sau giảm trừ", width: 12 },
          { header: "Thừa/thiếu tuần", width: 11 },
          { header: "Tổng tiết học kỳ", width: 11 },
          { header: "Chênh lệch học kỳ", width: 11 },
        ],
        rows: teachers.map((teacher, index) => [
          index + 1,
          teacher.active ? teacher.fullName : `${teacher.fullName} (ngừng hoạt động)`,
          teacher.departmentName ?? "",
          lessonsOf(teacher.id),
          ...keys.map((key) => teacher.workload[key]),
        ]),
        totals: [
          null,
          "Tổng cộng",
          null,
          null,
          ...keys.map((key) => sumPeriods(teachers.map((teacher) => teacher.workload[key]))),
        ],
        notes: ["Thừa/thiếu và chênh lệch: số dương là vượt định mức, số âm là thiếu."],
      },
    ],
  };
}

export type TimetableExportView = "lop" | "gv";

export function timetableReport(
  semester: SelectedSemester,
  data: TimetableSheet,
  view: TimetableExportView,
): ReportSpec {
  const { version } = data;
  const byStaff = view === "gv";
  const withSlots = new Set(data.slots.map((slot) => slot.staffId));
  const scopes = byStaff
    ? data.staff
        .filter((person) => withSlots.has(person.id))
        .map(({ id, fullName }) => ({ id, name: fullName, subtitle: `Giáo viên: ${fullName}` }))
    : data.classes.map(({ id, name }) => ({ id, name: `Lớp ${name}`, subtitle: `Lớp ${name}` }));

  const sheets = scopes.map((scope): SheetSpec => {
    const grid = buildGrid(data, { mode: view, classId: scope.id, staffId: scope.id }, false);
    return {
      name: scope.name,
      subtitle: scope.subtitle,
      onePage: true,
      frozenColumns: 3,
      columns: [
        { header: "Buổi", width: 12 },
        { header: "Tiết", width: 8 },
        { header: "Giờ", width: 14 },
        ...grid.columns.map((column) => ({ header: column.header, width: 20 })),
      ],
      rows: grid.groups.flatMap((group) =>
        group.rows.map((row) => [
          group.header,
          row.header,
          row.note ?? "",
          ...row.items.map((item) =>
            item.slot
              ? [item.title, item.subtitle, item.flag ? `(${item.flag})` : ""]
                  .filter(Boolean)
                  .join("\n")
              : "",
          ),
        ]),
      ),
    };
  });
  if (sheets.length === 0) {
    sheets.push({ name: "Thời khóa biểu", columns: [{ header: "Nội dung", width: 60 }], rows: [] });
  }

  const draft = version.status === "draft" ? "BẢN NHÁP. " : "";
  return {
    fileName: `thoi-khoa-bieu-${byStaff ? "giao-vien" : "lop"}-${semesterSlug(semester)}-tu-${version.effectiveFrom}`,
    title: `THỜI KHÓA BIỂU THEO ${byStaff ? "GIÁO VIÊN" : "LỚP"}`,
    period: [
      semester.name,
      `${draft}${version.name}, áp dụng từ ${formatDate(version.effectiveFrom)}`,
    ],
    sheets,
  };
}

function lessonState(row: SubstitutionRow): string {
  if (!row.substitute) return "Chưa có người dạy thay";
  if (row.tally === "review") return "Cần xem lại";
  return row.tally === "upcoming" ? "Đã phân, chưa tới ngày" : "Đã dạy thay";
}

export function substitutionReport(board: SubstitutionBoard): ReportSpec {
  const { from, to, rows, holidays } = board;
  const { staff, total } = summarizeByStaff(rows);
  const keys = ["taught", "upcoming", "review", "assigned", "missed", "uncovered"] as const;
  const orphans = rows.filter((row) => !row.onLeave).length;
  const notes = [
    `"Đã dạy thay" gồm các lượt đến hết ngày ${formatDate(board.today)}, không gồm lượt cần xem lại.`,
    ...(orphans > 0 ? [`${orphans} lượt không còn đơn nghỉ.`] : []),
    ...holidays.map(({ date, name }) => `Ngày ${formatDate(date)} trường nghỉ: ${name}.`),
  ];

  return {
    fileName: `day-thay-${from}-den-${to}`,
    title: "DẠY THAY",
    period: [`Từ ngày ${formatDate(from)} đến ngày ${formatDate(to)}`],
    sheets: [
      {
        name: "Tổng hợp",
        columns: [
          { header: "STT", width: 6 },
          { header: "Mã", width: 8 },
          { header: "Họ tên", width: 28 },
          { header: "Đã dạy thay", width: 13 },
          { header: "Đã phân, chưa tới ngày", width: 15 },
          { header: "Cần xem lại", width: 12 },
          { header: "Tổng lượt đã phân", width: 13 },
          { header: "Số tiết vắng", width: 11 },
          { header: "Vắng chưa có người thay", width: 15 },
        ],
        rows: staff.map((person, index) => [
          index + 1,
          person.code,
          person.fullName,
          ...keys.map((key) => person[key]),
        ]),
        totals: [null, null, "Tổng cộng", ...keys.map((key) => total[key])],
        notes,
      },
      {
        name: "Chi tiết",
        columns: [
          { header: "Ngày", width: 12 },
          { header: "Thứ", width: 10 },
          { header: "Buổi", width: 7 },
          { header: "Tiết", width: 6 },
          { header: "Giờ", width: 12 },
          { header: "Lớp", width: 7 },
          { header: "Môn", width: 22 },
          { header: "Giáo viên vắng", width: 24 },
          { header: "Người dạy thay", width: 24 },
          { header: "Tình trạng", width: 18 },
          { header: "Ghi chú", width: 34 },
        ],
        rows: rows.map((row) => [
          excelDate(row.date),
          weekdayLabel(weekdayOf(row.date)),
          sessionLabel(row.session),
          row.period,
          row.time ?? "",
          row.className,
          row.subjectName,
          row.absent.fullName,
          row.substitute?.fullName ?? "",
          lessonState(row),
          [...row.warnings, row.note ?? ""].filter(Boolean).join("\n"),
        ]),
      },
    ],
  };
}

export function dutyPayReport(report: Awaited<ReturnType<typeof getPayReport>>): ReportSpec {
  const { summary, shifts, codes, unconfirmed } = report;
  const { month, staff, total, warnings } = summary;
  const [year, number] = month.split("-");
  const shiftOf = (person: (typeof staff)[number], shiftId: number) =>
    person.shifts.find((item) => item.shiftId === shiftId);
  const sum = (values: number[]) => values.reduce((result, value) => result + value, 0);

  return {
    fileName: `cong-truc-${month}`,
    title: "CÔNG TRỰC BÁN TRÚ",
    period: [`Tháng ${number}/${year}`],
    sheets: [
      {
        name: "Công trực",
        frozenColumns: 3,
        columns: [
          { header: "STT", width: 6 },
          { header: "Mã", width: 8 },
          { header: "Người trực", width: 26 },
          ...shifts.flatMap((shift) => [
            { header: `${shift.name} (lượt)`, width: 11 },
            { header: `${shift.name} (đồng)`, width: 13, money: true },
          ]),
          { header: "Tổng lượt", width: 9 },
          { header: "Lượt thiếu đơn giá", width: 10 },
          { header: "Tổng tiền (đồng)", width: 15, money: true },
        ],
        rows: staff.map((person, index) => [
          index + 1,
          codes[person.staffId] ?? "",
          person.fullName,
          ...shifts.flatMap(({ id }) => [
            shiftOf(person, id)?.count ?? 0,
            shiftOf(person, id)?.amountVnd ?? 0,
          ]),
          person.count,
          person.missingRateCount,
          person.amountVnd,
        ]),
        totals: [
          null,
          null,
          "Tổng cộng",
          ...shifts.flatMap(({ id }): CellInput[] => [
            sum(staff.map((person) => shiftOf(person, id)?.count ?? 0)),
            sum(staff.map((person) => shiftOf(person, id)?.amountVnd ?? 0)),
          ]),
          total.count,
          total.missingRateCount,
          total.amountVnd,
        ],
        notes: [
          "Chỉ tính lượt đã xác nhận trực, theo đơn giá lúc xác nhận.",
          ...(unconfirmed > 0
            ? [`Còn ${unconfirmed} lượt đã qua ngày mà chưa xác nhận, chưa được tính công.`]
            : []),
          ...warnings.map((warning) => warning.message),
        ],
      },
    ],
  };
}

export function mealReport(report: MealCounts): ReportSpec {
  const { date, holiday, total } = report;
  const groupSheet = (name: string, header: string, groups: MealGroup[]): SheetSpec => ({
    name,
    columns: [
      { header, width: 36 },
      { header: "Đăng ký", width: 14 },
      { header: "Vắng", width: 14 },
      { header: "Suất ăn", width: 14 },
    ],
    rows: groups.map((group) => [group.name, group.registered, group.absent, group.meals]),
    totals: ["Tổng cộng", total.registered, total.absent, total.meals],
  });
  const diet = [...report.dietNotes].sort(
    (a, b) =>
      a.className.localeCompare(b.className, "vi", { numeric: true }) ||
      compareVietnameseNames(a.fullName, b.fullName),
  );

  return {
    fileName: `suat-an-${date}`,
    title: "BÁO SUẤT ĂN BÁN TRÚ",
    period: [
      `${weekdayLabel(weekdayOf(date))}, ngày ${formatDate(date)}`,
      ...(holiday ? [`TRƯỜNG NGHỈ: ${holiday}. Không có suất ăn.`] : []),
    ],
    sheets: [
      groupSheet("Theo lớp", "Lớp", report.byClass),
      groupSheet("Theo phòng ăn", "Phòng ăn", report.byLocation),
      {
        name: "Ăn kiêng",
        columns: [
          { header: "Học sinh", width: 28 },
          { header: "Lớp", width: 10 },
          { header: "Phòng ăn", width: 20 },
          { header: "Ghi chú", width: 50 },
        ],
        rows: diet.map((item) => [item.fullName, item.className, item.locationName, item.note]),
      },
    ],
  };
}
