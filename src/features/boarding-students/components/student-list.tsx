"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/features/auth/components/use-hydrated";
import { useReturnFocus } from "@/features/boarding-duty/components/use-return-focus";

import type { StudentList, StudentRow } from "../queries";
import { IMPORT_PATH } from "../schemas";
import { ImportDialog } from "./import-dialog";
import { NativeSelect } from "./native-select";
import { StudentDialog } from "./student-form";

export function StudentListView({ list }: { list: StudentList }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [classId, setClassId] = useState("");
  const [boarding, setBoarding] = useState("");
  const [state, setState] = useState("active");
  const [dialog, setDialog] = useState<"add" | "import" | null>(null);
  const returnTo = useReturnFocus(dialog !== null);

  const rows = list.students.filter(
    (row) =>
      (!classId || row.classId === Number(classId)) &&
      (!boarding || (boarding === "yes") === Boolean(row.boarding)) &&
      (!state || (state === "active") === row.active),
  );

  const columns: DataTableColumn<StudentRow>[] = [
    { key: "code", header: "Mã", cell: (row) => row.code, searchValue: (row) => row.code },
    {
      key: "name",
      header: "Họ tên",
      searchValue: (row) => row.fullName,
      cell: (row) => (
        <Link className="font-medium underline-offset-4 hover:underline" href={`/ban-tru/hoc-sinh/${row.id}`}>
          {row.fullName}
        </Link>
      ),
    },
    { key: "class", header: "Lớp", cell: (row) => row.className },
    {
      key: "boarding",
      header: "Bán trú",
      cell: (row) =>
        !row.active ? (
          <Badge variant="outline">Đã nghỉ học</Badge>
        ) : row.boarding ? (
          <Badge>Đang đăng ký</Badge>
        ) : (
          <span className="text-muted-foreground">Không</span>
        ),
    },
    { key: "meal", header: "Phòng ăn", cell: (row) => row.boarding?.mealRoom ?? "" },
    { key: "sleep", header: "Phòng ngủ", cell: (row) => row.boarding?.sleepRoom ?? "" },
    { key: "diet", header: "Ăn kiêng", cell: (row) => row.boarding?.dietNote ?? "" },
  ];

  return (
    <>
      <PageHeader
        title="Học sinh bán trú"
        description={`${rows.length} học sinh`}
        actions={
          <>
            <Button variant="outline" asChild>
              <a href={IMPORT_PATH} download>
                Tải file mẫu
              </a>
            </Button>
            <Button variant="outline" disabled={!hydrated} onClick={(event) => {
                returnTo(event.currentTarget);
                setDialog("import");
              }}>
              Nhập từ Excel
            </Button>
            <Button disabled={!hydrated || list.classes.length === 0} onClick={(event) => {
                returnTo(event.currentTarget);
                setDialog("add");
              }}>
              Thêm học sinh
            </Button>
          </>
        }
      />
      {list.warnings.length > 0 ? (
        <ul role="alert" className="mb-4 rounded-lg border border-amber-500 p-3 text-sm text-amber-800">
          {list.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      <div className="no-print mb-3 grid gap-2 sm:max-w-2xl sm:grid-cols-3">
        <NativeSelect disabled={!hydrated} aria-label="Lọc theo lớp" value={classId} onChange={(e) => setClassId(e.target.value)}>
          <option value="">Mọi lớp</option>
          {list.classes.map((item) => (
            <option key={item.id} value={item.id}>
              Lớp {item.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect disabled={!hydrated} aria-label="Lọc theo đăng ký bán trú" value={boarding} onChange={(e) => setBoarding(e.target.value)}>
          <option value="">Mọi đăng ký</option>
          <option value="yes">Đang đăng ký bán trú</option>
          <option value="no">Không đăng ký</option>
        </NativeSelect>
        <NativeSelect disabled={!hydrated} aria-label="Lọc theo tình trạng" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="active">Đang học</option>
          <option value="inactive">Đã nghỉ học</option>
          <option value="">Tất cả</option>
        </NativeSelect>
      </div>
      <DataTable
        columns={columns}
        data={rows}
        getRowKey={(row) => row.id}
        searchPlaceholder="Tìm theo tên hoặc mã"
        emptyMessage="Không có học sinh nào."
      />
      {dialog === "add" ? (
        <StudentDialog
          values={null}
          classes={list.classes}
          onClose={() => setDialog(null)}
          onSaved={(id) => router.push(`/ban-tru/hoc-sinh/${id}`)}
        />
      ) : null}
      {dialog === "import" ? <ImportDialog today={list.today} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
