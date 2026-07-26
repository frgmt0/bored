import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Eye, RefreshCw } from "lucide-react";
import type { Ticket } from "./lib/types";
import { api, boardConfig, encodeRef } from "./lib/api";
import { usePoll } from "./hooks/usePoll";
import { cn } from "./lib/utils";
import { Board } from "./components/Board";
import { TicketDetail } from "./components/TicketDetail";
import { ThemeToggle } from "./components/ThemeToggle";
import { Button } from "./components/ui/button";
import { Badge } from "./components/ui/badge";
import { Skeleton } from "./components/ui/skeleton";

const BOARD_POLL_MS = 5000;

/** The open ticket ref lives in the URL path (/tickets/%2312) so links share. */
function refFromPath(): string | null {
  const m = /^\/tickets\/([^/]+)$/.exec(window.location.pathname);
  return m ? decodeURIComponent(m[1]) : null;
}

export function App() {
  const { readOnly } = boardConfig();
  const [openRef, setOpenRef] = useState<string | null>(refFromPath);

  useEffect(() => {
    const onPop = () => setOpenRef(refFromPath());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const open = useCallback((ref: string) => {
    window.history.pushState({}, "", `/tickets/${encodeRef(ref)}`);
    setOpenRef(ref);
  }, []);

  const close = useCallback(() => {
    window.history.pushState({}, "", "/");
    setOpenRef(null);
  }, []);

  const board = usePoll<Ticket[]>((s) => api.board(s), BOARD_POLL_MS);
  const tickets = board.data ?? [];

  const running = useMemo(
    () => tickets.filter((t) => t.state === "in_progress").length,
    [tickets],
  );

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur">
        <div className="flex items-center gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <a href="/" className="flex items-center gap-2.5" aria-label="bored — board home">
            <BrandMark />
            <div className="leading-tight">
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold tracking-tight">bored</span>
                {readOnly && (
                  <Badge variant="outline" className="gap-1">
                    <Eye className="size-3" /> read-only
                  </Badge>
                )}
              </div>
              <span className="hidden text-xs text-muted-foreground sm:block">
                run-of-show tracker
              </span>
            </div>
          </a>

          <div className="ml-auto flex items-center gap-2">
            <div className="hidden items-center gap-2 text-xs text-muted-foreground sm:flex">
              <LiveDot active={running > 0} />
              <span className="tabular-nums">
                {running} running · {tickets.length} tickets
              </span>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={board.refresh}
              aria-label="Refresh board"
              title="Refresh"
            >
              <RefreshCw className={cn(board.loading && "animate-spin")} />
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="flex-1 py-4">
        {board.error && tickets.length === 0 ? (
          <div className="mx-auto mt-16 flex max-w-sm flex-col items-center gap-3 text-center">
            <AlertTriangle className="size-8 text-warning" />
            <p className="text-sm text-muted-foreground">
              Couldn't reach the tracker — {board.error.message}.
            </p>
            <Button variant="outline" size="sm" onClick={board.refresh}>
              <RefreshCw /> Retry
            </Button>
          </div>
        ) : !board.ready ? (
          <BoardSkeleton />
        ) : tickets.length === 0 ? (
          <div className="mx-auto mt-16 max-w-sm text-center text-sm text-muted-foreground">
            No tickets on the board yet.
          </div>
        ) : (
          <Board tickets={tickets} activeRef={openRef} onOpen={open} />
        )}
      </main>

      <TicketDetail openRef={openRef} readOnly={readOnly} onClose={close} onOpen={open} />
    </div>
  );
}

function BrandMark() {
  return (
    <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
      <span className="flex items-end gap-0.5" aria-hidden>
        <span className="h-3.5 w-1 rounded-sm bg-current" />
        <span className="h-2.5 w-1 rounded-sm bg-current opacity-80" />
        <span className="h-1.5 w-1 rounded-sm bg-current opacity-60" />
      </span>
    </span>
  );
}

function LiveDot({ active }: { active: boolean }) {
  return (
    <span className="relative flex size-2">
      {active && (
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60" />
      )}
      <span
        className={cn(
          "relative inline-flex size-2 rounded-full",
          active ? "bg-primary" : "bg-muted-foreground/40",
        )}
      />
    </span>
  );
}

function BoardSkeleton() {
  return (
    <div className="flex gap-4 px-4 sm:px-6 lg:px-8">
      {Array.from({ length: 4 }).map((_, c) => (
        <div key={c} className="w-72 shrink-0 space-y-2.5">
          <Skeleton className="mb-3 h-5 w-24" />
          {Array.from({ length: 3 - (c % 2) }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ))}
    </div>
  );
}
