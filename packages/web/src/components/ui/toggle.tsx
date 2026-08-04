"use client"

import { Toggle as TogglePrimitive } from "@base-ui/react/toggle"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const toggleVariants = cva(
  "group/toggle inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium whitespace-nowrap transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      /* Which active-state pair a segmented control uses — DraftGG has two,
       * not one: the queue/day filters tint with the pink brand accent,
       * the gameweek picker tints with the green secondary. */
      variant: {
        primary:
          "bg-surface border-line-strong text-fg-muted aria-pressed:bg-primary-tint aria-pressed:border-primary-line aria-pressed:text-primary",
        secondary:
          "bg-surface border-line-strong text-fg-muted aria-pressed:bg-secondary-tint-strong aria-pressed:border-secondary-line-strong aria-pressed:text-secondary",
      },
      size: {
        sm: "px-3 py-1.5 rounded-xl text-meta",
        md: "px-4 py-2 rounded-lg text-ui",
        lg: "px-5 py-2.5 rounded-xl text-ui",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
)

function Toggle({
  className,
  variant = "primary",
  size = "md",
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
