"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useRef, useState } from "react";
import { useForm, useWatch, type Control } from "react-hook-form";
import type { z } from "zod";

import { DeleteDialog, FormDialog, SelectField } from "@/components/form-kit";
import { TextField } from "@/components/text-field";
import type { ActionResult } from "@/lib/action";

import { deleteLeave, previewLeave, saveLeave, type LeavePreview } from "../actions";
import type { LeaveRow, StaffOption } from "../queries";
import {
  leaveFormSchema,
  leavePreviewSchema,
  leaveSessionLabel,
  type SeenLeave,
} from "../schemas";

type LeaveFormInput = z.input<typeof leaveFormSchema>;

const SESSION_OPTIONS = (["S", "C"] as const).map((value) => ({
  value,
  label: leaveSessionLabel(value),
}));

const seen = ({ staffId, fromDate, toDate, session, reason }: LeaveRow): SeenLeave => ({
  staffId,
  fromDate,
  toDate,
  session,
  reason,
});

/** Nhớ mã các lượt dạy thay mà máy chủ vừa hỏi, để gửi lại đúng mã đó khi người dùng đồng ý. */
function useAgreement() {
  const token = useRef<string | undefined>(undefined);
  return {
    current: () => token.current,
    keep: (result: ActionResult) => {
      token.current = result.ok ? undefined : result.fieldErrors?.token;
      return result;
    },
  };
}

export function LeaveForm({
  leave,
  people,
  today,
  onClose,
}: {
  /** `null` là ghi nhận mới. */
  leave: LeaveRow | null;
  people: StaffOption[];
  today: string;
  onClose: () => void;
}) {
  const form = useForm({
    resolver: zodResolver(leaveFormSchema),
    defaultValues: {
      // Chưa chọn: ô hiện chữ gợi ý, gửi đi thì bị báo lỗi.
      staffId: leave?.staffId ?? (null as unknown as number),
      fromDate: leave?.fromDate ?? today,
      toDate: leave?.toDate ?? today,
      session: leave?.session ?? null,
      reason: leave?.reason ?? "",
    } as LeaveFormInput,
  });
  const agreement = useAgreement();
  const { errors } = form.formState;
  const options = leave
    ? [{ value: leave.staffId, label: `${leave.fullName} (${leave.code})` }]
    : people
        .filter((person) => person.active)
        .map((person) => ({ value: person.staffId, label: `${person.fullName} (${person.code})` }));

  return (
    <FormDialog
      title={leave ? "Sửa đơn nghỉ" : "Ghi nhận nghỉ"}
      form={form}
      action={async ({ confirmed, ...values }) =>
        agreement.keep(
          await saveLeave({
            ...values,
            id: leave?.id ?? null,
            expected: leave ? seen(leave) : null,
            agreed: confirmed ? agreement.current() : undefined,
          }),
        )
      }
      success={leave ? "Đã lưu đơn nghỉ." : "Đã ghi nhận đơn nghỉ."}
      onClose={onClose}
    >
      <SelectField
        control={form.control}
        name="staffId"
        label="Người nghỉ"
        placeholder="Chọn giáo viên hoặc bảo mẫu"
        options={options}
        numeric
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Từ ngày"
          type="date"
          error={errors.fromDate?.message}
          registration={form.register("fromDate", {
            // Phần lớn đơn nghỉ chỉ một ngày, nên kéo ngày kết thúc theo.
            onChange: (event: { target: { value: string } }) => {
              const from = event.target.value;
              if (from > form.getValues("toDate")) form.setValue("toDate", from);
            },
          })}
        />
        <TextField
          label="Đến ngày"
          type="date"
          error={errors.toDate?.message}
          registration={form.register("toDate")}
        />
      </div>
      <SelectField
        control={form.control}
        name="session"
        label="Thời gian nghỉ"
        noneLabel={leaveSessionLabel(null)}
        options={SESSION_OPTIONS}
      />
      <TextField
        label="Lý do (chỉ Ban giám hiệu xem được)"
        autoComplete="off"
        error={errors.reason?.message}
        registration={form.register("reason")}
      />
      <Impact control={form.control} />
    </FormDialog>
  );
}

/** Số tiết và ca trực bị ảnh hưởng, tính lại mỗi khi đổi người hoặc thời gian. */
function Impact({
  control,
}: {
  control: Control<LeaveFormInput, unknown, z.output<typeof leaveFormSchema>>;
}) {
  const [staffId, fromDate, toDate, session] = useWatch({
    control,
    name: ["staffId", "fromDate", "toDate", "session"],
  });
  const [loaded, setLoaded] = useState<{ key: string; result: ActionResult<LeavePreview> } | null>(
    null,
  );
  const key = JSON.stringify({ staffId, fromDate, toDate, session });
  const ready = leavePreviewSchema.safeParse(JSON.parse(key)).success;

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const timer = setTimeout(() => {
      previewLeave(JSON.parse(key))
        .then((result) => current && setLoaded({ key, result }))
        .catch(
          () =>
            current &&
            setLoaded({
              key,
              result: { ok: false, message: "Không xem trước được số tiết bị ảnh hưởng." },
            }),
        );
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, ready]);

  if (!ready) return null;
  const result = loaded?.key === key ? loaded.result : null;
  return (
    <div role="status" className="space-y-2 rounded-lg border bg-muted px-3 py-2 text-sm">
      {result === null ? (
        <p>Đang tính số tiết bị ảnh hưởng...</p>
      ) : !result.ok ? (
        <p className="text-destructive">{result.message}</p>
      ) : (
        <>
          <p className="font-medium">
            Ảnh hưởng {result.data.lessons} tiết dạy và {result.data.duties.length} ca trực bán trú.
          </p>
          <ShortList items={result.data.duties} label="Ca trực bị ảnh hưởng" />
          {result.data.clashing.length > 0 ? (
            <div className="text-destructive">
              <p className="font-medium">
                Người này đang được phân dạy thay {result.data.clashing.length} lượt trong thời gian
                nghỉ, cần tìm người khác:
              </p>
              <ShortList items={result.data.clashing} label="Lượt dạy thay cần tìm người khác" />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function ShortList({ items, label }: { items: string[]; label: string }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label={label} className="max-h-32 list-disc overflow-y-auto pl-5">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/** Xóa đơn nghỉ; nếu đã phân người dạy thay thì nêu các lượt đó và phải bấm Xóa lần nữa. */
export function DeleteLeaveDialog({ leave, onClose }: { leave: LeaveRow; onClose: () => void }) {
  const agreement = useAgreement();
  return (
    <DeleteDialog
      title={`Xóa đơn nghỉ của ${leave.fullName}?`}
      description="Các tiết trong đơn sẽ không còn cần dạy thay."
      action={async () =>
        agreement.keep(
          await deleteLeave({ id: leave.id, expected: seen(leave), agreed: agreement.current() }),
        )
      }
      success="Đã xóa đơn nghỉ."
      onClose={onClose}
    />
  );
}
