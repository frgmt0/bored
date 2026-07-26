/** Per-state visual metadata — one desaturated hue per column, accent for live work. */
import type { TicketState } from "./types";
import { STATE_LABEL } from "./board";

type BadgeVariant = "default" | "secondary" | "muted" | "success" | "warning" | "destructive";

interface StateMeta {
  label: string;
  dot: string;
  badge: BadgeVariant;
  /** the live column pulses its indicator */
  live?: boolean;
}

export const STATE_META: Record<TicketState, StateMeta> = {
  backlog: { label: STATE_LABEL.backlog, dot: "bg-muted-foreground/40", badge: "muted" },
  todo: { label: STATE_LABEL.todo, dot: "bg-muted-foreground", badge: "secondary" },
  design: { label: STATE_LABEL.design, dot: "bg-primary/50", badge: "secondary" },
  design_review: {
    label: STATE_LABEL.design_review,
    dot: "bg-primary/70",
    badge: "warning",
  },
  in_progress: {
    label: STATE_LABEL.in_progress,
    dot: "bg-primary",
    badge: "default",
    live: true,
  },
  in_review: { label: STATE_LABEL.in_review, dot: "bg-warning", badge: "warning" },
  done: { label: STATE_LABEL.done, dot: "bg-success", badge: "success" },
  cancelled: { label: STATE_LABEL.cancelled, dot: "bg-destructive/70", badge: "destructive" },
};
