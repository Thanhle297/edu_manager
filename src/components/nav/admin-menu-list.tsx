import { ADMIN_MENU } from "./menu";
import { NavLink } from "./nav-link";

export function AdminMenuList({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Menu quản trị" className="flex flex-col gap-4">
      {ADMIN_MENU.map((group, index) => (
        <div key={group.label ?? index}>
          {group.label ? (
            <p className="mb-1 px-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {group.label}
            </p>
          ) : null}
          <ul className="flex flex-col gap-0.5">
            {group.items.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <NavLink
                  href={href}
                  onClick={onNavigate}
                  className="flex min-h-11 items-center gap-2.5 px-3 text-sm lg:min-h-9"
                >
                  <Icon aria-hidden className="size-4 shrink-0" />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
