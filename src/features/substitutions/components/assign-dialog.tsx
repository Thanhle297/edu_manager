"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ReturnFocus } from "@/components/form-kit";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/action";
import { matchesSearch } from "@/lib/text";

import {
  assignSubstitute,
  listSubstitutes,
  removeSubstitute,
  type SubstituteOption,
  type SubstituteOptions,
} from "../actions";
import type { SubstitutionRow } from "../rules";
import { lessonTitle } from "../lesson-title";

const CONNECTION_ERROR = "Không kết nối được tới máy chủ. Vui lòng thử lại.";

/** Xem gợi ý và phân, đổi hoặc bỏ người dạy thay cho một tiết. */
export function AssignDialog({
  row,
  today,
  onClose,
}: {
  row: SubstitutionRow;
  today: string;
  onClose: () => void;
}) {
  const { date, slotId, substitute, substitutionId, assignable } = row;
  // Theo lượt đang có: khi trang được làm mới vì người khác vừa đổi, danh sách cũng tải lại.
  const version = `${date}|${slotId}|${substitutionId}|${substitute?.staffId}|${assignable}`;
  const [loaded, setLoaded] = useState<{
    version: string;
    result: ActionResult<SubstituteOptions>;
  } | null>(null);
  const [query, setQuery] = useState("");
  const [note, setNote] = useState(row.note ?? "");
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (!assignable) return;
    let current = true;
    listSubstitutes({ date, slotId })
      .then((result) => current && setLoaded({ version, result }))
      .catch(
        () =>
          current && setLoaded({ version, result: { ok: false, message: CONNECTION_ERROR } }),
      );
    return () => {
      current = false;
    };
  }, [assignable, date, slotId, version]);

  const expected =
    substitute && substitutionId !== null
      ? { id: substitutionId, staffId: substitute.staffId, note: row.note }
      : null;

  async function send(action: () => Promise<ActionResult>, success: string) {
    setPending(true);
    setFailure(null);
    try {
      const result = await action();
      if (result.ok) {
        toast.success(success);
        onClose();
        return;
      }
      setFailure(result.message);
    } catch {
      setFailure(CONNECTION_ERROR);
    }
    setPending(false);
  }

  const assign = (person: { staffId: number; fullName: string }) =>
    send(
      () => assignSubstitute({ date, slotId, staffId: person.staffId, note, expected }),
      person.staffId === substitute?.staffId
        ? "Đã lưu ghi chú."
        : `Đã phân ${person.fullName} dạy thay.`,
    );

  const past = date < today;
  const result = loaded?.version === version ? loaded.result : null;
  const matches = (person: SubstituteOption) =>
    matchesSearch(`${person.code} ${person.fullName}`, query);
  const available = result?.ok ? result.data.available : [];
  const blocked = result?.ok ? result.data.blocked.filter(matches) : [];
  // Giữ thứ hạng gốc khi đang tìm kiếm.
  const ranked = available.map((person, index) => ({ person, rank: index + 1 }));
  const shown = ranked.filter(({ person }) => matches(person));

  return (
    <ReturnFocus>
      <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{substitute ? "Đổi người dạy thay" : "Tìm người dạy thay"}</DialogTitle>
            <DialogDescription>
              {lessonTitle(row)}, môn {row.subjectName}. Giáo viên vắng: {row.absent.fullName}.
            </DialogDescription>
          </DialogHeader>
          {past ? (
            <Alert className="border-amber-300 bg-amber-50">
              <AlertDescription className="text-amber-950">
                Ngày này đã qua. Mọi thay đổi là ghi nhận bù và ảnh hưởng tới tổng hợp tháng.
              </AlertDescription>
            </Alert>
          ) : null}
          {failure ? (
            <p role="alert" className="text-destructive">
              {failure}
            </p>
          ) : null}
          {substitute ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
              <div>
                <p>
                  Đang phân: <span className="font-medium">{substitute.fullName}</span> (
                  {substitute.code})
                </p>
                {row.warnings.map((warning) => (
                  <p key={warning} className="text-destructive">
                    {warning}
                  </p>
                ))}
              </div>
              <Button
                variant="destructive"
                size="sm"
                disabled={pending}
                onClick={() => setRemoving(true)}
              >
                Bỏ phân công
              </Button>
            </div>
          ) : null}
          <div className="flex items-end gap-2">
            <label className="flex-1 space-y-1">
              <span className="block font-medium">Ghi chú (có in ra bảng)</span>
              <Input
                value={note}
                maxLength={200}
                autoComplete="off"
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            {substitute ? (
              <Button
                variant="outline"
                disabled={pending || note.trim() === (row.note ?? "")}
                onClick={() => assign(substitute)}
              >
                Lưu ghi chú
              </Button>
            ) : null}
          </div>
          {!assignable ? null : result === null ? (
            <p role="status">Đang tìm người phù hợp...</p>
          ) : !result.ok ? (
            <p role="alert" className="text-destructive">
              {result.message}
            </p>
          ) : (
            <>
              <Input
                type="search"
                aria-label="Tìm giáo viên"
                placeholder="Tìm theo tên hoặc mã..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <section className="space-y-2">
                <h3 className="font-medium">Người nhận được ({available.length})</h3>
                {shown.length === 0 ? (
                  <p>{available.length === 0 ? "Không còn ai nhận được tiết này." : "Không tìm thấy."}</p>
                ) : (
                  <ol aria-label="Người nhận được" className="max-h-[36dvh] space-y-1 overflow-y-auto">
                    {shown.map(({ person, rank }) => (
                      <li
                        key={person.staffId}
                        className="flex items-center gap-3 rounded-md border px-3 py-2"
                      >
                        <span className="w-6 shrink-0 text-right text-muted-foreground">{rank}.</span>
                        <div className="min-w-0 flex-1">
                          <p>
                            <span className="font-medium">{person.fullName}</span>{" "}
                            <span className="text-muted-foreground">({person.code})</span>
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {person.reasons.join(" · ")}
                          </p>
                        </div>
                        {person.staffId === substitute?.staffId ? (
                          <span className="text-xs font-medium text-primary">Đang phân</span>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            data-staff-id={person.staffId}
                            disabled={pending}
                            aria-label={`Phân ${person.fullName}`}
                            onClick={() => assign(person)}
                          >
                            Phân
                          </Button>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
              {/* Đang tìm mà chỉ khớp người không nhận được thì mở sẵn để thấy lý do. */}
              <details
                key={query.trim() !== "" && shown.length === 0 && blocked.length > 0 ? "mo" : "dong"}
                open={query.trim() !== "" && shown.length === 0 && blocked.length > 0}
              >
                <summary className="cursor-pointer font-medium">
                  Người không nhận được ({blocked.length})
                </summary>
                <ul aria-label="Người không nhận được" className="mt-2 max-h-[30dvh] space-y-1 overflow-y-auto">
                  {blocked.map((person) => (
                    <li
                      key={person.staffId}
                      data-staff-id={person.staffId}
                      className="rounded-md border bg-muted px-3 py-2"
                    >
                      <span className="font-medium">{person.fullName}</span>{" "}
                      <span className="text-muted-foreground">({person.code})</span>
                      <span className="block text-xs text-destructive">
                        {person.reasons.join("; ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
          {removing && substitute ? (
            <ReturnFocus>
              <ConfirmDialog
                open
                onOpenChange={(open) => !open && setRemoving(false)}
                title={`Bỏ phân công ${substitute.fullName}?`}
                description={
                  past
                    ? "Ngày này đã qua: bỏ phân công sẽ trừ tiết này khỏi số tiết dạy thay của người đó."
                    : "Tiết này sẽ trở về trạng thái chưa có người dạy thay."
                }
                confirmLabel="Bỏ phân công"
                destructive
                onConfirm={() =>
                  send(
                    () => removeSubstitute({ date, slotId, expected }),
                    `Đã bỏ phân công ${substitute.fullName}.`,
                  )
                }
              />
            </ReturnFocus>
          ) : null}
        </DialogContent>
      </Dialog>
    </ReturnFocus>
  );
}
