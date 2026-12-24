import type { Metadata } from "next";

import { AccountManager } from "@/features/auth/components/account-manager";
import { listAccounts, listUnlinkedStaff } from "@/features/auth/queries";
import { requireAdminPage } from "@/lib/page-guard";
import { MIN_PASSWORD_LENGTH } from "@/server/auth";

export const metadata: Metadata = { title: "Tài khoản" };

export default async function AccountsPage() {
  const { user } = await requireAdminPage();
  const [accounts, staffOptions] = await Promise.all([listAccounts(), listUnlinkedStaff()]);
  return (
    <AccountManager
      accounts={accounts}
      staffOptions={staffOptions}
      currentUserId={user.id}
      minPasswordLength={MIN_PASSWORD_LENGTH}
    />
  );
}
