import { groupBy } from "./collections";
import {
  addDays,
  diffDays,
  formatDate,
  isDateInRange,
  monthRange,
  timesOverlap,
  weekStart,
} from "./dates";
import { holidayOn } from "./holidays";
import { compareVietnameseNames, nameLookup, staffNameLookup } from "./names";
import {
  createSchedule,
  leaveCovers,
  leaveCoversShift,
  periodLabel,
  periodTimeLookup,
} from "./schedule";
import type { ScheduleData } from "./schedule";
import type {
  BoardingDuty,
  BoardingShift,
  DutyStatus,
  Leave,
  Named,
  PeriodTime,
  Session,
  StaffName,
  Substitution,
} from "./types";

/**
 * Dữ liệu để xét xung đột ca trực. `duties`, `substitutions`, `leaves` cần phủ hết
 * các ngày được xét; thừa ngày khác không ảnh hưởng.
 */
export interface DutyContext extends ScheduleData {
  shifts: readonly BoardingShift[];
  duties: readonly BoardingDuty[];
  staff: readonly (StaffName & { active: boolean })[];
  classes: readonly Named[];
  periodTimes: readonly PeriodTime[];
  substitutions: readonly Substitution[];
  leaves: readonly Leave[];
}

export interface DutyCandidate {
  /** Id của lượt đang sửa, để không tự xung đột với chính nó. */
  id?: number;
  date: string;
  shiftId: number;
  staffId: number;
}

export type DutyConflictCode =
  | "shift_not_found"
  | "staff_not_found"
  | "holiday"
  | "inactive"
  | "already_assigned"
  | "duty_overlap"
  | "on_leave"
  | "teaching"
  | "substituting"
  | "missing_period_time";

export interface DutyConflict {
  code: DutyConflictCode;
  message: string;
}

export interface NewDuty {
  date: string;
  shiftId: number;
  locationId: number;
  staffId: number;
  status: "planned";
  rateVndSnapshot: null;
}

export interface SkippedDuty {
  /** Lượt trực ở tuần nguồn không chép được. */
  source: BoardingDuty;
  /** Ngày tương ứng ở tuần đích. */
  date: string;
  conflicts: DutyConflict[];
}

export interface CopyWeekResult {
  created: NewDuty[];
  skipped: SkippedDuty[];
}

export interface DutyPayInput {
  duties: readonly {
    id: number;
    date: string;
    shiftId: number;
    staffId: number;
    status: DutyStatus;
    rateVndSnapshot: number | null;
  }[];
  shifts: readonly Named[];
  staff: readonly StaffName[];
}

export interface DutyPayTotals {
  /** Số lượt đã trực, kể cả lượt thiếu đơn giá. */
  count: number;
  /** Tổng tiền của các lượt có đơn giá chốt. */
  amountVnd: number;
  /** Số lượt đã trực nhưng thiếu đơn giá, chưa được tính vào `amountVnd`. */
  missingRateCount: number;
}

export interface DutyPayByShift extends DutyPayTotals {
  shiftId: number;
  shiftName: string;
}

export interface DutyPayByStaff extends DutyPayTotals {
  staffId: number;
  fullName: string;
  shifts: DutyPayByShift[];
}

export interface DutyPayWarning {
  code: "missing_rate";
  dutyId: number;
  staffId: number;
  message: string;
}

export interface DutyPaySummary {
  month: string;
  staff: DutyPayByStaff[];
  total: DutyPayTotals;
  warnings: DutyPayWarning[];
}

type AssignedDuty = Omit<BoardingDuty, "id" | "locationId"> & { id?: number };

/**
 * Dựng chỉ mục một lần rồi trả về hàm kiểm tra, dùng khi phải xét nhiều người hoặc
 * nhiều ca liên tiếp. `assign` ghi thêm lượt vừa nhận để các lần xét sau tính tới.
 */
function buildDutyIndex(context: DutyContext) {
  const schedule = createSchedule(context);
  const periodTime = periodTimeLookup(context.periodTimes);
  const className = nameLookup(context.classes, "Lớp");
  const shifts = new Map(context.shifts.map((shift) => [shift.id, shift]));
  const staff = new Map(context.staff.map((person) => [person.id, person]));
  const classOfSlot = new Map(context.slots.map((slot) => [slot.id, slot.classId]));
  const leaves = groupBy(context.leaves, (leave) => leave.staffId);
  const substitutions = groupBy(
    context.substitutions,
    (item) => `${item.date}|${item.substituteStaffId}`,
  );
  const duties = groupBy<AssignedDuty, string>(
    context.duties,
    (duty) => `${duty.date}|${duty.staffId}`,
  );

  function assign(duty: AssignedDuty) {
    const key = `${duty.date}|${duty.staffId}`;
    duties.set(key, [...(duties.get(key) ?? []), duty]);
  }

  function check(candidate: DutyCandidate): DutyConflict[] {
    const { date, staffId } = candidate;
    const shift = shifts.get(candidate.shiftId);
    if (!shift) return [{ code: "shift_not_found", message: "Không tìm thấy ca trực này" }];
    const person = staff.get(staffId);
    if (!person) return [{ code: "staff_not_found", message: "Không tìm thấy nhân sự này" }];
    // Trường nghỉ thì không ai trực, nên các lý do riêng của từng người không còn ý nghĩa.
    const holiday = holidayOn(date, context.holidays);
    if (holiday) {
      return [
        { code: "holiday", message: `Ngày ${formatDate(date)} trường nghỉ (${holiday.name})` },
      ];
    }

    const name = person.fullName;
    const conflicts: DutyConflict[] = [];
    if (!person.active) {
      conflicts.push({ code: "inactive", message: `${name} đã ngừng hoạt động` });
    }

    for (const duty of duties.get(`${date}|${staffId}`) ?? []) {
      if (duty.id !== undefined && duty.id === candidate.id) continue;
      const other = shifts.get(duty.shiftId);
      if (duty.shiftId === shift.id) {
        conflicts.push({
          code: "already_assigned",
          message: `${name} đã có trong ca "${shift.name}" ngày ${formatDate(date)}`,
        });
      } else if (other && duty.status !== "absent" && timesOverlap(other, shift)) {
        conflicts.push({
          code: "duty_overlap",
          message: `${name} đã trực ca "${other.name}" (${other.startTime}-${other.endTime}) trùng giờ ngày ${formatDate(date)}`,
        });
      }
    }

    const staffLeaves = leaves.get(staffId) ?? [];
    if (staffLeaves.some((leave) => leaveCoversShift(leave, date, shift))) {
      conflicts.push({
        code: "on_leave",
        message: `${name} đang nghỉ phép ngày ${formatDate(date)}`,
      });
    }

    const checkLesson = (
      code: "teaching" | "substituting",
      session: Session,
      period: number,
      classId: number | undefined,
    ) => {
      const time = periodTime(session, period);
      const label = periodLabel(session, period);
      if (!time) {
        conflicts.push({
          code: "missing_period_time",
          message: `${name} có ${label} nhưng chưa khai báo giờ của tiết này nên không đối chiếu được`,
        });
      } else if (timesOverlap(time, shift)) {
        const action = code === "teaching" ? "đang dạy" : "đang dạy thay";
        const target = classId === undefined ? "" : ` lớp ${className(classId)}`;
        conflicts.push({
          code,
          message: `${name} ${action}${target} ${label} (${time.startTime}-${time.endTime}) trùng giờ ca "${shift.name}"`,
        });
      }
    };
    for (const slot of schedule.slotsOn(date)) {
      if (slot.staffId !== staffId) continue;
      // Buổi đã xin nghỉ thì không còn dạy; việc nghỉ được xét riêng ở trên.
      if (staffLeaves.some((leave) => leaveCovers(leave, date, slot.session))) continue;
      checkLesson("teaching", slot.session, slot.period, slot.classId);
    }
    for (const item of substitutions.get(`${date}|${staffId}`) ?? []) {
      checkLesson("substituting", item.session, item.period, classOfSlot.get(item.slotId));
    }
    return conflicts;
  }

  return { check, assign };
}

/**
 * Trả về hàm kiểm tra đã dựng sẵn chỉ mục, dùng khi giao diện phải xét cả danh sách
 * người cho một ca. Kết quả giống hệt `findDutyConflicts`.
 */
export function createDutyChecker(
  context: DutyContext,
): (candidate: DutyCandidate) => DutyConflict[] {
  return buildDutyIndex(context).check;
}

/** Các lý do không xếp được một người vào ca trực; rỗng là xếp được. */
export function findDutyConflicts(candidate: DutyCandidate, context: DutyContext): DutyConflict[] {
  return buildDutyIndex(context).check(candidate);
}

/**
 * Chép lịch trực của tuần chứa `sourceDate` sang tuần chứa `targetDate`. Lượt mới ở trạng
 * thái `planned`, không mang theo đơn giá đã chốt. Lượt đã có ở tuần đích, rơi vào ngày nghỉ
 * hoặc bị xung đột thì bỏ qua và trả về trong `skipped` kèm lý do.
 */
export function copyWeek(
  context: DutyContext,
  sourceDate: string,
  targetDate: string,
): CopyWeekResult {
  const sourceStart = weekStart(sourceDate);
  const offset = diffDays(sourceStart, weekStart(targetDate));
  const sourceEnd = addDays(sourceStart, 6);
  const startTimes = new Map(context.shifts.map((shift) => [shift.id, shift.startTime]));
  const startOf = (duty: BoardingDuty) => startTimes.get(duty.shiftId) ?? "";
  const source = context.duties
    .filter((duty) => isDateInRange(duty.date, sourceStart, sourceEnd))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || startOf(a).localeCompare(startOf(b)) || a.id - b.id,
    );

  const index = buildDutyIndex(context);
  const result: CopyWeekResult = { created: [], skipped: [] };
  for (const duty of source) {
    const { shiftId, locationId, staffId } = duty;
    const date = addDays(duty.date, offset);
    const conflicts = index.check({ date, shiftId, staffId });
    if (conflicts.length > 0) {
      result.skipped.push({ source: duty, date, conflicts });
      continue;
    }
    index.assign({ date, shiftId, staffId, status: "planned" });
    result.created.push({
      date,
      shiftId,
      locationId,
      staffId,
      status: "planned",
      rateVndSnapshot: null,
    });
  }
  return result;
}

/**
 * Các ca trực chưa diễn ra bị ảnh hưởng bởi một đơn nghỉ, xếp theo ngày rồi theo giờ.
 * Lượt đã xác nhận (`done`, `absent`) không tính.
 */
export function affectedDuties<D extends BoardingDuty>(
  leave: Leave,
  duties: readonly D[],
  shifts: readonly BoardingShift[],
): D[] {
  const shiftById = new Map(shifts.map((shift) => [shift.id, shift]));
  const startOf = (duty: D) => shiftById.get(duty.shiftId)?.startTime ?? "";
  return duties
    .filter((duty) => {
      if (duty.staffId !== leave.staffId || duty.status !== "planned") return false;
      const shift = shiftById.get(duty.shiftId);
      return shift !== undefined && leaveCoversShift(leave, duty.date, shift);
    })
    .sort((a, b) => a.date.localeCompare(b.date) || startOf(a).localeCompare(startOf(b)));
}

function addTotals(target: DutyPayTotals, rate: number | null) {
  target.count += 1;
  if (rate === null) target.missingRateCount += 1;
  else target.amountVnd += rate;
}

const emptyTotals = (): DutyPayTotals => ({ count: 0, amountVnd: 0, missingRateCount: 0 });

/**
 * Tổng hợp công trực của tháng `YYYY-MM` theo người và loại ca. Chỉ tính lượt `done`, theo
 * đơn giá đã chốt. Lượt thiếu đơn giá không tính tiền mà nêu trong `warnings`.
 */
export function summarizeDutyPay(month: string, input: DutyPayInput): DutyPaySummary {
  const { from, to } = monthRange(month);
  const staffName = staffNameLookup(input.staff);
  const shiftName = nameLookup(input.shifts, "Ca");
  const shiftOrder = new Map(input.shifts.map((shift, index) => [shift.id, index]));
  const orderOf = (shiftId: number) => shiftOrder.get(shiftId) ?? input.shifts.length;

  const byStaff = new Map<number, DutyPayByStaff & { byShift: Map<number, DutyPayByShift> }>();
  const total = emptyTotals();
  const warnings: DutyPayWarning[] = [];

  const done = input.duties
    .filter((duty) => duty.status === "done" && isDateInRange(duty.date, from, to))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  for (const duty of done) {
    const { staffId, shiftId, rateVndSnapshot: rate } = duty;
    let person = byStaff.get(staffId);
    if (!person) {
      person = {
        staffId,
        fullName: staffName(staffId),
        ...emptyTotals(),
        shifts: [],
        byShift: new Map(),
      };
      byStaff.set(staffId, person);
    }
    let shift = person.byShift.get(shiftId);
    if (!shift) {
      shift = { shiftId, shiftName: shiftName(shiftId), ...emptyTotals() };
      person.byShift.set(shiftId, shift);
    }
    for (const totals of [shift, person, total]) addTotals(totals, rate);
    if (rate === null) {
      warnings.push({
        code: "missing_rate",
        dutyId: duty.id,
        staffId,
        message: `Lượt trực ca "${shiftName(shiftId)}" ngày ${formatDate(duty.date)} của ${staffName(staffId)} chưa có đơn giá chốt, chưa tính tiền`,
      });
    }
  }

  const staff = [...byStaff.values()]
    .map(({ byShift, ...person }) => ({
      ...person,
      shifts: [...byShift.values()].sort(
        (a, b) => orderOf(a.shiftId) - orderOf(b.shiftId) || a.shiftId - b.shiftId,
      ),
    }))
    .sort((a, b) => compareVietnameseNames(a.fullName, b.fullName) || a.staffId - b.staffId);

  return { month, staff, total, warnings };
}
