/** Small presentation helpers — relative time, cast summaries. */
import type { HarnessSpec } from "./types";

export function relativeTime(iso: string | undefined): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const s = Math.round((Date.now() - then) / 1000);
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

export function castLabel(cast: HarnessSpec | undefined): string {
  if (!cast) return "default cast";
  const parts = [cast.harness];
  if (cast.model) parts.push(cast.model);
  return parts.join(" · ");
}
