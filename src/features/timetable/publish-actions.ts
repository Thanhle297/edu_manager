"use server";

import { and, between, eq, inArray, ne } from "drizzle-orm";
import type { DbExecutor } from "@/db/client";
import {
  semesters,
  staff,
  substitutions,
  timetableSlots,
  timetableVersions,
} from "@/db/schema";
import {
  addDays,
  affectedSlots,
  appliedDates,
  cellKey,
  createDutyChecker,
  createSchedule,
  eachDate,
  formatDate,
  hasEnded,
  isDateInRange,
  isHoliday,
  listTimetableIssues,
  nameLookup,
  periodLabel,
  staffNameLookup,
  uncoveredSlots,
  weekdayOf,
  type AffectedSlot,
  type DutyContext,
  type TimetableIssueCode,
} from "@/domain";
import { getDutyContextLoader } from "@/features/boarding-duty/queries";
import { clampLeave, compareLessons } from "@/features/substitutions/rules";
import { ActionError, runAction, type ActionResult } from "@/lib/action";
import { now, type SchoolMoment } from "@/lib/now";
import { today } from "@/lib/today";
import { confirmation, countRows } from "@/lib/usage";
import { requireAdmin } from "@/server/authz";
import { loadHolidays } from "@/server/holidays";
import { issueText } from "./issue-text";
import { publishQuestion } from "./publish-question";
import { getSheetLoader, type TimetableSheet } from "./queries";
import { publishSchema, versionIdSchema } from "./schemas";
import {
  assertInSemester,
  assertSeenDraft,
  findDraft,
  findVersion,
  save,
  StaleError,
  type Version,
} from "./version-access";

type SheetLoader = Awaited<ReturnType<typeof getSheetLoader>>;

/**
 * Chuyển bản nháp thành đã công bố và trả về id của bản. Hai bản công bố cùng ngày hiệu lực thì bản
 * có id lớn hơn được áp dụng (`activeVersion`), nên nếu bản này tạo trước bản cùng ngày thì phải ghi
 * lại thành dòng mới; các tiết giữ nguyên id và chỉ đổi bản.
 */
function markPublished(tx: DbExecutor, version: Version, sameDayIds: readonly number[]): number {
  const { id, semesterId, name, effectiveFrom } = version;
  if (sameDayIds.every((other) => other < id)) {
    tx.update(timetableVersions)
      .set({ status: "published" })
      .where(eq(timetableVersions.id, id))
      .run();
    return id;
  }
  const latest = tx
    .insert(timetableVersions)
    .values({ semesterId, name, effectiveFrom, status: "published" })
    .returning({ id: timetableVersions.id })
    .get();
  tx.update(timetableSlots)
    .set({ versionId: latest.id })
    .where(eq(timetableSlots.versionId, id))
    .run();
  tx.delete(timetableVersions).where(eq(timetableVersions.id, id)).run();
  return latest.id;
}

/** Các lỗi phải sửa trước khi công bố bản này. */
const publishErrors = (sheet: TimetableSheet) =>
  listTimetableIssues(sheet)
    .filter((issue) => issue.severity === "error")
    .map((issue) => issueText(issue, sheet));

/** Trả về bản TKB áp dụng cho từng ngày theo trạng thái hiện tại trong transaction. */
function versionOnDates(tx: DbExecutor) {
  const schedule = createSchedule({
    semesters: tx.select().from(semesters).all(),
    versions: tx.select().from(timetableVersions).all(),
    slots: [],
    // Chỉ tra bản áp dụng, việc đó không phụ thuộc ngày nghỉ.
    holidays: [],
  });
  return (date: string) => schedule.versionOn(date)?.id;
}

/**
 * Ngày sớm nhất sau ngày hiệu lực hiện tại mà bản này áp dụng thì không trùm lên ngày nào trong `dates`;
 * `null` là không có ngày như vậy trong học kỳ. Phải xét từng ngày: lùi qua ngày của một bản đã công bố
 * khác thì bản này lại thay bản đó, nên có thể trùm lên những ngày trước đó chưa đụng tới.
 */
function earliestDateAvoiding(
  tx: DbExecutor,
  { semesterId, effectiveFrom }: Version,
  dates: readonly string[],
  endDate: string,
): string | null {
  const versions = tx.select().from(timetableVersions).all();
  const found = eachDate(addDays(effectiveFrom, 1), endDate).find((from) => {
    const applied = appliedDates({ semesterId, effectiveFrom: from }, versions, { endDate });
    return !dates.some((date) => isDateInRange(date, applied.from, applied.to));
  });
  return found ?? null;
}

/**
 * Các lượt dạy thay trong những ngày bản mới áp dụng đang trỏ tới tiết của bản cũ: chuyển sang tiết
 * cùng thứ, buổi, tiết, lớp và GV vắng của bản mới. Không có tiết đó thì lượt chưa diễn ra bị xóa, trả
 * về mô tả để hỏi xác nhận; lượt đã diễn ra liên quan tính công nên từ chối công bố.
 */
function relinkSubstitutions(
  tx: DbExecutor,
  load: SheetLoader,
  sheet: TimetableSheet,
  versionId: number,
  to: string,
  moment: SchoolMoment,
) {
  const versionOn = versionOnDates(tx);
  const holidays = loadHolidays(tx);
  const className = nameLookup(sheet.classes, "Lớp");
  // Người dạy thay có thể không có phân công nào trong học kỳ nên đọc tên từ toàn bộ nhân sự.
  const staffName = staffNameLookup(
    tx.select({ id: staff.id, fullName: staff.fullName }).from(staff).all(),
  );
  const records = tx
    .select({
      id: substitutions.id,
      date: substitutions.date,
      session: substitutions.session,
      period: substitutions.period,
      absentStaffId: substitutions.absentStaffId,
      substituteStaffId: substitutions.substituteStaffId,
      classId: timetableSlots.classId,
    })
    .from(substitutions)
    .innerJoin(timetableSlots, eq(timetableSlots.id, substitutions.slotId))
    .where(
      and(
        between(substitutions.date, sheet.version.effectiveFrom, to),
        ne(timetableSlots.versionId, versionId),
      ),
    )
    .orderBy(substitutions.date, substitutions.session, substitutions.period, substitutions.id)
    .all()
    .map((record) => {
      const { date, session, period, absentStaffId, substituteStaffId, classId } = record;
      const key = cellKey({ weekday: weekdayOf(date), session, period });
      const sameTime = sheet.slots.filter((slot) => cellKey(slot) === key);
      return {
        ...record,
        sameTime,
        target: sameTime.find(
          (slot) => slot.classId === classId && slot.staffId === absentStaffId,
        ),
        text: `${formatDate(date)}, ${periodLabel(session, period)}, lớp ${className(classId)}: ${staffName(absentStaffId)} nghỉ, ${staffName(substituteStaffId)} dạy thay`,
      };
    });
  const affected = records.filter((item) => versionOn(item.date) === versionId);

  // Ngày trường nghỉ thì không ai dạy, nên lượt ghi trước khi khai ngày nghỉ không phải đã diễn ra.
  const isTaughtWithoutTarget = (item: (typeof records)[number]) =>
    !item.target && !isHoliday(item.date, holidays) && hasEnded(sheet.periods, item, moment);
  const lost = affected.filter(isTaughtWithoutTarget);
  if (lost.length > 0) {
    const dates = records.filter(isTaughtWithoutTarget).map((item) => item.date);
    const usable = earliestDateAvoiding(tx, sheet.version, dates, to);
    const restore =
      "xếp lại các tiết trên vào bản nháp, đúng lớp, giáo viên và giờ như lịch đang áp dụng";
    // Các tiết nay thuộc bản `versionId`; đọc lại như thể bản đó áp dụng từ ngày gợi ý.
    const errors = usable
      ? publishErrors(load(tx, { ...sheet.version, id: versionId, effectiveFrom: usable }))
      : [];
    let advice = `Không còn ngày hiệu lực nào trong học kỳ dùng được. Hãy ${restore}.`;
    if (usable && errors.length === 0) {
      advice = `Ngày hiệu lực sớm nhất dùng được là ${formatDate(usable)}. Hãy đổi ngày áp dụng của bản, hoặc ${restore}.`;
    } else if (usable) {
      advice = [
        `Hãy ${restore}.`,
        `Nếu đổi ngày áp dụng thì sớm nhất là ${formatDate(usable)}: từ ngày đó không còn vướng lượt dạy thay, nhưng còn phải sửa các lỗi sau:`,
        ...errors.map((error) => `- ${error}`),
      ].join("\n");
    }
    throw new ActionError(
      [
        `${lost.length} lượt dạy thay đã diễn ra không còn tiết tương ứng trong bản này. Các lượt này dùng để tính công nên không công bố được:`,
        ...lost.map((item) => `- ${item.text}`),
        advice,
      ].join("\n"),
    );
  }

  let moved = 0;
  const dropped: string[] = [];
  const clashing: string[] = [];
  for (const { id, date, substituteStaffId, sameTime, target, text } of affected) {
    if (!target) {
      tx.delete(substitutions).where(eq(substitutions.id, id)).run();
      dropped.push(text);
      continue;
    }
    tx.update(substitutions).set({ slotId: target.id }).where(eq(substitutions.id, id)).run();
    moved += 1;
    const own = sameTime.find((slot) => slot.staffId === substituteStaffId);
    // Lượt ghi trước khi trường khai ngày nghỉ được giữ nhưng hôm đó không ai dạy.
    if (own && !isHoliday(date, holidays)) {
      clashing.push(`${text}, nhưng có tiết ở lớp ${className(own.classId)}`);
    }
  }
  return { moved, dropped, clashing };
}

/** Ca trực bị trùng giờ dạy trong bản vừa công bố. */
function findDutyConflicts(tx: DbExecutor, context: DutyContext, versionId: number): string[] {
  const check = createDutyChecker(context);
  const versionOn = versionOnDates(tx);
  return context.duties
    .filter((duty) => duty.status === "planned" && versionOn(duty.date) === versionId)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .flatMap((duty) =>
      check(duty)
        .filter((conflict) => conflict.code === "teaching")
        .map((conflict) => `${formatDate(duty.date)}: ${conflict.message}`),
    );
}

/**
 * Các tiết trong `from`..`to` rơi vào lúc GV nghỉ phép mà chưa có người dạy thay, chỉ gồm tiết chưa có
 * trong lịch trước khi công bố (cùng ngày, giờ, lớp, GV) và chưa hết giờ.
 */
function findNewAbsentLessons(
  before: DutyContext,
  after: DutyContext,
  from: string,
  to: string,
  moment: SchoolMoment,
): string[] {
  const onLeave = (context: DutyContext) =>
    context.leaves.flatMap((leave) => affectedSlots(clampLeave(leave, from, to), context));
  const keyOf = ({ date, slot }: AffectedSlot) =>
    `${date}|${cellKey(slot)}|${slot.classId}|${slot.staffId}`;
  const known = new Set(onLeave(before).map(keyOf));
  const className = nameLookup(after.classes, "Lớp");
  const staffName = staffNameLookup(after.staff);
  return uncoveredSlots(onLeave(after), after.substitutions)
    .filter(
      (item) =>
        !known.has(keyOf(item)) &&
        !hasEnded(after.periodTimes, { ...item.slot, date: item.date }, moment),
    )
    .sort(
      (a, b) =>
        compareLessons({ ...a.slot, date: a.date }, { ...b.slot, date: b.date }) ||
        a.slot.id - b.slot.id,
    )
    .map(
      ({ date, slot }) =>
        `${formatDate(date)}, ${periodLabel(slot.session, slot.period)}, lớp ${className(slot.classId)}: ${staffName(slot.staffId)} nghỉ`,
    );
}

/**
 * Công bố một bản nháp. Mọi thay đổi được làm thử trong transaction để tính đúng hệ quả; người dùng
 * chưa đồng ý với đúng câu hỏi đó thì ném `confirmation` và transaction hoàn tác toàn bộ.
 */
export async function publishVersion(input: unknown): Promise<ActionResult<{ id: number }>> {
  return runAction(async () => {
    await requireAdmin();
    const { id, expected, confirmed } = publishSchema.parse(input);
    const load = await getSheetLoader();
    const loadDuties = await getDutyContextLoader();
    return save((tx) => {
      const version = findDraft(tx, id);
      const sheet = load(tx, version);
      assertSeenDraft(sheet, expected);
      const { semesterId, name, effectiveFrom } = version;
      assertInSemester(tx, semesterId, effectiveFrom);
      const { endDate } = tx.select().from(semesters).where(eq(semesters.id, semesterId)).get()!;

      const errors = publishErrors(sheet);
      if (errors.length > 0) {
        throw new ActionError(
          [
            "Phải sửa các lỗi sau rồi mới công bố được:",
            ...errors.map((error) => `- ${error}`),
          ].join("\n"),
        );
      }

      // Nghỉ phép và ca trực chỉ xét từ hôm nay trở đi.
      const moment = now();
      const from = effectiveFrom > moment.date ? effectiveFrom : moment.date;
      const before = loadDuties(tx, from, endDate);
      const sameDay = tx
        .select({ id: timetableVersions.id, name: timetableVersions.name })
        .from(timetableVersions)
        .where(
          and(
            eq(timetableVersions.semesterId, semesterId),
            eq(timetableVersions.status, "published"),
            eq(timetableVersions.effectiveFrom, effectiveFrom),
          ),
        )
        .all();
      const publishedId = markPublished(tx, version, sameDay.map((other) => other.id));
      const relinked = relinkSubstitutions(tx, load, sheet, publishedId, endDate, moment);
      const after = loadDuties(tx, from, endDate);

      const issues = listTimetableIssues(sheet);
      const textOf = (code: TimetableIssueCode) =>
        issues.filter((issue) => issue.code === code).map((issue) => issueText(issue, sheet));
      const question = publishQuestion({
        name,
        effectiveFrom,
        today: moment.date,
        unplaced: textOf("under_assigned"),
        ending: textOf("assignment_ending"),
        replaced: sameDay.map((other) => other.name),
        movedSubstitutions: relinked.moved,
        droppedSubstitutions: relinked.dropped,
        absentLessons: findNewAbsentLessons(before, after, from, endDate, moment),
        clashingSubstitutions: relinked.clashing,
        dutyConflicts: findDutyConflicts(tx, after, publishedId),
      });
      if (confirmed !== question) throw confirmation(question);
      return { id: publishedId };
    });
  });
}

/** Đưa bản đã công bố về nháp, chỉ khi chưa áp dụng ngày nào và chưa có dạy thay. */
export async function withdrawVersion(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id } = versionIdSchema.parse(input);
    save((tx) => {
      const version = findVersion(tx, id);
      if (version.status !== "published") throw new StaleError("Bản này đang là bản nháp.");
      if (version.effectiveFrom <= today()) {
        throw new ActionError("Bản này đã đến ngày hiệu lực nên không thu hồi được.");
      }
      const ownSlots = tx
        .select({ id: timetableSlots.id })
        .from(timetableSlots)
        .where(eq(timetableSlots.versionId, id));
      if (countRows(tx, substitutions, inArray(substitutions.slotId, ownSlots)) > 0) {
        throw new ActionError("Bản này đã có lượt dạy thay nên không thu hồi được.");
      }
      tx.update(timetableVersions)
        .set({ status: "draft" })
        .where(eq(timetableVersions.id, id))
        .run();
    });
    return undefined;
  });
}
