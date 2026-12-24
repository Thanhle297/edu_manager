"use client";

import Link from "next/link";
import { useState } from "react";

import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FormDialog } from "@/features/catalog/components/form-kit";

import { saveStaff } from "../actions";
import type { StaffFormOptions, StaffRow } from "../queries";
import { STAFF_KIND_LABELS } from "../schemas";
import { StaffFields, useStaffForm } from "./staff-fields";

const ALL = "all";

function Filter({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: [value: string, label: string][];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map(([option, text]) => (
          <SelectItem key={option} value={option}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function CreateStaffDialog({
  options,
  onClose,
}: {
  options: StaffFormOptions;
  onClose: () => void;
}) {
  const form = useStaffForm(null);
  return (
    <FormDialog
      title="Thêm nhân sự"
      form={form}
      action={saveStaff}
      success="Đã thêm nhân sự."
      onClose={onClose}
    >
      <StaffFields form={form} options={options} />
    </FormDialog>
  );
}

export function StaffList({ rows, options }: { rows: StaffRow[]; options: StaffFormOptions }) {
  const [adding, setAdding] = useState(false);
  const [department, setDepartment] = useState(ALL);
  const [kind, setKind] = useState(ALL);
  const [status, setStatus] = useState("active");

  const visible = rows.filter(
    (row) =>
      (department === ALL || String(row.departmentId) === department) &&
      (kind === ALL || row.kind === kind) &&
      (status === ALL || row.active === (status === "active")),
  );

  return (
    <>
      <PageHeader
        title="Nhân sự"
        description="Giáo viên và bảo mẫu."
        actions={<Button onClick={() => setAdding(true)}>Thêm nhân sự</Button>}
      />
      <div className="no-print mb-3 flex flex-wrap gap-2">
        <Filter
          label="Lọc theo tổ"
          value={department}
          onChange={setDepartment}
          options={[
            [ALL, "Mọi tổ"],
            ...options.departments.map((item): [string, string] => [String(item.id), item.name]),
          ]}
        />
        <Filter
          label="Lọc theo loại"
          value={kind}
          onChange={setKind}
          options={[[ALL, "Mọi loại"], ...Object.entries(STAFF_KIND_LABELS)]}
        />
        <Filter
          label="Lọc theo trạng thái"
          value={status}
          onChange={setStatus}
          options={[
            ["active", "Đang làm việc"],
            ["inactive", "Ngừng hoạt động"],
            [ALL, "Mọi trạng thái"],
          ]}
        />
      </div>
      <DataTable
        data={visible}
        getRowKey={(row) => row.id}
        searchPlaceholder="Tìm theo mã, họ tên..."
        emptyMessage="Không có nhân sự nào khớp bộ lọc."
        columns={[
          { key: "code", header: "Mã", cell: (row) => row.code, searchValue: (row) => row.code },
          {
            key: "name",
            header: "Họ tên",
            className: "min-w-32 whitespace-normal",
            cell: (row) => (
              <Link href={`/nhan-su/${row.id}`} className="font-medium text-primary underline">
                {row.fullName}
              </Link>
            ),
            searchValue: (row) => row.fullName,
          },
          { key: "kind", header: "Loại", cell: (row) => STAFF_KIND_LABELS[row.kind] },
          { key: "department", className: "whitespace-normal", header: "Tổ", cell: (row) => row.departmentName ?? "-" },
          { key: "subjects", className: "whitespace-normal", header: "Môn dạy", cell: (row) => row.subjects.join(", ") || "-" },
          {
            key: "status",
            header: "Trạng thái",
            cell: (row) =>
              row.active ? (
                <Badge variant="secondary">Đang làm việc</Badge>
              ) : (
                <Badge variant="outline">Ngừng hoạt động</Badge>
              ),
          },
        ]}
      />
      {adding ? <CreateStaffDialog options={options} onClose={() => setAdding(false)} /> : null}
    </>
  );
}
