"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useHydrated } from "@/features/auth/components/use-hydrated";
import { useReturnFocus } from "@/features/boarding-duty/components/use-return-focus";
import { addDays, formatDate, weekdayLabel } from "@/domain";
import type { ActionResult } from "@/lib/action";

import { deleteStudent, setStudentActive } from "../actions";
import type { StudentDetail } from "../queries";
import { GENDER_LABELS, type EnrollmentValues } from "../schemas";
import { EnrollmentDialog } from "./enrollment-dialog";
import { StudentDialog } from "./student-form";

export function StudentDetailView({ detail }: { detail: StudentDetail }) {
  const { student, enrollments, locations, today } = detail;
  const router = useRouter();
  const hydrated = useHydrated();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<"active" | "delete" | null>(null);
  const [enrollment, setEnrollment] = useState<EnrollmentValues | null>(null);
  const returnTo = useReturnFocus(editing || confirm !== null || enrollment !== null);
  const roomName = (id: number | null) => locations.find((room) => room.id === id)?.name ?? "";

  async function run(action: Promise<ActionResult>, message: string) {
    const result = await action;
    if (!result.ok) {
      toast.error(result.message);
      return false;
    }
    toast.success(message);
    return true;
  }

  const blank: EnrollmentValues = {
    id: null,
    studentId: student.id,
    fromDate: today,
    toDate: "",
    weekdays: [2, 3, 4, 5, 6],
    mealLocationId: null,
    sleepLocationId: null,
    dietNote: "",
  };

  const info = [
    ["Mã học sinh", student.code],
    ["Lớp", detail.className],
    ["Ngày sinh", student.birthDate ? formatDate(student.birthDate) : "Chưa có"],
    ["Giới tính", student.gender ? GENDER_LABELS[student.gender] : "Chưa rõ"],
    ["Điện thoại phụ huynh", student.parentPhone ?? "Chưa có"],
  ];

  return (
    <>
      <PageHeader
        title={student.fullName}
        description={
          <Link className="underline" href="/ban-tru/hoc-sinh">
            Về danh sách học sinh
          </Link>
        }
        actions={
          <>
            {student.active ? null : <Badge variant="outline">Đã nghỉ học</Badge>}
            <Button variant="outline" disabled={!hydrated} onClick={(event) => {
              returnTo(event.currentTarget);
              setEditing(true);
            }}>
              Sửa thông tin
            </Button>
            <Button variant="outline" disabled={!hydrated} onClick={(event) => {
              returnTo(event.currentTarget);
              setConfirm("active");
            }}>
              {student.active ? "Cho nghỉ học" : "Khôi phục"}
            </Button>
            {detail.hasAttendance ? null : (
              <Button variant="destructive" disabled={!hydrated} onClick={(event) => {
                returnTo(event.currentTarget);
                setConfirm("delete");
              }}>
                Xóa
              </Button>
            )}
          </>
        }
      />
      <dl className="mb-8 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        {info.map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <section className="space-y-3" aria-labelledby="lich-su">
        <div className="flex items-center justify-between gap-2">
          <h2 id="lich-su" className="text-lg font-semibold">
            Lịch sử đăng ký bán trú
          </h2>
          <Button disabled={!hydrated} onClick={(event) => {
              returnTo(event.currentTarget);
              setEnrollment(blank);
            }}>
            Thêm đăng ký
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Đăng ký mới chồng lên bản đang mở thì bản cũ tự kết thúc vào hôm trước ngày bắt đầu mới.
        </p>
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                {["Từ ngày", "Đến ngày", "Các thứ", "Phòng ăn", "Phòng ngủ", "Ăn kiêng"].map((title) => (
                  <TableHead key={title}>{title}</TableHead>
                ))}
                <TableHead>
                  <span className="sr-only">Thao tác</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {enrollments.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-20 text-center text-muted-foreground">
                    Chưa từng đăng ký bán trú.
                  </TableCell>
                </TableRow>
              ) : null}
              {enrollments.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>{formatDate(item.fromDate)}</TableCell>
                  <TableCell>{item.toDate ? formatDate(item.toDate) : "Chưa hạn"}</TableCell>
                  <TableCell className="whitespace-normal">
                    {item.weekdays.map(weekdayLabel).join(", ")}
                  </TableCell>
                  <TableCell>{roomName(item.mealLocationId)}</TableCell>
                  <TableCell>{roomName(item.sleepLocationId)}</TableCell>
                  <TableCell>{item.dietNote}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!hydrated}
                      aria-label={`Sửa đăng ký từ ${formatDate(item.fromDate)}`}
                      onClick={(event) => {
                        returnTo(event.currentTarget);
                        setEnrollment({
                          id: item.id,
                          studentId: student.id,
                          fromDate: item.fromDate,
                          toDate: item.toDate ?? "",
                          weekdays: item.weekdays,
                          mealLocationId: item.mealLocationId,
                          sleepLocationId: item.sleepLocationId,
                          dietNote: item.dietNote ?? "",
                        });
                      }}
                    >
                      Sửa
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      {editing ? (
        <StudentDialog
          classes={detail.classes}
          onClose={() => setEditing(false)}
          values={{
            id: student.id,
            code: student.code,
            fullName: student.fullName,
            birthDate: student.birthDate ?? "",
            gender: student.gender ?? "",
            classId: student.classId,
            parentPhone: student.parentPhone ?? "",
          }}
        />
      ) : null}
      {enrollment ? (
        <EnrollmentDialog detail={detail} values={enrollment} onClose={() => setEnrollment(null)} />
      ) : null}
      {confirm === "active" ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirm(null)}
          title={student.active ? "Cho nghỉ học?" : "Khôi phục học sinh?"}
          description={
            student.active
              ? `${student.fullName} sẽ không còn trong điểm danh và suất ăn từ hôm nay. Đăng ký bán trú đang hiệu lực kết thúc ngày ${formatDate(addDays(today, -1))}, đăng ký bắt đầu từ hôm nay trở đi bị xóa. Các ngày đã qua giữ nguyên. Khi khôi phục phải đăng ký bán trú lại.`
              : `${student.fullName} trở lại danh sách đang học. Muốn ở bán trú thì phải đăng ký lại.`
          }
          onConfirm={() =>
            run(setStudentActive({ id: student.id, active: !student.active }), "Đã cập nhật.")
          }
        />
      ) : null}
      {confirm === "delete" ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirm(null)}
          title="Xóa học sinh?"
          description={`Xóa hẳn ${student.fullName} cùng các đăng ký bán trú. Không hoàn tác được.`}
          confirmLabel="Xóa"
          destructive
          onConfirm={async () => {
            const ok = await run(deleteStudent({ id: student.id }), "Đã xóa.");
            if (ok) router.push("/ban-tru/hoc-sinh");
            return ok;
          }}
        />
      ) : null}
    </>
  );
}
