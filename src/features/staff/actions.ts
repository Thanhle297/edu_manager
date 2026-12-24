"use server";

import { and, eq } from "drizzle-orm";

import { getDb, type DbExecutor } from "@/db/client";
import {
  boardingDuties,
  classes,
  dutyTypes,
  leaves,
  semesters,
  staff,
  staffDuties,
  staffQuotaOverrides,
  staffSubjects,
  substitutions,
  teachingAssignments,
  user,
} from "@/db/schema";
import {
  confirmation,
  countRows,
  describeUsage,
  write,
  type Usage,
} from "@/features/catalog/usage";
import { formatPeriods, sumPeriods } from "@/domain";
import { ActionError, runAction, type ActionResult } from "@/lib/action";
import { assertCanDeactivateStaff, requireAdmin } from "@/server/authz";

import {
  addDutySchema,
  quotaSchema,
  removeDutySchema,
  staffIdSchema,
  staffSchema,
} from "./schemas";

function findPerson(tx: DbExecutor, staffId: number) {
  const person = tx.select().from(staff).where(eq(staff.id, staffId)).get();
  if (!person) throw new ActionError("Nhân sự không còn tồn tại. Hãy tải lại trang.");
  return person;
}

/** Kiêm nhiệm và định mức riêng chỉ đặt cho giáo viên đang làm việc. */
function assertActiveTeacher(tx: DbExecutor, staffId: number, semesterId: number) {
  const person = findPerson(tx, staffId);
  if (!person.active) throw new ActionError("Nhân sự này đã ngừng hoạt động.");
  if (person.kind !== "teacher") {
    throw new ActionError("Chỉ giáo viên mới có kiêm nhiệm và định mức tiết.");
  }
  const term = tx.select().from(semesters).where(eq(semesters.id, semesterId)).get();
  if (!term) throw new ActionError("Học kỳ không còn tồn tại.");
  return term;
}

export async function saveStaff(input: unknown): Promise<ActionResult<{ id: number }>> {
  return runAction(
    async () => {
      await requireAdmin();
      const { id, subjectIds, confirmed, ...values } = staffSchema.parse(input);
      return write(getDb(), (tx) => {
        const same = tx.select({ id: staff.id }).from(staff).where(eq(staff.code, values.code)).get();
        if (same && same.id !== id) {
          const message = "Mã nhân sự đã được dùng.";
          throw new ActionError(message, { code: message });
        }
        let staffId = id;
        if (staffId === null) {
          staffId = tx.insert(staff).values(values).returning({ id: staff.id }).get().id;
        } else {
          const current = findPerson(tx, staffId);
          if (current.kind === "teacher" && values.kind !== "teacher") {
            const uses = describeUsage([
              [countRows(tx, teachingAssignments, eq(teachingAssignments.staffId, staffId)), "phân công"],
              [countRows(tx, staffDuties, eq(staffDuties.staffId, staffId)), "kiêm nhiệm"],
            ]);
            if (uses) {
              const message = `Người này đang có ${uses} nên không đổi thành bảo mẫu được.`;
              throw new ActionError(message, { kind: message });
            }
            const overrides = eq(staffQuotaOverrides.staffId, staffId);
            const total = countRows(tx, staffQuotaOverrides, overrides);
            if (total > 0 && !confirmed) {
              throw confirmation(
                `Đổi ${current.fullName} thành bảo mẫu sẽ xóa ${total} định mức riêng đã đặt. Vẫn lưu?`,
              );
            }
            tx.delete(staffQuotaOverrides).where(overrides).run();
          }
          tx.update(staff).set(values).where(eq(staff.id, staffId)).run();
          tx.delete(staffSubjects).where(eq(staffSubjects.staffId, staffId)).run();
        }
        const unique = [...new Set(subjectIds)];
        if (unique.length) {
          const person = staffId;
          tx.insert(staffSubjects)
            .values(unique.map((subjectId) => ({ staffId: person, subjectId })))
            .run();
        }
        return { id: staffId };
      });
    },
    { foreignKey: "Tổ hoặc môn đã chọn không còn tồn tại. Hãy tải lại trang." },
  );
}

export async function addDuty(input: unknown): Promise<ActionResult> {
  return runAction(
    async () => {
      await requireAdmin();
      const { staffId, semesterId, dutyTypeId, classId, confirmed } = addDutySchema.parse(input);
      write(getDb(), (tx) => {
        const term = assertActiveTeacher(tx, staffId, semesterId);
        const type = tx.select().from(dutyTypes).where(eq(dutyTypes.id, dutyTypeId)).get();
        if (!type) throw new ActionError("Loại kiêm nhiệm không còn tồn tại.");

        if (type.isHomeroom) {
          const fail = (message: string): never => {
            throw new ActionError(message, { classId: message });
          };
          if (classId === null) fail("Nhiệm vụ chủ nhiệm cần chọn lớp.");
          const room = tx.select().from(classes).where(eq(classes.id, classId!)).get();
          if (!room || room.schoolYearId !== term.schoolYearId) {
            fail("Lớp không thuộc năm học của học kỳ này.");
          }
          const holder = tx
            .select({ code: staff.code, name: staff.fullName })
            .from(staffDuties)
            .innerJoin(staff, eq(staff.id, staffDuties.staffId))
            .where(
              and(eq(staffDuties.semesterId, semesterId), eq(staffDuties.classId, classId!)),
            )
            .get();
          if (holder) fail(`Lớp ${room!.name} đã có GVCN là ${holder.name} (${holder.code}).`);

          const own = tx
            .select({ name: classes.name, reduction: dutyTypes.reduction })
            .from(staffDuties)
            .innerJoin(dutyTypes, eq(dutyTypes.id, staffDuties.dutyTypeId))
            .innerJoin(classes, eq(classes.id, staffDuties.classId))
            .where(
              and(eq(staffDuties.staffId, staffId), eq(staffDuties.semesterId, semesterId)),
            )
            .all();
          if (own.length && !confirmed) {
            const total = sumPeriods([...own.map((duty) => duty.reduction), type.reduction]);
            throw confirmation(
              `Người này đang chủ nhiệm lớp ${own.map((duty) => duty.name).join(", ")}. Nhận thêm lớp ${room!.name} thì số tiết giảm chủ nhiệm cộng dồn thành ${formatPeriods(total)} tiết/tuần. Vẫn lưu?`,
            );
          }
        } else {
          if (classId !== null) throw new ActionError("Chỉ nhiệm vụ chủ nhiệm mới được gắn lớp.");
          const held = countRows(tx,
            staffDuties,
            and(
              eq(staffDuties.staffId, staffId),
              eq(staffDuties.semesterId, semesterId),
              eq(staffDuties.dutyTypeId, dutyTypeId),
            ),
          );
          if (held) throw new ActionError("Người này đã giữ nhiệm vụ đó trong học kỳ.");
        }
        tx.insert(staffDuties).values({ staffId, semesterId, dutyTypeId, classId }).run();
      });
      return undefined;
    },
    { unique: "Kiêm nhiệm này đã có người giữ. Hãy tải lại trang." },
  );
}

export async function removeDuty(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { id, staffId } = removeDutySchema.parse(input);
    write(getDb(), (tx) => {
      const where = and(eq(staffDuties.id, id), eq(staffDuties.staffId, staffId));
      if (countRows(tx, staffDuties, where) === 0) {
        throw new ActionError("Kiêm nhiệm này không còn tồn tại. Hãy tải lại trang.");
      }
      tx.delete(staffDuties).where(where).run();
    });
    return undefined;
  });
}

export async function saveQuota(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { staffId, semesterId, standardPeriods } = quotaSchema.parse(input);
    write(getDb(), (tx) => {
      assertActiveTeacher(tx, staffId, semesterId);
      if (standardPeriods === null) {
        tx.delete(staffQuotaOverrides)
          .where(
            and(
              eq(staffQuotaOverrides.staffId, staffId),
              eq(staffQuotaOverrides.semesterId, semesterId),
            ),
          )
          .run();
        return;
      }
      tx.insert(staffQuotaOverrides)
        .values({ staffId, semesterId, standardPeriods })
        .onConflictDoUpdate({
          target: [staffQuotaOverrides.staffId, staffQuotaOverrides.semesterId],
          set: { standardPeriods },
        })
        .run();
    });
    return undefined;
  });
}

export async function deactivateStaff(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    const actor = await requireAdmin();
    const { staffId } = staffIdSchema.parse(input);
    write(getDb(), (tx) => {
      findPerson(tx, staffId);
      assertCanDeactivateStaff(tx, actor, staffId);
      tx.update(staff).set({ active: false }).where(eq(staff.id, staffId)).run();
    });
    return undefined;
  });
}

export async function reactivateStaff(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { staffId } = staffIdSchema.parse(input);
    write(getDb(), (tx) => {
      findPerson(tx, staffId);
      tx.update(staff).set({ active: true }).where(eq(staff.id, staffId)).run();
    });
    return undefined;
  });
}

/** Chỉ xóa hồ sơ chưa phát sinh dữ liệu (môn dạy đăng ký thì xóa theo). */
export async function deleteStaff(input: unknown): Promise<ActionResult> {
  return runAction(async () => {
    await requireAdmin();
    const { staffId } = staffIdSchema.parse(input);
    write(getDb(), (tx) => {
      const person = findPerson(tx, staffId);
      const uses: Usage[] = [
        [countRows(tx, teachingAssignments, eq(teachingAssignments.staffId, staffId)), "phân công"],
        [countRows(tx, staffDuties, eq(staffDuties.staffId, staffId)), "kiêm nhiệm"],
        [countRows(tx, staffQuotaOverrides, eq(staffQuotaOverrides.staffId, staffId)), "định mức riêng"],
        [countRows(tx, boardingDuties, eq(boardingDuties.staffId, staffId)), "ca trực"],
        [countRows(tx, leaves, eq(leaves.staffId, staffId)), "lượt nghỉ"],
        [countRows(tx, substitutions, eq(substitutions.substituteStaffId, staffId)), "tiết dạy thay"],
        [countRows(tx, user, eq(user.staffId, staffId)), "tài khoản đăng nhập"],
      ];
      if (describeUsage(uses)) {
        throw new ActionError(
          `${person.fullName} đang có ${describeUsage(uses)}, không xóa được. Hãy ngừng hoạt động thay vì xóa.`,
        );
      }
      tx.delete(staff).where(eq(staff.id, staffId)).run();
    });
    return undefined;
  });
}
