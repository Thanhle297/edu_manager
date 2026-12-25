import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { TimetableBoard } from "@/features/timetable/components/timetable-board";
import { getTimetable, listVersions } from "@/features/timetable/queries";
import { parseView, pickById, type SearchParams } from "@/features/timetable/view";
import { requireAdminPage } from "@/lib/page-guard";
import { getSelectedSemester } from "@/lib/semester";
import { today } from "@/lib/today";

export const metadata: Metadata = { title: "Thời khóa biểu" };

export default async function TimetablePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireAdminPage();
  const semester = await getSelectedSemester();
  if (!semester) {
    return (
      <>
        <PageHeader title="Thời khóa biểu" />
        <p className="text-muted-foreground">
          Chưa có học kỳ nào.{" "}
          <Link href="/danh-muc" className="font-medium text-primary underline">
            Tạo năm học ở Danh mục
          </Link>{" "}
          trước khi xếp thời khóa biểu.
        </p>
      </>
    );
  }

  const params = await searchParams;
  const versions = await listVersions(semester.id);
  // Không chỉ rõ bản thì mở bản đang áp dụng, chưa có thì bản mới nhất.
  const selected =
    pickById(versions, params.ban) ?? versions.find((version) => version.active) ?? versions[0];
  const sheet = selected ? await getTimetable(selected.id) : null;
  const { id, name, startDate, endDate } = semester;

  return (
    <TimetableBoard
      key={id}
      semester={{ id, name, startDate, endDate }}
      versions={versions}
      sheet={sheet}
      view={parseView(params, sheet?.classes ?? [], sheet?.staff ?? [])}
      today={today()}
    />
  );
}
