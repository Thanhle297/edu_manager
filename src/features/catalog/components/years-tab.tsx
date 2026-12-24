"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate, formatPeriods } from "@/domain";
import { TextField } from "@/features/auth/components/text-field";

import {
  copyFromPreviousYear,
  createSchoolYear,
  deleteSchoolYear,
  setCurrentSemester,
  updateSchoolYear,
  updateSemester,
} from "../actions";
import type { SchoolYearRow, SemesterRow } from "../queries";
import { createYearSchema, semesterSchema, updateYearSchema } from "../schemas";
import { DeleteDialog, FormDialog, ReturnFocus, runWithToast } from "./form-kit";

function CreateYearForm({ onClose }: { onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(createYearSchema),
    defaultValues: {
      name: "",
      startDate: "",
      endDate: "",
      firstEndDate: "",
      secondStartDate: "",
    },
  });
  const { errors } = form.formState;
  const dates = [
    ["startDate", "Ngày bắt đầu năm học"],
    ["firstEndDate", "Ngày kết thúc học kỳ 1"],
    ["secondStartDate", "Ngày bắt đầu học kỳ 2"],
    ["endDate", "Ngày kết thúc năm học"],
  ] as const;
  return (
    <FormDialog
      title="Thêm năm học"
      description="Tạo kèm học kỳ 1 (18 tuần) và học kỳ 2 (17 tuần), định mức 20 tiết/tuần."
      form={form}
      action={createSchoolYear}
      success="Đã tạo năm học."
      onClose={onClose}
    >
      <TextField
        label="Tên năm học"
        placeholder="2027-2028"
        autoComplete="off"
        error={errors.name?.message}
        registration={form.register("name")}
      />
      {dates.map(([name, label]) => (
        <TextField
          key={name}
          label={label}
          type="date"
          error={errors[name]?.message}
          registration={form.register(name)}
        />
      ))}
    </FormDialog>
  );
}

function EditYearForm({ year, onClose }: { year: SchoolYearRow; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(updateYearSchema),
    defaultValues: {
      id: year.id,
      name: year.name,
      startDate: year.startDate,
      endDate: year.endDate,
    },
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      title="Sửa năm học"
      form={form}
      action={updateSchoolYear}
      success="Đã lưu năm học."
      onClose={onClose}
    >
      <TextField
        label="Tên năm học"
        autoComplete="off"
        error={errors.name?.message}
        registration={form.register("name")}
      />
      <TextField
        label="Ngày bắt đầu"
        type="date"
        error={errors.startDate?.message}
        registration={form.register("startDate")}
      />
      <TextField
        label="Ngày kết thúc"
        type="date"
        error={errors.endDate?.message}
        registration={form.register("endDate")}
      />
    </FormDialog>
  );
}

function SemesterForm({ term, onClose }: { term: SemesterRow; onClose: () => void }) {
  const form = useForm({
    resolver: zodResolver(semesterSchema),
    defaultValues: {
      id: term.id,
      startDate: term.startDate,
      endDate: term.endDate,
      weeks: term.weeks,
      standardPeriods: formatPeriods(term.standardPeriods),
    },
  });
  const { errors } = form.formState;
  return (
    <FormDialog
      title={`Sửa học kỳ ${term.number}`}
      form={form}
      action={updateSemester}
      success="Đã lưu học kỳ."
      onClose={onClose}
    >
      <TextField
        label="Ngày bắt đầu"
        type="date"
        error={errors.startDate?.message}
        registration={form.register("startDate")}
      />
      <TextField
        label="Ngày kết thúc"
        type="date"
        error={errors.endDate?.message}
        registration={form.register("endDate")}
      />
      <TextField
        label="Số tuần"
        inputMode="numeric"
        error={errors.weeks?.message}
        registration={form.register("weeks")}
      />
      <TextField
        label="Định mức tiết/tuần"
        inputMode="decimal"
        error={errors.standardPeriods?.message}
        registration={form.register("standardPeriods")}
      />
    </FormDialog>
  );
}

type Open =
  | { kind: "create" }
  | { kind: "edit" | "delete" | "copy"; year: SchoolYearRow }
  | { kind: "term"; term: SemesterRow }
  | null;

export function YearsTab({ years }: { years: SchoolYearRow[] }) {
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);

  /** Danh sách xếp mới nhất trước nên năm liền trước là phần tử kế tiếp. */
  const previousOf = (year: SchoolYearRow) => years[years.indexOf(year) + 1];

  return (
    <div className="space-y-4">
      <Button onClick={() => setOpen({ kind: "create" })}>Thêm năm học</Button>
      {years.length === 0 ? (
        <p className="text-muted-foreground">Chưa có năm học. Hãy thêm năm học đầu tiên.</p>
      ) : null}
      {years.map((year) => (
        <Card key={year.id} role="region" aria-label={`Năm học ${year.name}`}>
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Năm học {year.name}</CardTitle>
              <p className="text-muted-foreground">
                {formatDate(year.startDate)} - {formatDate(year.endDate)}
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              <Button variant="outline" size="sm" onClick={() => setOpen({ kind: "edit", year })}>
                Sửa năm học
              </Button>
              {previousOf(year) ? (
                <Button variant="outline" size="sm" onClick={() => setOpen({ kind: "copy", year })}>
                  Chép lớp và chương trình từ năm trước
                </Button>
              ) : null}
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setOpen({ kind: "delete", year })}
              >
                Xóa năm học
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Học kỳ</TableHead>
                  <TableHead>Thời gian</TableHead>
                  <TableHead>Số tuần</TableHead>
                  <TableHead>Định mức</TableHead>
                  <TableHead>
                    <span className="sr-only">Thao tác</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {year.semesters.map((term) => (
                  <TableRow key={term.id}>
                    <TableCell>
                      Học kỳ {term.number}{" "}
                      {term.isCurrent ? <Badge variant="secondary">Hiện tại</Badge> : null}
                    </TableCell>
                    <TableCell>
                      {formatDate(term.startDate)} - {formatDate(term.endDate)}
                    </TableCell>
                    <TableCell>{term.weeks}</TableCell>
                    <TableCell>{formatPeriods(term.standardPeriods)}</TableCell>
                    <TableCell className="space-x-1 text-right">
                      {term.isCurrent ? null : (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Đặt học kỳ ${term.number} năm ${year.name} làm hiện tại`}
                          onClick={() =>
                            runWithToast(
                              () => setCurrentSemester({ id: term.id }),
                              "Đã đổi học kỳ hiện tại.",
                            )
                          }
                        >
                          Đặt làm hiện tại
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Sửa học kỳ ${term.number} năm ${year.name}`}
                        onClick={() => setOpen({ kind: "term", term })}
                      >
                        Sửa
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}

      {open?.kind === "create" ? <CreateYearForm onClose={close} /> : null}
      {open?.kind === "edit" ? <EditYearForm year={open.year} onClose={close} /> : null}
      {open?.kind === "term" ? <SemesterForm term={open.term} onClose={close} /> : null}
      {open?.kind === "delete" ? (
        <DeleteDialog
          title={`Xóa năm học ${open.year.name}?`}
          description="Chỉ xóa được năm học chưa có lớp, chương trình hay dữ liệu học kỳ."
          action={() => deleteSchoolYear({ id: open.year.id })}
          success="Đã xóa năm học."
          onClose={close}
        />
      ) : null}
      {open?.kind === "copy" ? (
        <ReturnFocus>
        <ConfirmDialog
          open
          onOpenChange={(value) => !value && close()}
          title={`Chép sang năm học ${open.year.name}?`}
          description={`Chép lớp (giữ tên, khối, phòng) và chương trình từ năm học ${previousOf(open.year)?.name}. Mục đã có được giữ nguyên.`}
          confirmLabel="Chép"
          onConfirm={async () => {
            let message = "";
            const result = await copyFromPreviousYear({ id: open.year.id });
            if (result.ok) {
              const { data } = result;
              message = `Đã chép ${data.classes} lớp (bỏ qua ${data.skippedClasses}), ${data.curriculum} dòng chương trình (bỏ qua ${data.skippedCurriculum}).`;
            }
            return runWithToast(async () => result, message);
          }}
        />
        </ReturnFocus>
      ) : null}
    </div>
  );
}
