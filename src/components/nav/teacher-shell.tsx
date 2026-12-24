import Link from "next/link";

import { Button } from "@/components/ui/button";

import { TEACHER_MENU } from "./menu";
import { NavLink } from "./nav-link";
import { SignOutButton } from "./sign-out-button";

export function TeacherShell({
  userName,
  isAdmin,
  children,
}: {
  userName: string;
  isAdmin: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="no-print flex items-center gap-2 border-b px-3 py-2 sm:px-6">
        <p className="min-w-0 flex-1 truncate font-medium text-primary">{userName}</p>
        {isAdmin ? (
          <Button asChild variant="ghost" className="h-11 md:h-9">
            <Link href="/tong-quan">Quản trị</Link>
          </Button>
        ) : null}
        <SignOutButton compact />
      </header>
      {/* Điện thoại: thanh dưới cố định. Màn hình rộng: thanh ngang dưới đầu trang. */}
      <nav
        aria-label="Menu giáo viên"
        className="no-print fixed inset-x-0 bottom-0 z-40 border-t bg-background pb-[env(safe-area-inset-bottom)] md:static md:border-t-0 md:border-b md:px-4 md:py-1"
      >
        <ul className="grid grid-cols-3 gap-1 p-1 md:flex md:p-0">
          {TEACHER_MENU.map(({ href, label, icon: Icon }) => (
            <li key={href} className="min-w-0">
              <NavLink
                href={href}
                className="flex min-h-14 flex-col items-center justify-center gap-1 px-1 text-center text-xs md:min-h-10 md:flex-row md:gap-2 md:px-3 md:text-sm"
              >
                <Icon aria-hidden className="size-5 md:size-4" />
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <main className="mx-auto w-full max-w-5xl flex-1 p-4 pb-24 sm:p-6 sm:pb-24 md:pb-6">
        {children}
      </main>
    </div>
  );
}
