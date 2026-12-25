import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { addDays, formatDate, sessionLabel, weekdayLabel, weekdayOf } from "@/domain";
import { DUTY_STATUS_LABELS, formatVnd } from "@/features/boarding-duty/schemas";
import { cn } from "@/lib/utils";

import type { MySchedule, ScheduleDay, ScheduleEntry } from "../queries";
import { ScrollToToday } from "./scroll-to-today";

const shortDate = (date: string) => formatDate(date).slice(0, 5);

function OnLeave() {
  return <p className="text-sm font-medium text-destructive">Thầy/cô đang nghỉ giờ này</p>;
}

function Entry({ entry }: { entry: ScheduleEntry }) {
  return (
    <li className="flex gap-3 py-2">
      <div className="w-24 shrink-0 text-sm">
        <p className="font-medium tabular-nums">{entry.time ?? "Chưa có giờ"}</p>
        {entry.kind === "duty" ? null : (
          <p className="text-muted-foreground">
            Tiết {entry.period} {sessionLabel(entry.session)}
          </p>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-1 break-words">
        {entry.kind === "duty" ? (
          <>
            <p className="font-medium">{entry.shiftName}</p>
            <p className="text-sm text-muted-foreground">
              {entry.locationName} · {DUTY_STATUS_LABELS[entry.status]}
            </p>
            {entry.onLeave ? <OnLeave /> : null}
          </>
        ) : (
          <>
            <p className="font-medium">
              Lớp {entry.className} · {entry.subjectName}
            </p>
            {entry.kind === "cover" ? (
              <>
                <p className="text-sm">
                  <Badge>Dạy thay</Badge> thay {entry.absentName}
                </p>
                {entry.note ? <p className="text-sm text-muted-foreground">{entry.note}</p> : null}
                {entry.onLeave ? <OnLeave /> : null}
              </>
            ) : null}
            {entry.kind === "lesson" && (entry.onLeave || entry.substituteName) ? (
              <p className="text-sm">
                {entry.onLeave ? <Badge variant="destructive">Nghỉ</Badge> : null}{" "}
                {entry.substituteName ? `${entry.substituteName} dạy thay` : "Chưa có người dạy thay"}
              </p>
            ) : null}
          </>
        )}
      </div>
    </li>
  );
}

function Day({ day, isToday }: { day: ScheduleDay; isToday: boolean }) {
  const id = isToday ? "hom-nay" : `ngay-${day.date}`;
  return (
    <section
      id={id}
      aria-labelledby={`${id}-ten`}
      className={cn("scroll-mt-2 rounded-lg border p-3", isToday && "border-2 border-primary bg-accent/40")}
    >
      <h2 id={`${id}-ten`} className="flex flex-wrap items-center gap-2 font-semibold">
        {weekdayLabel(weekdayOf(day.date))}, {shortDate(day.date)}
        {isToday ? <Badge>Hôm nay</Badge> : null}
      </h2>
      {day.holiday ? (
        <p className="mt-2 text-sm font-medium">Trường nghỉ: {day.holiday}</p>
      ) : day.entries.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">Không có lịch.</p>
      ) : (
        <ul className="mt-1 divide-y">
          {day.entries.map((entry) => (
            <Entry key={entry.key} entry={entry} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function WeekSchedule({ schedule }: { schedule: MySchedule }) {
  const { monday, days, today, pay } = schedule;
  const saturday = addDays(monday, 5);
  const [year, month] = pay.month.split("-");
  const link = (href: string, label: string) => (
    <Button variant="outline" asChild className="h-11 md:h-9">
      <Link href={href}>{label}</Link>
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Lịch của tôi"
        description={`Tuần từ ${shortDate(monday)} đến ${formatDate(saturday)}`}
      />
      <nav aria-label="Chọn tuần" className="mb-4 grid grid-cols-3 gap-2 sm:flex">
        {link(`/lich-cua-toi?tuan=${addDays(monday, -7)}`, "Tuần trước")}
        {link("/lich-cua-toi", "Tuần này")}
        {link(`/lich-cua-toi?tuan=${addDays(monday, 7)}`, "Tuần sau")}
      </nav>
      <div className="grid items-start gap-3 md:grid-cols-2 lg:grid-cols-3">
        {days.map((day) => (
          <Day key={day.date} day={day} isToday={day.date === today} />
        ))}
      </div>
      <section aria-labelledby="cong-truc" className="mt-4 rounded-lg border p-3">
        <h2 id="cong-truc" className="font-semibold">
          Công trực tháng {month}/{year}
        </h2>
        {pay.count === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Chưa có lượt trực nào được xác nhận trong tháng.
          </p>
        ) : (
          <ul className="mt-1 divide-y text-sm">
            {pay.shifts.map((shift) => (
              <li key={shift.shiftId} className="flex justify-between gap-3 py-2">
                <span>
                  {shift.shiftName}: {shift.count} lượt
                </span>
                <span className="tabular-nums">{formatVnd(shift.amountVnd)}</span>
              </li>
            ))}
            <li className="flex justify-between gap-3 py-2 font-semibold">
              <span>Tổng: {pay.count} lượt đã trực</span>
              <span className="tabular-nums">{formatVnd(pay.amountVnd)}</span>
            </li>
          </ul>
        )}
        {pay.unconfirmed > 0 ? (
          <p className="mt-2 text-sm font-medium">
            Còn {pay.unconfirmed} lượt đã qua ngày chưa xác nhận, chưa được tính công.
          </p>
        ) : null}
      </section>
      {days.some((day) => day.date === today) ? <ScrollToToday targetId="hom-nay" /> : null}
    </>
  );
}
