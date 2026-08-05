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
  /** vertical cell padding, per column — empty when the row itself carries padding instead */
  padY?: string;
};

const Ctx = createContext<{ template: string; gap?: string; byKey: Map<string, Column> } | null>(null);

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
  gap,
}: {
  columns: Column[];
  children: ReactNode;
  className?: string;
  /** column gap for tables whose spacing comes from a grid gap instead of per-cell padding */
  gap?: string;
}) {
  const value = useMemo(
    () => ({
      template: columns.map((c) => c.width).join(" "),
      gap,
      byKey: new Map(columns.map((c) => [c.key, c])),
    }),
    [columns, gap],
  );
  return (
    <Ctx.Provider value={value}>
      {/* Fixed-px + 1fr tracks don't reflow at narrow widths — scroll
       * horizontally instead of squeezing columns unreadable on mobile. */}
      <div className="overflow-x-auto">
        <div
          role="table"
          className={cn("min-w-fit overflow-hidden rounded-2xl border border-line bg-surface-sunken", className)}
        >
          <div role="rowgroup" className="contents">
            {children}
          </div>
        </div>
      </div>
    </Ctx.Provider>
  );
}

DataTable.Header = function Header({
  columns,
  className,
  labelClassName,
}: {
  columns: Column[];
  /** row wrapper override — different tables use a slightly different header rule color */
  className?: string;
  /** per-cell text override — tracking/color drift between tables (eyebrow is not one fixed recipe) */
  labelClassName?: string;
}) {
  const { template, gap } = useTable();
  return (
    <div
      role="row"
      className={cn("grid items-center border-b border-white/[0.05]", className)}
      style={{ gridTemplateColumns: template, columnGap: gap }}
    >
      {columns.map((c) => (
        <span
          key={c.key}
          role="columnheader"
          className={cn(
            "py-3 text-eyebrow uppercase tracking-eyebrow-sm text-fg-ghost",
            labelClassName,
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
  style,
}: {
  children: ReactNode;
  isLast?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const { template, gap } = useTable();
  return (
    <div
      role="row"
      className={cn("grid items-center", !isLast && "border-b border-line-subtle", className)}
      style={{ gridTemplateColumns: template, columnGap: gap, ...style }}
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
      className={cn(c?.padY ?? "py-4", c?.padX ?? "px-5", ALIGN[c?.align ?? "left"], c?.numeric && "font-mono", className)}
      style={style}
    >
      {children}
    </div>
  );
};
