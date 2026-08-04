import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Stat({
  value,
  caption,
  align = "left",
  tone,
  className,
}: {
  value: ReactNode;
  caption?: ReactNode;
  align?: "left" | "right";
  tone?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col", align === "right" && "items-end text-right", className)}>
      <span className="font-mono text-ui font-medium" style={tone ? { color: tone } : undefined}>
        {value}
      </span>
      {caption && <span className="text-label text-fg-subtle">{caption}</span>}
    </div>
  );
}
