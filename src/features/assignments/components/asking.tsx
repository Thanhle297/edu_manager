"use client";

/** Hộp thoại gửi Server Action mà máy chủ có thể hỏi lại: đồng ý thì gửi kèm nguyên văn câu hỏi. */
import { Loader2Icon } from "lucide-react";
import { useEffect, useState } from "react";

import { ReturnFocus } from "@/components/form-kit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldError, FieldGroup } from "@/components/ui/field";
import type { ActionResult } from "@/lib/action";

const CONNECTION_ERROR = "Không kết nối được tới máy chủ. Vui lòng thử lại.";

type Failure = Extract<ActionResult<never>, { ok: false }>;

async function attempt<D>(run: () => Promise<ActionResult<D>>): Promise<ActionResult<D>> {
  try {
    return await run();
  } catch {
    return { ok: false, message: CONNECTION_ERROR };
  }
}

function Spinner({ active }: { active: boolean }) {
  return active ? <Loader2Icon aria-hidden className="animate-spin" /> : null;
}

/** Nội dung dài, nhiều dòng: cuộn được bằng bàn phím. */
function LongText({ label, children }: { label: string; children: string }) {
  return (
    <div
      tabIndex={0}
      role="group"
      aria-label={label}
      className="max-h-[55dvh] overflow-y-auto rounded-md text-sm whitespace-pre-line outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {children}
    </div>
  );
}

function QuestionDialog({
  title,
  text,
  refused = false,
  changed = false,
  saving,
  confirmLabel,
  destructive = false,
  onConfirm,
  onClose,
}: {
  title: string;
  /** `null` khi còn đang hỏi máy chủ. */
  text: string | null;
  /** Bị từ chối: chỉ đọc rồi đóng. */
  refused?: boolean;
  changed?: boolean;
  saving: boolean;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">Xem kỹ trước khi đồng ý.</DialogDescription>
        </DialogHeader>
        {changed ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            Dữ liệu vừa thay đổi, hãy xem lại nội dung dưới đây.
          </p>
        ) : null}
        {text === null ? (
          <p role="status">Đang kiểm tra...</p>
        ) : (
          <LongText label="Nội dung cần xem trước khi đồng ý">{text}</LongText>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            {refused ? "Đóng" : "Hủy"}
          </Button>
          {!refused && text !== null ? (
            <Button
              variant={destructive ? "destructive" : "default"}
              disabled={saving}
              onClick={onConfirm}
            >
              <Spinner active={saving} />
              {saving ? "Đang lưu..." : confirmLabel}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Gửi dữ liệu biểu mẫu; máy chủ hỏi lại thì mở hộp câu hỏi (`dialog`). */
export function useAsking<V extends object, D>(
  send: (values: V & { confirmed: string | null }) => Promise<ActionResult<D>>,
  onDone: (data: D) => void,
  confirmLabel: string,
) {
  const [asked, setAsked] = useState<{ text: string; values: V; changed: boolean } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saving, setSaving] = useState(false);
  // Nút gửi bị khóa trong lúc lưu nên mất tiêu điểm; ghi lại trước khi gửi.
  const [opener, setOpener] = useState<Element | null>(null);

  async function submit(values: V, confirmed: string | null = null) {
    if (confirmed === null) setOpener(document.activeElement);
    setSaving(true);
    setFailure(null);
    const result = await attempt(() => send({ ...values, confirmed }));
    setSaving(false);
    const text = result.ok ? undefined : result.fieldErrors?.confirm;
    if (text) {
      setAsked({ text, values, changed: confirmed !== null });
      return;
    }
    setAsked(null);
    if (result.ok) onDone(result.data);
    else setFailure(result);
  }

  const dialog = asked ? (
    <ReturnFocus opener={opener}>
      <QuestionDialog
        title="Xác nhận thay đổi"
        text={asked.text}
        changed={asked.changed}
        saving={saving}
        confirmLabel={confirmLabel}
        onConfirm={() => void submit(asked.values, asked.text)}
        onClose={() => setAsked(null)}
      />
    </ReturnFocus>
  ) : null;

  return { submit, failure, saving, dialog };
}

/** Hộp thoại biểu mẫu; lỗi chung hiện trên nút gửi. */
export function FormShell({
  title,
  description,
  failure,
  saving,
  submitLabel,
  onSubmit,
  onClose,
  wide = false,
  children,
}: {
  title: string;
  description?: string;
  failure: string | null;
  saving: boolean;
  submitLabel: string;
  onSubmit: (event: React.FormEvent) => void;
  onClose: () => void;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <ReturnFocus>
      <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
        <DialogContent
          className={wide ? "max-h-[90dvh] overflow-y-auto sm:max-w-2xl" : "max-h-[90dvh] overflow-y-auto"}
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description ? <DialogDescription>{description}</DialogDescription> : null}
          </DialogHeader>
          <form method="post" noValidate onSubmit={onSubmit}>
            <FieldGroup>
              {children}
              {failure ? (
                <FieldError className="max-h-40 overflow-y-auto whitespace-pre-line">
                  {failure}
                </FieldError>
              ) : null}
              <DialogFooter>
                <Button type="submit" disabled={saving}>
                  <Spinner active={saving} />
                  {saving ? "Đang lưu..." : submitLabel}
                </Button>
              </DialogFooter>
            </FieldGroup>
          </form>
        </DialogContent>
      </Dialog>
    </ReturnFocus>
  );
}

type ActionState =
  | { step: "checking" }
  | { step: "refused"; message: string }
  | { step: "asking"; question: string; changed: boolean; saving: boolean };

/** Thao tác không có biểu mẫu (xóa, chép): hỏi máy chủ hệ quả trước, làm khi người dùng đồng ý. */
export function ConfirmActionDialog<D>({
  title,
  confirmLabel,
  destructive,
  send,
  onDone,
  onClose,
}: {
  title: string;
  confirmLabel: string;
  destructive?: boolean;
  /** `confirmed: null` không bao giờ ghi gì. */
  send: (confirmed: string | null) => Promise<ActionResult<D>>;
  onDone: (data: D) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<ActionState>({ step: "checking" });

  async function run(confirmed: string | null): Promise<ActionState | null> {
    const result = await attempt(() => send(confirmed));
    if (result.ok) {
      onDone(result.data);
      return null;
    }
    const question = result.fieldErrors?.confirm;
    return question
      ? { step: "asking", question, changed: confirmed !== null, saving: false }
      : { step: "refused", message: result.message };
  }

  useEffect(() => {
    let current = true;
    void run(null).then((next) => {
      if (current && next) setState(next);
    });
    return () => {
      current = false;
    };
    // Chỉ hỏi một lần khi mở.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ReturnFocus>
      <QuestionDialog
        title={title}
        text={
          state.step === "asking" ? state.question : state.step === "refused" ? state.message : null
        }
        refused={state.step === "refused"}
        changed={state.step === "asking" && state.changed}
        saving={state.step === "asking" && state.saving}
        confirmLabel={confirmLabel}
        destructive={destructive}
        onConfirm={async () => {
          if (state.step !== "asking") return;
          setState({ ...state, saving: true });
          const next = await run(state.question);
          if (next) setState(next);
        }}
        onClose={onClose}
      />
    </ReturnFocus>
  );
}
