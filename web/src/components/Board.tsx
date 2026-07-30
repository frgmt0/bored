import { useMemo } from "react";
import type { Ticket } from "../lib/types";
import { buildColumns } from "../lib/board";
import { STATE_META } from "../lib/states";
import { cn } from "../lib/utils";
import { TicketCard } from "./TicketCard";

interface Props {
  tickets: Ticket[];
  activeRef: string | null;
  onOpen: (ref: string) => void;
}

export function Board({ tickets, activeRef, onOpen }: Props) {
  const byRef = useMemo(() => new Map(tickets.map((t) => [t.ref, t])), [tickets]);
  const columns = useMemo(() => buildColumns(tickets), [tickets]);
  // Empty terminal columns are hidden until they hold something, so an empty
  // board isn't a wall of blank lanes.
  const visible = columns.filter(
    (c) => c.count > 0 || !["done", "cancelled", "design", "design_review"].includes(c.state),
  );

  return (
    <div className="flex snap-x items-start gap-4 overflow-x-auto px-4 pb-6 sm:px-6 lg:px-8">
      {visible.map((col, laneIdx) => {
        const meta = STATE_META[col.state];
        return (
          <section
            key={col.state}
            aria-label={`${col.label} column`}
            className="flex w-[85vw] max-w-[19rem] shrink-0 snap-start flex-col rounded-xl border border-border/50 bg-muted/40 p-2 sm:w-72"
          >
            <div className="mb-2 flex items-center gap-2 px-1.5 pb-1 pt-1.5">
              <span className={cn("size-2 rounded-full", meta.dot, meta.live && "animate-pulse")} />
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                {col.label}
              </h2>
              <span className="ml-auto rounded-md border border-border/60 bg-background/70 px-1.5 py-px font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                {col.count}
              </span>
            </div>

            <ul className="flex flex-col gap-2">
              {col.cards.length === 0 && (
                <li className="rounded-lg border border-dashed border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
                  Nothing here
                </li>
              )}
              {col.cards.map(({ ticket, children }, cardIdx) => (
                <li key={ticket.ref}>
                  <TicketCard
                    ticket={ticket}
                    byRef={byRef}
                    active={activeRef === ticket.ref}
                    index={laneIdx * 3 + cardIdx}
                    onOpen={onOpen}
                  />
                  {children.length > 0 && (
                    <ul className="ml-3 mt-2 flex flex-col gap-2 border-l-2 border-border pl-3">
                      {children.map((child, childIdx) => (
                        <li key={child.ref}>
                          <TicketCard
                            ticket={child}
                            byRef={byRef}
                            active={activeRef === child.ref}
                            nested
                            index={laneIdx * 3 + cardIdx + childIdx + 1}
                            onOpen={onOpen}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
