import { CalendarDaysIcon, KeyRoundIcon } from "lucide-react";

import { AdminMenuList } from "./admin-menu-list";
import { AdminMobileMenu } from "./admin-mobile-menu";
import { NavLink } from "./nav-link";
import { SemesterSelect } from "./semester-select";
import { SignOutButton } from "./sign-out-button";

const footerLink = "flex min-h-11 items-center gap-2.5 px-3 text-sm lg:min-h-9";

export function AdminShell({
  userName,
  hasStaff,
  semesters,
  selectedSemesterId,
  children,
}: {
  userName: string;
  /** Có hồ sơ nhân sự (ví dụ phó hiệu trưởng có dạy) thì xem được lịch của mình. */
  hasStaff: boolean;
  semesters: { id: number; name: string }[];
  selectedSemesterId: number | null;
  children: React.ReactNode;
}) {
  const personalLinks = (
    <>
      {hasStaff ? (
        <NavLink href="/lich-cua-toi" className={footerLink}>
          <CalendarDaysIcon aria-hidden className="size-4" />
          Lịch của tôi
        </NavLink>
      ) : null}
      <NavLink href="/doi-mat-khau" className={footerLink}>
        <KeyRoundIcon aria-hidden className="size-4" />
        Đổi mật khẩu
      </NavLink>
    </>
  );

  return (
    <div className="flex flex-1">
      <aside className="no-print sticky top-0 hidden h-dvh w-60 shrink-0 flex-col overflow-y-auto border-r bg-sidebar p-3 lg:flex">
        <p className="mb-4 px-3 pt-1 font-semibold text-primary">Phân công và bán trú</p>
        <AdminMenuList />
        <div className="mt-auto border-t pt-2">{personalLinks}</div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print flex items-center gap-2 border-b px-3 py-2 sm:px-6">
          <AdminMobileMenu footer={personalLinks} />
          <div className="min-w-0 flex-1">
            <SemesterSelect semesters={semesters} selectedId={selectedSemesterId} />
          </div>
          <span className="hidden truncate text-sm text-muted-foreground md:block">{userName}</span>
          <SignOutButton compact />
        </header>
        <main className="w-full flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
