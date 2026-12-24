"use client";

import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { lockAccount, unlockAccount } from "../actions";
import type { AccountRow, StaffOption } from "../queries";
import { USER_ROLE_LABELS } from "../schemas";
import {
  CreateAccountDialog,
  EditAccountDialog,
  IssuedPasswordDialog,
  ResetPasswordDialog,
  type IssuedPassword,
} from "./account-dialogs";

type OpenDialog =
  | { kind: "create" }
  | { kind: "edit" | "reset" | "lock" | "unlock"; account: AccountRow }
  | { kind: "issued"; issued: IssuedPassword }
  | null;

export function AccountManager({
  accounts,
  staffOptions,
  currentUserId,
  minPasswordLength,
}: {
  accounts: AccountRow[];
  staffOptions: StaffOption[];
  currentUserId: string;
  minPasswordLength: number;
}) {
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const close = () => setDialog(null);
  const onIssued = (issued: IssuedPassword) => setDialog({ kind: "issued", issued });

  async function toggleLock(account: AccountRow) {
    const action = account.banned ? unlockAccount : lockAccount;
    const result = await action({ userId: account.id });
    if (!result.ok) {
      toast.error(result.message);
      return false;
    }
    toast.success(account.banned ? "Đã mở khóa tài khoản." : "Đã khóa tài khoản.");
    return true;
  }

  const columns: DataTableColumn<AccountRow>[] = [
    {
      key: "name",
      header: "Họ tên và email",
      cell: (row) => (
        <>
          <p className="font-medium">{row.name}</p>
          <p className="text-muted-foreground">{row.email}</p>
        </>
      ),
      searchValue: (row) => `${row.name} ${row.email}`,
    },
    { key: "role", header: "Vai trò", cell: (row) => USER_ROLE_LABELS[row.role] },
    {
      key: "staff",
      header: "Nhân sự",
      cell: (row) => {
        if (row.staffId === null) return <span className="text-muted-foreground">Không gắn</span>;
        // Trùng tên tài khoản (trường hợp thường gặp) thì chỉ cần mã.
        return row.staffName === row.name ? row.staffCode : `${row.staffCode} - ${row.staffName}`;
      },
      searchValue: (row) => `${row.staffCode ?? ""} ${row.staffName ?? ""}`,
    },
    {
      key: "status",
      header: "Trạng thái",
      cell: (row) => {
        if (row.banned) return <Badge variant="destructive">Đã khóa</Badge>;
        if (row.staffActive === false) return <Badge variant="outline">Nhân sự đã nghỉ</Badge>;
        return <Badge variant="secondary">Đang dùng</Badge>;
      },
    },
    {
      key: "actions",
      header: <span className="sr-only">Thao tác</span>,
      className: "no-print text-right",
      cell: (row) => (
        <div className="flex justify-end gap-1">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Sửa ${row.email}`}
            onClick={() => setDialog({ kind: "edit", account: row })}
          >
            Sửa
          </Button>
          {row.id === currentUserId ? null : (
            <>
              <Button
                variant="outline"
                size="sm"
                aria-label={`Đặt lại mật khẩu ${row.email}`}
                onClick={() => setDialog({ kind: "reset", account: row })}
              >
                Đặt lại mật khẩu
              </Button>
              <Button
                variant={row.banned ? "outline" : "destructive"}
                size="sm"
                aria-label={`${row.banned ? "Mở khóa" : "Khóa"} ${row.email}`}
                onClick={() => setDialog({ kind: row.banned ? "unlock" : "lock", account: row })}
              >
                {row.banned ? "Mở khóa" : "Khóa"}
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Tài khoản"
        description="Tạo, khóa và đặt lại mật khẩu tài khoản đăng nhập."
        actions={<Button onClick={() => setDialog({ kind: "create" })}>Tạo tài khoản</Button>}
      />
      <DataTable
        columns={columns}
        data={accounts}
        getRowKey={(row) => row.id}
        searchPlaceholder="Tìm theo tên, email, mã nhân sự..."
        emptyMessage="Chưa có tài khoản nào."
      />

      {dialog?.kind === "create" ? (
        <CreateAccountDialog
          staffOptions={staffOptions}
          minLength={minPasswordLength}
          onClose={close}
          onIssued={onIssued}
        />
      ) : null}
      {dialog?.kind === "edit" ? (
        <EditAccountDialog account={dialog.account} staffOptions={staffOptions} onClose={close} />
      ) : null}
      {dialog?.kind === "reset" ? (
        <ResetPasswordDialog
          account={dialog.account}
          minLength={minPasswordLength}
          onClose={close}
          onIssued={onIssued}
        />
      ) : null}
      {dialog?.kind === "issued" ? (
        <IssuedPasswordDialog issued={dialog.issued} onClose={close} />
      ) : null}
      {dialog?.kind === "lock" || dialog?.kind === "unlock" ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && close()}
          title={dialog.kind === "lock" ? "Khóa tài khoản?" : "Mở khóa tài khoản?"}
          description={
            dialog.kind === "lock"
              ? `${dialog.account.email} bị đăng xuất ngay và không đăng nhập được cho tới khi mở khóa.`
              : `${dialog.account.email} đăng nhập lại được.`
          }
          confirmLabel={dialog.kind === "lock" ? "Khóa tài khoản" : "Mở khóa"}
          destructive={dialog.kind === "lock"}
          onConfirm={() => toggleLock(dialog.account)}
        />
      ) : null}
    </>
  );
}
