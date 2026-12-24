"use client";

import Link from "next/link";
import { useTransition } from "react";
import { toast } from "sonner";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { selectSemester } from "@/features/auth/actions";

export function SemesterSelect({
  semesters,
  selectedId,
}: {
  semesters: { id: number; name: string }[];
  selectedId: number | null;
}) {
  const [pending, startTransition] = useTransition();

  if (selectedId === null) {
    return (
      <p className="text-sm text-muted-foreground">
        Chưa có học kỳ.{" "}
        <Link href="/danh-muc" className="font-medium text-primary underline underline-offset-4">
          Tạo ở Danh mục
        </Link>
      </p>
    );
  }

  return (
    <Select
      value={String(selectedId)}
      disabled={pending}
      onValueChange={(value) =>
        startTransition(async () => {
          const result = await selectSemester(Number(value));
          if (!result.ok) toast.error(result.message);
        })
      }
    >
      <SelectTrigger aria-label="Học kỳ" className="max-w-full min-w-0 data-[size=default]:h-11 lg:data-[size=default]:h-9">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {semesters.map((semester) => (
          <SelectItem key={semester.id} value={String(semester.id)}>
            {semester.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
