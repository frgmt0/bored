import type { CSSProperties } from "react";
import { CircleDot, Circle, GitBranch, Ban } from "lucide-react";
import type { Ticket } from "../lib/types";
import { unmetNeeds } from "../lib/board";
import { STATE_META } from "../lib/states";
import { castLabel } from "../lib/format";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

interface Props {
  ticket: Ticket;
  byRef: Map<string, Ticket>;
  active: boolean;
  nested?: boolean;
  /** stagger position for the entrance cascade */
  index?: number;
  onOpen: (ref: string) => void;
}

export function TicketCard({ ticket, byRef, active, nested, index = 0, onOpen }: Props) {
  const meta = STATE_META[ticket.state];
  const blocked = unmetNeeds(ticket, byRef);
  const isBlocked = blocked.length > 0;
  const childCount = ticket.children.length;

  return (
    <button
      type="button"
      onClick={() => onOpen(ticket.ref)}
      aria-label={`Open ticket ${ticket.ref}: ${ticket.title}`}
      style={{ "--i": index } as CSSProperties}
      className={cn(
        "group w-full animate-card-in rounded-lg border bg-card p-3 text-left shadow-sm",
        "[animation-delay:calc(var(--i,0)*40ms)]",
        "transition-[border-color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]",
        "hover:-translate-y-0.5 hover:border-primary/45 hover:shadow-md active:translate-y-0 active:scale-[0.99] active:shadow-sm",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        active ? "border-primary ring-1 ring-primary/40" : "border-border",
        nested && "bg-card/60",
      )}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn("size-2 shrink-0 rounded-full", meta.dot, meta.live && "animate-pulse")}
          aria-hidden
        />
        <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
          {ticket.ref}
        </span>
        {ticket.parent && (
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            ↳ {ticket.parent}
          </span>
        )}
        <span className="ml-auto flex items-center">
          <StaffedPip staffed={ticket.staffed} />
        </span>
      </div>

      <p className="mt-1.5 line-clamp-2 text-sm font-medium leading-snug text-foreground">
        {ticket.title}
      </p>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {isBlocked && (
          <Badge variant="destructive" title={`Blocked on ${blocked.join(", ")}`}>
            <Ban className="size-3" />
            Blocked · {blocked.join(", ")}
          </Badge>
        )}
        {ticket.state === "cancelled" && !isBlocked && (
          <Badge variant="muted">
            <Ban className="size-3" /> Cancelled
          </Badge>
        )}
        {childCount > 0 && (
          <Badge variant="outline">
            <GitBranch className="size-3" />
            {childCount} {childCount === 1 ? "subtask" : "subtasks"}
          </Badge>
        )}
        <span className="ml-auto max-w-[55%] truncate font-mono text-[11px] text-muted-foreground">
          {castLabel(ticket.cast)}
        </span>
      </div>
    </button>
  );
}

function StaffedPip({ staffed }: { staffed: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="flex items-center text-muted-foreground">
          {staffed ? (
            <CircleDot className="size-3.5 text-primary" />
          ) : (
            <Circle className="size-3.5" />
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>{staffed ? "Staffed — a run is open" : "Not staffed yet"}</TooltipContent>
    </Tooltip>
  );
}
