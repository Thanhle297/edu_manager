"use client";

import { useId, useState } from "react";

import { CheckboxField } from "@/components/form-kit";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { addDays, formatPeriods } from "@/domain";

import { replaceTeacher, type ReplaceResult } from "../actions";
import { rangeLabel, seenOf, type AssignmentRow } from "../board";
import type { AssignmentBoard } from "../queries";
import { FormShell, useAsking } from "./asking";
import { teacherChoices, TeacherSelect } from "./teacher-select";

interface Values {
  semesterId: number;
  date: string;
  changes: { assignmentId: number; staffId: number; seen: ReturnType<typeof seenOf> }[];
}

/**
 * Đổi giáo viên từ một ngày cho các phân công `rows` của cùng một người. Một dòng thì là đổi một phân
 * công; nhiều dòng thì mỗi lớp chọn một người mới hoặc giữ nguyên.
 */
export function ReplaceDialog({
  board,
  rows,
  onDone,
  onClose,
}: {
  board: AssignmentBoard;
  rows: AssignmentRow[];
  onDone: (result: ReplaceResult) => void;
  onClose: () => void;
}) {
  // Giữ danh sách lúc mở: trang được làm mới giữa chừng thì máy chủ vẫn phát hiện ra.
  const [list] = useState(rows);
  const many = list.length > 1;
  const old = board.teachers.find((teacher) => teacher.id === list[0].staffId);
  const lessonOf = (row: AssignmentRow) =>
    `${board.subjects.find((item) => item.id === row.subjectId)?.name} lớp ${board.classes.find((item) => item.id === row.classId)?.name}`;
  // Ngày đang xem, nhưng phải sau ngày bắt đầu của phân công.
  const [date, setDate] = useState(() => {
    const start = list[0].fromDate ?? board.semester.startDate;
    return board.date > start ? board.date : addDays(start, 1);
  });
  const [showAll, setShowAll] = useState(false);
  const dateId = useId();
  const [chosen, setChosen] = useState<Record<number, number | null>>({});

  const { submit, failure, saving, dialog } = useAsking<Values, ReplaceResult>(
    replaceTeacher,
    onDone,
    "Đổi giáo viên",
  );

  return (
    <>
      <FormShell
        wide={many}
        title={
          many
            ? `Đổi giáo viên từ ngày: các lớp của ${old?.fullName}`
            : `Đổi giáo viên từ ngày: ${lessonOf(list[0])}`
        }
        description={`Phân công của ${old?.fullName} đóng vào hôm trước ngày đổi, người mới dạy từ ngày đổi với cùng số tiết. Người mới đang dạy cùng lớp-môn thì được cộng thêm tiết.`}
        failure={failure?.message ?? null}
        saving={saving}
        submitLabel="Tiếp tục"
        onSubmit={(event) => {
          event.preventDefault();
          void submit({
            semesterId: board.semester.id,
            date,
            changes: list.flatMap((row) => {
              const staffId = chosen[row.id];
              return staffId ? [{ assignmentId: row.id, staffId, seen: seenOf(row) }] : [];
            }),
          });
        }}
        onClose={onClose}
      >
        <Field>
          <FieldLabel htmlFor={dateId}>Đổi từ ngày</FieldLabel>
          <Input
            id={dateId}
            type="date"
            className="h-11 md:h-9"
            min={board.semester.startDate}
            max={board.semester.endDate}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </Field>
        <CheckboxField label="Hiện mọi giáo viên" checked={showAll} onChange={setShowAll} />
        {list.map((row) => (
          <TeacherSelect
            key={row.id}
            label={
              many
                ? `${lessonOf(row)} (${formatPeriods(row.periodsPerWeek)} tiết, ${rangeLabel(row).toLowerCase()})`
                : "Giáo viên mới"
            }
            teachers={teacherChoices(board.teachers, {
              subjectId: row.subjectId,
              showAll,
              keep: chosen[row.id] ?? undefined,
              exclude: row.staffId,
            })}
            value={chosen[row.id] ?? null}
            onChange={(value) => setChosen((current) => ({ ...current, [row.id]: value }))}
            noneLabel={many ? "Không đổi" : undefined}
          />
        ))}
      </FormShell>
      {dialog}
    </>
  );
}
