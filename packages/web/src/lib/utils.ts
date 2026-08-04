import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// tailwind-merge ships with no knowledge of this project's @theme extensions.
// Without registering them, any two unrecognized `text-*`/`bg-*`/`border-*`
// classes (e.g. a custom font-size token and a custom color token) fall into
// the same permissive fallback group and silently drop one another — see the
// DraftGG token names below, which is why this list exists.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      color: [
        "surface", "surface-sunken", "surface-raised", "surface-hover",
        "line", "line-subtle", "line-strong",
        "fg-label", "fg-muted", "fg-subtle", "fg-faint", "fg-ghost", "fg-glyph",
        "primary-tint", "primary-line",
        "secondary-tint", "secondary-line", "secondary-tint-strong", "secondary-line-strong",
        "destructive-tint", "destructive-line", "destructive-text-legacy",
        "ink", "pink", "green", "cream", "text-1", "text-2",
        "win", "win-fg", "loss", "loss-fg", "gold",
      ],
      text: ["eyebrow", "label", "meta", "ui", "item", "lead"],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
