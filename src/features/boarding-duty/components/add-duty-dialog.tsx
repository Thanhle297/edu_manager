"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { matchesSearch } from "@/lib/text";

import { addDuty, listCandidates, type Candidate } from "../actions";

export interface Cell {
  date: string;
  shiftId: number;
  locationId: number;
  title: string;
}

const KIND_LABELS = { teacher: "Giáo viên", boarding: "Bảo mẫu" } as const;

export function AddDutyDialog({ cell, onClose }: { cell: Cell; onClose: () => void }) {
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(false);
  const { date, shiftId, locationId } = cell;

  useEffect(() => {
    let current = true;
    listCandidates({ date, shiftId, locationId })
      .then((result) => {
        if (!current) return;
        if (result.ok) setCandidates(result.data);
        else setFailure(result.message);
      })
      .catch(() => current && setFailure("Không kết nối được tới máy chủ."));
    return () => {
      current = false;
    };
  }, [date, shiftId, locationId]);

  async function choose(person: Candidate) {
    setPending(true);
    setFailure(null);
    try {
      const result = await addDuty({ date, shiftId, locationId, staffId: person.staffId });
      if (result.ok) {
        toast.success(`Đã thêm ${person.fullName}.`);
        onClose();
        return;
      }
      setFailure(result.message);
    } catch {
      setFailure("Không kết nối được tới máy chủ.");
    }
    setPending(false);
  }

  const shown = (candidates ?? []).filter((person) =>
    matchesSearch(`${person.code} ${person.fullName}`, query),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Thêm người trực</DialogTitle>
          <DialogDescription>{cell.title}</DialogDescription>
        </DialogHeader>
        <Input
          type="search"
          aria-label="Tìm người trực"
          placeholder="Tìm theo tên hoặc mã..."
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {failure ? (
          <p role="alert" className="text-destructive">
            {failure}
          </p>
        ) : null}
        <ul className="max-h-[55dvh] space-y-1 overflow-y-auto">
          {shown.map((person) => (
            <li key={person.staffId}>
              <button
                type="button"
                data-staff-id={person.staffId}
                disabled={pending || person.reasons.length > 0}
                onClick={() => choose(person)}
                className="w-full rounded-md border px-3 py-2 text-left enabled:hover:bg-accent disabled:bg-muted"
              >
                <span className="font-medium">{person.fullName}</span>
                <span className="text-muted-foreground">
                  {" "}
                  ({person.code}, {KIND_LABELS[person.kind]})
                </span>
                {person.reasons.map((reason) => (
                  <span key={reason} className="block text-xs text-destructive">
                    {reason}
                  </span>
                ))}
              </button>
            </li>
          ))}
        </ul>
        {candidates === null && !failure ? <p role="status">Đang tải danh sách...</p> : null}
        {candidates !== null && shown.length === 0 ? <p>Không tìm thấy người phù hợp.</p> : null}
      </DialogContent>
    </Dialog>
  );
}
