import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function EmptyState({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-2xl border border-line bg-surface p-10 text-center", className)}>
      <p className="text-ui text-fg-subtle">{children}</p>
    </div>
  );
}
