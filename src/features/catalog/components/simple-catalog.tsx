"use client";

/** Khung chung cho danh mục dạng bảng: nút thêm, sửa, xóa. */
import { useState } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/action";

import { DeleteDialog, RowActions } from "@/components/form-kit";

export function SimpleCatalog<T extends { id: number }>({
  rows,
  columns,
  noun,
  nameOf,
  remove,
  renderDelete,
  emptyMessage,
  renderForm,
}: {
  rows: T[];
  columns: DataTableColumn<T>[];
  /** Ví dụ "lớp", "môn". */
  noun: string;
  nameOf: (row: T) => string;
  emptyMessage?: string;
  renderForm: (row: T | null, onClose: () => void) => React.ReactNode;
} & (
  | { remove: (input: { id: number }) => Promise<ActionResult>; renderDelete?: undefined }
  /** Tự vẽ hộp xóa khi cần hơn một câu xác nhận. */
  | { remove?: undefined; renderDelete: (row: T, onClose: () => void) => React.ReactNode }
)) {
  const [editing, setEditing] = useState<T | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<T | null>(null);

  return (
    <div className="space-y-3">
      <Button onClick={() => setEditing(null)}>Thêm {noun}</Button>
      <DataTable
        data={rows}
        getRowKey={(row) => row.id}
        emptyMessage={emptyMessage}
        columns={[
          ...columns,
          {
            key: "actions",
            header: <span className="sr-only">Thao tác</span>,
            className: "no-print text-right",
            cell: (row) => (
              <RowActions
                name={`${noun} ${nameOf(row)}`}
                onEdit={() => setEditing(row)}
                onDelete={() => setDeleting(row)}
              />
            ),
          },
        ]}
      />
      {editing === undefined ? null : renderForm(editing, () => setEditing(undefined))}
      {deleting && renderDelete ? renderDelete(deleting, () => setDeleting(null)) : null}
      {deleting && remove ? (
        <DeleteDialog
          title={`Xóa ${noun} ${nameOf(deleting)}?`}
          description="Chỉ xóa được mục chưa dùng ở nơi nào."
          action={() => remove({ id: deleting.id })}
          success={`Đã xóa ${noun} ${nameOf(deleting)}.`}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </div>
  );
}
