import { cn } from "@/lib/utils";

/** Ô chọn gốc của trình duyệt: dễ bấm trên điện thoại. */
export function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-11 w-full rounded-lg border border-input bg-background px-2 text-sm md:h-9",
        className,
      )}
      {...props}
    />
  );
}
