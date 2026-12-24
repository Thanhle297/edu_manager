import Link from "next/link";

import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-4 text-center">
      <h1 className="text-xl font-semibold text-primary">Không tìm thấy trang</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        Trang này không tồn tại hoặc đang được xây dựng.
      </p>
      <Button asChild className="h-11 md:h-9">
        <Link href="/">Về trang chính</Link>
      </Button>
    </main>
  );
}
