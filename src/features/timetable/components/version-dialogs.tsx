"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm, type FieldErrors, type UseFormRegisterReturn } from "react-hook-form";
import { toast } from "sonner";

import { FormDialog, ReturnFocus } from "@/components/form-kit";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { createVersion, duplicateVersion, publishVersion, updateVersion } from "../actions";
import { createVersionSchema, duplicateVersionSchema, updateVersionSchema } from "../schemas";

/** Khoảng ngày của học kỳ, để giới hạn ô chọn ngày. */
export interface SemesterDates {
  id: number;
  startDate: string;
  endDate: string;
}

interface NamedDate {
  name: string;
  effectiveFrom: string;
}

function VersionFields({
  semester,
  name,
  effectiveFrom,
  errors,
}: {
  semester: SemesterDates;
  name: UseFormRegisterReturn;
  effectiveFrom: UseFormRegisterReturn;
  errors: FieldErrors<NamedDate>;
}) {
  return (
    <>
      <TextField
        label="Tên bản"
        autoComplete="off"
        error={errors.name?.message}
        registration={name}
      />
      <TextField
        label="Áp dụng từ ngày"
        type="date"
        min={semester.startDate}
        max={semester.endDate}
        error={errors.effectiveFrom?.message}
        registration={effectiveFrom}
      />
    </>
  );
}

type FormProps = { semester: SemesterDates; onClose: () => void };

export function CreateVersionDialog({
  semester,
  defaults,
  onClose,
  onCreated,
}: FormProps & { defaults: NamedDate; onCreated: (id: number) => void }) {
  const form = useForm({
    resolver: zodResolver(createVersionSchema),
    defaultValues: { semesterId: semester.id, ...defaults },
  });
  return (
    <FormDialog
      title="Tạo bản trống"
      description="Bản nháp chưa có tiết nào. Giáo viên chưa thấy cho tới khi công bố."
      form={form}
      action={async (values) => {
        const result = await createVersion(values);
        if (result.ok) onCreated(result.data.id);
        return result;
      }}
      success="Đã tạo bản nháp."
      submitLabel="Tạo"
      onClose={onClose}
    >
      <VersionFields
        semester={semester}
        name={form.register("name")}
        effectiveFrom={form.register("effectiveFrom")}
        errors={form.formState.errors}
      />
    </FormDialog>
  );
}

export function DuplicateVersionDialog({
  semester,
  source,
  defaultDate,
  onClose,
  onCreated,
}: FormProps & {
  source: { id: number; name: string };
  defaultDate: string;
  onCreated: (id: number) => void;
}) {
  const form = useForm({
    resolver: zodResolver(duplicateVersionSchema),
    defaultValues: {
      sourceId: source.id,
      name: `Bản sao của ${source.name}`.slice(0, 100),
      effectiveFrom: defaultDate,
    },
  });
  return (
    <FormDialog
      title={`Nhân bản "${source.name}"`}
      description="Chép mọi tiết sang một bản nháp mới để sửa."
      form={form}
      action={async (values) => {
        const result = await duplicateVersion(values);
        if (result.ok) onCreated(result.data.id);
        return result;
      }}
      success="Đã nhân bản."
      submitLabel="Nhân bản"
      onClose={onClose}
    >
      <VersionFields
        semester={semester}
        name={form.register("name")}
        effectiveFrom={form.register("effectiveFrom")}
        errors={form.formState.errors}
      />
    </FormDialog>
  );
}

export function EditVersionDialog({
  semester,
  version,
  onClose,
}: FormProps & { version: NamedDate & { id: number } }) {
  const { id, name, effectiveFrom } = version;
  const form = useForm({
    resolver: zodResolver(updateVersionSchema),
    defaultValues: { id, name, effectiveFrom, expected: { name, effectiveFrom } },
  });
  return (
    <FormDialog
      title="Sửa tên và ngày hiệu lực"
      form={form}
      action={updateVersion}
      success="Đã lưu."
      onClose={onClose}
    >
      <VersionFields
        semester={semester}
        name={form.register("name")}
        effectiveFrom={form.register("effectiveFrom")}
        errors={form.formState.errors}
      />
    </FormDialog>
  );
}

type PublishState =
  | { step: "checking" }
  /** Còn lỗi, hoặc dữ liệu vừa đổi: chỉ đọc rồi đóng. */
  | { step: "refused"; message: string }
  /** `expected`: nội dung bản nháp trang đang hiện lúc hỏi, gửi lại nguyên vẹn khi đồng ý. */
  | { step: "asking"; question: string; expected: string; changed: boolean; saving: boolean };

/** Hỏi máy chủ hệ quả trước, công bố khi người dùng đồng ý đúng với hệ quả đó. */
export function PublishDialog({
  version,
  digest,
  ready,
  onClose,
  onPublished,
}: {
  version: { id: number; name: string };
  /** `draftDigest` của bản đang hiện trên trang. */
  digest: string;
  /** `false` khi còn thao tác xếp tiết chưa lưu xong: chờ rồi mới hỏi máy chủ. */
  ready: boolean;
  onClose: () => void;
  onPublished: (id: number) => void;
}) {
  const [state, setState] = useState<PublishState>({ step: "checking" });
  // Giữ tên lúc mở: công bố xong trang có thể đã chuyển sang bản khác.
  const [{ id, name }] = useState(version);

  async function send(expected: string, confirmed: string | null): Promise<PublishState | null> {
    try {
      const result = await publishVersion({ id, expected, confirmed });
      if (result.ok) {
        toast.success(`Đã công bố "${name}".`);
        onPublished(result.data.id);
        return null;
      }
      const question = result.fieldErrors?.confirm;
      return question
        ? { step: "asking", question, expected, changed: confirmed !== null, saving: false }
        : { step: "refused", message: result.message };
    } catch {
      return { step: "refused", message: "Không kết nối được tới máy chủ. Vui lòng thử lại." };
    }
  }

  useEffect(() => {
    if (!ready) return;
    let current = true;
    // `confirmed: null` không bao giờ ghi gì, nên gọi lại vẫn an toàn.
    void send(digest, null).then((next) => {
      if (current && next) setState(next);
    });
    return () => {
      current = false;
    };
    // Chỉ hỏi một lần khi mở; trang được làm mới sau đó thì máy chủ tự so `expected`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const saving = state.step === "asking" && state.saving;
  const text = state.step === "asking" ? state.question : state.step === "refused" ? state.message : "";

  return (
    <ReturnFocus>
      <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {state.step === "refused" ? "Chưa công bố được" : `Công bố "${name}"`}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Kiểm tra các hệ quả trước khi công bố thời khóa biểu.
            </DialogDescription>
          </DialogHeader>
          {state.step === "checking" ? <p role="status">Đang kiểm tra...</p> : null}
          {state.step === "asking" && state.changed ? (
            <p role="alert" className="text-sm font-medium text-destructive">
              Dữ liệu vừa thay đổi, hãy xem lại các hệ quả dưới đây.
            </p>
          ) : null}
          {text ? (
            <div
              // Danh sách dài thì cuộn được bằng bàn phím.
              tabIndex={0}
              role="group"
              aria-label="Nội dung cần xem trước khi công bố"
              className="max-h-[55dvh] overflow-y-auto text-sm whitespace-pre-line"
            >
              {text}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={onClose}>
              {state.step === "refused" ? "Đóng" : "Hủy"}
            </Button>
            {state.step === "asking" ? (
              <Button
                disabled={saving}
                onClick={async () => {
                  setState({ ...state, saving: true });
                  const next = await send(state.expected, state.question);
                  if (next) setState(next);
                }}
              >
                {saving ? <Loader2Icon aria-hidden className="animate-spin" /> : null}
                {saving ? "Đang công bố..." : "Công bố"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ReturnFocus>
  );
}
