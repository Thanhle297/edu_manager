import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { formatDate, sessionLabel, weekdayLabel, weekdayOf } from "@/domain";

import type { Dashboard } from "../queries";

const LIMIT = 5;

/** Vài dòng đầu của danh sách, kèm số dòng còn lại. */
function Lines({ items }: { items: { key: React.Key; text: React.ReactNode }[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm">
      {items.slice(0, LIMIT).map((item) => (
        <li key={item.key} className="break-words">
          {item.text}
        </li>
      ))}
      {items.length > LIMIT ? (
        <li className="text-muted-foreground">và {items.length - LIMIT} mục khác</li>
      ) : null}
    </ul>
  );
}

function Panel({
  id,
  title,
  value,
  unit,
  status,
  href,
  action,
  children,
}: {
  id: string;
  title: string;
  value: number;
  unit: string;
  /** `warn` cần xử lý, `ok` ổn, `watch` hợp lệ nhưng nên để ý, `info` chỉ để biết. */
  status: "warn" | "ok" | "watch" | "info";
  href: string;
  action: string;
  children?: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={id} className="font-semibold">
          {title}
        </h3>
        {status === "warn" ? <Badge variant="destructive">Cần xử lý</Badge> : null}
        {status === "watch" ? <Badge variant="outline">Theo dõi</Badge> : null}
        {status === "ok" ? <Badge variant="secondary">Ổn</Badge> : null}
      </div>
      <p>
        <span className="text-3xl font-semibold text-primary tabular-nums">{value}</span>{" "}
        <span className="text-sm text-muted-foreground">{unit}</span>
      </p>
      {children}
      <Link href={href} className="mt-auto inline-flex min-h-11 items-end text-sm font-medium text-primary underline">
        {action}
      </Link>
    </section>
  );
}

function TodayPanels({ data }: { data: Dashboard }) {
  const { today, holiday, problemLessons, duties, meals, hasTimetableToday } = data;
  const emptyCells = duties.filter((cell) => cell.people.length === 0);
  const dutyWarnings = duties.flatMap((cell) =>
    cell.people.flatMap((person) =>
      person.warnings.map((warning) => ({ key: `${person.id}-${warning}`, text: warning })),
    ),
  );
  const noLessonsNote = holiday
    ? `Trường nghỉ (${holiday}) nên không cần dạy thay.`
    : !hasTimetableToday
      ? "Chưa có thời khóa biểu công bố áp dụng hôm nay. Hãy công bố ở trang Thời khóa biểu."
      : problemLessons.length === 0
        ? "Ổn: không có tiết nào đang thiếu người dạy thay."
        : null;

  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      <Panel
        id="day-thay-hom-nay"
        title="Dạy thay hôm nay"
        value={problemLessons.length}
        unit="tiết chưa có người dạy thay hoặc cần xem lại"
        status={problemLessons.length > 0 ? "warn" : hasTimetableToday || holiday ? "ok" : "info"}
        href={hasTimetableToday || holiday ? `/day-thay?ngay=${today}` : "/thoi-khoa-bieu"}
        action={hasTimetableToday || holiday ? "Mở trang Dạy thay" : "Mở trang Thời khóa biểu"}
      >
        {noLessonsNote ? <p className="text-sm">{noLessonsNote}</p> : null}
        <Lines
          items={problemLessons.map((row) => ({
            key: row.key,
            text: `Tiết ${row.period} ${sessionLabel(row.session)}, lớp ${row.className}, ${row.subjectName} (vắng ${row.absent.fullName}): ${
              row.status === "uncovered" ? "chưa có người" : "cần xem lại"
            }`,
          }))}
        />
      </Panel>

      <Panel
        id="truc-hom-nay"
        title="Ca trực hôm nay"
        value={emptyCells.length}
        unit="ô trực chưa có người"
        status={emptyCells.length + dutyWarnings.length > 0 ? "warn" : "ok"}
        href={`/ban-tru/truc?tuan=${today}`}
        action="Mở lịch trực"
      >
        {holiday ? (
          <p className="text-sm">Trường nghỉ ({holiday}) nên không có ca trực.</p>
        ) : duties.length === 0 ? (
          <p className="text-sm">Hôm nay không có ô trực nào.</p>
        ) : (
          <>
            <ul className="space-y-1 text-sm">
              {duties.map((cell) => (
                <li key={cell.key} className="break-words">
                  <span className="font-medium">
                    {cell.shiftName}, {cell.locationName}:
                  </span>{" "}
                  {cell.people.length > 0 ? (
                    cell.people.map((person) => person.fullName).join(", ")
                  ) : (
                    <span className="font-medium text-destructive">Chưa có người</span>
                  )}
                </li>
              ))}
            </ul>
            <Lines items={dutyWarnings} />
          </>
        )}
      </Panel>

      <Panel
        id="suat-an-hom-nay"
        title="Suất ăn hôm nay"
        value={meals.total.meals}
        unit="suất cần nấu"
        status="info"
        href={`/ban-tru/diem-danh?ngay=${today}`}
        action="Mở điểm danh và suất ăn"
      >
        {holiday ? (
          <p className="text-sm">Trường nghỉ ({holiday}) nên không có suất ăn.</p>
        ) : (
          <>
            <p className="text-sm">
              Đăng ký {meals.total.registered}, báo vắng {meals.total.absent}.
            </p>
            <Lines
              items={meals.byLocation.map((group) => ({
                key: group.id ?? "none",
                text: `${group.name}: ${group.meals} suất`,
              }))}
            />
          </>
        )}
      </Panel>
    </div>
  );
}

function SemesterPanels({ semester }: { semester: NonNullable<Dashboard["semester"]> }) {
  const { date, under, over, teachersOver, teachersUnder, upcoming, upcomingGaps } = semester;
  if (!semester.hasAssignments) {
    return (
      <Alert>
        <AlertDescription>
          <span>
            Học kỳ này chưa có phân công. Bước tiếp theo:{" "}
            <Link href="/phan-cong">phân công giảng dạy</Link>.
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  const teacherLines = (list: typeof teachersOver) =>
    list.map((item) => ({ key: item.id, text: `${item.fullName}: ${item.label}` }));

  return (
    <>
      {!semester.hasPublished ? (
        <Alert className="mb-3">
          <AlertDescription>
            <span>
              Học kỳ này chưa có thời khóa biểu công bố. Bước tiếp theo:{" "}
              <Link href="/thoi-khoa-bieu">xếp và công bố thời khóa biểu</Link>.
            </span>
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Panel
          id="do-phu"
          title="Lớp và môn lệch phân công"
          value={under.length + over.length}
          unit={`lớp-môn (thiếu ${under.length}, thừa ${over.length})`}
          status={under.length + over.length > 0 ? "warn" : "ok"}
          href={`/phan-cong?ngay=${date}`}
          action="Mở trang Phân công"
        >
          {under.length + over.length === 0 ? (
            <p className="text-sm">Ổn: mọi lớp và môn đủ tiết theo chương trình.</p>
          ) : (
            <Lines
              items={[...under, ...over].map((item) => ({
                key: `${item.classId}-${item.subjectId}`,
                text: item.message,
              }))}
            />
          )}
        </Panel>

        <Panel
          id="dinh-muc"
          title="Giáo viên thừa, thiếu tiết"
          value={teachersOver.length + teachersUnder.length}
          unit={`giáo viên (vượt ${teachersOver.length}, thiếu ${teachersUnder.length})`}
          status={teachersOver.length + teachersUnder.length > 0 ? "watch" : "ok"}
          href={`/phan-cong?tab=giao-vien&ngay=${date}`}
          action="Xem theo giáo viên"
        >
          {teachersOver.length + teachersUnder.length === 0 ? (
            <p className="text-sm">Ổn: mọi giáo viên đủ định mức.</p>
          ) : (
            <>
              {teachersUnder.length > 0 ? <p className="text-sm font-medium">Thiếu tiết</p> : null}
              <Lines items={teacherLines(teachersUnder)} />
              {teachersOver.length > 0 ? <p className="text-sm font-medium">Vượt định mức</p> : null}
              <Lines items={teacherLines(teachersOver)} />
            </>
          )}
        </Panel>

        <Panel
          id="sap-doi"
          title="Phân công sắp đổi"
          value={upcoming.length + upcomingGaps.length}
          unit={`thay đổi sắp tới (${upcoming.length} phân công bắt đầu, ${upcomingGaps.length} khoảng sẽ lệch)`}
          status={upcomingGaps.length > 0 ? "warn" : "ok"}
          href={`/phan-cong?ngay=${upcoming[0]?.fromDate ?? upcomingGaps[0]?.fromDate ?? date}`}
          action="Xem phân công"
        >
          {upcoming.length + upcomingGaps.length === 0 ? (
            <p className="text-sm">Ổn: không có thay đổi nào sắp tới trong học kỳ.</p>
          ) : (
            <>
              <Lines
                items={upcoming.map((item) => ({
                  key: item.id,
                  text: `Từ ${formatDate(item.fromDate)}: lớp ${item.className}, ${item.subjectName} do ${item.teacherName} dạy`,
                }))}
              />
              {upcomingGaps.length > 0 ? (
                <p className="text-sm font-medium">Sẽ lệch so với chương trình</p>
              ) : null}
              <Lines
                items={upcomingGaps.map((item) => ({
                  key: `${item.classId}-${item.subjectId}-${item.fromDate}`,
                  text: item.message,
                }))}
              />
            </>
          )}
        </Panel>
      </div>
    </>
  );
}

export function DashboardView({ data }: { data: Dashboard }) {
  const { today, holiday, semester } = data;
  return (
    <>
      <PageHeader
        title="Tổng quan"
        description={`${weekdayLabel(weekdayOf(today))}, ngày ${formatDate(today)}`}
      />
      <h2 className="mb-2 text-lg font-semibold">Hôm nay</h2>
      {holiday ? (
        <Alert className="mb-3">
          <AlertDescription>Hôm nay trường nghỉ: {holiday}.</AlertDescription>
        </Alert>
      ) : null}
      <TodayPanels data={data} />
      <h2 className="mt-6 mb-2 text-lg font-semibold">
        {semester ? semester.name : "Học kỳ"}
      </h2>
      {semester ? (
        <>
          <p className="mb-3 text-sm text-muted-foreground">
            Tính tại ngày {formatDate(semester.date)}.
          </p>
          <SemesterPanels semester={semester} />
        </>
      ) : (
        <Alert>
          <AlertDescription>
            <span>
              Chưa có học kỳ. Bước tiếp theo: <Link href="/danh-muc">tạo năm học và học kỳ</Link>.
            </span>
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
