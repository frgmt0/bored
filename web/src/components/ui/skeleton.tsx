import type * as React from "react";
import { cn } from "../../lib/utils";

/** Shimmering placeholder — the sweep is transform-only, so it stays cheap. */
export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "relative isolate overflow-hidden rounded-md bg-muted",
        "before:absolute before:inset-0 before:animate-shimmer",
        "before:bg-gradient-to-r before:from-transparent before:via-foreground/[0.07] before:to-transparent",
        className,
      )}
      {...props}
    />
  );
}
