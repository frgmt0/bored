import { useEffect, useRef, type CSSProperties } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  CircleDot,
  Circle,
  ClipboardList,
  ListTree,
  Radio,
} from "lucide-react";
import type { RunEvent, TicketStatus } from "../lib/types";
import { api } from "../lib/api";
import { usePoll } from "../hooks/usePoll";
import { STATE_META } from "../lib/states";
import { castLabel, relativeTime } from "../lib/format";
import { cn } from "../lib/utils";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Separator } from "./ui/separator";
import { ScrollArea } from "./ui/scroll-area";
import { Skeleton } from "./ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Sheet, SheetContent } from "./ui/sheet";
import { TicketActions } from "./TicketActions";

const POLL_MS = 4000;

interface Props {
  openRef: string | null;
  readOnly: boolean;
  onClose: () => void;
  onOpen: (ref: string) => void;
}

export function TicketDetail({ openRef, readOnly, onClose, onOpen }: Props) {
  return (
    <Sheet open={openRef != null} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="w-full gap-0 p-0 sm:max-w-xl">
        {openRef != null && (
          <DetailBody
            key={openRef}
            ticketRef={openRef}
            readOnly={readOnly}
            onOpen={onOpen}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function DetailBody({
  ticketRef,
  readOnly,
  onOpen,
}: {
  ticketRef: string;
  readOnly: boolean;
  onOpen: (ref: string) => void;
}) {
  const status = usePoll<TicketStatus>((s) => api.ticket(ticketRef, s), POLL_MS, ticketRef);
  const t = status.data?.ticket;

  if (!status.ready && !t) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (status.error || !t || !status.data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <AlertTriangle className="size-8 text-warning" />
        <p className="text-sm text-muted-foreground">
          Couldn't load <span className="font-mono text-foreground">{ticketRef}</span>
          {status.error ? ` — ${status.error.message}` : ""}.
        </p>
      </div>
    );
  }

  const data = status.data;
  const meta = STATE_META[t.state];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="border-b border-border px-6 pb-4 pt-6">
        <div className="flex items-center gap-2">
          <span className={cn("size-2 rounded-full", meta.dot, meta.live && "animate-pulse")} />
          <span className="font-mono text-sm font-semibold tabular-nums">{t.ref}</span>
          <Badge variant={meta.badge}>{meta.label}</Badge>
          {t.staffed ? (
            <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
              <CircleDot className="size-3.5 text-primary" /> staffed
            </span>
          ) : (
            <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
              <Circle className="size-3.5" /> unstaffed
            </span>
          )}
        </div>
        <h2 className="mt-2 pr-8 text-lg font-semibold leading-tight text-foreground">
          {t.title}
        </h2>
        {t.stateReason && (
          <div className="mt-3 flex gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-foreground">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            <span>{t.stateReason}</span>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="font-mono">{castLabel(t.cast)}</span>
          <span>updated {relativeTime(t.updatedAt)}</span>
          {data.run && (
            <span className="tabular-nums">
              run {data.run.status} · ${data.run.spend.usd.toFixed(2)}
            </span>
          )}
        </div>

        {!readOnly ? (
          <div className="mt-4">
            <TicketActions status={data} onChange={status.refresh} />
          </div>
        ) : (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <Radio className="size-3.5" /> Read-only view — actions are disabled.
          </div>
        )}
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1">
        <Tabs defaultValue="journal" className="flex h-full flex-col">
          <div className="px-6 pt-4">
            <TabsList>
              <TabsTrigger value="journal">
                <ClipboardList className="size-3.5" /> Journal
              </TabsTrigger>
              <TabsTrigger value="events">
                <Radio className="size-3.5" /> Events
              </TabsTrigger>
              <TabsTrigger value="overview">
                <ListTree className="size-3.5" /> Overview
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="journal" className="mt-0 min-h-0 flex-1">
            <JournalPane ticketRef={ticketRef} staffed={t.staffed} />
          </TabsContent>
          <TabsContent value="events" className="mt-0 min-h-0 flex-1">
            <EventsPane ticketRef={ticketRef} staffed={t.staffed} />
          </TabsContent>
          <TabsContent value="overview" className="mt-0 min-h-0 flex-1">
            <ScrollArea className="h-full">
              <Overview data={data} onOpen={onOpen} />
            </ScrollArea>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

function Overview({ data, onOpen }: { data: TicketStatus; onOpen: (ref: string) => void }) {
  const t = data.ticket;
  return (
    <div className="space-y-6 px-6 py-5">
      {t.body && (
        <section>
          <SectionTitle>Description</SectionTitle>
          <p className="max-w-prose whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
            {t.body}
          </p>
        </section>
      )}

      {t.criteria && t.criteria.length > 0 && (
        <section>
          <SectionTitle>Acceptance criteria</SectionTitle>
          <ul className="space-y-1.5">
            {t.criteria.map((c, i) => (
              <li key={i} className="flex gap-2 text-sm text-foreground/90">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary/60" />
                <span className="max-w-prose leading-relaxed">{c}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <SectionTitle>Cast</SectionTitle>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary" className="font-mono">
            {t.cast?.harness ?? "claude"}
          </Badge>
          {t.cast?.model && (
            <Badge variant="outline" className="font-mono">
              {t.cast.model}
            </Badge>
          )}
          {t.cast?.effort && <Badge variant="outline">{t.cast.effort}</Badge>}
          {t.autoStaff && <Badge variant="muted">auto-staff</Badge>}
        </div>
      </section>

      {(t.needs.length > 0 || data.blockedOn.length > 0) && (
        <section>
          <SectionTitle>Needs</SectionTitle>
          <div className="flex flex-wrap gap-1.5">
            {t.needs.map((ref) => {
              const unmet = data.blockedOn.find((b) => b.ref === ref);
              return (
                <RefChip
                  key={ref}
                  refName={ref}
                  onOpen={onOpen}
                  tone={unmet ? "blocked" : "done"}
                  suffix={unmet ? unmet.state : "done"}
                />
              );
            })}
          </div>
        </section>
      )}

      {t.parent && (
        <section>
          <SectionTitle>Parent</SectionTitle>
          <RefChip refName={t.parent} onOpen={onOpen} />
        </section>
      )}

      {t.children.length > 0 && (
        <section>
          <SectionTitle>Subtasks</SectionTitle>
          <div className="flex flex-wrap gap-1.5">
            {t.children.map((ref) => (
              <RefChip key={ref} refName={ref} onOpen={onOpen} />
            ))}
          </div>
        </section>
      )}

      {data.blocking.length > 0 && (
        <section>
          <SectionTitle>Blocking</SectionTitle>
          <div className="flex flex-wrap gap-1.5">
            {data.blocking.map((ref) => (
              <RefChip key={ref} refName={ref} onOpen={onOpen} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
      {children}
    </h3>
  );
}

function RefChip({
  refName,
  onOpen,
  tone,
  suffix,
}: {
  refName: string;
  onOpen: (ref: string) => void;
  tone?: "blocked" | "done";
  suffix?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(refName)}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        tone === "blocked"
          ? "border-transparent bg-destructive/12 text-destructive hover:bg-destructive/20"
          : tone === "done"
            ? "border-transparent bg-success/15 text-success hover:bg-success/25"
            : "border-border text-foreground hover:bg-accent",
      )}
    >
      {tone === "blocked" && <Ban className="size-3" />}
      {refName}
      {suffix && <span className="opacity-70">· {suffix}</span>}
      <ArrowUpRight className="size-3 opacity-50" />
    </button>
  );
}

function JournalPane({ ticketRef, staffed }: { ticketRef: string; staffed: boolean }) {
  const journal = usePoll<string[]>((s) => api.journal(ticketRef, 400, s), POLL_MS, ticketRef);
  const endRef = useRef<HTMLDivElement>(null);
  const lines = journal.data ?? [];

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [lines.length]);

  if (!staffed) return <EmptyPane label="No journal yet — this ticket hasn't been staffed." />;
  if (!journal.ready) return <PaneSkeleton />;
  if (lines.length === 0) return <EmptyPane label="The journal is empty so far." />;

  return (
    <ScrollArea className="h-full">
      {/* the journal reads as a timeline: one rail, a node per entry */}
      <ol className="mx-6 my-5 max-w-prose space-y-4 border-l border-border/80 pl-5">
        {lines.map((line, i) => {
          // lines arrive as "<iso-ts> <text>" — split the stamp out as metadata
          const m = /^(\S+T\S+Z?)\s+(.*)$/.exec(line);
          return (
            <li
              key={i}
              className="relative animate-card-in"
              style={{ "--i": Math.min(i, 12) } as CSSProperties}
            >
              <span
                className="absolute -left-[26px] top-1 size-2 rounded-full border-2 border-background bg-primary/50"
                aria-hidden
              />
              {m && (
                <span className="mb-0.5 block font-mono text-[11px] tabular-nums text-muted-foreground/80">
                  {new Date(m[1]!).toLocaleString([], {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              )}
              <p className="text-[0.95rem] leading-relaxed text-foreground/90">{m ? m[2] : line}</p>
            </li>
          );
        })}
        <div ref={endRef} />
      </ol>
    </ScrollArea>
  );
}

function EventsPane({ ticketRef, staffed }: { ticketRef: string; staffed: boolean }) {
  const events = usePoll<RunEvent[]>((s) => api.events(ticketRef, 300, s), POLL_MS, ticketRef);

  if (!staffed) return <EmptyPane label="No events yet — this ticket hasn't been staffed." />;
  if (!events.ready) return <PaneSkeleton />;
  const rows = [...(events.data ?? [])].reverse();
  if (rows.length === 0) return <EmptyPane label="No events recorded yet." />;

  return (
    <ScrollArea className="h-full">
      <ul className="divide-y divide-border/70 px-2 py-2">
        {rows.map((ev) => (
          <li
            key={ev.seq}
            className="flex items-start gap-3 rounded-md px-4 py-2.5 font-mono text-xs transition-colors hover:bg-muted/50"
          >
            <span className="w-8 shrink-0 tabular-nums text-muted-foreground">{ev.seq}</span>
            <span className="w-16 shrink-0 tabular-nums text-muted-foreground/80">
              {new Date(ev.timestamp).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
            </span>
            <div className="min-w-0 flex-1">
              <span className="font-semibold text-foreground">{ev.type}</span>
              {ev.node && <span className="text-primary"> · {ev.node}</span>}
              <p className="mt-0.5 whitespace-pre-wrap break-words font-sans text-muted-foreground">
                {ev.reason}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </ScrollArea>
  );
}

function EmptyPane({ label }: { label: string }) {
  return (
    <div className="flex h-full items-center justify-center px-6 py-10 text-center text-sm text-muted-foreground">
      {label}
    </div>
  );
}

function PaneSkeleton() {
  return (
    <div className="space-y-3 px-6 py-5">
      {Array.from({ length: 5 }).map((_, i) => (
        <Skeleton key={i} className="h-4" style={{ width: `${90 - i * 8}%` }} />
      ))}
    </div>
  );
}
