/**
 * The slice of the tracker's wire shapes the UI reads. Mirrors
 * src/tracker/ticket.ts, src/tracker/tracker.ts and src/run/* — kept
 * intentionally partial: the board only consumes what it renders.
 */

export const TICKET_STATES = [
  "backlog",
  "todo",
  "design",
  "design_review",
  "in_progress",
  "in_review",
  "done",
  "cancelled",
] as const;

export type TicketState = (typeof TICKET_STATES)[number];

export interface HarnessSpec {
  harness: string;
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh";
}

export interface Ticket {
  ref: string;
  title: string;
  body?: string;
  criteria?: string[];
  state: TicketState;
  stateReason?: string;
  originChannel?: string;
  parent?: string;
  children: string[];
  needs: string[];
  cast?: HarnessSpec;
  staffed: boolean;
  autoStaff: boolean;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = "running" | "parked" | "done" | "cancelled";

export interface Cursor {
  node: string;
  visit: number;
  arm?: number;
  phase: string;
}

export interface SeatState {
  key: string;
  node: string;
  cast: HarnessSpec;
  phase: string;
}

export interface ParkedState {
  reason: string;
  node?: string;
  since: string;
  detail?: string;
}

export interface Alarm {
  type: string;
  node?: string;
  evidence: string;
}

export interface FlowNode {
  kind: "worker" | "gate" | "fanout" | "join";
  by?: "human" | { rubric: string };
}

export interface FlowRun {
  taskRef: string;
  status: RunStatus;
  cursors: Cursor[];
  parked?: ParkedState;
  seats: Record<string, SeatState>;
  spend: { usd: number };
  activeAlarms: Alarm[];
  openedAt: string;
  closedAt?: string;
  spec: { entry: string; nodes: Record<string, FlowNode> };
}

export interface TicketStatus {
  ticket: Ticket;
  run?: FlowRun;
  blockedOn: Array<{ ref: string; state: TicketState }>;
  blocking: string[];
}

export interface RunEvent {
  seq: number;
  timestamp: string;
  type: string;
  reason: string;
  ticketRef: string;
  node?: string;
  [k: string]: unknown;
}
