import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center gap-2 border bg-clip-padding font-medium whitespace-nowrap transition-all outline-none select-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary-tint border-primary-line text-primary",
        secondary: "bg-secondary-tint border-secondary-line text-secondary",
        muted: "bg-surface border-line-strong text-fg-muted",
        ghost: "bg-transparent border-line-strong text-text-1/40",
        destructive:
          "bg-destructive-tint border-destructive-line text-destructive-foreground",
        bare: "bg-transparent border-transparent text-fg-ghost hover:bg-accent",
      },
      size: {
        xs: "text-meta px-3 py-1.5 rounded-lg",
        sm: "text-ui px-3.5 py-1.5 rounded-lg",
        md: "text-ui px-4 py-2 rounded-lg",
        lg: "text-ui px-5 py-2.5 rounded-xl",
        icon: "size-9 rounded-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "md",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "md",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
