"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useOptimistic, useRef, useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ExportButton } from "@/components/export-button";
import { DeleteDialog, runWithToast } from "@/components/form-kit";
import { PageHeader } from "@/components/page-header";
import { PrintButton } from "@/components/print-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useHydrated } from "@/components/use-hydrated";
import { useReturnFocus } from "@/components/use-return-focus";
import { addDays, formatDate, isDateInRange, weekStart } from "@/domain";
import { cn } from "@/lib/utils";

import { deleteVersion } from "../actions";
import { draftDigest } from "../change";
import { withdrawVersion } from "../publish-actions";
import type { TimetableSheet, VersionRow } from "../queries";
import { VERSION_STATUS_LABELS } from "../schemas";
import { VIEW_MODES, viewHref, type TimetableViewState, type ViewMode } from "../view";
import { TimetableEditor } from "./timetable-editor";
import {
  CreateVersionDialog,
  DuplicateVersionDialog,
  EditVersionDialog,
  PublishDialog,
  type SemesterDates,
} from "./version-dialogs";

type Open = "create" | "duplicate" | "edit" | "delete" | "publish" | "withdraw" | null;

const tabStyle = (current: boolean) =>
  cn(
    "inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium outline-none md:min-h-8",
    "focus-visible:ring-3 focus-visible:ring-ring/50",
    current ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
  );

export function TimetableBoard({
  semester,
  versions,
  sheet,
  view: savedView,
  today,
}: {
  semester: SemesterDates & { name: string };
  versions: VersionRow[];
  /** Bản đang xem; `null` khi học kỳ chưa có bản nào. */
  sheet: TimetableSheet | null;
  view: TimetableViewState;
  today: string;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [open, setOpen] = useState<Open>(null);
  const returnTo = useReturnFocus(open !== null);
  const createButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const show = (next: Open, opener: HTMLElement) => {
    returnTo(opener);
    setOpen(next);
  };
  const close = () => setOpen(null);
  // Dữ liệu cả bản đã có sẵn nên đổi lớp, đổi chế độ xem hiện ngay, URL theo sau.
  const [view, showView] = useOptimistic(savedView);
  const [saving, startSaving] = useTransition();

  const version = sheet?.version;
  const row = versions.find((item) => item.id === version?.id);
  const draft = version?.status === "draft";

  // Bản đầu tiên của học kỳ áp dụng từ đầu học kỳ, các bản sau thường đổi vào thứ Hai tuần tới.
  const nextMonday = addDays(weekStart(today), 7);
  const defaultDate =
    versions.length > 0 && isDateInRange(nextMonday, semester.startDate, semester.endDate)
      ? nextMonday
      : semester.startDate;

  function changeView(next: TimetableViewState) {
    if (!version) return;
    startTransition(() => {
      showView(next);
      router.push(viewHref(version.id, next), { scroll: false });
    });
  }

  /** Công bố, thu hồi, xóa xong thì nút vừa bấm biến mất: tiêu điểm về tên của bản đang xem sau đó. */
  function returnToHeading(anyVersionLeft = true) {
    const target = anyVersionLeft ? heading.current : createButton.current;
    if (target) returnTo(target);
  }

  function openVersion(id: number, replace = false) {
    const href = viewHref(id, view);
    if (replace) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }

  const viewLink = (next: TimetableViewState, current: boolean, label: React.ReactNode) => (
    <Link
      href={viewHref(version!.id, next)}
      scroll={false}
      prefetch={false}
      aria-current={current ? "true" : undefined}
      className={tabStyle(current)}
      onNavigate={(event) => {
        event.preventDefault();
        changeView(next);
      }}
    >
      {label}
    </Link>
  );

  return (
    <div className="space-y-6">
      <div className="no-print">
        <PageHeader
          title="Thời khóa biểu"
          description={semester.name}
          actions={
            <Button
              ref={createButton}
              disabled={!hydrated}
              onClick={(event) => show("create", event.currentTarget)}
            >
              Tạo bản trống
            </Button>
          }
        />
      </div>

      {versions.length === 0 ? (
        <p className="text-muted-foreground">
          Học kỳ này chưa có bản thời khóa biểu nào. Hãy tạo một bản trống để bắt đầu xếp.
        </p>
      ) : (
        <section aria-label="Các bản thời khóa biểu" className="no-print rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tên bản</TableHead>
                <TableHead>Áp dụng từ</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead>Tiết còn thiếu</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {versions.map((item) => (
                <TableRow
                  key={item.id}
                  data-state={item.id === version?.id ? "selected" : undefined}
                >
                  <TableCell className="whitespace-normal">
                    <Link
                      href={viewHref(item.id, view)}
                      scroll={false}
                      aria-current={item.id === version?.id ? "true" : undefined}
                      className="font-medium text-primary underline-offset-4 hover:underline"
                    >
                      {item.name}
                    </Link>
                  </TableCell>
                  <TableCell>{formatDate(item.effectiveFrom)}</TableCell>
                  <TableCell>
                    <span className="flex flex-wrap gap-1">
                      <Badge variant={item.status === "draft" ? "outline" : "secondary"}>
                        {VERSION_STATUS_LABELS[item.status]}
                      </Badge>
                      {item.active ? <Badge>Đang áp dụng</Badge> : null}
                      {item.replaced ? <Badge variant="outline">Đã bị thay thế</Badge> : null}
                    </span>
                  </TableCell>
                  <TableCell>{item.missing === 0 ? "Đủ tiết" : `Thiếu ${item.missing}`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </section>
      )}

      {sheet && version && row ? (
        <section aria-label="Bản đang xem" className="space-y-4 print:space-y-2">
          <PrintTitle view={view} sheet={sheet} semesterName={semester.name} />
          <div className="no-print flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2
                ref={heading}
                tabIndex={-1}
                className="rounded-sm text-lg font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {version.name}
              </h2>
              <p className="text-sm text-muted-foreground">
                {draft ? "Bản nháp, dự kiến áp dụng từ " : "Áp dụng từ "}
                {formatDate(version.effectiveFrom)}
                {draft ? "" : ". Bản đã công bố chỉ xem được, muốn sửa thì nhân bản."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {draft ? (
                <>
                  <Button
                    disabled={!hydrated}
                    onClick={(event) => show("publish", event.currentTarget)}
                  >
                    Công bố
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!hydrated}
                    onClick={(event) => show("edit", event.currentTarget)}
                  >
                    Sửa tên, ngày
                  </Button>
                </>
              ) : null}
              <Button
                variant="outline"
                disabled={!hydrated}
                onClick={(event) => show("duplicate", event.currentTarget)}
              >
                Nhân bản
              </Button>
              {!draft && version.effectiveFrom > today ? (
                <Button
                  variant="outline"
                  disabled={!hydrated}
                  onClick={(event) => show("withdraw", event.currentTarget)}
                >
                  Thu hồi công bố
                </Button>
              ) : null}
              <ExportButton
                href={`/api/export/thoi-khoa-bieu?versionId=${version.id}&view=${view.mode === "gv" ? "gv" : "lop"}`}
              />
              <PrintButton />
              {draft ? (
                <Button
                  variant="destructive"
                  disabled={!hydrated}
                  onClick={(event) => show("delete", event.currentTarget)}
                >
                  Xóa bản nháp
                </Button>
              ) : null}
            </div>
          </div>

          <nav aria-label="Chế độ xem" className="no-print flex flex-wrap gap-1.5">
            {(Object.keys(VIEW_MODES) as ViewMode[]).map((mode) => (
              <span key={mode}>
                {viewLink({ ...view, mode }, view.mode === mode, VIEW_MODES[mode])}
              </span>
            ))}
          </nav>

          {view.mode === "lop" ? (
            <nav aria-label="Chọn lớp" className="no-print flex flex-wrap gap-1.5">
              {sheet.classes.map((item) => (
                <span key={item.id}>
                  {viewLink(
                    { ...view, classId: item.id },
                    view.classId === item.id,
                    item.name,
                  )}
                </span>
              ))}
            </nav>
          ) : null}
          {view.mode === "gv" && view.staffId !== null ? (
            <div className="no-print">
              <Select
                value={String(view.staffId)}
                disabled={!hydrated}
                onValueChange={(value) => changeView({ ...view, staffId: Number(value) })}
              >
                <SelectTrigger aria-label="Chọn giáo viên" className="w-72 max-md:h-11">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {sheet.staff.map((person) => (
                    <SelectItem key={person.id} value={String(person.id)}>
                      {person.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {sheet.assignments.length === 0 ? (
            <p className="text-muted-foreground">
              Chưa có phân công giảng dạy nào áp dụng vào ngày {formatDate(version.effectiveFrom)}.{" "}
              <Link href="/phan-cong" className="font-medium text-primary underline">
                Vào Phân công
              </Link>{" "}
              để nhập trước khi xếp.
            </p>
          ) : (
            // Đổi bản thì bỏ lựa chọn và các bước hoàn tác của bản cũ.
            <TimetableEditor
              key={version.id}
              sheet={sheet}
              view={view}
              saving={saving}
              startSaving={startSaving}
              onViewChange={changeView}
            />
          )}
        </section>
      ) : null}

      {open === "create" ? (
        <CreateVersionDialog
          semester={semester}
          defaults={{ name: `Thời khóa biểu số ${versions.length + 1}`, effectiveFrom: defaultDate }}
          onClose={close}
          onCreated={openVersion}
        />
      ) : null}
      {open === "duplicate" && version ? (
        <DuplicateVersionDialog
          semester={semester}
          source={version}
          defaultDate={defaultDate}
          onClose={close}
          onCreated={openVersion}
        />
      ) : null}
      {open === "edit" && version ? (
        <EditVersionDialog semester={semester} version={version} onClose={close} />
      ) : null}
      {open === "delete" && version && sheet ? (
        <DeleteDialog
          title={`Xóa "${version.name}"?`}
          description={`Bản nháp này có ${sheet.slots.length} tiết đã xếp. Xóa rồi không lấy lại được.`}
          action={() =>
            deleteVersion({ id: version.id, expected: draftDigest(version, sheet.slots) })
          }
          success="Đã xóa bản nháp."
          onClose={close}
          onDeleted={() => {
            returnToHeading(versions.length > 1);
            router.replace("/thoi-khoa-bieu", { scroll: false });
          }}
        />
      ) : null}
      {open === "publish" && version && sheet ? (
        <PublishDialog
          version={version}
          digest={draftDigest(version, sheet.slots)}
          ready={!saving}
          onClose={close}
          onPublished={(id) => {
            returnToHeading();
            close();
            if (id !== version.id) openVersion(id, true);
          }}
        />
      ) : null}
      {open === "withdraw" && version ? (
        <ConfirmDialog
          open
          onOpenChange={(next) => !next && close()}
          title={`Thu hồi "${version.name}"?`}
          description="Bản này trở về bản nháp và giáo viên không còn thấy nữa."
          confirmLabel="Thu hồi"
          onConfirm={async () => {
            const done = await runWithToast(
              () => withdrawVersion({ id: version.id }),
              "Đã thu hồi về bản nháp.",
            );
            if (done) returnToHeading();
            return done;
          }}
        />
      ) : null}
    </div>
  );
}

/** Tiêu đề gọn của bản in, thay cho phần đầu trang và các nút. */
function PrintTitle({
  view,
  sheet,
  semesterName,
}: {
  view: TimetableViewState;
  sheet: TimetableSheet;
  semesterName: string;
}) {
  const { name, status, effectiveFrom } = sheet.version;
  let scope = "toàn trường";
  if (view.mode === "lop") {
    scope = `lớp ${sheet.classes.find((item) => item.id === view.classId)?.name ?? ""}`;
  } else if (view.mode === "gv") {
    scope = `giáo viên ${sheet.staff.find((item) => item.id === view.staffId)?.fullName ?? ""}`;
  }
  return (
    <div className="hidden leading-tight print:block">
      <p className="text-base font-semibold">Thời khóa biểu {scope}</p>
      <p>
        {status === "draft" ? "BẢN NHÁP. " : ""}
        {name}, áp dụng từ {formatDate(effectiveFrom)}. {semesterName}.
      </p>
    </div>
  );
}
