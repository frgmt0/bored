/**
 * Board-shaping helpers derived from the real TicketState enum — the column
 * order, human labels, and the tree grouping that nests #N.x children under
 * their #N parent so the board reads as a tree, not a flat pile.
 */
import { TICKET_STATES, type Ticket, type TicketState } from "./types";

export const STATE_ORDER = TICKET_STATES;

export const STATE_LABEL: Record<TicketState, string> = {
  backlog: "Backlog",
  todo: "Todo",
  design: "Design",
  design_review: "Design review",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
  cancelled: "Cancelled",
};

/** A parent row with the children that share its column, for tree rendering. */
export interface TreeCard {
  ticket: Ticket;
  children: Ticket[];
}

export interface Column {
  state: TicketState;
  label: string;
  cards: TreeCard[];
  count: number;
}

const isChild = (ref: string) => ref.includes(".");
const parentOf = (ref: string) => ref.slice(0, ref.indexOf("."));

function refNum(ref: string): number {
  const [n, c] = ref.replace("#", "").split(".");
  return Number(n) * 1000 + (c ? Number(c) : 0);
}

function byRefOrder(a: Ticket, b: Ticket): number {
  return refNum(a.ref) - refNum(b.ref) || a.ref.localeCompare(b.ref);
}

/**
 * Group tickets into columns by state. Within a column, a child (#N.x) nests
 * under its parent when the parent is also in that column; otherwise the child
 * stands as its own card (still annotated with its parent ref in the UI), so
 * the tree relationship stays visible even when parent and child have drifted
 * into different columns.
 */
export function buildColumns(tickets: Ticket[]): Column[] {
  const byState = new Map<TicketState, Ticket[]>();
  for (const t of tickets) {
    const list = byState.get(t.state) ?? [];
    list.push(t);
    byState.set(t.state, list);
  }

  return STATE_ORDER.map((state) => {
    const inColumn = byState.get(state) ?? [];
    const refsHere = new Set(inColumn.map((t) => t.ref));
    const cards: TreeCard[] = [];

    for (const t of inColumn) {
      // A child nested below its in-column parent is rendered there, not here.
      if (isChild(t.ref) && refsHere.has(parentOf(t.ref))) continue;
      const children = inColumn
        .filter((c) => isChild(c.ref) && parentOf(c.ref) === t.ref)
        .sort(byRefOrder);
      cards.push({ ticket: t, children });
    }

    cards.sort((a, b) => byRefOrder(a.ticket, b.ticket));
    return { state, label: STATE_LABEL[state], cards, count: inColumn.length };
  });
}

/** Unmet needs = needs whose target isn't done (and therefore still block). */
export function unmetNeeds(ticket: Ticket, byRef: Map<string, Ticket>): string[] {
  return ticket.needs.filter((ref) => byRef.get(ref)?.state !== "done");
}
