import { useState } from "react";
import {
  Ban,
  Check,
  Megaphone,
  Pause,
  Play,
  ThumbsDown,
  ThumbsUp,
  UserPlus,
  X,
} from "lucide-react";
import type { TicketStatus } from "../lib/types";
import { api, ApiError } from "../lib/api";
import { toast } from "./ui/sonner";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

interface Props {
  status: TicketStatus;
  onChange: () => void;
}

async function run(
  label: string,
  fn: () => Promise<unknown>,
  onDone: () => void,
  after?: () => void,
): Promise<boolean> {
  try {
    await fn();
    toast.success(label);
    onDone();
    after?.();
    return true;
  } catch (err) {
    const msg = err instanceof ApiError ? err.message : (err as Error).message;
    toast.error(`${label} failed`, { description: msg });
    return false;
  }
}

export function TicketActions({ status, onChange }: Props) {
  const { ticket, run: runState } = status;
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<null | "nudge" | "gate" | "cancel" | "resume">(null);

  const terminal = ticket.state === "done" || ticket.state === "cancelled";
  const running = runState?.status === "running";
  const parked = runState?.status === "parked";
  const blocked = status.blockedOn.length > 0;
  const gateNode =
    parked && runState?.parked?.reason === "human_gate" ? runState.parked.node : undefined;

  const guard = (fn: () => Promise<boolean>) => async () => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const canStaff = !ticket.staffed && !terminal && !blocked;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canStaff && (
        <Button
          size="sm"
          disabled={busy}
          onClick={guard(() => run("Staffed", () => api.staff(ticket.ref), onChange))}
        >
          <UserPlus /> Staff
        </Button>
      )}

      {gateNode && (
        <Button size="sm" disabled={busy} onClick={() => setOpen("gate")}>
          <Check /> Review gate
        </Button>
      )}

      {ticket.staffed && running && (
        <>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setOpen("nudge")}>
            <Megaphone /> Nudge
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={guard(() => run("Paused", () => api.pause(ticket.ref), onChange))}
          >
            <Pause /> Pause
          </Button>
        </>
      )}

      {ticket.staffed && parked && !gateNode && (
        <Button size="sm" disabled={busy} onClick={() => setOpen("resume")}>
          <Play /> Resume
        </Button>
      )}

      {!terminal && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          className="ml-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setOpen("cancel")}
        >
          <Ban /> Cancel
        </Button>
      )}

      <NudgeDialog
        open={open === "nudge"}
        onOpenChange={(v) => setOpen(v ? "nudge" : null)}
        onSubmit={(text, node, mode) =>
          run("Nudge delivered", () => api.nudge(ticket.ref, text, node, mode), onChange)
        }
      />
      <GateDialog
        open={open === "gate"}
        node={gateNode ?? ""}
        onOpenChange={(v) => setOpen(v ? "gate" : null)}
        onSubmit={(verdict, note) =>
          run(
            `Gate ${verdict === "pass" ? "passed" : "failed"}`,
            () => api.gate(ticket.ref, gateNode!, verdict, note),
            onChange,
          )
        }
      />
      <ResumeDialog
        open={open === "resume"}
        onOpenChange={(v) => setOpen(v ? "resume" : null)}
        onSubmit={(extraVisits) =>
          run(
            "Resumed",
            () => api.resume(ticket.ref, extraVisits ? { extraVisits } : undefined),
            onChange,
          )
        }
      />
      <CancelDialog
        open={open === "cancel"}
        ref_={ticket.ref}
        onOpenChange={(v) => setOpen(v ? "cancel" : null)}
        onSubmit={(reason) => run("Cancelled", () => api.cancel(ticket.ref, reason), onChange)}
      />
    </div>
  );
}

function NudgeDialog({
  open,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSubmit: (text: string, node: string | undefined, mode: "enqueue" | "interrupt") => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [node, setNode] = useState("");
  const [mode, setMode] = useState<"enqueue" | "interrupt">("enqueue");
  const [busy, setBusy] = useState(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nudge the run</DialogTitle>
          <DialogDescription>
            Steer the live seat. Enqueue folds into the next brief; interrupt re-staffs now.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="nudge-text">Message</Label>
            <Textarea
              id="nudge-text"
              value={text}
              autoFocus
              onChange={(e) => setText(e.target.value)}
              placeholder="e.g. keep the diff small; prefer the existing helper"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="nudge-node">Node (optional)</Label>
            <Input
              id="nudge-node"
              value={node}
              onChange={(e) => setNode(e.target.value)}
              placeholder="target a specific node, e.g. implement"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Mode</Label>
            <div className="flex gap-2">
              {(["enqueue", "interrupt"] as const).map((m) => (
                <Button
                  key={m}
                  type="button"
                  size="sm"
                  variant={mode === m ? "default" : "outline"}
                  onClick={() => setMode(m)}
                >
                  {m}
                </Button>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy || text.trim().length === 0}
            onClick={async () => {
              setBusy(true);
              const ok = await onSubmit(text.trim(), node.trim() || undefined, mode);
              setBusy(false);
              if (ok) {
                setText("");
                setNode("");
                onOpenChange(false);
              }
            }}
          >
            Send nudge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GateDialog({
  open,
  node,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  node: string;
  onOpenChange: (v: boolean) => void;
  onSubmit: (verdict: "pass" | "fail", note: string | undefined) => Promise<boolean>;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const decide = async (verdict: "pass" | "fail") => {
    setBusy(true);
    const ok = await onSubmit(verdict, note.trim() || undefined);
    setBusy(false);
    if (ok) {
      setNote("");
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Decide the human gate</DialogTitle>
          <DialogDescription>
            Gate <span className="font-mono text-foreground">{node}</span> is waiting for a verdict.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="gate-note">Note (optional)</Label>
          <Textarea
            id="gate-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="reasoning attached to the verdict"
          />
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => decide("fail")}
          >
            <ThumbsDown /> Fail
          </Button>
          <Button disabled={busy} onClick={() => decide("pass")}>
            <ThumbsUp /> Pass
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResumeDialog({
  open,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSubmit: (extraVisits: number | undefined) => Promise<boolean>;
}) {
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Resume the run</DialogTitle>
          <DialogDescription>
            Hand the run back to the engine. Optionally grant extra visits to the parked node.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="resume-extra">Extra visits (optional)</Label>
          <Input
            id="resume-extra"
            type="number"
            min={0}
            inputMode="numeric"
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            placeholder="0"
            className="tabular-nums"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const n = Number(extra);
              const ok = await onSubmit(Number.isFinite(n) && n > 0 ? n : undefined);
              setBusy(false);
              if (ok) {
                setExtra("");
                onOpenChange(false);
              }
            }}
          >
            <Play /> Resume
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({
  open,
  ref_,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  ref_: string;
  onOpenChange: (v: boolean) => void;
  onSubmit: (reason: string | undefined) => Promise<boolean>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-full bg-destructive/12 text-destructive">
              <Ban className="size-4" />
            </span>
            Cancel {ref_}?
          </DialogTitle>
          <DialogDescription>
            This aborts any live seat and moves the ticket to <strong>cancelled</strong> — a
            terminal state it can't leave. This can't be undone.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="cancel-reason">Reason (optional)</Label>
          <Textarea
            id="cancel-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="why it's being cancelled"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            <X /> Keep ticket
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const ok = await onSubmit(reason.trim() || undefined);
              setBusy(false);
              if (ok) {
                setReason("");
                onOpenChange(false);
              }
            }}
          >
            <Ban /> Cancel ticket
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
