import "server-only";
import { and, asc, between, gte, lte } from "drizzle-orm";
import { getDb, type DbExecutor } from "@/db/client";
import {
  boardingDuties,
  boardingLocations,
  boardingShifts,
  classes,
  leaves,
  periodTimes,
  semesters,
  staff,
  substitutions,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import {
  addDays,
  createDutyChecker,
  holidayOn,
  monthRange,
  summarizeDutyPay,
  weekStart,
  type DutyContext,
  type DutyStatus,
} from "@/domain";
import { today } from "@/lib/today";
import { requireAdmin } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";

/** Mọi dữ liệu cần để xét xung đột ca trực trong khoảng ngày `from`..`to`. */
function loadDutyContext(db: DbExecutor, from: string, to: string): DutyContext {
  return {
    semesters: db.select().from(semesters).all(),
    versions: db.select().from(timetableVersions).all(),
    slots: db.select().from(timetableSlots).all(),
    shifts: db.select().from(boardingShifts).all(),
    duties: db.select().from(boardingDuties).where(between(boardingDuties.date, from, to)).all(),
    staff: db.select({ id: staff.id, fullName: staff.fullName, active: staff.active }).from(staff).all(),
    classes: db.select({ id: classes.id, name: classes.name }).from(classes).all(),
    periodTimes: db.select().from(periodTimes).all(),
    substitutions: db
      .select()
      .from(substitutions)
      .where(between(substitutions.date, from, to))
      .all(),
    leaves: db
      .select()
      .from(leaves)
      .where(and(lte(leaves.fromDate, to), gte(leaves.toDate, from)))
      .all(),
    holidays: loadHolidays(db),
  };
}

/**
 * Trả về hàm đọc dữ liệu đồng bộ để `actions.ts` gọi được bên trong transaction. Quyền được kiểm
 * tra ở đây, trước khi trao hàm ra.
 */
export async function getDutyContextLoader() {
  await requireAdmin();
  return loadDutyContext;
}

const listShifts = () =>
  getDb()
    .select()
    .from(boardingShifts)
    .orderBy(asc(boardingShifts.startTime), asc(boardingShifts.name))
    .all();

const listLocations = () =>
  getDb()
    .select()
    .from(boardingLocations)
    .orderBy(asc(boardingLocations.kind), asc(boardingLocations.name))
    .all();

export type ShiftRow = ReturnType<typeof listShifts>[number];
export type LocationRow = ReturnType<typeof listLocations>[number];

export async function getBoardingConfig() {
  await requireAdmin();
  return { shifts: listShifts(), locations: listLocations() };
}

export interface BoardDuty {
  id: number;
  date: string;
  shiftId: number;
  locationId: number;
  fullName: string;
  status: DutyStatus;
  rateVndSnapshot: number | null;
  /** Xung đột phát sinh sau khi xếp (đổi TKB, nghỉ phép...); chỉ xét lượt chưa xác nhận. */
  warnings: string[];
}

export interface WeekBoard {
  monday: string;
  /** Thứ Hai đến thứ Bảy. */
  dates: string[];
  today: string;
  /** Tên ngày nghỉ theo ngày; ngày thường không có mặt. */
  holidays: Partial<Record<string, string>>;
  shifts: ShiftRow[];
  locations: LocationRow[];
  duties: BoardDuty[];
}

export async function getWeekBoard(date: string): Promise<WeekBoard> {
  await requireAdmin();
  const monday = weekStart(date);
  const dates = Array.from({ length: 6 }, (_, index) => addDays(monday, index));
  const context = loadDutyContext(getDb(), monday, dates[5]);
  const check = createDutyChecker(context);
  const names = new Map(context.staff.map((person) => [person.id, person.fullName]));
  const rates = new Map(
    getDb()
      .select({ id: boardingDuties.id, rate: boardingDuties.rateVndSnapshot })
      .from(boardingDuties)
      .where(between(boardingDuties.date, monday, dates[5]))
      .all()
      .map((row) => [row.id, row.rate]),
  );
  return {
    monday,
    dates,
    today: today(),
    holidays: Object.fromEntries(
      dates.flatMap((date) => {
        const holiday = holidayOn(date, context.holidays);
        return holiday ? [[date, holiday.name]] : [];
      }),
    ),
    shifts: listShifts(),
    locations: listLocations(),
    duties: [...context.duties]
      .sort((a, b) => a.id - b.id)
      .map((duty) => ({
        id: duty.id,
        date: duty.date,
        shiftId: duty.shiftId,
        locationId: duty.locationId,
        fullName: names.get(duty.staffId) ?? "",
        status: duty.status,
        rateVndSnapshot: rates.get(duty.id) ?? null,
        // Ngày nghỉ đã ghi ở đầu cột, không lặp lại trên từng lượt.
        warnings:
          duty.status === "planned" && !holidayOn(duty.date, context.holidays)
            ? check(duty).map((item) => item.message)
            : [],
      })),
  };
}

export async function getPayReport(month: string) {
  await requireAdmin();
  const { from, to } = monthRange(month);
  const duties = getDb()
    .select()
    .from(boardingDuties)
    .where(between(boardingDuties.date, from, to))
    .all();
  const shifts = listShifts();
  const people = getDb()
    .select({ id: staff.id, fullName: staff.fullName, code: staff.code })
    .from(staff)
    .all();
  const now = today();
  const holidays = loadHolidays(getDb());
  return {
    summary: summarizeDutyPay(month, { duties, shifts, staff: people }),
    shifts: shifts.map(({ id, name }) => ({ id, name })),
    codes: Object.fromEntries(people.map((person) => [person.id, person.code])),
    // Lượt xếp trước khi có ngày nghỉ không cần xác nhận.
    unconfirmed: duties.filter(
      (duty) => duty.status === "planned" && duty.date < now && !holidayOn(duty.date, holidays),
    ).length,
  };
}
