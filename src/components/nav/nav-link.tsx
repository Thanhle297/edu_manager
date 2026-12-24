"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

type NavLinkProps = Omit<React.ComponentProps<typeof Link>, "href"> & { href: string };

/** Liên kết menu, đánh dấu `aria-current` khi đang ở trang đó hoặc trang con. */
export function NavLink({ href, className, ...props }: NavLinkProps) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? "bg-accent font-medium text-accent-foreground" : "hover:bg-muted",
        className,
      )}
      {...props}
    />
  );
}
