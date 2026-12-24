"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { matchesSearch } from "@/lib/text";

export type DataTableColumn<T> = {
  key: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  /** Chuỗi dùng để tìm kiếm; cột không khai báo thì không được tìm. */
  searchValue?: (row: T) => string;
  className?: string;
};

type DataTableProps<T> = {
  // `columns` chứa hàm nên phải khai báo trong Client Component.
  columns: DataTableColumn<T>[];
  data: T[];
  getRowKey: (row: T) => string | number;
  searchPlaceholder?: string;
  emptyMessage?: string;
};

export function DataTable<T>({
  columns,
  data,
  getRowKey,
  searchPlaceholder = "Tìm kiếm...",
  emptyMessage = "Chưa có dữ liệu.",
}: DataTableProps<T>) {
  const [query, setQuery] = useState("");
  const searchable = columns.some((column) => column.searchValue);
  const rows =
    searchable && query.trim()
      ? data.filter((row) =>
          columns.some((column) => matchesSearch(column.searchValue?.(row) ?? "", query)),
        )
      : data;

  return (
    <div className="space-y-3">
      {searchable ? (
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="no-print max-w-sm"
        />
      ) : null}
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <TableHead key={column.key} className={column.className}>
                  {column.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length}
                  className="h-24 text-center text-muted-foreground"
                >
                  {data.length === 0 ? emptyMessage : "Không tìm thấy kết quả phù hợp."}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={getRowKey(row)}>
                  {columns.map((column) => (
                    <TableCell key={column.key} className={column.className}>
                      {column.cell(row)}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
