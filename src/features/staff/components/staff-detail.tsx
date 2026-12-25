"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatPeriods } from "@/domain";
import { TextField } from "@/components/text-field";
import {
  ActionForm,
  DeleteDialog,
  ReturnFocus,
  runWithToast,
  SelectField,
} from "@/components/form-kit";

import {
  addDuty,
  deactivateStaff,
  deleteStaff,
  reactivateStaff,
  removeDuty,
  saveQuota,
  saveStaff,
} from "../actions";
import type { StaffDetail, StaffFormOptions, StaffSemester } from "../queries";
import { addDutySchema, quotaSchema } from "../schemas";
import { StaffFields, useStaffForm } from "./staff-fields";

function InfoCard({ person, options }: { person: StaffDetail["person"]; options: StaffFormOptions }) {
  const form = useStaffForm(person);
  return (
    <Card role="region" aria-label="Thông tin">
      <CardHeader>
        <CardTitle>Thông tin</CardTitle>
      </CardHeader>
      <CardContent>
        <ActionForm form={form} action={saveStaff} success="Đã lưu thông tin.">
          <StaffFields form={form} options={options} />
        </ActionForm>
      </CardContent>
    </Card>
  );
}

function AddDutyForm({
  staffId,
  semesterId,
  semester,
}: {
  staffId: number;
  semesterId: number;
  semester: StaffSemester;
}) {
  const form = useForm({
    resolver: zodResolver(addDutySchema),
    defaultValues: {
      staffId,
      semesterId,
      // Chưa chọn: ô hiện chữ gợi ý, gửi đi thì bị báo lỗi.
      dutyTypeId: null as unknown as number,
      classId: null as number | null,
    },
  });
  const dutyTypeId = useWatch({ control: form.control, name: "dutyTypeId" });
  const homeroom = semester.dutyTypes.find((type) => type.id === dutyTypeId)?.isHomeroom ?? false;

  return (
    <ActionForm
      form={form}
      action={(values) => addDuty({ ...values, classId: homeroom ? values.classId : null })}
      success="Đã thêm kiêm nhiệm."
      submitLabel="Thêm kiêm nhiệm"
      onDone={() => form.reset()}
    >
      <SelectField
        control={form.control}
        name="dutyTypeId"
        label="Nhiệm vụ"
        numeric
        placeholder="Chọn nhiệm vụ"
        options={semester.dutyTypes.map((type) => ({ value: type.id, label: type.name }))}
      />
      {homeroom ? (
        <SelectField
          control={form.control}
          name="classId"
          label="Lớp chủ nhiệm"
          numeric
          placeholder="Chọn lớp"
          options={semester.classes.map((item) => ({
            value: item.id,
            label: item.homeroom ? `${item.name} (GVCN: ${item.homeroom})` : item.name,
          }))}
        />
      ) : null}
    </ActionForm>
  );
}

function QuotaForm({
  staffId,
  semesterId,
  override,
  standard,
}: {
  staffId: number;
  semesterId: number;
  override: number | null;
  standard: number;
}) {
  const form = useForm({
    resolver: zodResolver(quotaSchema),
    defaultValues: {
      staffId,
      semesterId,
      standardPeriods: override === null ? "" : formatPeriods(override),
    },
  });
  return (
    <ActionForm form={form} action={saveQuota} success="Đã lưu định mức." submitLabel="Lưu định mức">
      <TextField
        label="Định mức riêng (tiết/tuần)"
        inputMode="decimal"
        autoComplete="off"
        description={`Để trống là dùng mức chung của học kỳ: ${formatPeriods(standard)} tiết.`}
        error={form.formState.errors.standardPeriods?.message}
        registration={form.register("standardPeriods")}
      />
    </ActionForm>
  );
}

/** Ví dụ "vượt 68 tiết", cùng cách viết với `Workload.statusLabel`. */
function differenceLabel(difference: number): string {
  if (difference === 0) return "đủ tiết";
  return `${difference > 0 ? "vượt" : "thiếu"} ${formatPeriods(Math.abs(difference))} tiết`;
}

function SemesterCards({
  staffId,
  active,
  semesterId,
  semesterName,
  startDate,
  endDate,
  standard,
  semester,
}: {
  staffId: number;
  active: boolean;
  semesterId: number;
  semesterName: string;
  startDate: string;
  endDate: string;
  standard: number;
  semester: StaffSemester;
}) {
  const { workload, workloadDate } = semester;
  const periods = (value: number) => `${formatPeriods(value)} tiết`;
  const weekly = [
    ["Định mức", periods(workload.standardPeriods)],
    ["Giảm trừ", periods(workload.reductionPeriods)],
    ["Định mức sau giảm trừ", periods(workload.effectiveStandard)],
    ["Đang dạy", periods(workload.totalPeriods)],
    ["Kết quả", workload.statusLabel],
  ];
  const wholeSemester = [
    ["Tổng số tiết", periods(workload.semesterPeriods)],
    ["Kết quả", differenceLabel(workload.semesterDifference)],
  ];

  return (
    <div className="space-y-4">
      <Card role="region" aria-label="Kiêm nhiệm">
        <CardHeader>
          <CardTitle>Kiêm nhiệm, {semesterName}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {semester.duties.length === 0 ? (
            <p className="text-muted-foreground">Chưa có kiêm nhiệm.</p>
          ) : (
            <ul className="divide-y">
              {semester.duties.map((duty) => {
                const name = duty.className ? `${duty.name} ${duty.className}` : duty.name;
                return (
                  <li key={duty.id} className="flex items-center justify-between gap-2 py-2">
                    <span>
                      {name} (giảm {formatPeriods(duty.reduction)} tiết)
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Gỡ ${name}`}
                      onClick={() =>
                        runWithToast(
                          () => removeDuty({ id: duty.id, staffId }),
                          "Đã gỡ kiêm nhiệm.",
                        )
                      }
                    >
                      Gỡ
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {workload.warnings.map((warning) => (
            <p key={warning.code} role="status" className="text-amber-700">
              {warning.message}.
            </p>
          ))}
          {active ? (
            <AddDutyForm
              key={semesterId}
              staffId={staffId}
              semesterId={semesterId}
              semester={semester}
            />
          ) : null}
        </CardContent>
      </Card>
      <Card role="region" aria-label="Định mức tiết">
        <CardHeader>
          <CardTitle>Định mức tiết, {semesterName}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Figures title={`Mỗi tuần, tính tại ngày ${formatDate(workloadDate)}`} rows={weekly} />
          <Figures
            title={`Cả học kỳ, từ ${formatDate(startDate)} đến ${formatDate(endDate)}`}
            rows={wholeSemester}
          />
          {active ? (
            <QuotaForm
              key={`${semesterId}-${semester.override}`}
              staffId={staffId}
              semesterId={semesterId}
              override={semester.override}
              standard={standard}
            />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function Figures({ title, rows }: { title: string; rows: string[][] }) {
  return (
    <section>
      <h3 className="mb-1 text-muted-foreground">{title}</h3>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt>{label}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function StaffDetailView({
  detail,
  options,
  selected,
}: {
  detail: StaffDetail;
  options: StaffFormOptions;
  selected: {
    id: number;
    name: string;
    startDate: string;
    endDate: string;
    standardPeriods: number;
  } | null;
}) {
  const { person, semester, impact } = detail;
  const [dialog, setDialog] = useState<"deactivate" | "delete" | null>(null);
  const router = useRouter();
  const close = () => setDialog(null);

  return (
    <>
      <p className="no-print mb-2">
        <Link href="/nhan-su" className="text-primary underline">
          Về danh sách nhân sự
        </Link>
      </p>
      <PageHeader
        title={person.fullName}
        description={
          <>
            {person.code}{" "}
            {person.active ? (
              <Badge variant="secondary">Đang làm việc</Badge>
            ) : (
              <Badge variant="outline">Ngừng hoạt động</Badge>
            )}
          </>
        }
        actions={
          <>
            {person.active ? (
              <Button variant="outline" onClick={() => setDialog("deactivate")}>
                Ngừng hoạt động
              </Button>
            ) : (
              <Button
                onClick={() =>
                  runWithToast(
                    () => reactivateStaff({ staffId: person.id }),
                    "Đã kích hoạt lại.",
                  )
                }
              >
                Kích hoạt lại
              </Button>
            )}
            <Button variant="destructive" onClick={() => setDialog("delete")}>
              Xóa
            </Button>
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <InfoCard person={person} options={options} />
        {semester && selected ? (
          <SemesterCards
            staffId={person.id}
            active={person.active}
            semesterId={selected.id}
            semesterName={selected.name}
            startDate={selected.startDate}
            endDate={selected.endDate}
            standard={selected.standardPeriods}
            semester={semester}
          />
        ) : null}
      </div>

      {dialog === "deactivate" ? (
        <ReturnFocus>
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && close()}
          title={`Ngừng hoạt động ${person.fullName}?`}
          description={
            <>
              <span className="block">
                Học kỳ hiện tại đang có {impact.currentAssignments} phân công; sắp tới có{" "}
                {impact.upcomingDuties} ca trực. Các mục này không tự xóa, cần sắp xếp người khác.
              </span>
              {impact.homerooms.length ? (
                <span className="mt-2 block">
                  Đang chủ nhiệm lớp {impact.homerooms.join(", ")}, cần giao GVCN khác.
                </span>
              ) : null}
              <span className="mt-2 block font-medium">
                {impact.hasAccount
                  ? "Tài khoản đăng nhập của người này mất quyền truy cập ngay."
                  : "Người này chưa có tài khoản; nếu có, tài khoản sẽ mất quyền truy cập ngay."}
              </span>
            </>
          }
          confirmLabel="Ngừng hoạt động"
          destructive
          onConfirm={() =>
            runWithToast(() => deactivateStaff({ staffId: person.id }), "Đã ngừng hoạt động.")
          }
        />
        </ReturnFocus>
      ) : null}
      {dialog === "delete" ? (
        <DeleteDialog
          title={`Xóa ${person.fullName}?`}
          description="Chỉ xóa được hồ sơ chưa có dữ liệu. Người đã làm việc thì nên ngừng hoạt động."
          action={() => deleteStaff({ staffId: person.id })}
          success="Đã xóa nhân sự."
          onClose={close}
          onDeleted={() => router.push("/nhan-su")}
        />
      ) : null}
    </>
  );
}
