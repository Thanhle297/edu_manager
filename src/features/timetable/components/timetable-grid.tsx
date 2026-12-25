"use client";

import {
  ArrowLeftRightIcon,
  BanIcon,
  CalendarX2Icon,
  PlusIcon,
  type LucideIcon,
} from "lucide-react";
import { memo, useState, type RefObject } from "react";

import { cn } from "@/lib/utils";

import type { GridItem, GridModel, GridRow } from "../grid-model";
import { ReasonTip } from "./reason-tip";

export type CellState = "idle" | "selected" | "open" | "swap" | "blocked";

export interface CellMark {
  state: CellState;
  reason?: string;
}

const STATE_TEXT: Record<CellState, string> = {
  idle: "",
  selected: ". Đang chọn",
  open: ". Xếp được vào đây",
  swap: ". Đổi chỗ được",
  blocked: ". Không xếp được: ",
};

const STATE_STYLE: Record<CellState, string> = {
  idle: "hover:bg-muted",
  selected: "bg-primary text-primary-foreground",
  open: "bg-accent outline-2 -outline-offset-3 outline-dashed outline-primary hover:bg-secondary",
  swap: "bg-accent outline-1 -outline-offset-3 outline-dashed outline-primary hover:bg-secondary",
  blocked: "cursor-not-allowed bg-muted text-muted-foreground",
};

const STATE_ICON: Partial<Record<CellState, LucideIcon>> = {
  open: PlusIcon,
  swap: ArrowLeftRightIcon,
  blocked: BanIcon,
};

const ARROWS: Record<string, [row: number, column: number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

/** Ít lớp thì bản in toàn trường ghi "Toán - Đức" trên một dòng để vừa một trang. */
const PRINT_INLINE = "print:group-data-inline/grid:inline";

type CellProps = Pick<GridItem, "id" | "label" | "title" | "subtitle" | "color" | "flag"> & {
  position: string;
  dense: boolean;
  lastRow: boolean;
  /** `null` là bản chỉ xem. */
  state: CellState | null;
  reason?: string;
  tabbable: boolean;
};

/**
 * Chỉ nhận giá trị đơn nên `memo` bỏ qua được mọi ô không đổi: chọn một tiết trong lưới toàn trường
 * chỉ vẽ lại các ô của lớp đó. Sự kiện do lưới xử lý chung.
 */
const GridCell = memo(function GridCell(props: CellProps) {
  const { id, label, title, subtitle, color, flag, position, dense, lastRow, state, reason } = props;
  const frame = cn("h-px border-r border-b p-0", lastRow && "border-b-2");
  const box = cn(
    "relative block size-full overflow-hidden border-l-4 text-left leading-tight",
    "print:min-h-0 print:border-l-2 print:px-0.5 print:py-px print:text-[length:var(--print-size)] print:[&_span]:text-[length:var(--print-size)]",
    dense ? "min-h-10 p-1 whitespace-nowrap" : "min-h-14 px-2 py-1.5",
  );
  const style = { borderLeftColor: color ?? "transparent" };
  const content = title ? (
    <>
      <span className={cn("block font-medium", PRINT_INLINE, dense ? "text-xs" : "text-sm")}>
        {title}
      </span>
      <span
        className={cn(
          "block",
          PRINT_INLINE,
          "print:group-data-inline/grid:before:content-['_-_']",
          dense ? "text-[0.6875rem]" : "text-xs",
        )}
      >
        {subtitle}
      </span>
      {flag ? (
        <span
          className={cn(
            "no-print flex items-center gap-0.5 whitespace-nowrap",
            state !== "selected" && "text-destructive",
            // Lưới toàn trường hẹp nên chỉ hiện biểu tượng.
            dense ? "absolute right-1 bottom-1" : "text-[0.6875rem] font-medium",
          )}
        >
          <CalendarX2Icon aria-hidden className="size-3 shrink-0" />
          <span className={cn(dense && "sr-only")}>{flag}</span>
        </span>
      ) : null}
    </>
  ) : null;

  if (state === null) {
    return (
      <td className={frame}>
        <div data-cell={id} className={box} style={style}>
          {content ?? <span className="sr-only">trống</span>}
        </div>
      </td>
    );
  }
  const Icon = STATE_ICON[state];
  return (
    <td role="gridcell" className={frame}>
      <button
        type="button"
        data-cell={id}
        data-position={position}
        data-state={state}
        data-reason={reason}
        aria-label={`${label}${STATE_TEXT[state]}${reason ?? ""}`}
        aria-pressed={state === "selected"}
        // Không dùng `disabled`: ô vẫn phải nhận tiêu điểm và cú chạm để hiện lý do.
        aria-disabled={state === "blocked" || undefined}
        tabIndex={props.tabbable ? 0 : -1}
        className={cn(
          box,
          "focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid",
          "print:bg-transparent print:text-black print:outline-none",
          STATE_STYLE[state],
        )}
        style={style}
      >
        {content}
        {Icon ? (
          <Icon
            aria-hidden
            className={cn(
              "no-print absolute top-1 right-1 size-3",
              state === "blocked" ? "opacity-60" : "text-primary",
            )}
          />
        ) : null}
      </button>
    </td>
  );
});

const HEADING =
  "border-r border-b bg-muted px-2 py-1.5 font-medium print:static print:px-0.5 print:py-px print:leading-tight";

/** Một dòng của lưới. Đi bằng phím mũi tên chỉ vẽ lại dòng cũ và dòng mới. */
const GridRowView = memo(function GridRowView({
  row,
  rowNumber,
  groupHeader,
  groupSize,
  lastRow,
  printHidden,
  dense,
  marks,
  activeColumn,
}: {
  row: GridRow;
  rowNumber: number;
  /** Chỉ dòng đầu nhóm có. */
  groupHeader?: string;
  groupSize: number;
  lastRow: boolean;
  printHidden: boolean;
  dense: boolean;
  marks: ReadonlyMap<string, CellMark> | null;
  /** Cột của ô nhận Tab nếu nằm ở dòng này, không thì -1. */
  activeColumn: number;
}) {
  return (
    <tr className={printHidden ? "print:hidden" : undefined}>
      {groupHeader ? (
        <th
          scope="rowgroup"
          rowSpan={groupSize}
          className={cn(
            HEADING,
            "sticky left-0 z-10 w-12 min-w-12 border-b-2 px-1 text-center align-middle whitespace-normal print:w-auto print:min-w-0",
          )}
        >
          {groupHeader}
        </th>
      ) : null}
      <th
        scope="row"
        className={cn(
          HEADING,
          "sticky left-12 z-10 text-left font-normal whitespace-nowrap",
          lastRow && "border-b-2",
        )}
      >
        {row.header}
        {row.note ? <span className="block text-xs text-muted-foreground">{row.note}</span> : null}
      </th>
      {row.items.map((item, column) => {
        const mark = marks?.get(item.id);
        return (
          <GridCell
            key={item.id}
            id={item.id}
            label={item.label}
            title={item.title}
            subtitle={item.subtitle}
            color={item.color}
            flag={item.flag}
            position={`${rowNumber},${column}`}
            dense={dense}
            lastRow={lastRow}
            state={marks ? (mark?.state ?? "idle") : null}
            reason={mark?.reason}
            tabbable={column === activeColumn}
          />
        );
      })}
    </tr>
  );
});

/**
 * Dòng cả trường không học, bỏ khi in cho gọn. Dòng đầu mang tên thứ nên chỉ bỏ khi cả ngày trống.
 */
function isBlank(rows: readonly GridRow[], index: number): boolean {
  const empty = (row: GridRow) => row.items.every((item) => !item.slot);
  return index === 0 ? rows.every(empty) : empty(rows[index]);
}

/**
 * Lưới TKB dùng chung cho cả ba chế độ xem. Bản nháp thì theo mẫu "grid" của ARIA: một điểm dừng Tab,
 * phím mũi tên để đi giữa các ô, Enter hoặc phím cách để bấm.
 */
export function TimetableGrid({
  model,
  label,
  dense = false,
  printInline = false,
  marks,
  tipKey,
  container,
  onActivate,
}: {
  model: GridModel;
  label: string;
  dense?: boolean;
  /** Bản in ghi môn và người trên cùng một dòng. */
  printInline?: boolean;
  /** Trạng thái từng ô theo `GridItem.id`; `null` là bản chỉ xem. */
  marks: ReadonlyMap<string, CellMark> | null;
  /** Đổi giá trị thì tắt hộp lý do đang hiện. */
  tipKey: string;
  container: RefObject<HTMLDivElement | null>;
  onActivate?: (id: string) => void;
}) {
  /** Dòng và cột của ô nhận tiêu điểm khi Tab vào lưới. */
  const [active, setActive] = useState([0, 0]);
  const editable = marks !== null;

  function handleKeyDown(event: React.KeyboardEvent<HTMLTableElement>) {
    const step = ARROWS[event.key];
    const position = (event.target as HTMLElement).dataset.position;
    if (!step || !position || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const [row, column] = position.split(",").map(Number);
    container.current
      ?.querySelector<HTMLElement>(`[data-position="${row + step[0]},${column + step[1]}"]`)
      ?.focus();
  }

  // Số dòng đứng trước mỗi nhóm, để đánh số dòng liên tục cho phím mũi tên.
  const offsets = model.groups.map((_, index) =>
    model.groups.slice(0, index).reduce((total, group) => total + group.rows.length, 0),
  );

  return (
    <div
      ref={container}
      data-slot="table-container"
      data-inline={printInline || undefined}
      // Chừa chỗ cho tiêu đề đứng yên khi trình duyệt cuộn tới ô có tiêu điểm.
      className="group/grid relative max-h-[calc(100dvh-5rem)] scroll-pt-12 scroll-pl-38 overflow-auto rounded-lg border print:max-h-none print:rounded-none print:border-0"
    >
      <table
        role={editable ? "grid" : undefined}
        aria-label={label}
        className={cn(
          "w-full border-separate border-spacing-0 text-sm",
          "print:min-w-0 print:table-fixed print:border-t print:border-l print:text-[length:var(--print-size)]",
          !dense && "min-w-[46rem] table-fixed",
        )}
        onKeyDown={handleKeyDown}
        onFocus={(event) => {
          const { position } = (event.target as HTMLElement).dataset;
          if (position) setActive(position.split(",").map(Number));
        }}
        onClick={(event) => {
          const cell = (event.target as Element).closest<HTMLElement>("button[data-cell]");
          if (!cell) return;
          // Safari không đặt tiêu điểm vào nút khi chạm.
          cell.focus();
          onActivate?.(cell.dataset.cell!);
        }}
      >
        <colgroup>
          <col className={cn("w-12", dense ? "print:w-[4%]" : "print:w-[6%]")} />
          <col className={cn("w-24", dense ? "print:w-[6%]" : "print:w-[12%]")} />
          <col span={model.columns.length} />
        </colgroup>
        <thead className="sticky top-0 z-20 print:static">
          <tr>
            <th colSpan={2} className={cn(HEADING, "sticky left-0 z-10 text-left")}>
              {dense ? "Thứ, tiết" : "Tiết"}
            </th>
            {model.columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={cn(HEADING, "text-center", dense && "min-w-18 print:min-w-0")}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        {model.groups.map((group, groupIndex) => (
          <tbody key={group.key}>
            {group.rows.map((row, index) => {
              const rowNumber = offsets[groupIndex] + index;
              return (
                <GridRowView
                  key={row.key}
                  row={row}
                  rowNumber={rowNumber}
                  groupHeader={index === 0 ? group.header : undefined}
                  groupSize={group.rows.length}
                  lastRow={index === group.rows.length - 1}
                  printHidden={dense && isBlank(group.rows, index)}
                  dense={dense}
                  marks={marks}
                  activeColumn={active[0] === rowNumber ? active[1] : -1}
                />
              );
            })}
          </tbody>
        ))}
      </table>
      {editable ? <ReasonTip key={tipKey} grid={container} /> : null}
    </div>
  );
}
