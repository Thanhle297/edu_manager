import {
  ArrowLeftRightIcon,
  BookOpenIcon,
  CalendarDaysIcon,
  ClipboardCheckIcon,
  ClipboardListIcon,
  CoinsIcon,
  GraduationCapIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  Settings2Icon,
  ShieldCheckIcon,
  UsersIcon,
  UsersRoundIcon,
  type LucideIcon,
} from "lucide-react";

export interface MenuItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export interface MenuGroup {
  label?: string;
  items: MenuItem[];
}

export const ADMIN_MENU: MenuGroup[] = [
  { items: [{ href: "/tong-quan", label: "Tổng quan", icon: LayoutDashboardIcon }] },
  {
    label: "Giảng dạy",
    items: [
      { href: "/phan-cong", label: "Phân công", icon: ClipboardListIcon },
      { href: "/thoi-khoa-bieu", label: "Thời khóa biểu", icon: CalendarDaysIcon },
      { href: "/day-thay", label: "Dạy thay", icon: ArrowLeftRightIcon },
    ],
  },
  {
    label: "Bán trú",
    items: [
      { href: "/ban-tru/truc", label: "Lịch trực", icon: ShieldCheckIcon },
      { href: "/ban-tru/cong-truc", label: "Công trực", icon: CoinsIcon },
      { href: "/ban-tru/hoc-sinh", label: "Học sinh", icon: GraduationCapIcon },
      { href: "/ban-tru/diem-danh", label: "Điểm danh", icon: ClipboardCheckIcon },
      { href: "/ban-tru/cau-hinh", label: "Cấu hình", icon: Settings2Icon },
    ],
  },
  {
    label: "Thiết lập",
    items: [
      { href: "/nhan-su", label: "Nhân sự", icon: UsersIcon },
      { href: "/danh-muc", label: "Danh mục", icon: BookOpenIcon },
      { href: "/tai-khoan", label: "Tài khoản", icon: UsersRoundIcon },
    ],
  },
];

export const TEACHER_MENU: MenuItem[] = [
  { href: "/lich-cua-toi", label: "Lịch của tôi", icon: CalendarDaysIcon },
  { href: "/diem-danh", label: "Điểm danh", icon: ClipboardCheckIcon },
  { href: "/doi-mat-khau", label: "Đổi mật khẩu", icon: KeyRoundIcon },
];
