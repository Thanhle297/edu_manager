"use client";

import { Loader2Icon } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatPeriods, sumPeriods } from "@/domain";

import { saveCurriculum } from "../actions";
import type { CurriculumCell, SubjectRow } from "../queries";
import { GRADES, MAX_PERIODS, numberProblem, parseNumber } from "../schemas";
import { runWithToast } from "@/components/form-kit";

const keyOf = (subjectId: number, grade: number) => `${subjectId}-${grade}`;

const problemOf = (text: string) =>
  text.trim() === ""
    ? null
    : numberProblem(parseNumber(text), { min: 0.5, max: MAX_PERIODS, step: 0.5 });

export function CurriculumTab({
  schoolYearId,
  yearName,
  semesterNumber,
  subjects,
  cells,
}: {
  schoolYearId: number;
  yearName: string;
  semesterNumber: 1 | 2;
  subjects: SubjectRow[];
  cells: CurriculumCell[];
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      cells.map((cell) => [keyOf(cell.subjectId, cell.grade), formatPeriods(cell.periods)]),
    ),
  );
  const [pending, startTransition] = useTransition();
  const invalid = Object.values(values).some((value) => problemOf(value) !== null);

  const total = (grade: number) =>
    formatPeriods(
      sumPeriods(
        subjects.map((subject) => {
          const value = parseNumber(values[keyOf(subject.id, grade)] ?? "");
          return Number.isNaN(value) ? 0 : value;
        }),
      ),
    );

  const save = () =>
    startTransition(async () => {
      await runWithToast(
        () =>
          saveCurriculum({
            schoolYearId,
            semesterNumber,
            cells: subjects.flatMap((subject) =>
              GRADES.map((grade) => ({
                grade,
                subjectId: subject.id,
                periods: values[keyOf(subject.id, grade)]?.trim() || null,
              })),
            ),
          }),
        "Đã lưu chương trình.",
      );
    });

  return (
    <div className="space-y-3">
      <nav aria-label="Học kỳ của chương trình" className="flex flex-wrap items-center gap-2">
        <span>Năm học {yearName}:</span>
        {([1, 2] as const).map((number) => (
          <Button
            key={number}
            asChild
            size="sm"
            variant={number === semesterNumber ? "default" : "outline"}
          >
            <Link
              href={`/danh-muc?tab=chuong-trinh&hk=${number}`}
              aria-current={number === semesterNumber ? "page" : undefined}
            >
              Học kỳ {number}
            </Link>
          </Button>
        ))}
      </nav>
      <p className="text-muted-foreground">
        Số tiết mỗi tuần, bội số của 0,5. Để trống nghĩa là khối đó không học môn này.
      </p>
      {subjects.length === 0 ? (
        <p>Chưa có môn học. Hãy thêm môn ở tab Môn học.</p>
      ) : (
        <form
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          className="space-y-3"
        >
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Môn</TableHead>
                  {GRADES.map((grade) => (
                    <TableHead key={grade}>Khối {grade}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {subjects.map((subject) => (
                  <TableRow key={subject.id}>
                    <TableCell>{subject.name}</TableCell>
                    {GRADES.map((grade) => {
                      const key = keyOf(subject.id, grade);
                      const problem = problemOf(values[key] ?? "");
                      return (
                        <TableCell key={grade}>
                          <Input
                            aria-label={`${subject.name} khối ${grade}`}
                            aria-invalid={problem ? true : undefined}
                            title={problem ?? undefined}
                            inputMode="decimal"
                            autoComplete="off"
                            className="w-20"
                            value={values[key] ?? ""}
                            onChange={(event) =>
                              setValues((previous) => ({ ...previous, [key]: event.target.value }))
                            }
                          />
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Tổng tiết</TableCell>
                  {GRADES.map((grade) => (
                    <TableCell key={grade} data-testid={`tong-khoi-${grade}`}>
                      {total(grade)}
                    </TableCell>
                  ))}
                </TableRow>
              </TableFooter>
            </Table>
          </div>
          {invalid ? (
            <p role="alert" className="text-destructive">
              Có ô chưa hợp lệ: nhập bội số của 0,5, lớn hơn 0 và không quá {MAX_PERIODS}.
            </p>
          ) : null}
          <Button type="submit" disabled={pending || invalid}>
            {pending ? <Loader2Icon aria-hidden className="animate-spin" /> : null}
            Lưu chương trình
          </Button>
        </form>
      )}
    </div>
  );
}
