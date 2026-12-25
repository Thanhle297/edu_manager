"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/components/use-hydrated";
import { addDays, formatDate, weekdayLabel, weekdayOf, type AttendanceStatus } from "@/domain";
import { isSupportedDate } from "@/lib/dates-input";
import { cn } from "@/lib/utils";

import { saveAdminAttendance, saveStaffAttendance } from "../actions";
import { nextStatus } from "../attendance-rules";
import type { AttendanceBoardData, AttendanceStudent } from "../queries";
import { ATTENDANCE_LABELS } from "../schemas";
import { NativeSelect } from "./native-select";

type GroupBy = "class" | "meal" | "sleep";

const GROUPS: Record<GroupBy, (student: AttendanceStudent) => string> = {
  class: (student) => `Lớp ${student.className}`,
  meal: (student) => student.mealRoom ?? "Chưa xếp phòng ăn",
  sleep: (student) => student.sleepRoom ?? "Không ngủ lại",
};

const STYLES: Record<AttendanceStatus, string> = {
  present: "border-border",
  excused: "border-amber-500 bg-amber-50",
  unexcused: "border-destructive bg-destructive/10",
};

export function AttendanceBoard({
  board,
  role,
  basePath,
  emptyMessage,
}: {
  board: AttendanceBoardData;
  role: "admin" | "staff";
  basePath: string;
  emptyMessage: string;
}) {
  const { date, today, holiday, students, editable, allowed, lastSaved } = board;
  const router = useRouter();
  const hydrated = useHydrated();
  const [groupBy, setGroupBy] = useState<GroupBy>("class");
  const [edits, setEdits] = useState<Record<number, AttendanceStatus>>({});
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const advance = date > today;
  const [draft, setDraft] = useState(date);
  /** Đang gõ bằng bàn phím thì chờ Enter hoặc rời ô; chọn bằng lịch thì chuyển ngay. */
  const typing = useRef(false);
  const requested = useRef<string | null>(null);

  const statusOf = (student: AttendanceStudent): AttendanceStatus =>
    edits[student.id] ?? student.status ?? "present";
  // Hôm nay trở về trước lưu cả em chưa điểm danh; ngày sau chỉ lưu em bị đổi.
  const pending = students.filter((student) =>
    student.status === null
      ? !advance || statusOf(student) !== "present"
      : statusOf(student) !== student.status,
  );
  const dirty = Object.keys(edits).length > 0 && pending.length > 0;
  const absent = students.filter((student) => statusOf(student) !== "present").length;

  const groups = new Map<string, AttendanceStudent[]>();
  for (const student of students) {
    const key = GROUPS[groupBy](student);
    groups.set(key, [...(groups.get(key) ?? []), student]);
  }

  function go(next: string) {
    // Ngày gõ dở hoặc không đổi thì trả ô về ngày đang xem.
    if (!isSupportedDate(next) || next === date) {
      setDraft(date);
      return;
    }
    if (next === requested.current) return;
    if (dirty && !window.confirm("Bỏ các thay đổi chưa lưu?")) {
      setDraft(date);
      return;
    }
    requested.current = next;
    setDraft(next);
    router.push(`${basePath}?ngay=${next}`);
  }

  async function save() {
    setSaving(true);
    setConflicts([]);
    try {
      const action = role === "admin" ? saveAdminAttendance : saveStaffAttendance;
      const result = await action({
        date,
        items: pending.map((student) => ({
          studentId: student.id,
          status: statusOf(student),
          expected: student.version,
        })),
      });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      setEdits({});
      setConflicts(result.data.conflicts);
      toast.success(`Đã lưu ${result.data.saved} học sinh.`);
    } catch {
      toast.error("Không kết nối được tới máy chủ. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="no-print space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" className="h-11 md:h-9" disabled={!hydrated} onClick={() => go(addDays(date, -1))}>
          Hôm trước
        </Button>
        <Input
          type="date"
          aria-label="Ngày điểm danh"
          disabled={!hydrated}
          className="h-11 w-auto md:h-9"
          value={draft}
          onPointerDown={() => (typing.current = false)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              go(event.currentTarget.value);
            } else if (!event.altKey && /^(\d|ArrowUp|ArrowDown|Backspace|Delete)$/.test(event.key)) {
              typing.current = true;
            }
          }}
          onChange={(event) => {
            if (typing.current) setDraft(event.target.value);
            else go(event.target.value);
          }}
          onBlur={(event) => go(event.target.value)}
        />
        <Button variant="outline" className="h-11 md:h-9" disabled={!hydrated} onClick={() => go(addDays(date, 1))}>
          Hôm sau
        </Button>
        <NativeSelect
          aria-label="Nhóm theo"
          hidden={holiday !== null}
          disabled={!hydrated}
          className="w-auto"
          value={groupBy}
          onChange={(event) => setGroupBy(event.target.value as GroupBy)}
        >
          <option value="class">Nhóm theo lớp</option>
          <option value="meal">Nhóm theo phòng ăn</option>
          <option value="sleep">Nhóm theo phòng ngủ</option>
        </NativeSelect>
      </div>
      {holiday !== null ? (
        <p role="status" className="rounded-lg border p-4">
          <span className="block font-medium">
            {weekdayLabel(weekdayOf(date))}, {formatDate(date)}
            {date === today ? " (hôm nay)" : ""}: trường nghỉ ({holiday})
          </span>
          <span className="text-sm text-muted-foreground">Không điểm danh trong ngày nghỉ.</span>
        </p>
      ) : (
        <p className="text-sm">
          <span className="font-medium">
            {weekdayLabel(weekdayOf(date))}, {formatDate(date)}
          </span>
          {date === today ? " (hôm nay)" : ""}: {students.length} học sinh, vắng {absent}.
          {lastSaved
            ? ` Lưu lần cuối: ${lastSaved.by}${lastSaved.at ? `, ${lastSaved.at}` : ""}.`
            : students.length > 0
              ? " Chưa ai lưu."
              : ""}
        </p>
      )}
      {advance && editable ? (
        <p className="text-sm text-amber-700">Ngày chưa đến: chỉ báo vắng trước (có phép).</p>
      ) : null}
      {!editable && holiday === null ? (
        <p className="text-sm text-muted-foreground">Ngày đã qua: chỉ Ban giám hiệu sửa được.</p>
      ) : null}
      {conflicts.length > 0 ? (
        <div role="alert" className="rounded-lg border border-destructive p-3 text-sm">
          <p className="font-medium">
            Không ghi đè {conflicts.length} em vì người khác đã sửa sau lúc bạn tải trang. Danh sách
            bên dưới đã cập nhật, hãy kiểm tra lại:
          </p>
          <ul>
            {conflicts.map((conflict) => (
              <li key={conflict}>{conflict}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {students.length === 0 && holiday === null ? (
        <p role="status" className="rounded-lg border p-4 text-muted-foreground">
          {emptyMessage}
        </p>
      ) : null}
      {[...groups].sort(([a], [b]) => a.localeCompare(b, "vi")).map(([title, members]) => (
        <section key={title} aria-label={title} className="space-y-2">
          <h2 className="font-semibold">
            {title} ({members.length})
          </h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {members.map((student) => {
              const status = statusOf(student);
              return (
                <li key={student.id} className="min-w-0">
                  <button
                    type="button"
                    data-student-id={student.id}
                    disabled={!hydrated || !editable || saving}
                    onClick={() =>
                      setEdits((old) => ({ ...old, [student.id]: nextStatus(status, allowed) }))
                    }
                    className={cn(
                      "flex min-h-14 w-full items-center justify-between gap-3 rounded-lg border p-2 text-left",
                      STYLES[status],
                    )}
                  >
                    <span className="min-w-0 break-words">
                      <span className="block font-medium">{student.fullName}</span>
                      <span className="block text-xs text-muted-foreground">
                        {[student.className, groupBy === "sleep" ? student.sleepRoom : student.mealRoom]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {student.dietNote ? (
                        <span className="block text-xs font-medium text-destructive">
                          Ăn kiêng: {student.dietNote}
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-right text-sm font-medium">
                      {ATTENDANCE_LABELS[status]}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {editable && students.length > 0 ? (
        // Trên trang GV ở điện thoại, thanh nút nằm ngay trên menu dưới.
        <div
          className={cn(
            "sticky flex gap-2 border-t bg-background py-2",
            role === "staff" ? "bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0" : "bottom-0",
          )}
        >
          <Button
            variant="outline"
            className="h-11 flex-1 sm:flex-none"
            disabled={!hydrated || saving}
            onClick={() => setEdits(Object.fromEntries(students.map((s) => [s.id, "present" as const])))}
          >
            Tất cả có mặt
          </Button>
          <Button
            className="h-11 flex-1 sm:flex-none"
            disabled={!hydrated || saving || pending.length === 0}
            onClick={save}
          >
            {saving ? "Đang lưu..." : "Lưu điểm danh"}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
