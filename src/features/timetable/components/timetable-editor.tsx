"use client";

import { Loader2Icon, Undo2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useOptimistic, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useHydrated } from "@/components/use-hydrated";
import {
  cellKey,
  cellLabel,
  isAssignmentActive,
  nameLookup,
  remainingPeriods,
  staffNameLookup,
} from "@/domain";
import type { ActionResult } from "@/lib/action";

import { changeTimetable } from "../actions";
import {
  applyChange,
  describeChange,
  findLesson,
  invertChange,
  lessonOf,
  targetReasons,
  type Selection,
} from "../change";
import { buildGrid, scopedId, type GridItem } from "../grid-model";
import type { TimetableSheet } from "../queries";
import type { SlotChange } from "../schemas";
import { isInView, viewHref, type TimetableViewState } from "../view";
import { IssueList } from "./issue-list";
import { RemainingTray, type TrayItem } from "./remaining-tray";
import { TimetableGrid, type CellMark } from "./timetable-grid";

const CONNECTION_ERROR = "Không kết nối được tới máy chủ. Vui lòng thử lại.";
const MAX_HISTORY = 50;

/** Cỡ chữ khi in lưới toàn trường, để đủ số lớp trên bề ngang A4. */
function printSize(classCount: number): string {
  if (classCount <= 10) return "7.5pt";
  return classCount <= 18 ? "7pt" : "5.5pt";
}

const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1);

export function TimetableEditor({
  sheet,
  view,
  saving,
  startSaving,
  onViewChange,
}: {
  sheet: TimetableSheet;
  view: TimetableViewState;
  /** Còn thao tác đang chờ máy chủ. */
  saving: boolean;
  startSaving: React.TransitionStartFunction;
  onViewChange: (view: TimetableViewState) => void;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { version, assignments, applied } = sheet;
  const editable = version.status === "draft";

  // Hiện ngay kết quả tạm; máy chủ trả lời xong thì React bỏ phần tạm và dùng `sheet.slots` mới.
  const [slots, applyOptimistic] = useOptimistic(sheet.slots, (current, change: SlotChange) =>
    applyChange(current, change, assignments),
  );
  const [chosen, setChosen] = useState<Selection | null>(null);
  const [history, setHistory] = useState<SlotChange[]>([]);
  const [message, setMessage] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  /** Bọc hai nút "Gỡ ra", "Bỏ chọn", chỉ có khi đang chọn. */
  const selectionActions = useRef<HTMLDivElement>(null);

  const data = useMemo(() => ({ ...sheet, slots }), [sheet, slots]);
  const model = useMemo(() => buildGrid(data, view, editable), [data, view, editable]);
  const items = useMemo(
    () =>
      new Map(
        model.groups
          .flatMap((group) => group.rows.flatMap((row) => row.items))
          .map((item): [string, GridItem] => [item.id, item]),
      ),
    [model],
  );

  const names = useMemo(() => {
    const className = nameLookup(sheet.classes, "Lớp");
    const staffName = staffNameLookup(sheet.staff);
    const subjects = new Map(sheet.subjects.map((subject) => [subject.id, subject]));
    const byId = new Map(sheet.assignments.map((item) => [item.id, item]));
    return {
      className,
      staffName,
      subject: (id: number) => subjects.get(id),
      assignment: (id: number) => byId.get(id),
      lesson: (id: number) => {
        const item = byId.get(id);
        if (!item) return "tiết";
        return `${subjects.get(item.subjectId)?.name} lớp ${className(item.classId)}`;
      },
    };
  }, [sheet]);

  // Mục đang chọn chỉ còn nghĩa khi vẫn tồn tại và nằm trong lưới đang xem. Lớp và GV của tiết đã xếp
  // lấy từ chính tiết đó, để tiết có phân công không còn hợp lệ vẫn chọn và gỡ ra được.
  const target = useMemo(() => {
    if (!chosen || !editable) return null;
    const found =
      chosen.kind === "slot"
        ? findLesson(slots, chosen.lesson)
        : names.assignment(chosen.assignmentId);
    return found && isInView(view, found) ? found : null;
  }, [chosen, editable, slots, names, view]);
  const selection = target ? chosen : null;
  // Lưới toàn trường chỉ đánh dấu cột của lớp có tiết đang chọn.
  const scopeId = view.mode === "gv" ? target?.staffId : target?.classId;

  const marks = useMemo(() => {
    const result = new Map<string, CellMark>();
    if (!selection || scopeId === undefined) return result;
    const scoped = [...items.values()].filter((item) => item.id.startsWith(`${scopeId}|`));
    const occupants = new Map(scoped.map((item) => [cellKey(item.cell), item.slot]));
    const reasons = targetReasons(
      data,
      selection,
      scoped.map((item) => item.cell),
      (cell) => occupants.get(cellKey(cell)),
    );
    for (const [key, reason] of reasons) {
      const state = occupants.get(key) ? "swap" : "open";
      result.set(`${scopeId}|${key}`, reason === null ? { state } : { state: "blocked", reason });
    }
    if (selection.kind === "slot") {
      result.set(scopedId(scopeId, selection.lesson.cell), { state: "selected" });
    }
    return result;
  }, [selection, scopeId, items, data]);

  const tray = useMemo(
    () =>
      // Phân công hết hiệu lực vào ngày áp dụng thì không xếp nữa, chỉ nêu ở danh sách vấn đề.
      remainingPeriods(
        assignments.filter((item) => isAssignmentActive(item, applied.from)),
        slots,
      )
        .filter((row) => isInView(view, names.assignment(row.assignmentId)!))
        .map((row): TrayItem => {
          const { subjectId, classId, staffId } = names.assignment(row.assignmentId)!;
          const subject = names.subject(subjectId);
          return {
            ...row,
            title: subject?.name ?? "",
            subtitle:
              view.mode === "gv" ? `Lớp ${names.className(classId)}` : names.staffName(staffId),
            color: subject?.color ?? "transparent",
          };
        }),
    [assignments, applied, slots, view, names],
  );

  /** `undone` là bước đang được hoàn tác, khi `change` là bước ngược của nó. */
  function run(change: SlotChange, undone?: SlotChange) {
    setHistory((steps) =>
      undone ? steps.filter((step) => step !== undone) : [...steps, change].slice(-MAX_HISTORY),
    );
    const text = describeChange(change, names.lesson);
    setMessage(undone ? `Đã hoàn tác: ${text}.` : `Đã ${text}.`);
    startSaving(async () => {
      applyOptimistic(change);
      let result: ActionResult;
      try {
        result = await changeTimetable({ versionId: version.id, change });
      } catch {
        // Không biết máy chủ đã ghi hay chưa nên phải đọc lại.
        result = { ok: false, message: CONNECTION_ERROR };
        if (undone) setHistory((steps) => [...steps, undone]);
        router.refresh();
      }
      if (result.ok) return;
      setHistory((steps) => steps.filter((step) => step !== change));
      setMessage(`Không ${text} được. ${result.message}`);
      toast.error(result.message);
    });
  }

  const focusCell = (id: string) =>
    container.current?.querySelector<HTMLElement>(`[data-cell="${id}"]`)?.focus();

  /**
   * Bỏ chọn. Tiêu điểm đang ở nút "Gỡ ra" hoặc "Bỏ chọn" thì về mục vừa chọn, vì hai nút này biến mất
   * theo; ở chỗ khác thì để yên.
   */
  function unselect() {
    setChosen(null);
    if (!selection || !selectionActions.current?.contains(document.activeElement)) return;
    if (selection.kind === "slot" && scopeId !== undefined) {
      focusCell(scopedId(scopeId, selection.lesson.cell));
      return;
    }
    // Lưới toàn trường không có khay, khi đó về ô nhận Tab của lưới.
    const item =
      selection.kind === "assignment"
        ? root.current?.querySelector<HTMLElement>(`[data-assignment="${selection.assignmentId}"]`)
        : null;
    (item ?? container.current?.querySelector<HTMLElement>('[data-cell][tabindex="0"]'))?.focus();
  }

  function activate(id: string) {
    const item = items.get(id);
    if (!item) return;
    const mark = marks.get(id);
    if (mark?.state === "blocked") return;
    if (mark?.state === "selected") {
      setChosen(null);
      return;
    }
    if (!selection || !mark) {
      // Chưa chọn gì, hoặc bấm sang lớp khác ở lưới toàn trường: chọn tiết vừa bấm.
      setChosen(item.slot ? { kind: "slot", lesson: lessonOf(item.slot) } : null);
      return;
    }
    if (selection.kind === "assignment") {
      const { assignmentId } = selection;
      const left = tray.find((row) => row.assignmentId === assignmentId)?.remainingPeriods ?? 0;
      // Còn tiết thì giữ lựa chọn để xếp tiếp ngay ô khác.
      if (left <= 1) setChosen(null);
      run({ kind: "place", lesson: { assignmentId, cell: item.cell } });
      return;
    }
    setChosen(null);
    const { lesson } = selection;
    run(
      item.slot
        ? { kind: "swap", first: lesson, second: lessonOf(item.slot) }
        : { kind: "move", lesson, to: item.cell },
    );
  }

  function removeSelected() {
    if (selection?.kind !== "slot" || scopeId === undefined) return;
    const { lesson } = selection;
    setChosen(null);
    run({ kind: "remove", lesson });
    // Nút "Gỡ ra" biến mất nên đưa tiêu điểm về ô vừa gỡ.
    focusCell(scopedId(scopeId, lesson.cell));
  }

  function undo() {
    const last = history.at(-1);
    if (!last) return;
    unselect();
    run(invertChange(last), last);
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape" && selection) {
      unselect();
    } else if (event.key === "Delete" && selection?.kind === "slot") {
      event.preventDefault();
      removeSelected();
    } else if (event.key.toLowerCase() === "z" && (event.ctrlKey || event.metaKey) && !event.shiftKey) {
      event.preventDefault();
      undo();
    }
  }

  const selectedId =
    selection?.kind === "slot" ? selection.lesson.assignmentId : (selection?.assignmentId ?? null);
  let hint = "Chọn một tiết ở khay hoặc một tiết đã xếp để bắt đầu.";
  if (view.mode === "truong") hint = "Bấm một tiết để chuyển, đổi chỗ hoặc gỡ ra.";
  if (selection && target && selectedId !== null) {
    const lesson = `${capitalize(names.lesson(selectedId))} (${names.staffName(target.staffId)})`;
    hint =
      selection.kind === "slot"
        ? `Đang chọn: ${lesson}, ${cellLabel(selection.lesson.cell)}. Bấm ô trống để chuyển, bấm tiết khác để đổi chỗ.`
        : `Đang chọn: ${lesson}. Bấm một ô trống được tô màu để xếp.`;
  }

  const scope =
    view.mode === "truong"
      ? "toàn trường"
      : view.mode === "gv"
        ? `giáo viên ${names.staffName(view.staffId ?? 0)}`
        : `lớp ${names.className(view.classId ?? 0)}`;

  return (
    <div
      ref={root}
      className="space-y-3"
      // Chưa chạy được JavaScript thì chưa nhận cú bấm nào, thay vì nhận rồi bỏ qua.
      inert={!hydrated}
      onKeyDown={editable ? handleKeyDown : undefined}
    >
      {editable ? (
        <div className="no-print flex min-h-22 flex-wrap items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm">
          <div className="min-w-0 flex-1 basis-64">
            <p>{hint}</p>
            <p role="status" className="text-muted-foreground">
              {message}
            </p>
          </div>
          {saving ? (
            <span className="flex items-center gap-1 text-muted-foreground">
              <Loader2Icon aria-hidden className="size-4 animate-spin" />
              Đang lưu...
            </span>
          ) : null}
          {selection ? (
            <div ref={selectionActions} className="contents">
              {selection.kind === "slot" ? (
                <Button variant="destructive" className="max-md:h-11" onClick={removeSelected}>
                  Gỡ ra
                </Button>
              ) : null}
              <Button variant="outline" className="max-md:h-11" onClick={unselect}>
                Bỏ chọn
              </Button>
            </div>
          ) : null}
          <Button
            variant="outline"
            // Không khóa hẳn nút, để không mất tiêu điểm sau khi hoàn tác bước cuối.
            aria-disabled={history.length === 0}
            className="aria-disabled:opacity-50 max-md:h-11"
            onClick={undo}
          >
            <Undo2Icon aria-hidden />
            Hoàn tác
          </Button>
        </div>
      ) : null}
      <div className="flex flex-col gap-4 lg:flex-row">
        {view.mode !== "truong" ? (
          <RemainingTray
            items={tray}
            selectedId={selection?.kind === "assignment" ? selection.assignmentId : null}
            editable={editable}
            emptyMessage={tray.length === 0 ? "Chưa có phân công." : "Đã xếp đủ tiết."}
            onSelect={(assignmentId) =>
              setChosen(
                selection?.kind === "assignment" && selection.assignmentId === assignmentId
                  ? null
                  : { kind: "assignment", assignmentId },
              )
            }
          />
        ) : null}
        <div
          className="min-w-0 flex-1"
          style={
            {
              "--print-size": view.mode === "truong" ? printSize(sheet.classes.length) : "10pt",
            } as React.CSSProperties
          }
        >
          <TimetableGrid
            // Lưới đổi số cột thì ô nhận Tab phải về đầu.
            key={view.mode}
            model={model}
            label={`Thời khóa biểu ${scope}`}
            dense={view.mode === "truong"}
            printInline={view.mode === "truong" && sheet.classes.length <= 10}
            marks={editable ? marks : null}
            tipKey={JSON.stringify([selection, view])}
            container={container}
            onActivate={activate}
          />
        </div>
      </div>
      <IssueList
        data={data}
        draft={editable}
        hrefOfClass={(classId) => viewHref(version.id, { ...view, mode: "lop", classId })}
        onOpenClass={(classId) => onViewChange({ ...view, mode: "lop", classId })}
      />
    </div>
  );
}
