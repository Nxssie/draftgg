import { createContext, useContext, useMemo, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type Column = {
  key: string;
  label?: ReactNode;
  /** any CSS grid track: "44px" | "1fr" | "minmax(0,1fr)" */
  width: string;
  align?: "left" | "center" | "right";
  /** numerics render mono — the "all numbers are mono" rule, enforced structurally */
  numeric?: boolean;
  /** horizontal cell padding, per column — some tables use px-4 on one column */
  padX?: string;
};

const Ctx = createContext<{ template: string; byKey: Map<string, Column> } | null>(null);

function useTable() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("DataTable.Header/Row/Cell must be used inside <DataTable>");
  return ctx;
}

const ALIGN = { left: "text-left", center: "text-center", right: "text-right" } as const;

export function DataTable({
  columns,
  children,
  className,
}: {
  columns: Column[];
  children: ReactNode;
  className?: string;
}) {
  const value = useMemo(
    () => ({
      template: columns.map((c) => c.width).join(" "),
      byKey: new Map(columns.map((c) => [c.key, c])),
    }),
    [columns],
  );
  return (
    <Ctx.Provider value={value}>
      <div role="table" className={cn("overflow-hidden rounded-2xl border border-line bg-surface-sunken", className)}>
        <div role="rowgroup" className="contents">
          {children}
        </div>
      </div>
    </Ctx.Provider>
  );
}

DataTable.Header = function Header({ columns }: { columns: Column[] }) {
  const { template } = useTable();
  return (
    <div
      role="row"
      className="grid items-center border-b border-white/[0.05]"
      style={{ gridTemplateColumns: template }}
    >
      {columns.map((c) => (
        <span
          key={c.key}
          role="columnheader"
          className={cn(
            "py-3 text-eyebrow uppercase tracking-eyebrow-sm text-fg-ghost",
            c.padX ?? "px-5",
            ALIGN[c.align ?? "left"],
          )}
        >
          {c.label}
        </span>
      ))}
    </div>
  );
};

DataTable.Row = function Row({
  children,
  isLast,
  className,
}: {
  children: ReactNode;
  isLast?: boolean;
  className?: string;
}) {
  const { template } = useTable();
  return (
    <div
      role="row"
      className={cn("grid items-center", !isLast && "border-b border-line-subtle", className)}
      style={{ gridTemplateColumns: template }}
    >
      {children}
    </div>
  );
};

DataTable.Cell = function Cell({
  col,
  children,
  className,
  style,
}: {
  col: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  const { byKey } = useTable();
  const c = byKey.get(col);
  return (
    <div
      role="cell"
      className={cn("py-4", c?.padX ?? "px-5", ALIGN[c?.align ?? "left"], c?.numeric && "font-mono", className)}
      style={style}
    >
      {children}
    </div>
  );
};
