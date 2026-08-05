import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PageHeader({
  eyebrow,
  title,
  description,
  back,
  action,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  back?: { to: string; label: string };
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-y-4 border-b border-line pb-6", className)}>
      <div>
        {back && (
          <Link to={back.to} className="text-meta text-fg-subtle transition-colors">
            ← {back.label}
          </Link>
        )}
        {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
        <h1
          className={cn(
            "text-2xl font-semibold tracking-tight text-foreground xl:text-3xl",
            back && !eyebrow && "mt-2",
          )}
        >
          {title}
        </h1>
        {description && <p className="mt-0.5 text-meta text-fg-muted">{description}</p>}
      </div>
      {action}
    </div>
  );
}
