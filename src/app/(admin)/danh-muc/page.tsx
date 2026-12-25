import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/page-header";
import { ClassesTab } from "@/features/catalog/components/classes-tab";
import { CurriculumTab } from "@/features/catalog/components/curriculum-tab";
import { DepartmentsTab } from "@/features/catalog/components/departments-tab";
import { DutyTypesTab } from "@/features/catalog/components/duty-types-tab";
import { HolidaysTab } from "@/features/catalog/components/holidays-tab";
import { PeriodsTab } from "@/features/catalog/components/periods-tab";
import { SubjectsTab } from "@/features/catalog/components/subjects-tab";
import { YearsTab } from "@/features/catalog/components/years-tab";
import {
  listClasses,
  listCurriculum,
  listDepartments,
  listDutyTypes,
  listHolidays,
  listPeriodTimes,
  listSchoolYears,
  listSubjects,
} from "@/features/catalog/queries";
import { requireAdminPage } from "@/lib/page-guard";
import { getSelectedSemester } from "@/lib/semester";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Danh mục" };

const TABS = [
  ["nam-hoc", "Năm học và học kỳ"],
  ["to", "Tổ chuyên môn"],
  ["mon", "Môn học"],
  ["lop", "Lớp"],
  ["ngay-nghi", "Ngày nghỉ"],
  ["chuong-trinh", "Chương trình"],
  ["khung-gio", "Khung giờ tiết"],
  ["kiem-nhiem", "Loại kiêm nhiệm"],
] as const;

type Tab = (typeof TABS)[number][0];

async function TabContent({ tab, semesterNumber }: { tab: Tab; semesterNumber?: string }) {
  switch (tab) {
    case "nam-hoc":
      return <YearsTab years={await listSchoolYears()} />;
    case "to":
      return <DepartmentsTab rows={await listDepartments()} />;
    case "mon":
      return <SubjectsTab rows={await listSubjects()} />;
    case "khung-gio":
      return <PeriodsTab rows={await listPeriodTimes()} />;
    case "kiem-nhiem":
      return <DutyTypesTab rows={await listDutyTypes()} />;
  }

  // Lớp, ngày nghỉ và chương trình thuộc về năm học của học kỳ đang chọn.
  const selected = await getSelectedSemester();
  if (!selected) {
    return (
      <p>
        Chưa có học kỳ.{" "}
        <Link href="/danh-muc?tab=nam-hoc" className="text-primary underline">
          Thêm năm học trước
        </Link>
        .
      </p>
    );
  }
  if (tab === "lop") {
    return (
      <ClassesTab
        key={selected.schoolYearId}
        rows={await listClasses(selected.schoolYearId)}
        schoolYearId={selected.schoolYearId}
      />
    );
  }
  if (tab === "ngay-nghi") {
    const year = (await listSchoolYears()).find((item) => item.id === selected.schoolYearId)!;
    return (
      <HolidaysTab key={year.id} year={year} rows={await listHolidays(year.id)} />
    );
  }
  const number =
    semesterNumber === "1" || semesterNumber === "2" ? semesterNumber : String(selected.number);
  const year = (await listSchoolYears()).find((item) => item.id === selected.schoolYearId);
  return (
    <CurriculumTab
      key={`${selected.schoolYearId}-${number}`}
      schoolYearId={selected.schoolYearId}
      yearName={year?.name ?? ""}
      semesterNumber={number === "1" ? 1 : 2}
      subjects={await listSubjects()}
      cells={await listCurriculum(selected.schoolYearId, Number(number))}
    />
  );
}

export default async function CatalogPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; hk?: string | string[] }>;
}) {
  await requireAdminPage();
  const params = await searchParams;
  const tab = TABS.find(([key]) => key === params.tab)?.[0] ?? "nam-hoc";

  return (
    <>
      <PageHeader title="Danh mục" description="Năm học, lớp, môn và các quy định chung." />
      <nav aria-label="Mục danh mục" className="no-print mb-4 flex flex-wrap gap-1 border-b">
        {TABS.map(([key, label]) => (
          <Link
            key={key}
            href={`/danh-muc?tab=${key}`}
            aria-current={key === tab ? "page" : undefined}
            className={cn(
              "border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground",
              key === tab && "border-primary font-medium text-foreground",
            )}
          >
            {label}
          </Link>
        ))}
      </nav>
      <TabContent tab={tab} semesterNumber={typeof params.hk === "string" ? params.hk : undefined} />
    </>
  );
}
